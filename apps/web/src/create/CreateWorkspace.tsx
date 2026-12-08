import { styles,difficulties } from '@starport/contracts';
import type { GamePreferences } from '@starport/contracts';
import { creatableGenres, genreLabels, prepareCreateIntent } from '../../../../packages/runtime/src/stage/intent.ts';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { PlayView } from '../play/PlayView.tsx';
import { isActive, maxPromptLength } from './create-api.ts';
import type { CreateError, JobEvent, JobStage, JobStatus } from './create-api.ts';
import { useCreateJobs } from './useCreateJobs.ts';
import { usePlayerAsset } from './usePlayerAsset.ts';
import type { AssetState } from './usePlayerAsset.ts';
import './create.css';

export type CreateWorkspaceProps = { userId: string; onSessionExpired: () => void };
const statusLabels: Record<JobStatus, string> = { pending: '等待执行', running: '正在生成', succeeded: '已生成草稿', failed: '生成失败' };
const stageLabels: Record<JobStage, string> = { plan: '玩法策划', build: '编写规则', validate: '校验规则', repair: '修正规则', store: '打包与存储', done: '生成结束' };
const outcomeLabels: Record<string, string> = { queued: '已入队', started: '已开始', running: '进行中', succeeded: '已完成', failed: '失败', error: '失败', rejected: '未通过', repaired: '已修正', ok: '通过' };
const roleLabels: Record<string, string> = { reviewer: 'Reviewer · 自动试玩验收', planner: 'Planner · 策划', builder: 'Builder · 构建', validator: '规则校验', system: '系统', worker: 'Worker' };

export function CreateWorkspace({ userId, onSessionExpired }: CreateWorkspaceProps) {
  const jobs = useCreateJobs(userId, onSessionExpired);
  const asset = usePlayerAsset(onSessionExpired);
  const [prompt, setPrompt] = useState('');
  const [prefs,setPrefs]=useState<GamePreferences>({});
  const {decision:recommendation,preferences:submissionPrefs}=prepareCreateIntent(prompt,prefs);
  const [preview, setPreview] = useState<string>();
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const restorePreviewFocus = useRef(false);
  const titleId = useId();
  const count = [...prompt.trim()].length;
  const busy = jobs.write.kind === 'submitting' || jobs.write.kind === 'publishing';
  const unresolved = jobs.write.kind === 'unconfirmed';
  const draft = jobs.detail?.status === 'succeeded' ? jobs.detail : undefined;
  const previewOpen = preview !== undefined && preview === draft?.versionId;
  const phase = draft ? 3 : jobs.selected ? 2 : 1;
  const assetReady = asset.state.status === 'empty' || asset.state.status === 'uploaded';
  const inProgress = !jobs.ticket || isActive(jobs.ticket.status);
  const missingTicketLabel = jobs.readError ? '任务状态不可用' : '正在恢复任务…';

  const closePreview = useCallback(() => {
    restorePreviewFocus.current = true;
    setPreview(undefined);
  }, []);
  useEffect(() => {
    if (previewOpen) previewTitle.current?.focus();
    else if (restorePreviewFocus.current) {
      restorePreviewFocus.current = false;
      previewButton.current?.focus();
    }
  }, [previewOpen]);

  function beginNew() {
    if (!jobs.selectJob(null)) return;
    setPreview(undefined);
    setPrompt('');
    setPrefs({});
    asset.remove();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const assetId = asset.assetForSubmission();
    if (assetId !== undefined && count > 0 && count <= maxPromptLength && !recommendation.error) jobs.start(prompt, assetId ?? undefined, submissionPrefs);
  }

  return <section className="m2-create" data-testid="create-workspace" aria-labelledby={titleId}>
    {previewOpen ? <>
      <h1 className="m2-create__sr" id={titleId} ref={previewTitle} tabIndex={-1}>创作台 · 版本预览</h1>
      <PlayView versionId={preview} onExit={closePreview} progressOwner={userId} />
    </> : <>
      <header className="m2-create__hero">
        <div>
          <p className="eyebrow">02 / CREATOR WORKSPACE</p>
          <h1 id={titleId}>创作台</h1>
          <p>写下玩法、生成草稿，试玩后再决定是否公开。</p>
        </div>
        <ol className="m2-create__steps" aria-label="创作流程">
          <li aria-current={phase === 1 ? 'step' : undefined}><span>01</span> 创意与角色</li>
          <li aria-current={phase === 2 ? 'step' : undefined}><span>02</span> 生成草稿</li>
          <li aria-current={phase === 3 ? 'step' : undefined}><span>03</span> 试玩与发布</li>
        </ol>
      </header>
      <div className="m2-create__grid">
        <div className="m2-create__panel">
          {!jobs.selected ? <form onSubmit={submit}>
            <div className="m2-create__heading"><h2>描述你的游戏</h2><span data-over-limit={count > maxPromptLength}>{count} / {maxPromptLength}</span></div>
            <label className="m2-create__sr" htmlFor={`${titleId}-prompt`}>游戏创意</label>
            <textarea id={`${titleId}-prompt`} data-testid="create-prompt" rows={6} maxLength={maxPromptLength * 2} value={prompt}
              placeholder="例如：做一个沉船湾的俯视探索 RPG，先救援小艇，再调潮尺开闸。"
              aria-invalid={count > maxPromptLength} aria-describedby={`${titleId}-hint`} disabled={busy || unresolved} onChange={event => setPrompt(event.target.value)} />
            <p className="m2-create__help" id={`${titleId}-hint`}>{count > maxPromptLength ? '请把创意缩短到 1200 字以内。' : '说清怎么移动、怎样获胜。请勿输入密码、密钥或其他隐私信息。'}</p>
            <fieldset className="m2-create__preferences" disabled={busy || unresolved}>
              <legend>玩法 <small>可不选</small></legend>
              <div className="m2-create__genre">
                {[undefined,...creatableGenres].map(g=><button key={g??'auto'} type="button" aria-pressed={prefs.genre===g} data-testid={`genre-${g??'auto'}`}
                  onClick={()=>setPrefs(current=>{ const next={...current}; if(g)next.genre=g;else delete next.genre;return next; })}>{g?genreLabels[g]:'帮我选'}</button>)}
              </div>
              {count>0 && <p className="m2-create__help" data-testid="create-recommendation" data-genre={recommendation.genre} data-length={recommendation.error ? undefined : recommendation.genre==='arcade' ? 'short' : recommendation.length} data-source={recommendation.source}>
                {recommendation.error==='conflict'?'文字与选项中的玩法或长度冲突，请改其中一处。':recommendation.error==='unsupported'?'当前只开放已验证的二维制作范围。不会自动转换成另一种玩法。':
                 `${recommendation.source==='selected'||recommendation.source==='stated'?'已指定':'建议'}：${genreLabels[recommendation.genre]} · ${recommendation.length==='campaign'?'完整战役':recommendation.genre==='arcade'?'短局':'可试玩首章'}`}
              </p>}
              <details><summary data-testid="create-options">长度、画风与挑战（可选）</summary><div className="m2-create__settings">
                <label>长度<select aria-label="游戏长度" data-testid="create-length" value={prefs.length??''} onChange={e=>{const value=e.target.value;setPrefs(old=>{const next={...old};if(value==='campaign'||value==='chapter')next.length=value;else delete next.length;return next;});}}>
                  <option value="">按描述自动选</option><option value="chapter">短局 / 首章</option><option value="campaign">完整战役</option>
                </select></label>
                <label>画风<select aria-label="画风" value={prefs.style??''} onChange={e=>{ const value=styles.find(s=>s===e.target.value);setPrefs(old=>{const next={...old};if(value)next.style=value;else delete next.style;return next;}); }}>
                  <option value="">随题材</option>{styles.map((s,i)=><option key={s} value={s}>{['极光青','苔径绿','余烬橙','靛蓝夜'][i]}</option>)}
                </select></label>
                <label>挑战<select aria-label="挑战" value={prefs.difficulty??''} onChange={e=>{const value=difficulties.find(s=>s===e.target.value);setPrefs(old=>{const next={...old};if(value)next.difficulty=value;else delete next.difficulty;return next;});}}>
                  <option value="">默认</option>{difficulties.map((s,i)=><option key={s} value={s}>{['轻松','标准','挑战'][i]}</option>)}
                </select></label></div><p className="m2-create__help">探索、塔防、调查和肉鸽默认制作完整战役。明确的街机规则仍走短局；探索、塔防和调查也可选「首章试玩」。</p></details>
            </fieldset>
            {recommendation.genre==='rogue'&&<p className="m2-create__help" data-testid="create-rogue-hint">完整肉鸽可以只写题材，也可指定波数、开局武器或能否维修。例如「做一个温室肉鸽，开局横扫，十二波，禁止维修」。</p>}
            {(recommendation.genre==='defense'||recommendation.genre==='mystery')&&<p className="m2-create__help">选传的图片会作为{recommendation.genre==='defense'?'调度徽记':'调查员徽记'}出现在画面里，不会改动碰撞或真相。</p>}
            <AssetInput state={asset.state} disabled={busy || unresolved} choose={asset.choose} remove={asset.remove} retry={asset.retry} />
            <div className="m2-create__actions">
              <button className="button" type="submit" data-testid="create-submit" disabled={!assetReady || !count || count > maxPromptLength || busy || unresolved || Boolean(recommendation.error)}>
                {jobs.write.kind === 'submitting' ? '正在提交…' : '生成游戏草稿'}
              </button>
              <span>生成后不会自动发布</span>
            </div>
          </form> : <>
            <div className="m2-create__heading"><h2>创作任务</h2>
              <button type="button" className="button button-secondary" data-testid="create-new" disabled={busy || unresolved} onClick={beginNew}>新建创作</button>
            </div>
            <article data-testid="create-job" data-job-id={jobs.selected} data-status={jobs.ticket?.status ?? (jobs.readError ? 'unavailable' : 'loading')}
              data-stage={jobs.detail?.stage ?? ''} data-mode={jobs.detail?.mode ?? ''} data-game-id={jobs.detail?.gameId ?? ''} data-version-id={jobs.detail?.versionId ?? ''}>
              <div className="m2-create__badges" role="status">
                <span data-status={jobs.ticket?.status}>{jobs.ticket ? statusLabels[jobs.ticket.status] : missingTicketLabel}</span>
                {jobs.detail && <span data-testid="create-mode">{jobs.detail.mode === 'demo' ? 'Demo · 模拟模型' : 'Live · 真实模型'}</span>}
              </div>
              {jobs.detail && <p className="m2-create__help">{jobs.detail.mode === 'demo'
                ? '仅策划与规则生成使用演示逻辑；校验、存储和试玩仍走实际流程。' : '策划和构建由服务端模型执行。'}</p>}
              <dl className="m2-create__ids">
                <dt>任务</dt><dd><code>{jobs.selected}</code></dd>
                {jobs.detail && <><dt>当前阶段</dt><dd>{stageLabels[jobs.detail.stage]}</dd></>}
                {jobs.detail?.versionId && <><dt>版本</dt><dd><code>{jobs.detail.versionId}</code></dd></>}
              </dl>
              {jobs.readError && <div className="m2-create__notice">
                <ErrorNotice code={jobs.readError.code} message={`未能更新任务状态。${jobs.readError.message}`} />
                <button className="button button-secondary" type="button" data-testid="create-refresh" onClick={jobs.refreshStatus}>重新读取状态</button>
              </div>}
              {inProgress && !jobs.readError && <p className="m2-create__help">可刷新此页查看进度；刷新不会重新提交任务。</p>}
              {jobs.detail?.status === 'failed' && <div className="m2-create__notice">
                <ErrorNotice code={jobs.detail.error?.code ?? 'GENERATION_FAILED'} message={jobs.detail.error?.message ?? '任务未完成，请查看步骤记录。'} />
                {jobs.canRetryFailed && !unresolved ? <button className="button button-secondary" type="button" data-testid="create-retry" disabled={busy || unresolved} onClick={jobs.retryFailed}>用原输入重试</button>
                  : !jobs.canRetryFailed && <p className="m2-create__help">原输入未保存在浏览器中。可以新建创作，旧任务仍保留在记录里。</p>}
              </div>}
              {draft?.versionId && <div className="m2-create__release">
                <h3>{jobs.publication ? '已发布到游戏广场' : jobs.write.kind === 'publish-error' ? '发布状态待确认' : '草稿已就绪'}</h3>
                {!jobs.publication && <p className="m2-create__help">私有试玩仅创作者可用。取得发布回执后，这里会显示公开链接。</p>}
                {jobs.publication && <p className="m2-create__help">发布时间 <time dateTime={jobs.publication.publishedAt} data-testid="create-published-at">
                  {new Date(jobs.publication.publishedAt).toLocaleString('zh-CN')}
                </time></p>}
                <div className="m2-create__actions">
                  <button className="button button-secondary" type="button" data-testid="create-preview" ref={previewButton} disabled={busy || unresolved}
                    onClick={() => setPreview(draft.versionId)}>私有试玩</button>
                  {jobs.publication ? <a className="button" data-testid="create-public-link" href={`/games/${jobs.publication.gameId}`}>打开公开游戏 ↗</a>
                    : <button className="button" type="button" data-testid="create-publish" disabled={busy || unresolved} onClick={() => void jobs.publish()}>
                      {jobs.write.kind === 'publishing' ? '正在发布…' : jobs.write.kind === 'publish-error' ? '重试发布' : '发布到游戏广场'}
                    </button>}
                </div>
              </div>}
            </article>
          </>}
          <WriteFeedback write={jobs.write} onRetry={jobs.retryUnconfirmed} onDismiss={jobs.dismissSubmissionError} />
        </div>
        <aside className="m2-create__panel" aria-label="任务进度">
          <h2>生成时间线</h2>
          {jobs.detail?.events.length ? <ol className="m2-create__timeline">{jobs.detail.events.map(event => <TimelineEvent key={event.seq} event={event} />)}</ol>
            : <p className="m2-create__help">{jobs.readError ? '暂时无法读取执行记录。' : jobs.detail ? '服务端暂未记录事件。' : jobs.selected ? '正在读取实际执行记录。' : '提交后，这里会显示策划、构建、校验和存储的实际执行记录。'}</p>}
          {jobs.journal.entries.length > 0 && <div className="m2-create__history">
            <label htmlFor={`${titleId}-history`}>本标签页的近期任务</label>
            <select id={`${titleId}-history`} data-testid="create-history" value={jobs.selected ?? ''} disabled={busy || unresolved}
              onChange={event => { if (event.target.value) jobs.selectJob(event.target.value); else beginNew(); }}>
              <option value="">新建创作</option>
              {jobs.journal.entries.map(entry => <option key={entry.jobId} value={entry.jobId}>{entry.jobId}</option>)}
            </select>
          </div>}
        </aside>
      </div>
    </>}
  </section>;
}

function AssetInput({ state, disabled, choose, remove, retry }: { state: AssetState; disabled: boolean;
  choose: (file: File) => Promise<void>; remove: () => void; retry: () => void }) {
  const id = useId();
  return <fieldset className="m2-create__asset" data-testid="create-asset" data-state={state.status}
    data-asset-id={state.status === 'uploaded' ? state.receipt.assetId : ''} disabled={disabled}>
    <legend>玩家角色图 <span>可选</span></legend>
    <div className="m2-create__asset-grid">
      {state.status === 'uploaded'
        ? <img src={state.url} alt="已上传的玩家角色图" width={68} height={68} data-testid="create-asset-thumbnail" />
        : <span className="m2-create__asset-placeholder" aria-hidden="true">✦</span>}
      <div>
        <label className="m2-create__sr" htmlFor={id}>上传或更换玩家角色图</label>
        <input id={id} data-testid="create-upload" type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" aria-describedby={`${id}-hint`}
          onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void choose(file); }} />
        <p id={`${id}-hint`} className="m2-create__help" role="status">{state.status === 'uploaded'
          ? `已上传 · ${state.name} · ${state.receipt.width} × ${state.receipt.height}`
          : state.status === 'uploading' ? `正在上传 ${state.name}…` : 'PNG 或 JPEG，最多 2 MiB。不上传则使用基础图形。'}</p>
      </div>
    </div>
    {state.status === 'error' && <ErrorNotice code={state.error.code} message={state.error.message} />}
    {state.status !== 'empty' && <div className="m2-create__actions">
      {state.status === 'error' && state.retryable && <button className="button button-secondary" type="button" data-testid="create-upload-retry" onClick={retry}>重试上传</button>}
      <button className="button button-secondary" type="button" data-testid="create-asset-remove" onClick={remove}>移除图片</button>
    </div>}
  </fieldset>;
}

function ErrorNotice({ code, message }: { code: string; message: string }) {
  return <p className="m2-create__error" role="alert" data-testid="create-error" data-code={code}>{message}</p>;
}

function WriteFeedback({ write, onRetry, onDismiss }: { write: ReturnType<typeof useCreateJobs>['write']; onRetry: () => void; onDismiss: () => void }) {
  if (!('error' in write)) return null;
  const error: CreateError = write.error;
  const message = write.kind === 'unconfirmed' ? '还不能确认任务是否已入队。重试会发送同一份输入和同一个防重复标记。'
    : write.kind === 'conflict' ? '此防重复标记与已有任务不匹配。本次未新建任务，请确认输入后手动提交。'
    : write.kind === 'publish-error' ? `未取得发布回执。${error.message}可重试发布同一版本。` : error.message;
  return <div className="m2-create__notice">
    <ErrorNotice code={error.code} message={message} />
    {write.kind === 'unconfirmed' && <div className="m2-create__actions">
      <button className="button button-secondary" type="button" data-testid="create-retry" onClick={onRetry}>确认提交结果</button>
      <button className="button button-secondary" type="button" onClick={onDismiss}>放弃确认</button>
      <p className="m2-create__help">刷新或离开后无法继续确认本次提交。放弃不会取消已入队的任务；再次提交可能创建新任务。</p>
    </div>}
  </div>;
}

function TimelineEvent({ event }: { event: JobEvent }) {
  const role = event.role && (Object.hasOwn(roleLabels, event.role.toLowerCase()) ? roleLabels[event.role.toLowerCase()] : event.role);
  return <li data-testid="create-event" data-seq={event.seq} data-stage={event.stage} data-outcome={event.outcome} data-role={event.role ?? ''} data-elapsed-ms={event.elapsedMs}>
    <div className="m2-create__event-title"><strong>{stageLabels[event.stage]}</strong><span>{Object.hasOwn(outcomeLabels, event.outcome) ? outcomeLabels[event.outcome] : event.outcome}</span></div>
    <p className="m2-create__help">{role && `${role} · `}{event.elapsedMs} ms</p>
    <p>{event.summary}</p>
    {(event.inputSummary || event.outputSummary) && <details>
      <summary>输入 / 输出摘要</summary>
      {event.inputSummary && <><span>输入</span><pre data-testid="create-event-input">{event.inputSummary}</pre></>}
      {event.outputSummary && <><span>输出</span><pre data-testid="create-event-output">{event.outputSummary}</pre></>}
    </details>}
  </li>;
}
