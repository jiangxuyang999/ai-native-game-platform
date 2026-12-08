import { campaignSchema, validateCampaignSpec } from '../campaign/spec.ts';
import type { CampaignSpec } from '../campaign/spec.ts';
import { rogueSchema, validateRogueSpec } from '../rogue/spec.ts';
import type { RogueSpec } from '../rogue/spec.ts';
import { difficulties, styles } from '@starport/contracts';
import type { GameDifficulty, GameStyle } from '@starport/contracts';
import { GameSpecError, validateGameSpec } from '../spec.ts';
import type { GameSpec } from '../spec.ts';

export const stageSchema = 'starport.stage/1' as const;
export const stageSize = { width: 960, height: 600, cols: 16, rows: 10, maxSeconds: 420 } as const;
export const biomes = ['harbor', 'village', 'snow', 'ruins', 'forest', 'desert'] as const;
export type Biome = (typeof biomes)[number];
export type Cell = { x: number; y: number };
export type Foe = Cell & { kind: 'charger' | 'caster' };
export type AdventureGoal = 'escort' | 'deliver' | 'clear' | 'restore';
export type Adventure = {
  kind: 'adventure'; name: string; terrain: string[]; start: Cell; exit: Cell; cache: Cell; guide: Cell;
  guideName: string; itemName: string; exitName: string; foes: Foe[]; goal: AdventureGoal; deadline: number;
};
export type Defense = { kind:'defense'; name:string; laneRows:[number,number]; bays:[number[],number[]]; budget:number; protect:[number,number];
  waves:{north:number;south:number;heavy:boolean}[]; cargo:string };
export type Mystery = { kind:'mystery'; name:string; clockDelta:number; stamp:number; departure:number;
  subject:string; journal:string; witness:string; batch:string; standard:string; stampLabel:string; departureLabel:string; order:0|1 };
export type Puzzle = { kind:'puzzle'; name:string; terrain:string[]; start:Cell; crates:Cell[]; sockets:Cell[]; cargo:string };
export type StageRoom = Adventure | Defense | Mystery | Puzzle;
export type StageSpec = {
  schema: typeof stageSchema; title: string; instructions: string; seed: number; biome: Biome;
  style: GameStyle; difficulty: GameDifficulty; player: { imageRef?: 'player' }; rooms: StageRoom[];
};
export type AdventureSpec = Omit<StageSpec,'rooms'> & { rooms:Adventure[] };
export type DefenseSpec = Omit<StageSpec,'rooms'> & { rooms:Defense[] };
export type MysterySpec = Omit<StageSpec,'rooms'> & { rooms:Mystery[] };
// Room validators may precede a runner, but only installed families are playable.
export type PlayableStageSpec = AdventureSpec | DefenseSpec | MysterySpec;
export type PlaySpec = GameSpec | PlayableStageSpec | CampaignSpec | RogueSpec;
export const isAdventure = (spec:StageSpec): spec is AdventureSpec => spec.rooms.length > 0 && spec.rooms.every(room => room.kind === 'adventure');
export const isDefense = (spec:StageSpec): spec is DefenseSpec => spec.rooms.length > 0 && spec.rooms.every(room => room.kind === 'defense');
export const isMystery = (spec:StageSpec): spec is MysterySpec => spec.rooms.length > 0 && spec.rooms.every(room => room.kind === 'mystery');
export const isStage = (spec: PlaySpec): spec is PlayableStageSpec => spec.schema === stageSchema;

export function bad(key: string): never { throw new GameSpecError(`stage.${key}`); }
export function fields(raw: unknown, key: string, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(raw))) bad(key);
  const entries = Object.getOwnPropertyDescriptors(raw);
  const out: Record<string, unknown> = Object.create(null);
  for (const k of Reflect.ownKeys(entries)) {
    if (typeof k !== 'string' || !(required.includes(k) || optional.includes(k))) bad(`${key}.field`);
    const d = entries[k];
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) bad(key);
    out[k] = d.value;
  }
  if (required.some(k => !Object.hasOwn(out, k))) bad(key);
  return out;
}
export function array(raw: unknown, key: string, min: number, max: number): unknown[] {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max) bad(key);
  const ds = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(ds).length !== raw.length + 1) bad(key);
  return Array.from({ length: raw.length }, (_, i) => {
    const d = ds[i];
    if (!d || !d.enumerable || !Object.hasOwn(d, 'value')) bad(key);
    return d.value as unknown;
  });
}
export function integer(raw: unknown, key: string, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < min || raw > max) bad(key);
  return raw;
}
export function label(raw: unknown, key: string, max = 64): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > max || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(raw)) bad(key);
  return raw.trim();
}
export function choice<const V extends string>(raw: unknown, key: string, list: readonly V[]): V {
  const value = list.find(item => item === raw);
  return value ?? bad(key);
}
export function cell(raw: unknown, key: string): Cell {
  const f = fields(raw, key, ['x', 'y']);
  return { x: integer(f.x, key, 0, stageSize.cols - 1), y: integer(f.y, key, 0, stageSize.rows - 1) };
}
export const cellKey = (p: Cell) => p.y * stageSize.cols + p.x;
export const onFloor = (terrain: readonly string[], x: number, y: number) => /^[.+=]$/u.test(terrain[y]?.[x] ?? '');
const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

// Bounded BFS serves schema reachability checks and the escort's in-game pathfinding.
export function gridPath(terrain: readonly string[], from: Cell, to: Cell): Cell[] | undefined {
  if (!onFloor(terrain, from.x, from.y) || !onFloor(terrain, to.x, to.y)) return undefined;
  const goal = cellKey(to), start = cellKey(from);
  const queue = [start];
  const parent = new Map<number, number>([[start, start]]);
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i]!;
    if (key === goal) {
      const path: Cell[] = [];
      for (let part = key; part !== start; part = parent.get(part)!) path.unshift({ x: part % stageSize.cols, y: Math.floor(part / stageSize.cols) });
      return path;
    }
    const x = key % stageSize.cols, y = Math.floor(key / stageSize.cols);
    for (const [dx, dy] of directions) {
      const nx = x + dx, ny = y + dy, next = cellKey({ x: nx, y: ny });
      if (!onFloor(terrain, nx, ny) || parent.has(next)) continue;
      parent.set(next, key); queue.push(next);
    }
  }
  return undefined;
}

function adventure(raw: unknown): Adventure {
  const r = fields(raw, 'room', ['kind', 'name', 'terrain', 'start', 'exit', 'cache', 'guide', 'guideName', 'itemName', 'exitName', 'foes', 'goal', 'deadline']);
  choice(r.kind, 'kind', ['adventure']);
  const terrain=terrainOf(r.terrain);
  const start = cell(r.start, 'start'), exit = cell(r.exit, 'exit'), cache = cell(r.cache, 'cache'), guide = cell(r.guide, 'guide');
  const foes = array(r.foes, 'foes', 0, 6).map((value): Foe => {
    const f = fields(value, 'foe', ['x','y','kind']);
    return { ...cell({ x:f.x, y:f.y }, 'foe'), kind: choice(f.kind, 'foe.kind', ['charger','caster']) };
  });
  const marks = [start, exit, cache, guide, ...foes];
  if (new Set(marks.map(cellKey)).size !== marks.length || marks.some(mark => !gridPath(terrain, start, mark))) bad('reachability');
  const goal = choice(r.goal, 'goal', ['escort','deliver','clear','restore']);
  if (goal === 'clear' && !foes.length) bad('goal');
  return { kind:'adventure', name:label(r.name,'name',40), terrain, start, exit, cache, guide, foes, goal,
    guideName:label(r.guideName,'guideName',24), itemName:label(r.itemName,'itemName',24), exitName:label(r.exitName,'exitName',24),
    deadline:integer(r.deadline,'deadline',0,240) };
}

function terrainOf(raw:unknown):string[] {
  return array(raw,'terrain',stageSize.rows,stageSize.rows).map(row=>{
    if(typeof row!=='string'||row.length!==stageSize.cols||/[^.#~+=]/u.test(row)) bad('terrain');
    return row;
  });
}
function defense(raw:unknown):Defense {
  const r=fields(raw,'defense',['kind','name','laneRows','bays','budget','protect','waves','cargo']);
  const a=array(r.laneRows,'laneRows',2,2), b=array(r.protect,'protect',2,2), rawBays=array(r.bays,'defenseBays',2,2);
  const bays=rawBays.map(lane=>array(lane,'defenseLaneBays',3,4).map(x=>integer(x,'defenseBay',2,13)));
  if (bays.some(lane => lane.some((x,i)=>i>0 && x-lane[i-1]!<2))) bad('defenseBayOrder');
  const waves=array(r.waves,'waves',2,6).map(value=>{const w=fields(value,'wave',['north','south','heavy']);
    if(typeof w.heavy!=='boolean') bad('wave.heavy');
    return {north:integer(w.north,'wave.north',1,12),south:integer(w.south,'wave.south',1,12),heavy:w.heavy};});
  return {kind:'defense',name:label(r.name,'name',40),laneRows:[integer(a[0],'northRow',2,4),integer(a[1],'southRow',6,8)],
    bays:[bays[0]!,bays[1]!],budget:integer(r.budget,'budget',4,18),protect:[integer(b[0],'protect',1,3),integer(b[1],'protect',1,3)],waves,cargo:label(r.cargo,'cargo',22)};
}
function mystery(raw:unknown):Mystery {
  const r=fields(raw,'mystery',['kind','name','clockDelta','stamp','departure','subject','journal','witness','batch','standard','stampLabel','departureLabel','order']);
  const stamp=integer(r.stamp,'stamp',60,1370),departure=integer(r.departure,'departure',60,1370),clockDelta=integer(r.clockDelta,'clockDelta',-9,9);
  if(!clockDelta||stamp-clockDelta===departure) bad('clockProof');
  const batch=label(r.batch,'batch',9),order=integer(r.order,'archiveOrder',0,1) as 0|1;
  if (!/^[A-Z]{1,2}-[0-9]{2,3}$/u.test(batch)) bad('batch');
  return {kind:'mystery',name:label(r.name,'name',40),clockDelta,stamp,departure,batch,order,
    subject:label(r.subject,'subject',16),journal:label(r.journal,'journal',18),witness:label(r.witness,'witness',16),
    standard:label(r.standard,'standard',12),stampLabel:label(r.stampLabel,'stampLabel',12),departureLabel:label(r.departureLabel,'departureLabel',12)};
}
export type PuzzleMove = readonly [number,number];
export function solvePuzzle(room:Puzzle,max=8000):PuzzleMove[]|undefined {
  const goals=new Set(room.sockets.map(cellKey)), index=(v:number):Cell=>({x:v%stageSize.cols,y:Math.floor(v/stageSize.cols)});
  const first=cellKey(room.start), objects=room.crates.map(cellKey).sort((a,b)=>a-b);
  const queue:{hero:number;crates:number[];prev:number;move:PuzzleMove}[]=[{hero:first,crates:objects,prev:-1,move:[0,0]}];
  const seen=new Set([`${first}/${objects.join(',')}`]);
  for(let i=0;i<queue.length && i<max;i++) {
    const curr=queue[i]!;
    if(curr.crates.every(crate=>goals.has(crate))) {const path:PuzzleMove[]=[];for(let n=i;n>0;){const step=queue[n]!;path.push(step.move);n=step.prev;}return path.reverse();}
    const here=index(curr.hero);
    for(const [dx,dy] of directions) {
      const x=here.x+dx,y=here.y+dy,hero=cellKey({x,y});
      if(!onFloor(room.terrain,x,y))continue;
      let crates=curr.crates;
      if(crates.includes(hero)){
        const bx=x+dx,by=y+dy,obj=cellKey({x:bx,y:by});
        if(!onFloor(room.terrain,bx,by)||crates.includes(obj))continue;
        crates=crates.map(v=>v===hero?obj:v).sort((a,b)=>a-b);
      }
      const key=`${hero}/${crates.join(',')}`;if(seen.has(key))continue;
      seen.add(key);queue.push({hero,crates,prev:i,move:[dx,dy]});
    }
  }
  return undefined;
}
function puzzle(raw:unknown):Puzzle {
  const r=fields(raw,'puzzle',['kind','name','terrain','start','crates','sockets','cargo']);
  const terrain=terrainOf(r.terrain),start=cell(r.start,'start');
  const crates=array(r.crates,'crates',1,2).map(v=>cell(v,'crate')),sockets=array(r.sockets,'sockets',crates.length,crates.length).map(v=>cell(v,'socket'));
  const marks=[start,...crates,...sockets];
  if(marks.some(p=>!onFloor(terrain,p.x,p.y))||new Set(marks.map(cellKey)).size!==marks.length) bad('puzzleLocations');
  const result:Puzzle={kind:'puzzle',name:label(r.name,'name',40),terrain,start,crates,sockets,cargo:label(r.cargo,'cargo',18)};
  if(!solvePuzzle(result)) bad('puzzleUnsolved');return result;
}
function roomOf(raw:unknown):StageRoom {
  const kind:unknown=raw&&typeof raw==='object'?Object.getOwnPropertyDescriptor(raw,'kind')?.value:undefined;
  switch(kind){case 'adventure':return adventure(raw);case 'defense':return defense(raw);case 'mystery':return mystery(raw);case 'puzzle':return puzzle(raw);default:return bad('kind');}
}
export function validateStageSpec(raw: unknown): StageSpec {
  const r = fields(raw, 'spec', ['schema', 'title', 'instructions', 'seed', 'biome', 'style', 'difficulty', 'player', 'rooms']);
  const player = fields(r.player, 'player', [], ['imageRef']);
  if (Object.hasOwn(player, 'imageRef') && player.imageRef !== 'player') bad('player.imageRef');
  const rooms=array(r.rooms,'rooms',1,4).map(roomOf);
  if(rooms.some(room=>room.kind!==rooms[0]?.kind)) bad('mixedKinds');
  return { schema:choice(r.schema,'schema',[stageSchema]), title:label(r.title,'title',120), instructions:label(r.instructions,'instructions',500),
    seed:integer(r.seed,'seed',0,0xffffffff), biome:choice(r.biome,'biome',biomes), style:choice(r.style,'style',styles),
    difficulty:choice(r.difficulty,'difficulty',difficulties), player:player.imageRef === 'player' ? { imageRef:'player' } : {},
    rooms };
}

export function validateAdventureSpec(raw: unknown): AdventureSpec {
  const spec = validateStageSpec(raw);
  if (!isAdventure(spec)) bad('runnerUnavailable');
  return spec;
}

export function validatePlayableStageSpec(raw: unknown): PlayableStageSpec {
  const spec = validateStageSpec(raw);
  if (!isAdventure(spec) && !isDefense(spec) && !isMystery(spec)) bad('runnerUnavailable');
  return spec;
}

export function validatePlaySpec(raw: unknown): PlaySpec {
  const schema: unknown = raw && typeof raw === 'object' ? Object.getOwnPropertyDescriptor(raw, 'schema')?.value : undefined;
  return schema === rogueSchema ? validateRogueSpec(raw) : schema === campaignSchema ? validateCampaignSpec(raw) : schema === stageSchema ? validatePlayableStageSpec(raw) : validateGameSpec(raw);
}
