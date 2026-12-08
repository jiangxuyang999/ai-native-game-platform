import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supportsCheckpoint } from './play-checkpoint.ts';
import type { PlayCheckpoint } from './play-checkpoint.ts';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import { isDefense, isMystery, isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlayStats } from './runner-protocol.ts';
import { loadPlayArtifact, PlayFailure, playErrors } from './load-artifact.ts';
import type { PlayArtifact, PlayErrorCode, PlaySelection } from './load-artifact.ts';
import { checkpointKey, deleteCheckpoint, readCheckpoint, writeCheckpoint } from './progress-storage.ts';
import type { SaveNotice, SaveScope } from './progress-storage.ts';
import { beginPlayTrace } from './trace.ts';
import type { PlayTrace } from './trace.ts';
import './play.css';

export type PlayViewProps = PlaySelection & { onExit: () => void; objectOrigin?: string; progressOwner: string | null };
type Progress = { checkpoint: PlayCheckpoint | null; notice: SaveNotice };

type Bootstrap = { kind: 'loading' } | { kind: 'error'; code: PlayErrorCode } | { kind: 'loaded'; artifact: PlayArtifact; trace: PlayTrace };
type Run = { kind: 'initializing' } | { kind: 'failed' } | { kind: 'ready' | 'playing' | 'ended'; stats: PlayStats };
const statusLabels = {
  loading: '正在校验远端版本…', initializing: '正在启动隔离画面…', ready: '准备就绪', playing: '游戏进行中', ended: '本局结束', error: '未能启动',
} as const;
const outcomeLabels = {
  objective: '任务完成 · 本章已通关',
  score: '任务完成 · 已收集目标积分', survived: '任务完成 · 已坚持到最后',
  hpZero: '任务失败 · 生命已耗尽', timeout: '任务失败 · 时间已到', timeLimit: '本局结束 · 时间已到',
} as const;

export function PlayView(props: PlayViewProps) {
  return <PlayRoute key={JSON.stringify([props.gameId, props.versionId, props.objectOrigin])} {...props} />;
}

function PlayRoute(props: PlayViewProps) {
  const [attempt, setAttempt] = useState(0);
  return <PlayAttempt key={attempt} {...props} onRetry={() => setAttempt(id => id + 1)} />;
}

function PlayAttempt({ gameId, versionId, objectOrigin, progressOwner, onExit, onRetry }: PlayViewProps & { onRetry: () => void }) {
  const [boot, setBoot] = useState<Bootstrap>({ kind: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    const selected = versionId === undefined ? { gameId: gameId! } : { versionId };
    const measurement = beginPlayTrace(versionId === undefined ? 'play' : 'preview');
    void loadPlayArtifact(selected, { objectOrigin, signal: controller.signal }).then(
      artifact => { if (!controller.signal.aborted) setBoot({ kind: 'loaded', artifact, trace: measurement }); },
      error => {
        if (controller.signal.aborted) return;
        const code = error instanceof PlayFailure ? error.code : 'OBJECT';
        measurement.failed(code);
        setBoot({ kind: 'error', code });
      },
    );
    return () => { controller.abort(); measurement.canceled(); };
  }, [gameId, versionId, objectOrigin]);
  const scope: SaveScope | null = progressOwner === null ? null : { kind: versionId === undefined ? 'public' : 'preview', owner: progressOwner };
  return <section className="m1-play" aria-label="游玩">
    <div className="m1-play__topline">
      <button type="button" className="m1-play__exit" data-testid="play-exit" onClick={onExit}><span aria-hidden="true">←</span> 返回</button>
      <span className="m1-play__signal"><i aria-hidden="true" /> {versionId === undefined ? '游戏工坊 · 远端游玩' : '游戏工坊 · 私有预览'}</span>
    </div>
    {boot.kind === 'loading' && <div className="m1-play__notice">
      <span className="m1-play__orbit" aria-hidden="true">✦</span>
      <h1>正在连接星港</h1><Status state="loading" />
      <p>正在逐项校验游戏清单、规则与素材。</p>
    </div>}
    {boot.kind === 'error' && <div className="m1-play__notice">
      <span className="m1-play__orbit m1-play__orbit--alert" aria-hidden="true">!</span>
      <h1>暂时无法游玩</h1><Status state="error" /><Failure code={boot.code} onRetry={onRetry} />
    </div>}
    {boot.kind === 'loaded' && <VerifiedPlay key={supportsCheckpoint(boot.artifact.spec) ? progressOwner : 'arcade'} scope={scope} artifact={boot.artifact} onRetry={onRetry} trace={boot.trace} />}
  </section>;
}

function Status({ state }: { state: keyof typeof statusLabels }) {
  return <span className="m1-play__status" role="status" data-testid="play-status" data-state={state}>{statusLabels[state]}</span>;
}

function Failure({ code, onRetry }: { code: PlayErrorCode; onRetry: () => void }) {
  return <>
    <p role="alert" data-testid="play-error" data-code={code}>{playErrors[code]}</p>
    <button type="button" className="m1-play__action" data-testid="play-retry" onClick={onRetry}>重新加载</button>
  </>;
}

function Cover({ cover }: { cover: Blob }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const local = URL.createObjectURL(cover);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [cover]);
  return url && <img className="m1-play__art" src={url} alt="" aria-hidden="true" draggable={false} />;
}

function VerifiedPlay({ artifact, onRetry, trace, scope }: { artifact: PlayArtifact; onRetry: () => void; trace: PlayTrace; scope: SaveScope | null }) {
  // The host probes storage only after the selected artifact has been authorized,
  // verified and decoded, and remounts this scope when the session identity changes.
  const [store] = useState(() => {
    const key = scope && supportsCheckpoint(artifact.spec) && checkpointKey(artifact, scope);
    try { return key ? { key, storage: window.localStorage } : null; } catch { return null; }
  });
  const [progress, setProgress] = useState<Progress>(() => supportsCheckpoint(artifact.spec)
    ? store ? readCheckpoint(store.storage, store.key, artifact.spec) : { checkpoint: null, notice: 'unavailable' }
    : { checkpoint: null, notice: 'none' });
  const [session, setSession] = useState({ key: 0, checkpoint: progress.checkpoint });
  const onCheckpoint = useCallback((checkpoint: PlayCheckpoint) => {
    const persisted = store && writeCheckpoint(store.storage, store.key, checkpoint);
    setProgress({ checkpoint, notice: persisted ? 'saved' : 'unavailable' });
  }, [store]);
  function restart() {
    const erased = store && deleteCheckpoint(store.storage, store.key);
    setProgress({ checkpoint: null, notice: erased ? 'none' : 'unavailable' });
    setSession(({ key }) => ({ key: key + 1, checkpoint: null }));
  }
  function resume() {
    const checkpoint = progress.checkpoint;
    if (!checkpoint) return;
    setProgress(current => ({ ...current, notice: current.notice === 'unavailable' ? 'unavailable' : 'resumed' }));
    setSession(({ key }) => ({ key: key + 1, checkpoint }));
  }
  return <>
    <header className="m1-play__hero">
      <Cover cover={artifact.cover} />
      <div className="m1-play__hero-copy">
        <span className="m1-play__kicker">STARPORT / FLIGHT DECK</span>
        <h1>{artifact.spec.title}</h1>
        <p data-testid="play-version" data-version-id={artifact.versionId}>版本 <code>{artifact.versionId}</code><span> · 远端文件已校验</span></p>
      </div>
    </header>
    <RunnerPanel key={session.key} artifact={artifact} trace={trace} onRetry={onRetry} onRestart={restart} onResume={resume}
      progress={progress} initialCheckpoint={session.checkpoint} onCheckpoint={onCheckpoint} />
  </>;
}

function ProgressStatus({ progress, requirement }: { progress: Progress; requirement: string }) {
  const checkpoint = progress.checkpoint;
  const location = !checkpoint ? '' : checkpoint.kind === 'campaign'
    ? checkpoint.phase==='ending'?' · 已到终局': ` · 第 ${checkpoint.part+1} 章${checkpoint.phase==='interlude'?'结束':'入口'}`
    : checkpoint.kind === 'defense'
    ? ` · 防区 ${checkpoint.part + 1} / 第 ${checkpoint.wave + 1} 波${checkpoint.phase === 'cleared' ? '已结束' : '开始前'}`
    : checkpoint.kind === 'mystery'
      ? ` · 卷宗 ${checkpoint.part + 1}，${checkpoint.resolved ? '已结案' : `已记录 ${Number(checkpoint.clockPinned) + Number(checkpoint.stampPinned) + Number(checkpoint.journalPinned)} 件物证`}`
      : ` · 区域 ${checkpoint.part + 1} 入口`;
  const copy: Record<SaveNotice, string> = {
    none: requirement, saved: `已保存在本机${location}`, resumed: `已恢复本机检查点${location}`,
    damaged: '本机存档无法读取，已从头开始。', unavailable: '本机存档不可用，新的进度不会在刷新后保留。',
  };
  return <p className="m1-play__progress" role="status" data-testid="play-progress" data-save={progress.notice}>{copy[progress.notice]}</p>;
}

function RunnerPanel({ artifact, trace, onRetry, onRestart, onResume, progress, initialCheckpoint, onCheckpoint }: {
  artifact: PlayArtifact; trace: PlayTrace; onRetry: () => void; onRestart: () => void; onResume: () => void;
  progress: Progress; initialCheckpoint: PlayCheckpoint | null; onCheckpoint: (checkpoint: PlayCheckpoint) => void;
}) {
  const mountPoint = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState<Run>({ kind: 'initializing' });
  useEffect(() => {
    const node = mountPoint.current;
    if (!node) return;
    const fail = () => { trace.failed('RUNNER'); setRun({ kind: 'failed' }); };
    // Keep the artwork and isolated renderer off the Home/Create critical path.
    // A verified artifact is already loaded before we download the fixed runner.
    let disposed = false;
    let unmount: (()=>void)|undefined;
    void import('./runner-bridge.ts').then(({ mountRunner }) => {
      if(disposed)return;
      unmount=mountRunner(node, artifact, {
        onReport: (kind, stats) => {
          if (kind === 'READY') trace.ready(artifact);
          setRun({ kind: stats.result==='won'&&kind==='READY'?'ended':kind === 'READY' ? 'ready' : kind === 'STATE' ? 'playing' : 'ended', stats });
        },
        onFailure: fail, initialCheckpoint, onCheckpoint,
      });
    }).catch(()=>{if(!disposed)fail();});
    return ()=>{disposed=true;unmount?.();};
  }, [artifact, trace, initialCheckpoint, onCheckpoint]);
  const spec=artifact.spec;
  const campaign=isCampaign(spec),stage=isStage(spec),rogue=isRogue(spec);
  const defense=stage&&isDefense(spec),mystery=stage&&isMystery(spec);
  const stats = 'stats' in run ? run.stats : undefined;
  const outcome = run.kind === 'ended' ? run.stats.reason : null;
  return <div className={`m1-play__deck${rogue?' m1-play__deck--rogue':''}`}>
    <div className="m1-play__stage">
      <div className="m1-play__stagebar"><Status state={run.kind === 'failed' ? 'error' : run.kind} />
        {(stats || run.kind === 'failed' && initialCheckpoint) && <div className="m1-play__stage-actions">
          {run.kind === 'ended' && stats?.result === 'lost' && progress.checkpoint &&
            <button type="button" className="m1-play__small" data-testid="play-resume" onClick={onResume}>从检查点重试</button>}
          <button type="button" className="m1-play__small" data-testid="play-restart" onClick={onRestart}>{stage||campaign ? '从头重开' : '重开本局'}</button>
        </div>}
      </div>
      <div className={`m1-play__viewport${campaign?` m1-play__viewport--campaign m1-play__viewport--campaign-${spec.family}`:''}${stage?' m1-play__viewport--stage':''}${rogue?' m1-play__viewport--rogue':''}${defense?' m1-play__viewport--defense':''}${mystery?' m1-play__viewport--mystery':''}${stage&&!mystery&&!defense?' m1-play__viewport--adventure':''}`} ref={mountPoint} hidden={run.kind === 'failed'} />
      {run.kind === 'initializing' && <p className="m1-play__hint">首帧绘制完成后即可操作。</p>}
      {run.kind === 'failed' && <div className="m1-play__deck-error"><Failure code="RUNNER" onRetry={onRetry} /></div>}
      {run.kind === 'ready' && <p className="m1-play__hint">{rogue?'点击进入回收场；波间可在工位换装备。':campaign?'逐章完成任务，章末选择会影响后续。':mystery?'先翻开校钟签，也可用操作台直接切换现场。':defense?'点击灯座，布置塔，再启动波次。中继支援可在交战中切换。':stage?'点可通行的地面寻路，靠近目标后按「交互」；也可用键盘。':'点击画布或按 Tab 聚焦，再按方向键开始。'}</p>}
      {(stage||campaign) && stats && <ProgressStatus progress={progress} requirement={campaign?'章末、下一章入口和终局自动保存到本机。':mystery ? '确认物证后自动保存到本机。' : defense ? '布阵和波次之间的状态自动保存到本机。' : '进入下一区域时自动保存到本机。'} />}
      {outcome && <p className="m1-play__outcome" role="status" data-testid="play-outcome" data-result={stats?.result}>{rogue&&stats?.result==='won'?'监察机已击破 · 撤离完成':campaign?'战役完成 · 可重读结局':defense&&outcome==='hpZero'?'任务失败 · 一条轨道的护壳已耗尽':outcomeLabels[outcome]}</p>}
    </div>
    <aside className="m1-play__brief" aria-label="任务简报">
      <h2>任务简报</h2><p className="m1-play__instructions">{artifact.spec.instructions}</p>
      {rogue?<p className="m1-play__keys"><kbd>WASD</kbd> 走位 · <kbd>Space</kbd> 闪避 · <kbd>Esc</kbd> 暂停<br/>退出或刷新会结束本局。</p>:campaign?<p className="m1-play__keys">玩法与本章可用操作见游戏内提示。</p>:mystery?<p className="m1-play__keys"><kbd>1</kbd>–<kbd>3</kbd> 换现场 · <kbd>F</kbd> 翻面 · <kbd>E</kbd> 记录</p>:defense?<p className="m1-play__keys">方向键选槽 · <kbd>1</kbd> / <kbd>2</kbd> 选塔 · <kbd>Enter</kbd> 布塔 · <kbd>R</kbd> 转线</p>:<p className="m1-play__keys" aria-label="方向键移动"><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd> 移动</p>}
      {stats && <dl className="m1-play__hud" data-testid="play-state" data-x={stats.x} data-y={stats.y} data-hp={stats.hp}
        data-rogue-phase={'rogue' in stats?stats.rogue.phase:undefined} data-rogue-wave={'rogue' in stats?stats.rogue.wave:undefined} data-rogue-picks={'rogue' in stats?stats.rogue.picked:undefined}
        data-campaign-phase={'campaign' in stats ? stats.campaign.phase:undefined} data-ending={'campaign' in stats ? stats.campaign.ending:undefined}
        data-chapter={'chapter' in stats ? stats.chapter : undefined} data-event={'event' in stats ? stats.event : undefined} data-score={stats.score}
        data-mystery-place={'mystery' in stats?stats.mystery.place:undefined} data-mystery-dial={'mystery' in stats?stats.mystery.dial:undefined}
        data-mystery-row={'mystery' in stats?stats.mystery.row:undefined} data-mystery-drawer={'mystery' in stats?stats.mystery.drawerOpen:undefined}
        data-mystery-claim={'mystery' in stats?stats.mystery.lastClaim:undefined} data-defense-phase={'defense' in stats?stats.defense.phase:undefined} data-defense-wave={'defense' in stats?stats.defense.wave:undefined}
        data-defense-shields={'defense' in stats?stats.defense.shields.join('/'):undefined} data-defense-leaks={'defense' in stats?stats.defense.leaks.join('/'):undefined}
        data-defense-credits={'defense' in stats?stats.defense.credits:undefined} data-defense-towers={'defense' in stats?stats.defense.towers:undefined}
        data-defense-relay={'defense' in stats?stats.defense.relay:undefined} data-defense-event-lane={'defense' in stats?stats.defense.eventLane:undefined} data-elapsed-ms={stats.elapsedMs} data-result={stats.result} data-reason={stats.reason ?? ''}>
        {rogue&&'rogue' in stats ? <><dt>波次</dt><dd>{stats.rogue.wave} / {spec.waves.length}</dd><dt>击破</dt><dd>{stats.score}</dd><dt>已拾废料</dt><dd>{stats.rogue.picked}</dd></> : campaign&&'campaign' in stats ? <><dt>已完成章节</dt><dd>{stats.score} / {spec.chapters.length}</dd><dt>进度</dt><dd>{stats.campaign.phase==='ending'?'终局':stats.campaign.phase==='interlude'?'章间':'本章进行中'}</dd></> : 'mystery' in stats ? <><dt>现场</dt><dd>{stats.mystery.place==='clock'?'校钟房':stats.mystery.place==='stamp'?'物证台':'调阅室'}</dd>
          <dt>有效物证</dt><dd>{stats.score} / 3</dd><dt>原件库</dt><dd>{stats.mystery.drawerOpen?'已解锁':'未解锁'}</dd></> : 'defense' in stats ? <><dt>防区</dt><dd>{stats.chapter} / {stage?spec.rooms.length:0}</dd><dt>上轨 / 下轨护壳</dt><dd>{stats.defense.shields.join(' / ')}</dd>
          <dt>中继支援</dt><dd>{stats.defense.relay===0?'上轨':'下轨'}</dd><dt>拦截</dt><dd>{stats.score}</dd></> : stage && 'chapter' in stats ? <><dt>区域</dt><dd>{stats.chapter} / {spec.rooms.length}</dd><dt>体力</dt><dd>{stats.hp}</dd><dt>击退</dt><dd>{stats.score}</dd></> : !stage && !campaign && !rogue ? <>
          <dt>积分</dt><dd>{stats.score}{spec.win.when === 'scoreAtLeast' ? ` / ${spec.win.value}` : ''}</dd>
          <dt>生命</dt><dd>{stats.hp} / {spec.player.hp}</dd>
          <dt>剩余时间</dt><dd>{Math.max(0, Math.ceil(spec.durationSec - stats.elapsedMs / 1000))} 秒</dd>
        </> : null}
      </dl>}
    </aside>
  </div>;
}
