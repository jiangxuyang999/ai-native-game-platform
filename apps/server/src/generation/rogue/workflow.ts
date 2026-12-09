import { directArt } from '../art-director.ts';
import { artifactBudget } from '@starport/contracts';
import type { GamePreferences } from '@starport/contracts';
import { proofModules, proofRoutes, proveRogue } from '../../../../../packages/runtime/src/rogue/proof.ts';
import type { ProofRoute } from '../../../../../packages/runtime/src/rogue/proof.ts';
import { validateRogueSpec } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { RogueSpec } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { AssetSlot } from '../model.ts';
import { GenerationError } from '../model.ts';
import { qualityGate } from '../quality-gate.ts';
import type { QualityRuntime, Summarize } from '../quality-gate.ts';
import { buildRogue, planRogue, summarizeRoguePlan } from './production.ts';
import type { RoguePlan } from './production.ts';

type RogueIssue =
  | { code: 'schema' | 'builds' | 'idle' }
  | { code: 'intent'; wave?: number }
  | { code: 'economy'; wave: number }
  | { code: 'combat'; wave: number; route: ProofRoute; reason: 'hpZero' | 'timeout' | 'incomplete' };
const supportIntervalAdjustment = 2;
const minimumBoosts = 5;
type Review = {spec:RogueSpec;proof:ReturnType<Summarize<RogueSpec>>}|{issue:RogueIssue};
export function reviewRogue(candidate:unknown, plan:RoguePlan, signal?:AbortSignal):Review {
  let spec: RogueSpec;
  try { spec = validateRogueSpec(candidate); } catch { return {issue:{code:'schema'} satisfies RogueIssue}; }
  if(new TextEncoder().encode(JSON.stringify(spec)).length>artifactBudget.jsonBytes) return {issue:{code:'schema'} satisfies RogueIssue};
  if(spec.title!==plan.title || spec.start!==plan.start || spec.repairs!==plan.repairs || spec.seed!==plan.seed || spec.field!==plan.field ||
      spec.pressure!==plan.pressure || spec.style!==plan.style || spec.difficulty!==plan.difficulty || spec.waves.length!==plan.count || Boolean(spec.player.imageRef)!==plan.imageRef)
    return {issue:{code:'intent'} satisfies RogueIssue};
  if (plan.pressure !== 'mixed') {
    const slot = plan.pressure === 'rush' ? 1 : 2;
    // Authored pressure must add the right attack, not only rename the curve.
    const expected = buildRogue(plan);
    const drift = spec.waves.findIndex((w,i)=>w.mix[slot]!==expected.waves[i]!.mix[slot]);
    if(drift>=0)return {issue:{code:'intent',wave:drift+1} satisfies RogueIssue};
  }
  const gap=spec.waves.findIndex(w=>!w.boss&&w.stipend<9);
  if(gap>=0)return {issue:{code:'economy',wave:gap+1} satisfies RogueIssue};
  const proofs = proofRoutes.map(route => ({ ...proveRogue(spec, route, { signal }), route }));
  const failed = proofs.find(p => !p.won || !p.bossDead || p.kills < spec.waves.length * 2 || p.picked <= 0);
  if (failed) return { issue: { code: 'combat', wave: failed.failedWave ?? spec.waves.length,
    route: failed.route, reason: failed.reason ?? 'incomplete' } };
  // Buying different labels isn't a gameplay witness. Both paid, mutually
  // exclusive cores must actually change attacks through their own trigger.
  if (proofs.some(p => p.module !== proofModules[p.route] || p.boostedAttacks < minimumBoosts || p.purchases.length < 2)) {
    return { issue: { code: 'builds' } };
  }
  const idle = proveRogue(spec, 'stationary', { signal });
  if (idle.won) return { issue: { code: 'idle' } };
  return { spec, proof: {
    stationaryStopsAt: idle.failedWave ?? 0, waves: spec.waves.length, strategies: proofs.map(p => p.route), bossDefeated: true,
    routes: proofs.map(p => `${p.route} · ${p.purchases.join(' / ')} · 拾取 ${p.picked} · 存活 ${p.hp} HP`),
    triggerEvidence: proofs.map(p => `${p.module} · 强化出手 ${p.boostedAttacks} 次`),
    replaySeconds: proofs.reduce((n,p) => n + p.seconds, 0), method: 'same-engine replay (not human QA)',
  } };
}

// Intentionally not a search loop. Do not alter duration, attack types, boss
// HP or targeting, the player's locks, or any wave other than the one reviewed.
function allowedAdjustment(spec: RogueSpec, issue: RogueIssue): { wave: number; field: 'stipend' | 'pulse'; from: number; to: number } | undefined {
  if (issue.code !== 'combat' && issue.code !== 'economy') return;
  const wave = spec.waves[issue.wave - 1];
  if (!wave) return;
  if (issue.code === 'economy' && !wave.boss && wave.stipend < 9) {
    return { wave: issue.wave, field: 'stipend', from: wave.stipend, to: 9 };
  }
  if (issue.code === 'combat' && issue.reason === 'hpZero' && wave.pulse <= 72 - supportIntervalAdjustment) {
    return { wave: issue.wave, field: 'pulse', from: wave.pulse, to: wave.pulse + supportIntervalAdjustment };
  }
}
export function repairRogue(candidate: RogueSpec, issue: RogueIssue): RogueSpec | undefined {
  const adjustment = allowedAdjustment(candidate, issue);
  if (!adjustment) return;
  return { ...candidate, waves: candidate.waves.map((wave, i) => i === adjustment.wave - 1
    ? { ...wave, [adjustment.field]: adjustment.to } : wave) };
}

const summary = (spec:RogueSpec) => ({ family:'rogue', waves:spec.waves.length, finalBoss:spec.waves.at(-1)?.boss===true, provider:'bounded-demo' });
export async function produceRogue(input:{prompt:string;prefs:GamePreferences;assetSlots:readonly AssetSlot[]}, runtime:QualityRuntime,
  workers={plan:planRogue,build:buildRogue,repair:repairRogue}):Promise<RogueSpec> {
  const plan=await runtime.execute({stage:'plan', role:'planner', outcome:'started', summary:'锁定开局、威胁、长度和维修条件。',
    input:{mode:'demo',promptChars:[...input.prompt].length, assetSlots:input.assetSlots, family:'rogue'}},
    async()=>workers.plan(input.prompt,input.prefs,input.assetSlots.includes('player')),summarizeRoguePlan);
  const kit=await directArt({family:'rogue',full:true,player:plan.imageRef,style:plan.style,seed:plan.seed},runtime);
  const candidate=await runtime.execute({stage:'build',role:'builder',outcome:'started',summary:'排布敌群、资源、商店与终波监察机。',input:{...summarizeRoguePlan(plan),kitLabel:kit.summary.kitLabel!}},
    async()=>workers.build(plan),summary);
  let applied: ReturnType<typeof allowedAdjustment>;
  return qualityGate<RogueSpec,RogueIssue>(candidate,runtime,{
    review:(spec,signal)=>reviewRogue(spec,plan,signal),
    canRepair:(spec,issue)=>Boolean(allowedAdjustment(spec,issue)),
    repair: (spec, issue) => {
      // Verify the patch's exact field-level scope before re-running Review.
      const expected = repairRogue(spec, issue);
      if (!expected) return;
      const patchSignature = JSON.stringify(validateRogueSpec(expected));
      const repaired = workers.repair(validateRogueSpec(spec), issue);
      if (!repaired) return;
      let normalized: RogueSpec;
      try { normalized = validateRogueSpec(repaired); } catch { return; }
      if (JSON.stringify(normalized) !== patchSignature) return;
      applied = allowedAdjustment(spec, issue);
      return normalized;
    },
    candidateSummary:spec=>({ ...summary(spec), ...(applied ? {
      adjustedWave:applied.wave, adjustedField:applied.field, from:applied.from, to:applied.to,
    } : {}) }),
    issueSummary:issue=>({...issue}),
    messages:{start:'回放拾荒改装、闪避改装及站桩反例。',passed:'两条改装路线均触发战斗效果并击破首领；这不是人工手感验收。',
      failed:'锁定条件、构筑触发、预算或完整战斗回放未通过。',repair:'只纠正该波最低预算或略拉开援兵间隔，然后重跑验收。'},
    failure:()=>new GenerationError('ROGUE_REVIEW'),
  });
}
export const describeRogue = (spec:RogueSpec) => ({summary:`${spec.waves.length} 波 · 自动武器、拾废料、商店构筑 · 终波击破监察机`,tags:['完整战役','波次肉鸽','本地演示']});
