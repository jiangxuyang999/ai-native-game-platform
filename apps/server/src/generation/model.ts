import { GameSpecError, validateGameSpec } from '../../../../packages/runtime/src/index.ts';
import type { EntitySpec, GameSpec, TouchRule } from '../../../../packages/runtime/src/index.ts';

const failureMessages = {
  UNSUPPORTED_PROMPT: '演示模式支持限时收集星星或躲避障碍生存，请注明 10–90 秒及收集目标。',
  PREFERENCE_CONFLICT: '所选类型与文字中明确的玩法冲突。请调整类型或修改创意，再开始生成。',
  UNSUPPORTED_STAGE: '当前仅可制作已开放的二维玩法；暂不支持该类型、时长或玩法组合。',
  ROGUE_SCOPE: '当前肉鸽支持 8–16 波、自动武器、商店、掉落与首领。开局武器可选连射、横扫、链弧或爆破；请检查是否超出这些玩法条件。',
  ROGUE_CONFLICT: '肉鸽条件彼此冲突。请只写一个开局武器、一个波数和一种维修规则。',
  ROGUE_REVIEW: '战斗或商店构筑未通过试玩回放，未生成草稿。请放宽设置或调整起始武器。',
  CAMPAIGN_REVIEW: '部分章节未通过试跑，未生成可发布草稿。请简化玩法约束后再试。',
  CAMPAIGN_LIVE_UNVERIFIED: '完整战役目前只在演示模式开放，未调用真实模型。',
  MYSTERY_TIMES: '时间条件无法形成明确的先后。请设一个 1–9 分钟的机钟偏差，并给出能区分先后的同日时间。',
  MYSTERY_WITNESS: '这宗案子的证据链未能验证。请检查校钟、原戳和登记条件后再生成。',
  UNPROVEN_ADVENTURE: '没找到满足当前限时和任务条件的通关路线，未生成草稿。可放宽限时或简化第二段任务后重试。',
  UNPROVEN_DEFENSE: '当前预算和波次没有找到可验证的布阵。可提高预算或减少波次，再试一次。',
  STAGE_LIVE_UNVERIFIED: '新玩法目前只在本地演示模式验证；未调用真实模型。',
  INVALID_GAME_PLAN: '玩法策划超出当前规则范围，请简化创意后重试。',
  INVALID_GAME_SPEC: '游戏规则未通过校验，未生成可预览的版本。',
  PLAYER_ASSET_UNAVAILABLE: '无法读取或验证玩家角色图，请重新上传。',
  ART_KIT_UNAVAILABLE: '作品所需素材包没有通过检查，未生成草稿。',
  ARTIFACT_STORE_FAILED: '游戏产物未能完整保存，请重试。',
  LEASE_EXPIRED: '生成过程中工作进程中断；请创建新任务重试。',
  CALL_BUDGET_EXHAUSTED: '本任务的模型调用额度已用完。',
  LIVE_NOT_CONFIGURED: '真实生成未配置，未调用模型。',
  LIVE_SYSTEM_FORBIDDEN: '系统样例只允许使用演示模式。',
  MODEL_REJECTED: '模型服务未能完成此步骤。',
  MODEL_RESPONSE_UNKNOWN: '未收到可确认的模型结果；为避免重复调用，未自动重试。',
  GENERATION_FAILED: '生成未完成，请查看步骤说明后再试。',
} as const;

export type GenerationErrorCode = keyof typeof failureMessages;
export class GenerationError extends Error {
  readonly code: GenerationErrorCode;
  constructor(code: GenerationErrorCode) {
    super(failureMessages[code]);
    this.code = code;
  }
}

export type AssetSlot = 'player';
export interface PlanInput { prompt: string; assetSlots: readonly AssetSlot[] }
export type GameGoal = GameSpec['win'] & { durationSec: number };
export interface GamePlan {
  title: string;
  goal: GameGoal;
  controls: Omit<GameSpec['player'], 'imageRef'>;
  entities: EntitySpec[];
  ruleIntents: TouchRule[];
  instructions: string;
  assetSlots: readonly AssetSlot[];
}
export interface ModelFeedback { code: 'INVALID_GAME_SPEC'; field: string }
export interface ModelPort {
  plan(input: PlanInput, signal: AbortSignal): Promise<unknown>;
  build(plan: GamePlan, feedback: ModelFeedback | undefined, signal: AbortSignal): Promise<unknown>;
}

export function composeSpec(plan: GamePlan): GameSpec {
  const { goal } = plan;
  const collect = goal.when === 'scoreAtLeast';
  return {
    schema: 'arcade.game/1', title: plan.title, instructions: plan.instructions,
    durationSec: goal.durationSec,
    player: { ...plan.controls, ...(plan.assetSlots.includes('player') ? { imageRef: 'player' } : {}) },
    entities: plan.entities, onTouch: plan.ruleIntents,
    win: collect ? { when: 'scoreAtLeast', value: goal.value } : { when: 'surviveUntilEnd' },
    lose: collect ? ['hpZero', 'timeout'] : ['hpZero'],
  };
}

function exactRecord(raw: unknown, keys: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Object.getPrototypeOf(raw) !== Object.prototype) throw new Error();
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(descriptors).length !== keys.length) throw new Error();
  return Object.fromEntries(keys.map(key => {
    const d = Object.hasOwn(descriptors, key) && descriptors[key];
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) throw new Error();
    return [key, d.value];
  }));
}

export function validatePlan(raw: unknown, expectedSlots: readonly AssetSlot[]): GamePlan {
  try {
    const p = exactRecord(raw, ['title', 'goal', 'controls', 'entities', 'ruleIntents', 'instructions', 'assetSlots']);
    const goal = exactRecord(p.goal, Object.hasOwn(p.goal as object, 'value')
      ? ['when', 'durationSec', 'value'] : ['when', 'durationSec']);
    const player = exactRecord(p.controls, ['move', 'speed', 'hp']);
    const slots = p.assetSlots;
    if (!Array.isArray(slots) || slots.length !== expectedSlots.length ||
        Reflect.ownKeys(slots).length !== expectedSlots.length + 1 || expectedSlots.some((slot, i) => {
          const item = Object.getOwnPropertyDescriptor(slots, i);
          return !item || !Object.hasOwn(item, 'value') || item.value !== slot;
        })) throw new Error();
    const { durationSec, ...win } = goal;
    const spec = validateGameSpec({
      schema: 'arcade.game/1', title: p.title, instructions: p.instructions, durationSec, player,
      entities: p.entities, onTouch: p.ruleIntents, win,
      lose: win.when === 'scoreAtLeast' ? ['hpZero', 'timeout'] : ['hpZero'],
    });
    return { title: spec.title, instructions: spec.instructions, controls: spec.player, entities: spec.entities,
      ruleIntents: spec.onTouch, goal: { ...spec.win, durationSec: spec.durationSec }, assetSlots: [...expectedSlots] };
  } catch {
    throw new GenerationError('INVALID_GAME_PLAN');
  }
}

export function validateBuild(raw: unknown, plan: GamePlan): GameSpec {
  const spec = validateGameSpec(raw);
  if (spec.durationSec !== plan.goal.durationSec) throw new GameSpecError('durationSec');
  if (spec.win.when !== plan.goal.when ||
      (spec.win.when === 'scoreAtLeast' && plan.goal.when === 'scoreAtLeast' && spec.win.value !== plan.goal.value)) {
    throw new GameSpecError('win');
  }
  if (spec.player.imageRef !== (plan.assetSlots.length ? 'player' : undefined)) throw new GameSpecError('player.imageRef');
  if (!spec.lose.includes('hpZero') || (spec.win.when === 'scoreAtLeast' && !spec.lose.includes('timeout'))) {
    throw new GameSpecError('lose');
  }
  return spec;
}
