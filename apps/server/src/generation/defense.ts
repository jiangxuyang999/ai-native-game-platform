import type { GamePreferences, GameStyle } from '@starport/contracts';
import { lanes, proveDefense } from '../../../../packages/runtime/src/stage/defense.ts';
import { proposeGenre, splitIdea } from '../../../../packages/runtime/src/stage/intent.ts';
import { isDefense, stageSchema, validateStageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Biome, Defense, DefenseSpec, StageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { GenerationError } from './model.ts';
import { biomeOf, firstClause, seedOf, styleForBiome } from './stage.ts';

const sectorNames:Record<Biome,readonly [string,string]>={
  harbor:['潮门分线口','沉箱回流站'],village:['水车电闸','上游引水房'],snow:['白脊中继站','破冰换线台'],
  ruins:['刻度机关','石廊交汇镜'],forest:['余光林线','高冠监测站'],desert:['荒谷信标','风蚀输电桥'],
};
const numerals:Record<string,number>={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
const numberOf=(s:string)=>numerals[s]??Number(s);
export type DefensePlan={
  title:string; source:string; biome:Biome; style:GameStyle; difficulty:StageSpec['difficulty']; seed:number;
  imageRef:boolean; cargo:string; protection:[number,number]; sectorWaves:number[]; budget:number;
};

function readProtection(text:string):[number,number] {
  const clauses=text.split(/[，,。！？；;\n]/u);
  const labels=['(?:上|北)(?:轨|路|线|方|侧)','(?:下|南)(?:轨|路|线|方|侧)'];
  const consequence='优先|不能漏|不许漏|不得漏|零漏|零损|一件都不能|一件都不许';
  const both=clauses.some(c=>new RegExp(`(?:两(?:条)?(?:轨|路|线)|双(?:轨|路|线)|全部).{0,14}(?:${consequence})`,'u').test(c));
  const required=labels.map(name=>clauses.some(c=>new RegExp(
    `(?:优先保护|优先守(?:住)?|优先保(?:住)?|重点保护|必须保护|保护|守住|保住|保全|严守)\\s*${name}|${name}.{0,15}(?:${consequence})`, 'u').test(c)));
  if(both || required[0]&&required[1]) return [1,1];
  return required[0]?[1,3]:required[1]?[3,1]:[2,2];
}

export function planDefense(prompt:string,prefs:GamePreferences,imageRef:boolean):DefensePlan {
  const {title,text}=splitIdea(prompt), decision=proposeGenre(prompt,prefs);
  if(decision.error==='conflict') throw new GenerationError('PREFERENCE_CONFLICT');
  if(decision.error||decision.genre!=='defense'||/(?:[三四五六3-9]\s*(?:条\s*)?(?:路线|轨道)|无限波|自由画塔|自定义地图)/u.test(text)) throw new GenerationError('UNSUPPORTED_STAGE');
  const scenery=text.split(/[。；;\n]/u)[0]!.slice(0,56), biome=biomeOf(text), difficulty=prefs.difficulty??'normal';
  const count=text.match(/(?:共|连续|守住|一共|打完|挺过|坚持|抵御|分成)?\s*(\d{1,3}|[一二两三四五六七八九十])\s*波/u);
  const waves=count?numberOf(count[1]!):5;
  if(!Number.isInteger(waves)||waves<2||waves>6) throw new GenerationError('UNSUPPORTED_STAGE');
  const budgetText=text.match(/(?:初始)?预算\s*[:：为是]?\s*(\d{1,3}|[一二两三四五六七八九十])/u);
  const budget=budgetText?numberOf(budgetText[1]!):difficulty==='relaxed'?8:difficulty==='hard'?5:6;
  if(!Number.isInteger(budget)||budget<4||budget>18) throw new GenerationError('UNSUPPORTED_STAGE');
  const cargo=text.match(/药箱|种子箱|档案箱|能源箱|急救包|供电芯片|补给|粮仓|生活舱|档案舱/u)?.[0]??'补给舱';
  const displayTitle=title?.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'').trim()||firstClause(text)||sectorNames[biome][0];
  return {title:displayTitle,source:decision.source,biome,difficulty,style:prefs.style??styleForBiome(biome),seed:seedOf(`defense:${biome}:${scenery}`),
    imageRef,cargo,protection:readProtection(text),sectorWaves:waves<=3?[waves]:[Math.ceil(waves/2),Math.floor(waves/2)],budget};
}

const sockets=[[2,6,9,12],[3,5,8,12],[2,5,9,13],[3,6,10,13],[2,6,10,13],[3,7,10,12]] as const;
export const defenseGoalText=(r:Defense)=>r.protect[0]===1&&r.protect[1]===1 ? `守住两道输送轨，${r.cargo}两路都不能漏。`
  : r.protect[0]===1 ? `优先保护上轨${r.cargo}；上轨零漏，下轨可漏 ${r.protect[1]-1} 次。`
  : r.protect[1]===1 ? `优先保护下轨${r.cargo}；下轨零漏，上轨可漏 ${r.protect[0]-1} 次。`
  : `护送${r.cargo}经过双轨；任何一条轨道的护壳都不能耗尽。`;

export function buildDefense(plan:DefensePlan):DefenseSpec {
  const rooms=plan.sectorWaves.map((count,i):Defense=>{
    const s=(plan.seed+Math.imul(i,2654435761))>>>0;
    const bays=lanes.map(lane=>[...sockets[(s+(s>>>8)+lane*2)%sockets.length]!]);
    const waves=Array.from({length:count},(_,wave)=>{
      if(!wave&&!i) return {north:1,south:1,heavy:false};
      const density=(i?2:1)+(plan.difficulty==='hard'?1:0);
      return {north:density+1+((s>>>wave)%2),south:density+1+((s>>>(wave+5))%2),heavy:i>0||wave===count-1};
    });
    return {kind:'defense',name:sectorNames[plan.biome][i]!,laneRows:[2+(s%2),6+((s>>>4)%2)],bays:[bays[0]!,bays[1]!],
      budget:i?Math.min(18,plan.budget+2):plan.budget,cargo:plan.cargo,protect:[...plan.protection],waves};
  });
  const spec=validateStageSpec({schema:stageSchema,title:plan.title,seed:plan.seed,biome:plan.biome,style:plan.style,difficulty:plan.difficulty,
    player:plan.imageRef?{imageRef:'player'}:{},rooms,instructions:`${defenseGoalText(rooms[0]!)} 选槽和塔型后布置，启动波次；可在交战中把中继支援切到另一轨。`});
  if(!isDefense(spec)) throw new GenerationError('INVALID_GAME_SPEC');
  return spec;
}

export function certifyDefense(spec:DefenseSpec) {
  let simulatedTicks=0;
  for (const room of spec.rooms) {
    const witness=proveDefense(spec,room);
    if(!witness) throw new GenerationError('UNPROVEN_DEFENSE');
    simulatedTicks+=witness.ticks;
  }
  return {simulatedTicks,waves:spec.rooms.reduce((n,r)=>n+r.waves.length,0)};
}
