import { runtimeLimits } from '../../../../packages/runtime/src/index.ts';
import type { EntitySpec, TouchRule } from '../../../../packages/runtime/src/index.ts';
import { composeSpec, GenerationError } from './model.ts';
import type { GamePlan, ModelPort, PlanInput } from './model.ts';

const numeral = '[0-9零〇一二两三四五六七八九十]+';
const durationPattern = new RegExp(`(${numeral})秒`, 'gu');
const collectPattern = new RegExp(`(?:收集|拾取|捡到|捡起|拿到|取得|集齐|拿|取)(${numeral})(?:颗|个|枚)?星(?:星)?`, 'gu');
const damagePattern = new RegExp(`(?:扣除?|损失|掉|减少)(${numeral})(?:点|格|条)?(?:生命|血量|血|hp)`, 'iu');
const hpPattern = new RegExp(`(?:初始(?:拥有|有)?|共有|拥有)(${numeral})(?:点|格|条)?(?:生命|血量|血|hp)`, 'iu');
const digits = '零一二三四五六七八九';

function count(raw: string): number {
  if (/^[0-9]+$/u.test(raw)) return Number(raw);
  const text = raw.replaceAll('两', '二').replaceAll('〇', '零');
  if (text.length === 1 && text !== '十') return digits.indexOf(text);
  const parts = text.split('十');
  if (parts.length !== 2 || parts.some(part => part.length > 1 || (part && digits.indexOf(part) < 1))) return NaN;
  const [tens, ones] = parts;
  return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
}

function unsupported(): never { throw new GenerationError('UNSUPPORTED_PROMPT'); }
function bounded(value: number, min: number, max: number): number {
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : unsupported();
}

export function parseDemoPrompt(input: PlanInput): GamePlan {
  // A finite parser, not a general natural-language game generator. Keep titles
  // out of intent detection; no special cases keyed by the seed or full prompt.
  const text = input.prompt.normalize('NFKC').trim();
  if ([...text].length > 1200) unsupported();
  const titleMatch = text.match(/^[「『“"]([\p{L}\p{N}\p{Zs}·_-]{1,40})[」』”"]\s*[:：]?/u);
  const content = text.slice(titleMatch?.[0].length ?? 0).replace(/\s/gu, '');
  if (/\b3d\b|三维|联机|双人|多人|射击|发射|跳跃|平台跳|赛车|谜题|开放世界|关卡切换/iu.test(content)) unsupported();
  // Recognize the explicit negative in “不需要收集，…”, never as a collect goal.
  const mechanics = content.replace(/(?:不需要|无需|不必|不用|不要)(?:再)?(?:收集|拾取|集齐)(?:[^，,。；;]{0,30})?/gu, '');
  const times = [...mechanics.matchAll(durationPattern)].map(match => count(match[1]!));
  if (!times.length || new Set(times).size !== 1 || /[.．-][0-9]+秒/u.test(mechanics)) unsupported();
  const durationSec = bounded(times[0]!, runtimeLimits.minDurationSec, runtimeLimits.maxDurationSec);
  const targets = [...mechanics.matchAll(collectPattern)].map(match => count(match[1]!));
  if (new Set(targets).size > 1) unsupported();
  const survive = /坚持|生存|存活|撑住|撑过|活到|活过/u.test(mechanics);
  const dodge = /躲避|躲开|躲过|避开|闪避/u.test(mechanics);
  if ((!targets.length && !survive && !dodge) || (targets.length && survive)) unsupported();
  if (!targets.length && /收集|拾取|集齐/u.test(mechanics)) unsupported();
  const goal: GamePlan['goal'] = targets.length ? {
    when: 'scoreAtLeast', durationSec, value: bounded(targets[0]!, 1, Math.floor(durationSec * 1000 / runtimeLimits.minSpawnMs)),
  } : { when: 'surviveUntilEnd', durationSec };
  const damage = mechanics.match(damagePattern);
  const health = mechanics.match(hpPattern);
  const hp = health ? bounded(count(health[1]!), 1, runtimeLimits.maxHp) : 3;
  const hurt = damage ? bounded(count(damage[1]!), 1, runtimeLimits.maxEffect) : 1;
  const hasHazard = goal.when === 'surviveUntilEnd' || dodge || /碎片|陨石|障碍|损失生命|扣血|掉血/u.test(mechanics) || !!damage;
  const motion = /漂移|横移/u.test(mechanics) ? 'drift' : 'fall';
  const entities: EntitySpec[] = [];
  const ruleIntents: TouchRule[] = [];
  if (goal.when === 'scoreAtLeast') {
    const everyMs = Math.max(runtimeLimits.minSpawnMs, Math.min(1100, Math.floor(durationSec * 1000 / (goal.value * 3))));
    entities.push({ id: 'star', kind: 'pickup', motion, everyMs });
    ruleIntents.push({ entity: 'star', op: 'score', amount: 1, consume: true });
  }
  if (hasHazard) {
    entities.push({ id: 'debris', kind: 'hazard', motion, everyMs: goal.when === 'surviveUntilEnd' ? 850 : 1200 });
    ruleIntents.push({ entity: 'debris', op: 'damage', amount: hurt, consume: true });
  }
  const objective = goal.when === 'scoreAtLeast' ? `${durationSec} 秒内收集 ${goal.value} 颗星` : `避开碎片，坚持 ${durationSec} 秒`;
  return { title: titleMatch?.[1]?.trim() || (goal.when === 'scoreAtLeast' ? '星轨采集' : '碎片航线'), goal,
    controls: { move: 'arrows', speed: 5, hp }, entities, ruleIntents,
    instructions: `用方向键移动，${objective}。${hasHazard ? `碰到碎片扣 ${hurt} 点生命。` : ''}`,
    assetSlots: [...input.assetSlots] };
}

export const demoModel: ModelPort = {
  async plan(input, signal) { signal.throwIfAborted(); return parseDemoPrompt(input); },
  async build(plan, _feedback, signal) { signal.throwIfAborted(); return composeSpec(plan); },
};
