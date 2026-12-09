import { designDirection } from '../art-director.ts';
import type { GamePreferences } from '@starport/contracts';
import { rogueSchema, rogueWaveRange, rogueWeapons } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { RogueField, RoguePressure, RogueSpec, RogueWave, Weapon } from '../../../../../packages/runtime/src/rogue/spec.ts';
import { proposeGenre, splitIdea } from '../../../../../packages/runtime/src/stage/intent.ts';
import { GenerationError } from '../model.ts';
import { seedOf } from '../stage.ts';

type Source = 'prompt' | 'default';
export type RoguePlan = { title: string; seed: number; count: number; start: Weapon; field: RogueField; pressure: RoguePressure; repairs: boolean;
  style: RogueSpec['style']; difficulty: RogueSpec['difficulty']; imageRef: boolean;
  origin: { count: Source; start: Source; repairs: Source; field: Source; pressure: Source } };
export const rogueWeaponName: Record<Weapon, string> = { repeater: '薄荷连射', sweep: '碎铁横扫', arc: '折跃链弧', mortar: '琥珀爆破' };
const startTerms: Record<Weapon, RegExp> = { repeater: /连射|连发|脉冲|连弩/u, sweep: /横扫|近战|砍刀|铁铲/u,
  arc: /链弧|闪电链|电弧/u, mortar: /爆破|迫击|爆炸|榴弹/u };
const fieldTerms = { yard: /废料场|废料回收站|回收站|废车场|回收厂/u, glass: /温室|植物园|菌圃/u, lunar: /陨石|月面|月球|月背|环形坑/u };
const pressureTerms = { mixed: /均衡敌群|混合来袭/u, rush: /突进(?:潮|为主)|近战围攻/u, crossfire: /远程弹雨|远程为主/u };
const first = <T extends string>(sets: Record<T, RegExp>, text: string): T[] => (Object.keys(sets) as T[]).filter(v => sets[v].test(text));
const picked = <T,>(many: readonly T[]) => {
  const unique = [...new Set(many)];
  if (unique.length > 1) throw new GenerationError('ROGUE_CONFLICT');
  return unique[0];
};
const origin = (v: unknown): Source => v === undefined ? 'default' : 'prompt';
const nums: Record<string, number> = { 一:1, 二:2, 两:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9 };
function countNumber(value: string) {
  if (value.includes('十')) { const [a, b] = value.split('十'); return (a ? (nums[a] ?? NaN) : 1) * 10 + (b ? nums[b] ?? NaN : 0); }
  return nums[value] ?? Number(value);
}

export function planRogue(prompt: string, prefs: GamePreferences, imageRef: boolean): RoguePlan {
  const decision = proposeGenre(prompt, prefs), { title, text } = splitIdea(prompt);
  if (decision.error === 'conflict') throw new GenerationError('PREFERENCE_CONFLICT');
  if (decision.error || decision.genre !== 'rogue' || decision.length !== 'campaign') throw new GenerationError('UNSUPPORTED_STAGE');
  if (/手动瞄准|关闭自动(?:攻击|射击)|(?:只用|只能用|仅用|全程只靠)[^，、,。；;]{0,9}(?:近战|远程|横扫|链弧|连射|爆破)|(?:无|去掉|不要|禁用)(?:商店|首领|boss|掉落)/iu.test(text)) {
    throw new GenerationError('ROGUE_SCOPE');
  }
  const starts = [...text.matchAll(/(?:开局|初始|起手|起始)(?:武器)?\s*(?:用|为|带|是|拿|[:：])?\s*([^，、,。；;\n]{1,24})/gu)];
  const starting = starts.flatMap(m => {
    const ids = rogueWeapons.filter(w => startTerms[w].test(m[1]!));
    if (!ids.length) throw new GenerationError('ROGUE_SCOPE');
    return ids;
  });
  const start = picked(starting);
  const noRepair = /(?:不(?:许|准|能|要|可)|禁止|禁用|关闭|无)(?:任何)?(?:维修|治疗|回血|补血)/u.test(text);
  const yesRepair = /(?:允许|可以|开启)(?:商店)?(?:维修|治疗|回血|补血)/u.test(text);
  if (noRepair && yesRepair) throw new GenerationError('ROGUE_CONFLICT');
  const repair = noRepair ? false : yesRepair ? true : undefined;
  const count = picked([...text.matchAll(/([0-9]+|[一二两三四五六七八九十]+)\s*(?:个)?波/gu)].map(m => countNumber(m[1]!)));
  if (count !== undefined && (!Number.isSafeInteger(count) || count < rogueWaveRange.min || count > rogueWaveRange.max)) throw new GenerationError('ROGUE_SCOPE');
  const field = picked(first(fieldTerms, text));
  const pressure = picked(first(pressureTerms, text));
  const scene = field === 'glass' ? '封存温室' : field === 'lunar' ? '月背打捞场' : '余烬回收班';
  return { title: (title?.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '').slice(0, 60).replace(/\p{Cs}$/u, '').trim() || scene),
    // Changing only a loadout or a rule does not also change the random sequence.
    seed: seedOf(`rogue:${field ?? 'yard'}`), count: count ?? rogueWaveRange.default,
    start: start ?? 'repeater', repairs: repair ?? true, field: field ?? 'yard', pressure: pressure ?? 'mixed',
    style: prefs.style ?? (field === 'glass' ? 'moss' : field === 'lunar' ? 'aurora' : 'indigo'),
    difficulty: prefs.difficulty ?? 'normal', imageRef,
    origin: { start: origin(start), count: origin(count), repairs: origin(repair), field: origin(field), pressure: origin(pressure) } };
}

const beats: Omit<RogueWave, 'boss'>[] = [
  { name:'无人领料', seconds:17, pulse:49, mix:[10,0,0,0], stipend:9 },
  { name:'跑签', seconds:18, pulse:47, mix:[8,3,0,0], stipend:9 },
  { name:'隔栏试探', seconds:18, pulse:43, mix:[7,3,2,0], stipend:10 },
  { name:'错时交接', seconds:19, pulse:41, mix:[6,6,2,0], stipend:10 },
  { name:'堵住回料口', seconds:19, pulse:41, mix:[4,2,2,3], stipend:11 },
  { name:'喷阀交火', seconds:20, pulse:39, mix:[4,3,7,1], stipend:11 },
  { name:'急件全开', seconds:20, pulse:36, mix:[3,8,2,2], stipend:12 },
  { name:'冷却井逆流', seconds:21, pulse:35, mix:[2,4,6,4], stipend:12 },
  { name:'铁皮围挡', seconds:21, pulse:34, mix:[3,3,3,6], stipend:12 },
  { name:'黑线抢修', seconds:21, pulse:31, mix:[2,6,6,3], stipend:13 },
  { name:'最后一张夜签', seconds:22, pulse:30, mix:[1,5,6,5], stipend:14 },
];
export function buildRogue(plan: RoguePlan): RogueSpec {
  const n = plan.count - 1;
  const waves = Array.from({ length: n }, (_, i): RogueWave => {
    const beat = beats[Math.round(i / (n - 1) * (beats.length - 1))]!;
    const mix = [...beat.mix] as RogueWave['mix'];
    if (i > 0 && plan.pressure === 'rush') mix[1] = Math.min(10, mix[1] + 3);
    if (i > 0 && plan.pressure === 'crossfire') mix[2] = Math.min(10, mix[2] + 3);
    const name = n <= beats.length ? beat.name : `${String(i + 1).padStart(2, '0')} · ${beat.name}`;
    return { ...beat, mix, name, boss: false };
  });
  waves.push({ name: '回收监察机', seconds: 37, pulse: 37, mix:[2,5,4,4], stipend: 0, boss: true });
  return { schema: rogueSchema, title: plan.title, instructions: '用 WASD 或方向键走位，空格闪避；武器自动索敌。拾废料，波间在工位换装备。最后一波要在交班前击破监察机。',
    seed: plan.seed, start: plan.start, repairs: plan.repairs, field: plan.field, pressure: plan.pressure, style: plan.style, difficulty: plan.difficulty,
    player: plan.imageRef ? { imageRef: 'player' } : {}, waves };
}

export function summarizeRoguePlan(plan: RoguePlan) {
  const from = (v: Source) => v === 'prompt' ? '你指定' : '系统补全';
  return { ...designDirection('rogue'),family:'rogue', length:'campaign', provider:'bounded-demo', waves:plan.count, startWeapon:plan.start, repairs:plan.repairs, field:plan.field, pressure:plan.pressure,
    difficulty:plan.difficulty, style:plan.style, hasPlayerImage:plan.imageRef,
    beats: ['进入回收场', '走位拾荒', '波间工位', '第三波选核心', '终波首领与交班'],
    endCondition: '活到终波并击破回收监察机', artMode:'trusted-library',
    artKit: ['回收场图集：夜班回收员四帧、四类来敌、监察机与废料', plan.field==='lunar'?'月背底图与程序危险提示':'程序地面与危险提示'], constraints: [
      `${rogueWeaponName[plan.start]}开局 · ${from(plan.origin.start)}`, `${plan.count} 波 · ${from(plan.origin.count)}`,
      `${plan.repairs ? '可维修' : '禁止维修'} · ${from(plan.origin.repairs)}`,
      `${{mixed:'混合敌群',rush:'突进潮',crossfire:'远程弹雨'}[plan.pressure]} · ${from(plan.origin.pressure)}`,
      `${{yard:'废料场',glass:'温室',lunar:'月背工地'}[plan.field]} · ${from(plan.origin.field)}`,
    ] };
}
