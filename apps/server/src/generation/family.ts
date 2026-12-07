import type { GamePreferences } from '@starport/contracts';
import { proposeGenre } from '../../../../packages/runtime/src/stage/intent.ts';
import { isDefense, isMystery, validatePlayableStageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlayableStageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { buildDefense, certifyDefense, defenseGoalText, planDefense } from './defense.ts';
import type { DefensePlan } from './defense.ts';
import type { WorkerEvent } from './repository.ts';
import { buildMystery, certifyMystery, mysteryGoalText, planMystery } from './mystery.ts';
import type { MysteryPlan } from './mystery.ts';
import { GenerationError } from './model.ts';
import { adventureGoalText, buildStage, certifyAdventure, planStage } from './stage.ts';
import type { StagePlan } from './stage.ts';

export type FamilyPlan = { genre:'adventure'; plan:StagePlan } | { genre:'defense'; plan:DefensePlan } | { genre:'mystery'; plan:MysteryPlan };

export function planFamily(prompt:string,prefs:GamePreferences,imageRef:boolean):FamilyPlan {
  const decision=proposeGenre(prompt,prefs);
  if(decision.error==='conflict')throw new GenerationError('PREFERENCE_CONFLICT');
  if(decision.error)throw new GenerationError('UNSUPPORTED_STAGE');
  if(decision.genre==='mystery')return {genre:'mystery',plan:planMystery(prompt,prefs,imageRef)};
  if(decision.genre==='defense')return {genre:'defense',plan:planDefense(prompt,prefs,imageRef)};
  if(decision.genre==='adventure')return {genre:'adventure',plan:planStage(prompt,prefs,imageRef)};
  throw new GenerationError('UNSUPPORTED_STAGE');
}

export function summarizeFamilyPlan(p:FamilyPlan):NonNullable<WorkerEvent['output']> {
  const common={genre:p.genre,source:p.plan.source,biome:p.plan.biome,style:p.plan.style,difficulty:p.plan.difficulty};
  return p.genre==='defense' ? {...common,upperShield:p.plan.protection[0],lowerShield:p.plan.protection[1],budget:p.plan.budget,waves:p.plan.sectorWaves.reduce((a,b)=>a+b,0)}
    : p.genre==='mystery' ? {...common,clockDelta:p.plan.room.clockDelta,clueSources:3} : {...common,goal:p.plan.goal,nextGoal:p.plan.nextGoal,deadline:p.plan.deadline,combat:p.plan.combat};
}

export function buildFamily(p:FamilyPlan):PlayableStageSpec {
  return p.genre==='defense'?buildDefense(p.plan):p.genre==='mystery'?buildMystery(p.plan):buildStage(p.plan);
}

export function summarizeFamilyDraft(spec:PlayableStageSpec):NonNullable<WorkerEvent['output']> {
  const meta={rooms:spec.rooms.length,imageRef:Boolean(spec.player.imageRef)};
  return isDefense(spec) ? {...meta,waves:spec.rooms.reduce((n,r)=>n+r.waves.length,0),upperShield:spec.rooms[0]!.protect[0],lowerShield:spec.rooms[0]!.protect[1]}
    : isMystery(spec) ? {...meta,stations:3,clueSources:3} : {...meta,goals:spec.rooms.map(room=>room.goal)};
}

export function certifyFamily(candidate:unknown) {
  let spec:PlayableStageSpec;
  try {spec=validatePlayableStageSpec(candidate);} catch {throw new GenerationError('INVALID_GAME_SPEC');}
  return {spec,proof:isDefense(spec)?certifyDefense(spec):isMystery(spec)?certifyMystery(spec):certifyAdventure(spec)};
}

export function describeFamily(spec:PlayableStageSpec) {
  return isDefense(spec) ? {summary:defenseGoalText(spec.rooms[0]!),tags:['布塔守线','可试玩首章','本地演示']}
    : isMystery(spec) ? {summary:mysteryGoalText(spec.rooms[0]!),tags:['物证调查','可试玩首章','本地演示']}
      : {summary:adventureGoalText(spec.rooms[0]!),tags:['探索 RPG','可试玩首章','本地演示']};
}
