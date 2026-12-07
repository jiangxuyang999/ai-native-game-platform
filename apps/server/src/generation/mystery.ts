import type { GamePreferences, GameStyle } from '@starport/contracts';
import { proveMystery } from '../../../../packages/runtime/src/stage/mystery.ts';
import { proposeGenre, splitIdea } from '../../../../packages/runtime/src/stage/intent.ts';
import { isMystery, stageSchema, validateStageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Biome, Mystery, MysterySpec, StageSpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { GenerationError } from './model.ts';
import { biomeOf, firstClause, seedOf, styleForBiome } from './stage.ts';

const settings:Record<Biome,Pick<Mystery,'subject'|'journal'|'witness'|'standard'|'stampLabel'|'departureLabel'> & { title:string; prefix:string } >={
  harbor:{title:'末班夜邮',subject:'退件信袋',journal:'离栈簿',witness:'值夜船员',standard:'港钟',stampLabel:'封袋',departureLabel:'开船',prefix:'P'},
  village:{title:'水车旁的借条',subject:'应急药箱',journal:'吊索登记簿',witness:'水站看守',standard:'村钟',stampLabel:'入库',departureLabel:'吊索离站',prefix:'W'},
  snow:{title:'最后一班避风车',subject:'保温电池',journal:'调度簿',witness:'夜间调度员',standard:'站钟',stampLabel:'签收',departureLabel:'发车',prefix:'R'},
  ruins:{title:'没有寄出的拓片',subject:'封存拓片',journal:'石门记录簿',witness:'轮值测绘员',standard:'基准钟',stampLabel:'封袋',departureLabel:'石门闭合',prefix:'K'},
  forest:{title:'玻璃屋最后的灯',subject:'种子箱',journal:'缆车登记簿',witness:'苗圃管理员',standard:'站钟',stampLabel:'入库',departureLabel:'缆车离站',prefix:'F'},
  desert:{title:'风最后一次记账',subject:'水囊箱',journal:'驿站调配簿',witness:'驿站记账员',standard:'驿钟',stampLabel:'封袋',departureLabel:'运水车离站',prefix:'S'},
};
const digits:Record<string,number>={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
const toNumber=(s:string)=>digits[s]??Number(s);
export type MysteryPlan={title:string;source:string;biome:Biome;difficulty:StageSpec['difficulty'];style:GameStyle;seed:number;
  imageRef:boolean;room:Mystery};

function timeAfter(text:string,concepts:string) {
  const times=[...text.matchAll(new RegExp(`(?:${concepts})[^。；;，,、\\n\\d]{0,12}(\\d{1,2})\\s*[:点时]\\s*(\\d{1,2})`, 'gu'))]
    .map(x=>({h:Number(x[1]),m:Number(x[2])}));
  if (times.some(({h,m})=>h>=24||m>=60) || new Set(times.map(({h,m})=>h*60+m)).size>1) throw new GenerationError('MYSTERY_TIMES');
  return times.length?times[0]!.h*60+times[0]!.m:undefined;
}

export function planMystery(prompt:string,prefs:GamePreferences,imageRef:boolean):MysteryPlan {
  const {title,text}=splitIdea(prompt),decision=proposeGenre(prompt,prefs);
  if(decision.error==='conflict')throw new GenerationError('PREFERENCE_CONFLICT');
  if(decision.error||decision.genre!=='mystery'||/嫌疑人名单|多人互骗|任意问答|生成十个案/u.test(text)) throw new GenerationError('UNSUPPORTED_STAGE');
  const scene=text.split(/[。；;\n]/u)[0]!.slice(0,56),biome=biomeOf(scene),setting=settings[biome];
  const seed=seedOf(`mystery:${biome}:${scene}`),delta=[...text.matchAll(/(?:钟|记录仪)(?:表|盘)?[^。；;,，\n快慢]{0,8}([快慢])\s*(\d{1,3}|[一二两三四五六七八九十])\s*分/gu)]
    .map(m=>toNumber(m[2]!)*(m[1]==='快'?1:-1));
  if(delta.some(d=>d===0||Math.abs(d)>9)||new Set(delta).size>1)throw new GenerationError('MYSTERY_TIMES');
  const clockDelta=delta[0]??(seed%2===0?3:-2);
  const stamp=timeAfter(text,'机戳|戳记|邮戳|封袋|入库|签收')??(biome==='harbor'?137:480+seed%183);
  const departure=timeAfter(text,'开船|离栈|发车|离站|关门|闭合')??stamp-1;
  if(stamp<60||stamp>1370||departure<60||departure>1370||stamp-clockDelta===departure)throw new GenerationError('MYSTERY_TIMES');
  const subject=text.match(/种子箱|药箱|能源箱|蓝色信袋|退件信袋|邮袋|信袋|拓片|保温电池|水囊/u)?.[0]??setting.subject;
  const displayTitle=title?.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'').trim()||firstClause(text)||setting.title;
  const room:Mystery={kind:'mystery',name:setting.title,clockDelta,stamp,departure,subject,journal:setting.journal,witness:setting.witness,
    batch:`${setting.prefix}-${10+((seed>>>8)%80)}`,order:(seed%2) as 0|1,standard:setting.standard,
    stampLabel:setting.stampLabel,departureLabel:setting.departureLabel};
  return {title:displayTitle,source:decision.source,biome,style:prefs.style??styleForBiome(biome),difficulty:prefs.difficulty??'normal',seed,imageRef,room};
}
export const mysteryGoalText=(r:Mystery)=>`取齐${r.subject}的机戳、校钟签和${r.journal}，核实${r.stampLabel}是在${r.departureLabel}前还是后。`;
export function buildMystery(p:MysteryPlan):MysterySpec {
  const r=p.room,spec=validateStageSpec({schema:stageSchema,title:p.title,seed:p.seed,biome:p.biome,style:p.style,difficulty:p.difficulty,
    player:p.imageRef?{imageRef:'player'}:{},rooms:[r],instructions:`${mysteryGoalText(r)} 翻面、调钟、按批号叠对，再递交结论。`});
  if(!isMystery(spec))throw new GenerationError('INVALID_GAME_SPEC');
  return spec;
}
export function certifyMystery(spec:MysterySpec) {
  const checks=spec.rooms.map(room=>proveMystery(spec,room));
  if(checks.some(n=>!n))throw new GenerationError('MYSTERY_WITNESS');
  return {requiredSources:3,verifiedActions:checks.reduce<number>((n,k)=>n+(k??0),0)};
}
