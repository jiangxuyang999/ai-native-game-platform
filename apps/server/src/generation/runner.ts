import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { artifactBudget } from '@starport/contracts';
import type { Pool } from 'pg';
import { GameSpecError } from '../../../../packages/runtime/src/index.ts';
import type { GameSpec } from '../../../../packages/runtime/src/index.ts';
import type { stageArtifact } from '../game-artifact.ts';
import { renderGenerationCover } from './cover.ts';
import { adventureGoalText, buildStage, planStage } from './stage.ts';
import { proposeGenre } from '../../../../packages/runtime/src/stage/intent.ts';
import { validateAdventureSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { demoModel } from './demo.ts';
import { GenerationError, validateBuild, validatePlan } from './model.ts';
import type { AssetSlot, GamePlan, ModelFeedback, ModelPort } from './model.ts';
import { beginModelStep, claimNextJob, completeJob, defaultLeaseMs, failJob, recordStage, renewLease } from './repository.ts';
import type { ClaimedJob, WorkerEvent } from './repository.ts';

export interface WorkerDeps {
  pool: Pool;
  demo?: ModelPort;
  live?: ModelPort;
  readPlayerAsset(ownerId: string, assetId: string): Promise<Uint8Array>;
  stageArtifact: typeof stageArtifact;
  signal?: AbortSignal;
  leaseMs?: number;
  renewEveryMs?: number;
  onQueueReady?(): void;
  report?(event: string, fields: Record<string, unknown>): void;
}

const elapsed = (start: number) => Math.max(0, Math.round(performance.now() - start));
class LostLease extends Error {}

function goalSummary(spec: GamePlan['goal']) {
  return { win: spec.when, durationSec: spec.durationSec, ...(spec.when === 'scoreAtLeast' ? { target: spec.value } : {}) };
}

// Only bounded, structural facts about untrusted model output reach public events.
function candidateSummary(raw: unknown): NonNullable<WorkerEvent['output']> {
  try {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { objectReceived: false };
    const own = (obj: object, key: string): unknown => Object.getOwnPropertyDescriptor(obj, key)?.value as unknown;
    const win = own(raw, 'win');
    const predicate = win && typeof win === 'object' ? own(win, 'when') : undefined;
    const entities = own(raw, 'entities');
    const rules = own(raw, 'onTouch');
    return { objectReceived: true, ...(predicate === 'scoreAtLeast' || predicate === 'surviveUntilEnd' ? { win: predicate } : {}),
      ...(Array.isArray(entities) ? { entities: Math.min(entities.length, 65) } : {}),
      ...(Array.isArray(rules) ? { rules: Math.min(rules.length, 65) } : {}) };
  } catch { return { objectReceived: false }; }
}

async function processClaim(deps: WorkerDeps, job: ClaimedJob, signal: AbortSignal): Promise<void> {
  const { pool } = deps;
  const model = job.mode === 'demo' ? (deps.demo ?? demoModel) : deps.live;
  async function record(event: WorkerEvent): Promise<void> {
    signal.throwIfAborted();
    if (!await recordStage(pool, job, event)) throw new LostLease();
  }
  async function modelStep<T>(event: WorkerEvent, call: () => Promise<T>, summarize: (result: T) => NonNullable<WorkerEvent['output']>): Promise<T> {
    signal.throwIfAborted();
    const reservation = await beginModelStep(pool, job, event);
    if (reservation === 'stale') throw new LostLease();
    if (reservation === 'budget') throw new GenerationError('CALL_BUDGET_EXHAUSTED');
    if (reservation === 'repair') throw new GenerationError('INVALID_GAME_SPEC');
    signal.throwIfAborted();
    const start = performance.now();
    let result: T;
    try { result = await call(); }
    catch (error) {
      signal.throwIfAborted();
      const reason = error instanceof GenerationError ? error
        : new GenerationError(job.mode === 'live' ? 'MODEL_RESPONSE_UNKNOWN' : 'GENERATION_FAILED');
      await record({ stage: event.stage, role: event.role, outcome: 'error', summary: reason.message,
        output: { code: reason.code }, elapsedMs: elapsed(start) });
      throw reason;
    }
    await record({ stage: event.stage, role: event.role, outcome: 'ok',
      summary: event.stage === 'plan' ? '玩法策划已通过结构校验。' : '已收到规则候选，等待本地校验。',
      output: summarize(result), elapsedMs: elapsed(start) });
    return result;
  }
  async function validate(raw: unknown, plan: GamePlan): Promise<{ spec: GameSpec } | { feedback: ModelFeedback }> {
    await record({ stage: 'validate', role: 'worker', outcome: 'started', summary: '校验规则、胜利条件与素材引用。' });
    const start = performance.now();
    let spec: GameSpec;
    try { spec = validateBuild(raw, plan); }
    catch (error) {
      // Only errors from our own validator qualify, never a thrown provider or storage error.
      if (!(error instanceof GameSpecError)) throw error;
      const feedback: ModelFeedback = { code: 'INVALID_GAME_SPEC', field: error.field };
      await record({ stage: 'validate', role: 'worker', outcome: 'error', summary: '规则候选未通过校验。',
        output: { ...feedback }, elapsedMs: elapsed(start) });
      return { feedback };
    }
    await record({ stage: 'validate', role: 'worker', outcome: 'ok', summary: '规则与玩家素材引用已校验。',
      output: { ...goalSummary({ ...spec.win, durationSec: spec.durationSec }), entities: spec.entities.length,
        rules: spec.onTouch.length, hasPlayerImage: Boolean(spec.player.imageRef) }, elapsedMs: elapsed(start) });
    return { spec };
  }

  try {
    signal.throwIfAborted();
    if (job.mode === 'live' && job.system_owner) throw new GenerationError('LIVE_SYSTEM_FORBIDDEN');
    if (!model) throw new GenerationError('LIVE_NOT_CONFIGURED');
    const assetId = job.input_asset_ids[0];
    let player: Uint8Array | undefined;
    if (assetId) {
      // Verify ownership and integrity before spending any model budget. The model
      // sees only the logical slot, never the bytes, owner, IDs, URLs, or object key.
      try { player = await deps.readPlayerAsset(job.owner_id, assetId); }
      catch { throw new GenerationError('PLAYER_ASSET_UNAVAILABLE'); }
      if (!(player instanceof Uint8Array) || !player.byteLength || player.byteLength > artifactBudget.totalBytes) {
        throw new GenerationError('PLAYER_ASSET_UNAVAILABLE');
      }
    }
    const assetSlots: readonly AssetSlot[] = player ? ['player'] : [];
    const prefs = job.preferences ?? {};
    const proposed = proposeGenre(job.prompt, prefs);
    // Existing live and injected-provider contracts remain arcade-only. No live fallback for stage requests.
    if (job.mode === 'live' && (proposed.error || proposed.genre !== 'arcade' && proposed.source !== 'default')) {
      throw new GenerationError('STAGE_LIVE_UNVERIFIED');
    }
    if (job.mode === 'demo' && !deps.demo && (proposed.genre !== 'arcade' || proposed.error)) {
      const plan = await modelStep({ stage:'plan', role:'planner', outcome:'started', summary:'识别主玩法、题材和不能改变的规则。',
        input:{ mode:'demo', promptChars:[...job.prompt].length, assetSlots, ...(prefs.genre ? { selected:prefs.genre } : {}) } },
      async () => planStage(job.prompt,prefs,Boolean(player)), p => ({ genre:'adventure', source:p.source, biome:p.biome, goal:p.goal,
        style:p.style, difficulty:p.difficulty, deadline:p.deadline, combat:p.combat }));
      const candidate = await modelStep({ stage:'build',role:'builder',outcome:'started',summary:'组合地图、路径、遭遇与结算。',input:{ genre:'adventure',goal:plan.goal } },
        async () => buildStage(plan), value => ({ rooms:value.rooms.length, goals:value.rooms.map(room=>room.goal), imageRef:Boolean(player) }));
      await record({ stage:'validate',role:'worker',outcome:'started',summary:'核对边界、路线可达性与素材槽。' });
      const check = performance.now();
      let spec;
      try { spec=validateAdventureSpec(candidate); } catch { throw new GenerationError('INVALID_GAME_SPEC'); }
      await record({ stage:'validate',role:'worker',outcome:'ok',summary:'地点可达，规则与资源引用已通过。',
        output:{ rooms:spec.rooms.length, assets:assetSlots },elapsedMs:elapsed(check) });
      const gameId=randomUUID(),versionId=randomUUID();
      await record({ stage:'store',role:'worker',outcome:'started',summary:'写入私有版本产物并核对摘要。' });
      const start = performance.now();
      const staged = await deps.stageArtifact({ gameId,versionId,spec,cover:renderGenerationCover(spec),player })
        .catch(() => { throw new GenerationError('ARTIFACT_STORE_FAILED'); });
      signal.throwIfAborted();
      if (!await completeJob(pool,job,{ gameId,versionId,index:staged.index,title:spec.title,summary:adventureGoalText(spec.rooms[0]!),
        tags:['探索 RPG','可试玩首章','本地演示'],instructions:spec.instructions },elapsed(start))) throw new LostLease();
      deps.report?.('job_succeeded',{ jobId:job.id, mode:job.mode, gameId,versionId });
      return;
    }
    const plan = await modelStep({ stage: 'plan', role: 'planner', outcome: 'started', summary: '开始解析创意与可用素材。',
      input: { mode: job.mode, promptChars: [...job.prompt].length, assetSlots, attempt: job.attempts } },
    async () => validatePlan(await model.plan({ prompt: job.prompt, assetSlots }, signal), assetSlots),
    value => ({ ...goalSummary(value.goal), entities: value.entities.length, rules: value.ruleIntents.length,
      assetSlots: value.assetSlots }));

    const candidate = await modelStep({ stage: 'build', role: 'builder', outcome: 'started', summary: '从玩法计划组合游戏规则。',
      input: goalSummary(plan.goal) }, () => model.build(plan, undefined, signal), candidateSummary);
    let result = await validate(candidate, plan);
    if ('feedback' in result) {
      const { feedback } = result;
      const repaired = await modelStep({ stage: 'repair', role: 'builder', outcome: 'started', summary: '根据校验反馈仅修复一次。',
        input: { ...feedback } }, () => model.build(plan, feedback, signal), candidateSummary);
      result = await validate(repaired, plan);
      if ('feedback' in result) throw new GenerationError('INVALID_GAME_SPEC');
    }
    const { spec } = result;
    const gameId = randomUUID(), versionId = randomUUID();
    await record({ stage: 'store', role: 'worker', outcome: 'started', summary: '写入私有版本产物并核对摘要。' });
    const start = performance.now();
    const staged = await deps.stageArtifact({ gameId, versionId, spec, cover: renderGenerationCover(spec), player })
      .catch(() => { throw new GenerationError('ARTIFACT_STORE_FAILED'); });
    signal.throwIfAborted();
    const { win } = spec;
    const collect = win.when === 'scoreAtLeast';
    const summary = collect ? `${spec.durationSec} 秒内收集 ${win.value} 颗星。` : `避开障碍，坚持 ${spec.durationSec} 秒。`;
    if (!await completeJob(pool, job, { gameId, versionId, index: staged.index, title: spec.title,
      summary, tags: ['星港', collect ? '收集' : '生存'], instructions: spec.instructions }, elapsed(start))) throw new LostLease();
    deps.report?.('job_succeeded', { jobId: job.id, mode: job.mode, gameId, versionId });
  } catch (error) {
    if (signal.aborted || error instanceof LostLease) return;
    const code = error instanceof GenerationError ? error.code : 'GENERATION_FAILED';
    if (await failJob(pool, job, code)) deps.report?.('job_failed', { jobId: job.id, mode: job.mode, code });
  }
}

/** Claims and executes at most one job (or finalizes one expired claim). */
export async function runNextJob(deps: WorkerDeps): Promise<boolean> {
  const leaseMs = deps.leaseMs ?? defaultLeaseMs;
  const interval = deps.renewEveryMs ?? Math.min(10_000, Math.floor(leaseMs / 3));
  if (!Number.isSafeInteger(leaseMs) || leaseMs > 600_000 || !Number.isSafeInteger(interval) || interval < 1 || interval >= leaseMs) {
    throw new RangeError('Invalid worker lease timing');
  }
  const selected = await claimNextJob(deps.pool, leaseMs, deps.signal);
  deps.onQueueReady?.();
  if (selected.kind === 'idle') return false;
  if (selected.kind === 'expired') return true;
  const { job } = selected;
  const lost = new AbortController();
  const stopRenewal = new AbortController();
  const signal = deps.signal ? AbortSignal.any([deps.signal, lost.signal]) : lost.signal;
  const renewSignal = AbortSignal.any([signal, stopRenewal.signal]);
  const renewal = (async () => {
    try {
      while (!renewSignal.aborted) {
        await sleep(interval, undefined, { signal: renewSignal });
        if (!await renewLease(deps.pool, job, leaseMs)) throw new LostLease();
      }
    } catch {
      if (!renewSignal.aborted) {
        lost.abort();
        deps.report?.('job_lease_lost', { jobId: job.id, mode: job.mode });
      }
    }
  })();
  try {
    deps.report?.('job_claimed', { jobId: job.id, mode: job.mode, attempt: job.attempts });
    await processClaim(deps, job, signal);
  } finally {
    stopRenewal.abort();
    await renewal;
  }
  return true;
}
