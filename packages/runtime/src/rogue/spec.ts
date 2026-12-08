import { difficulties, styles } from '@starport/contracts';
import type { GameDifficulty, GameStyle } from '@starport/contracts';
import { GameSpecError } from '../spec.ts';

export const rogueSchema = 'starport.rogue/1' as const;
export const rogueWeapons = ['repeater', 'sweep', 'arc', 'mortar'] as const;
export const rogueFields = ['yard', 'glass', 'lunar'] as const;
export const roguePressures = ['mixed', 'rush', 'crossfire'] as const;
export const rogueWaveRange = { min: 8, max: 16, default: 12 } as const;
export const rogueArena = { w: 960, h: 560, inset: 24, radius: 13 } as const;
export const rogueTickMs = 25;
export type Weapon = typeof rogueWeapons[number];
export type RogueField = typeof rogueFields[number];
export type RoguePressure = typeof roguePressures[number];
export type RogueWave = { name: string; seconds: number; pulse: number; mix: [number, number, number, number]; stipend: number; boss: boolean };
export type RogueSpec = {
  schema: typeof rogueSchema; title: string; instructions: string; seed: number;
  style: GameStyle; difficulty: GameDifficulty; field: RogueField; pressure: RoguePressure;
  player: { imageRef?: 'player' }; start: Weapon; repairs: boolean; waves: RogueWave[];
};
export const isRogue = (spec: { schema: string }): spec is RogueSpec => spec.schema === rogueSchema;

function fail(field: string): never { throw new GameSpecError(`rogue.${field}`); }
function object(raw: unknown, req: readonly string[], opt: readonly string[] = []) {
  if (!raw || typeof raw !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) fail('object');
  const descriptors = Object.getOwnPropertyDescriptors(raw), data: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(descriptors)) {
    if (typeof key !== 'string' || ![...req, ...opt].includes(key) || descriptors[key]?.enumerable !== true || !Object.hasOwn(descriptors[key]!, 'value')) fail('field');
    data[key] = descriptors[key]!.value;
  }
  if (!req.every(key => Object.hasOwn(data, key))) fail('missing');
  return data;
}
function list(raw: unknown, min: number, max = min) {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) fail('list');
  const descriptors = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(descriptors).length !== raw.length + 1) fail('list');
  return Array.from({ length: raw.length }, (_, index) => {
    const d = descriptors[index];
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail('list');
    return d.value as unknown;
  });
}
function whole(x: unknown, min: number, max: number, field: string): number {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < min || x > max) fail(field);
  return x;
}
function pick<T extends string>(x: unknown, allowed: readonly T[], field: string): T {
  return allowed.find(key => key === x) ?? fail(field);
}
function label(x: unknown, max: number, field: string) {
  if (typeof x !== 'string' || !x.trim() || x.length > max || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(x)) fail(field);
  return x.trim();
}
export function validateRogueSpec(raw: unknown): RogueSpec {
  const data = object(raw, ['schema','title','instructions','seed','style','difficulty','field','pressure','player','start','repairs','waves']);
  if (data.schema !== rogueSchema || typeof data.repairs !== 'boolean') fail('header');
  const player = object(data.player, [], ['imageRef']);
  if (Object.hasOwn(player, 'imageRef') && player.imageRef !== 'player') fail('player');
  const waves = list(data.waves, rogueWaveRange.min, rogueWaveRange.max).map((rawWave): RogueWave => {
    const w = object(rawWave, ['name','seconds','pulse','mix','stipend','boss']);
    const mix = list(w.mix, 4).map(x => whole(x, 0, 10, 'mix')) as RogueWave['mix'];
    if (mix.reduce((a, b) => a + b, 0) < 2 || typeof w.boss !== 'boolean') fail('wave');
    return { name: label(w.name, 30, 'wave.name'), seconds: whole(w.seconds, 14, 48, 'seconds'),
      pulse: whole(w.pulse, 12, 72, 'pulse'), mix, stipend: whole(w.stipend, 0, 22, 'stipend'), boss: w.boss };
  });
  if (waves.some((w, i) => w.boss !== (i === waves.length - 1)) || new Set(waves.map(w => w.name)).size !== waves.length) fail('wave.progression');
  return { schema: rogueSchema, title: label(data.title, 64, 'title'), instructions: label(data.instructions, 300, 'instructions'),
    seed: whole(data.seed, 0, 0xffffffff, 'seed'), style: pick(data.style, styles, 'style'), difficulty: pick(data.difficulty, difficulties, 'difficulty'),
    field: pick(data.field, rogueFields, 'field'), pressure: pick(data.pressure, roguePressures, 'pressure'), player: player.imageRef === 'player' ? { imageRef: 'player' } : {},
    start: pick(data.start, rogueWeapons, 'start'), repairs: data.repairs, waves };
}
