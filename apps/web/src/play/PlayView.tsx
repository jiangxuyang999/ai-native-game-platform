import { useCallback, useEffect, useRef, useState } from 'react';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { isDefense, isMystery, isStage } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { billing } from './billing.ts';
import { TitleScreen } from './TitleScreen.tsx';
import { PlayHud } from './PlayHud.tsx';
import { MusicButton, usePlayMusic } from './play-music.tsx';
import type { mountRunner } from './runner-bridge.ts';
import { supportsCheckpoint } from './play-checkpoint.ts';
import type { PlayCheckpoint } from './play-checkpoint.ts';
import type { PlayStats } from './runner-protocol.ts';
import { loadPlayArtifact, PlayFailure, playErrors } from './load-artifact.ts';
import type { PlayArtifact, PlayErrorCode, PlaySelection } from './load-artifact.ts';
import { checkpointKey, deleteCheckpoint, readCheckpoint, writeCheckpoint } from './progress-storage.ts';
import type { SaveNotice, SaveScope } from './progress-storage.ts';
import { beginPlayTrace } from './trace.ts';
import type { PlayTrace } from './trace.ts';
import './play.css';

export type PlayViewProps = PlaySelection & { onExit: () => void; objectOrigin?: string; progressOwner: string | null; progressPending?: boolean };
type Progress = { checkpoint: PlayCheckpoint | null; notice: SaveNotice };
type Bootstrap = { kind: 'loading' } | { kind: 'error'; code: PlayErrorCode } | { kind: 'loaded'; artifact: PlayArtifact; trace: PlayTrace };
type Run = { kind: 'initializing' } | { kind: 'failed' } | { kind: 'ready' | 'playing' | 'ended'; stats: PlayStats };
const statusLabels = { loading: '正在打开游戏…', initializing: '正在入场…', ready: '已就位', paused: '已暂停', playing: '游玩中', ended: '本局结束', error: '无法入场' } as const;

export function PlayView(props: PlayViewProps) {
  return <PlayRoute key={JSON.stringify([props.gameId, props.versionId, props.objectOrigin, props.versionId ? props.progressOwner : null])} {...props}/>;
}
function PlayRoute(props: PlayViewProps) {
  const [attempt, setAttempt] = useState(0);
  return <PlayAttempt key={attempt} {...props} onRetry={() => setAttempt(n => n + 1)}/>;
}
function PlayAttempt({ gameId, versionId, objectOrigin, progressOwner, progressPending, onExit, onRetry }: PlayViewProps & { onRetry: () => void }) {
  const [boot, setBoot] = useState<Bootstrap>({ kind: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    const selected = versionId === undefined ? { gameId: gameId! } : { versionId };
    const trace = beginPlayTrace(versionId === undefined ? 'play' : 'preview');
    void loadPlayArtifact(selected, { objectOrigin, signal: controller.signal }).then(
      artifact => { if (!controller.signal.aborted) { trace.title(); setBoot({ kind: 'loaded', artifact, trace }); } },
      error => {
        if (controller.signal.aborted) return;
        const code = error instanceof PlayFailure ? error.code : 'OBJECT';
        trace.failed(code); setBoot({ kind: 'error', code });
      },
    );
    return () => { controller.abort(); trace.canceled(); };
  }, [gameId, versionId, objectOrigin]);
  const scope: SaveScope | null = progressOwner === null ? null : { kind: versionId === undefined ? 'public' : 'preview', owner: progressOwner };
  const loaded = boot.kind === 'loaded' && !(progressPending && supportsCheckpoint(boot.artifact.spec));
  return <section className="m1-play" aria-label="游玩">
    <div className="play-topline">
      <button type="button" className="play-back" data-testid="play-exit" onClick={onExit}><span aria-hidden="true">←</span> {versionId ? '返回创作台' : '返回游戏广场'}</button>
      <span className="play-scope">{versionId ? '草稿试玩 · 仅自己可见' : '星港游戏广场'}</span>
    </div>
    {!loaded && boot.kind !== 'error' && <div className="play-notice"><h1>即将入场</h1><Status state="loading"/></div>}
    {boot.kind === 'error' && <><div className="play-notice"><h1>暂时无法游玩</h1><Status state="error"/><Failure code={boot.code} onRetry={onRetry}/></div>
      <Diagnostics code={boot.code}/></>}
    {loaded && <VerifiedPlay key={supportsCheckpoint(boot.artifact.spec) ? progressOwner : 'session'} artifact={boot.artifact} trace={boot.trace} scope={scope} onRetry={onRetry} onExit={onExit}/>}
  </section>;
}
function Status({ state }: { state: keyof typeof statusLabels }) {
  return <span className="play-status" role="status" data-testid="play-status" data-state={state}>{statusLabels[state]}</span>;
}
function Diagnostics({ artifact, code }: { artifact?: PlayArtifact; code?: PlayErrorCode }) {
  return <details className="play-diagnostics" data-testid="play-diagnostics">
    <summary data-testid="play-diagnostics-toggle">游玩诊断</summary>
    <dl>{artifact && <><dt>作品</dt><dd>{artifact.gameId}</dd><dt>版本</dt><dd data-testid="play-version" data-version-id={artifact.versionId}>{artifact.versionId}</dd>
      <dt>规则格式</dt><dd>{artifact.spec.schema}</dd><dt>清单摘要</dt><dd>{artifact.manifestDigest}</dd></>}
      {code && <><dt>错误</dt><dd>{code} · {playErrors[code]}</dd></>}
    </dl>
  </details>;
}
function Failure({ code, onRetry }: { code: PlayErrorCode; onRetry: () => void }) {
  const text = code === 'UNAVAILABLE' ? '这款游戏尚未开放，或你没有试玩权限。' : code === 'VERSION_CHANGED' ? '游戏刚刚更新了，请重新打开。' :
    code === 'TIMEOUT' || code === 'EXPIRED' || code === 'OBJECT' ? '没能取齐这款游戏的内容。请重试，或先返回。' : '没能打开这款游戏。可以再试一次，或返回选另一款。';
  return <><p role="alert" data-testid="play-error" data-code={code}>{text}</p>
    <button type="button" className="play-button" data-testid="play-retry" onClick={onRetry}>重新加载</button></>;
}

function checkpointPlace(cp: PlayCheckpoint) {
  if (cp.kind === 'campaign') return cp.phase === 'ending' ? '结局' : `第 ${cp.part + 1} 章${cp.phase === 'interlude' ? '章末' : '入口'}`;
  if (cp.kind === 'defense') return `防区 ${cp.part + 1} · 第 ${cp.wave + 1} 波${cp.phase === 'cleared' ? '结束' : '开始前'}`;
  if (cp.kind === 'mystery') return `卷宗 ${cp.part + 1} · ${cp.resolved ? '已结案' : `已取得 ${Number(cp.clockPinned) + Number(cp.stampPinned) + Number(cp.journalPinned)} 件物证`}`;
  return `区域 ${cp.part + 1} · 入口`;
}
function ProgressStatus({ progress: { checkpoint, notice }, atTitle = false, spec }: { progress: Progress; atTitle?: boolean; spec: PlaySpec }) {
  const dataSave = atTitle && checkpoint ? 'available' : notice;
  const text = checkpoint ? `${atTitle ? '上次停在' : notice === 'resumed' ? '已接续' : '已保存'}：${checkpointPlace(checkpoint)}${atTitle ? '。从头开始会替换这份进度。' : ''}` :
    notice === 'damaged' ? '这份存档无法读取，可以从头开始。' : notice === 'unavailable' ? '此浏览器无法保存进度，本局仍可游玩。' :
    isCampaign(spec) ? '章末自动存档' : isStage(spec) && isMystery(spec) ? '记录物证时自动存档' : isStage(spec) && isDefense(spec) ? '布阵与波间自动存档' : '抵达下一区域时自动存档';
  return <p className="play-progress" role="status" data-testid="play-progress" data-save={dataSave}>{text}</p>;
}

function VerifiedPlay({ artifact, onRetry, onExit, trace, scope }: { artifact: PlayArtifact; onRetry: () => void; onExit: () => void; trace: PlayTrace; scope: SaveScope | null }) {
  const { spec } = artifact, bill = billing(spec);
  const music = usePlayMusic();
  // Only the authorized host checks persistence. The sandbox never receives a storage handle or an owner ID.
  const [store] = useState(() => {
    const key = scope && supportsCheckpoint(spec) && checkpointKey(artifact, scope);
    try { return key ? { key, storage: window.localStorage } : null; } catch { return null; }
  });
  const read = useCallback((): Progress => !supportsCheckpoint(spec) ? { checkpoint: null, notice: 'none' } :
    store ? readCheckpoint(store.storage, store.key, spec) : { checkpoint: null, notice: 'unavailable' }, [store, spec]);
  const [progress, setProgress] = useState(read);
  const [session, setSession] = useState<{ serial: number; checkpoint: PlayCheckpoint | null } | null>(null);
  useEffect(() => {
    if (session || !store) return;
    const changed = (e: StorageEvent) => { if (e.storageArea === store.storage && (e.key === null || e.key === store.key)) setProgress(read()); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [session, store, read]);
  const onCheckpoint = useCallback((checkpoint: PlayCheckpoint) => {
    const ok = store && writeCheckpoint(store.storage, store.key, checkpoint);
    setProgress(ok ? { checkpoint, notice: 'saved' } : { checkpoint: null, notice: 'unavailable' });
  }, [store]);
  function launch(checkpoint: PlayCheckpoint | null) {
    music.start(bill.family); trace.launch(); setSession(prior => ({ serial: (prior?.serial ?? 0) + 1, checkpoint }));
  }
  function start() {
    if (supportsCheckpoint(spec)) {
      const erased = store && deleteCheckpoint(store.storage, store.key);
      setProgress({ checkpoint: null, notice: !erased ? 'unavailable' : !session && progress.notice === 'damaged' ? 'damaged' : 'none' });
    }
    launch(null);
  }
  function resume() {
    // Another tab may have removed or damaged the save since the title was painted.
    const latest = read(); setProgress(latest);
    if (latest.checkpoint) launch(latest.checkpoint);
  }
  return <div className="play-edition" data-family={bill.family}>
    {session ? <RunnerPanel key={session.serial} artifact={artifact} music={music} trace={trace} onRetry={onRetry} onExit={onExit} onRestart={start}
      onResume={resume} initialCheckpoint={session.checkpoint} progress={progress} onCheckpoint={onCheckpoint}/> : <>
      <TitleScreen artifact={artifact} bill={bill} onStart={start} onResume={progress.checkpoint ? resume : undefined}
        progress={supportsCheckpoint(spec) ? <ProgressStatus progress={progress} spec={spec} atTitle/> : <p className="play-progress">单局挑战 · 退出后从头开始</p>}/>
      <div className="play-title-tools"><Diagnostics artifact={artifact}/><MusicButton music={music}/></div>
    </>}
  </div>;
}

function resultTitle(spec: PlaySpec, stats: PlayStats) {
  if (isCampaign(spec) && 'campaign' in stats && stats.campaign.ending !== -1) return spec.endings[stats.campaign.ending].name;
  if (stats.result === 'won') return isRogue(spec) ? '监察机已击破 · 撤离完成' : stats.reason === 'score' ? '拾光达成' :
    stats.reason === 'survived' ? '穿越成功' : isStage(spec) && isMystery(spec) ? '卷宗已结案' : isStage(spec) && isDefense(spec) ? '防线守住了' : '抵达终点';
  return stats.reason === 'hpZero' ? isStage(spec) && isDefense(spec) ? '轨道失守' : '生命耗尽' : '时间已到';
}

function RunnerPanel({ artifact, music, trace, onRetry, onExit, onRestart, onResume, progress, initialCheckpoint, onCheckpoint }: {
  artifact: PlayArtifact; music: ReturnType<typeof usePlayMusic>; trace: PlayTrace; onRetry: () => void; onExit: () => void; onRestart: () => void; onResume: () => void;
  progress: Progress; initialCheckpoint: PlayCheckpoint | null; onCheckpoint: (checkpoint: PlayCheckpoint) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const commands = useRef<ReturnType<typeof mountRunner> | null>(null);
  const [paused, setPaused] = useState(false);
  const { scene, stop } = music;
  const [run, setRun] = useState<Run>({ kind: 'initializing' });
  useEffect(() => {
    const node = mount.current;
    if (!node) return;
    let disposed = false;
    const fail = () => { if (!disposed) { trace.failed('RUNNER'); stop(); setRun({ kind: 'failed' }); } };
    // Both the hefty fixed runner and its first iframe are downstream of the user's CTA.
    void import('./runner-bridge.ts').then(({ mountRunner }) => {
      if (disposed) return;
      commands.current = mountRunner(node, artifact, {
        onReport: (kind, stats) => {
          if (disposed) return;
          if (kind === 'READY') trace.ready(artifact);
          if (stats.result !== 'playing') { setPaused(false); scene('ending', false); }
          setRun({ kind: stats.result !== 'playing' ? 'ended' : kind === 'READY' ? 'ready' : 'playing', stats });
        }, onAtmosphere: cue => { if (!disposed) { setPaused(cue.paused); scene(cue.mood, cue.paused); } },
        onFailure: fail, initialCheckpoint, onCheckpoint,
      });
    }).catch(fail);
    return () => { disposed = true; commands.current?.destroy(); commands.current = null; };
  }, [artifact, trace, initialCheckpoint, onCheckpoint, scene, stop]);
  const { spec } = artifact;
  const format = isRogue(spec) ? 'rogue' : isCampaign(spec) ? 'campaign' : isStage(spec) ? 'stage' : 'arcade';
  const stats = 'stats' in run ? run.stats : undefined;
  const ended = run.kind === 'ended';
  const outcome = ended && <div className="play-result" role="status" data-testid="play-outcome" data-result={run.stats.result}>
    <small>{run.stats.result === 'won' ? '通关' : '本局结束'}</small><strong>{resultTitle(spec, run.stats)}</strong>
    {format === 'arcade' && <div className="play-result__actions"><button type="button" className="play-button play-button--primary" onClick={onRestart}>再玩一局</button>
      <button type="button" className="play-button" onClick={onExit}>返回</button></div>}
  </div>;
  return <>
    <section className="play-session" data-format={format} aria-labelledby="play-in-game-title">
      <header className="play-session__head">
        <i className="play-emblem" aria-hidden="true"/><h1 id="play-in-game-title">{spec.title}</h1><Status state={run.kind === 'failed' ? 'error' : paused ? 'paused' : run.kind}/>
        {(stats || run.kind === 'failed' && initialCheckpoint) && <div className="play-session__actions">
          <MusicButton music={music}/>
          {stats && !ended && <button type="button" className="play-button" data-testid="play-pause" aria-pressed={paused}
            onClick={() => commands.current?.setPaused(!paused)}>{paused ? '▶ 继续' : 'Ⅱ 暂停'}</button>}
          {ended && stats?.result === 'lost' && progress.checkpoint && <button type="button" className="play-button" data-testid="play-resume" onClick={onResume}>从存档重试</button>}
          <button type="button" className="play-button" title="从头开始，清除本局进度" data-testid="play-restart" onClick={onRestart}>↻ {supportsCheckpoint(spec) ? '从头重开' : '重开本局'}</button>
        </div>}
      </header>
      {stats && <PlayHud spec={spec} stats={stats}/>}
      <div className="play-field" hidden={run.kind === 'failed'}>
        <div className="m1-play__viewport" ref={mount}/>
        {run.kind === 'initializing' && <div className="play-field__loading" aria-hidden="true">正在入场…</div>}
        {format === 'arcade' && outcome}
      </div>
      {format !== 'arcade' && outcome}
      {run.kind === 'failed' ? <div className="play-notice"><Failure code="RUNNER" onRetry={onRetry}/></div> :
        stats && supportsCheckpoint(spec) && <ProgressStatus progress={progress} spec={spec}/>}
    </section>
    <Diagnostics artifact={artifact} code={run.kind === 'failed' ? 'RUNNER' : undefined}/>
  </>;
}
