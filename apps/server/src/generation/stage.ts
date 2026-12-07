import type { GamePreferences, GameStyle } from '@starport/contracts';
import { proveAdventure } from '../../../../packages/runtime/src/stage/adventure-witness.ts';
import { stageClearTicks } from '../../../../packages/runtime/src/stage/adventure.ts';
import { proposeGenre, splitIdea } from '../../../../packages/runtime/src/stage/intent.ts';
import { stageSchema, validateAdventureSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Adventure, AdventureGoal, AdventureSpec, Biome, Cell, Foe, StageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { GenerationError } from './model.ts';

const settings: Record<Biome, { guide: string; item: string; exit: string; names: string[]; style: GameStyle }> = {
  village:{ guide:'药师', item:'药箱', exit:'诊所', names:['雨幕山路','水车后的灯'],style:'indigo' },
  harbor:{ guide:'修灯员', item:'备用灯芯', exit:'潮汐灯塔', names:['关灯时分','潮门内侧'],style:'aurora' },
  snow:{ guide:'巡线员', item:'保温电池', exit:'避风站', names:['覆雪路标','避风站后门'],style:'indigo' },
  ruins:{ guide:'测绘员', item:'共鸣石', exit:'遗迹门', names:['断柱回廊','琥珀门庭'],style:'ember' },
  forest:{ guide:'巡林员', item:'种子灯', exit:'瞭望屋', names:['苔径','萤火坡'],style:'moss' },
  desert:{ guide:'引路人', item:'水囊', exit:'驿站', names:['风蚀谷口','远方绿洲'],style:'ember' },
};
export const styleColors: Record<GameStyle, readonly [string,string,string,string]> = {
  aurora:['#111d34','#29455a','#7ce5cc','#ffd98f'], moss:['#16282b','#365742','#b4ed80','#ffce88'],
  ember:['#231d2c','#574057','#ffa281','#ffdb83'], indigo:['#12192b','#36516a','#a0d2ff','#ffe0a0'],
};
export const seedOf = (s: string) => [...s].reduce((n,c) => Math.imul(n ^ c.codePointAt(0)!, 16777619) >>> 0, 2166136261);
export const styleForBiome = (biome:Biome) => settings[biome].style;
export function biomeOf(text: string): Biome {
  if (/雪|冰|寒|冻/u.test(text)) return 'snow';
  if (/沙漠|荒漠|沙丘|戈壁|绿洲/u.test(text)) return 'desert';
  if (/废墟|遗迹|洞穴|古堡|矿洞|墓|地下|神殿/u.test(text)) return 'ruins';
  if (/森林|林地|丛林|巡林|树屋|蘑菇|花园/u.test(text)) return 'forest';
  if (/港口|海港|潮门|码头|船坞|海湾/u.test(text)) return 'harbor';
  if (/山|村|药|桥|诊所|田/u.test(text)) return 'village';
  return 'harbor';
}
function objectiveOf(text: string): AdventureGoal | undefined {
  const goalText = text.replace(/(?:不用|不必|无需|不需要|不要|不)护送/gu, '');
  if (/护送|(?:带|送).{0,9}(?:药师|队友|修灯员|村民|巡线员|孩子).{0,9}(?:到|进|去|安全)/u.test(goalText)) return 'escort';
  if (/(?:送|运|交付).{0,6}(?:药箱|货物|货箱|箱子|物资)|(?:药箱|货物|货箱|箱子|物资)[^。；\n]{0,8}(?:送(?:到|至|去|回|达)|运(?:到|至|回|往)|交(?:到|给|至|付))/u.test(goalText)) return 'deliver';
  if (!/不打怪|不要战斗|无战斗|不用打|不杀|零击杀/u.test(text) && /击败|清(?:掉|空|除|怪)|打败|消灭/u.test(text)) return 'clear';
  if (/修复|复电|点亮|供电|找|启动|寻|搜/u.test(text)) return 'restore';
}
function goalsOf(text:string):[AdventureGoal,AdventureGoal] {
  // A continuation must contain a second real objective, not 'pick up medicine,
  // then go to the door' or a vague restatement of the first action.
  const explicit=text.match(/第[一1]段\s*[:：]?\s*(.{1,114}?)\s*[。，；;,\n]+\s*第[二2]段\s*[:：]?\s*([^。；;\n]{1,114})/su);
  const natural=text.match(/(?:^|[。；;,，\n])\s*先\s*([^。；;\n]{1,114}?)\s*[,，]?\s*(?:再|然后|接着)\s*([^。；;\n]{1,114})/u);
  const pair=explicit??natural;
  if(pair){
    const first=objectiveOf(pair[1]!),second=objectiveOf(pair[2]!);
    if(first&&second&&(explicit||first!==second))return [first,second];
    if(explicit)throw new GenerationError('UNSUPPORTED_STAGE');
  }
  const goal=objectiveOf(text)??'escort';
  return [goal,goal==='clear'?'restore':goal];
}
export const firstClause = (text: string) => text.split(/[。！？，,：:；;\n]/u)[0]!.trim().replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'').slice(0,28);
export const adventureGoalText = (r: Adventure) => ({
  escort:`接上${r.guideName}，两人抵达${r.exitName}。不必消灭敌人。`, deliver:`取${r.itemName}送到${r.exitName}。独自交付也有效。`,
  clear:`清除场上的威胁，再到${r.exitName}报到。`, restore:`在补给点取${r.itemName}，到${r.exitName}恢复设备。`,
})[r.goal];
export type StagePlan = { title:string; biome:Biome; style:GameStyle; difficulty:StageSpec['difficulty']; seed:number;
  imageRef:boolean; source:string; goal:AdventureGoal; nextGoal:AdventureGoal; combat:boolean; brokenBridge:boolean; deadline:number; item:string; guide:string; exit:string };

export function planStage(prompt: string, preferences: GamePreferences, imageRef: boolean): StagePlan {
  const { title, text } = splitIdea(prompt);
  const decision = proposeGenre(prompt, preferences);
  if (decision.error === 'conflict') throw new GenerationError('PREFERENCE_CONFLICT');
  if (decision.error || decision.genre !== 'adventure') throw new GenerationError('UNSUPPORTED_STAGE');
  const b=biomeOf(text), setup=settings[b], [goal,nextGoal]=goalsOf(text);
  const combat = !/不要战斗|无战斗|不放敌人|没有敌人|无敌人|不要怪物/u.test(text);
  if(!combat&&(goal==='clear'||nextGoal==='clear'))throw new GenerationError('PREFERENCE_CONFLICT');
  const timed = text.match(/(?:限时|在|必须在)?\s*(\d{1,3})\s*秒(?:钟)?(?:内|前)/u);
  const deadline = timed ? Number(timed[1]) : /天亮前|黎明前|日出前/u.test(text) ? 150 : 0;
  if (deadline > 240 || (timed && deadline < 10)) throw new GenerationError('UNSUPPORTED_STAGE');
  const cleanTitle = (title?.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'') || firstClause(text) || setup.names[0]!).trim();
  // Variant seed excludes the goal/title; a fixed theme/setting keeps the same board for a controlled objective A/B.
  const scenario = text.split(/[。；;\n]/u)[0]!.slice(0,56);
  return { title:cleanTitle, biome:b, style:preferences.style ?? setup.style, difficulty:preferences.difficulty ?? 'normal',
    seed:seedOf(`${b}:${scenario}`), imageRef, source:decision.source, goal, nextGoal, combat, brokenBridge:/桥(?:塌|断|毁)|断桥|桥被冲/u.test(text), deadline,
    item:/药箱/u.test(text) ? '药箱' : /货箱|货物|物资/u.test(text) ? '货箱' : setup.item,
    guide:/药师/u.test(text) ? '药师' : /村民/u.test(text) ? '村民' : setup.guide,
    exit:/诊所/u.test(text) ? '诊所' : /车站/u.test(text) ? '车站' : /灯塔/u.test(text) ? '灯塔' : setup.exit };
}

const P = (x:number,y:number):Cell => ({x,y});
function buildRoom(plan: StagePlan, index: number): Adventure {
  const seed = (plan.seed + Math.imul(index, 2654435761)) >>> 0;
  const board: string[][] = Array.from({length:10}, (_,y) => Array.from({length:16}, (_,x) => (x===0||x===15||y===0||y===9) ? '#' : '.'));
  function at(x:number,y:number,t:string) { board[y]![x] = t; }
  const gap = 2 + seed % 3, detour = 6 + (seed >>> 2) % 2, fence = 6 + (seed >>> 4) % 3;
  for (let y=1;y<9;y++) at(fence,y,plan.biome==='harbor'||plan.biome==='village'?'~':'#');
  if (!plan.brokenBridge || index) at(fence,gap,'='); at(fence,detour,'=');
  for (let x=fence+1;x<13;x++) if ((x+seed)%3 !== 0) at(x,5,'#');
  for (const [x,y] of [[3,3],[4,4],[11,2],[3,8],[13,7]] as const) if ((seed >>> (x+y+index)) % 3 !== 0) at(x,y,'#');
  const start = P(2,5), guide = P(3,6), cache = index ? P(12,2) : P(4,2), exit = index ? P(13,8) : P(13,3);
  for (const p of [start,guide,cache,exit]) at(p.x,p.y,'+');
  const foes: Foe[] = plan.combat ? [{...P(fence+2,gap),kind:'charger'}, {...P(12,7),kind:'caster'}] : [];
  if (plan.combat && (index || plan.difficulty === 'hard')) foes.push({...P(4,7),kind:index?'caster':'charger'});
  for (const f of foes) at(f.x,f.y,'.');
  const goal = index === 0 ? plan.goal : plan.nextGoal;
  const roomName = settings[plan.biome].names[index] ?? '界线之外';
  return { kind:'adventure', name:roomName, terrain:board.map(row=>row.join('')), start, guide, cache, exit, foes, goal,
    guideName:plan.guide, itemName:plan.item, exitName:index===0 ? '前哨门' : plan.exit, deadline:plan.deadline };
}

export function buildStage(plan: StagePlan): AdventureSpec {
  const rooms = [buildRoom(plan,0),buildRoom(plan,1)];
  return validateAdventureSpec({ schema:stageSchema, title:plan.title,
    instructions:`${adventureGoalText(rooms[0]!)}${plan.goal!==plan.nextGoal?` 下一处：${adventureGoalText(rooms[1]!)}`:''} 方向键 / WASD 移动，E 交互，空格挥击，Shift 闪步；也可触屏。`,
    rooms, seed:plan.seed, biome:plan.biome, style:plan.style, difficulty:plan.difficulty, player:plan.imageRef ? { imageRef:'player' } : {} });
}

export function certifyAdventure(spec:AdventureSpec) {
  const witness=proveAdventure(spec);
  if(!witness)throw new GenerationError('UNPROVEN_ADVENTURE');
  return {simulatedTicks:witness.reduce((sum,run)=>sum+run.ticks,0)+(spec.rooms.length-1)*stageClearTicks,
    zeroKillRooms:witness.filter(run=>run.defeated===0).length};
}
