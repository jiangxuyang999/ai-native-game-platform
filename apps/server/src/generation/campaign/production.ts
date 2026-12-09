import { designDirection } from '../art-director.ts';
import { artifactBudget } from '@starport/contracts';
import type { GameDifficulty, GamePreferences, GameStyle } from '@starport/contracts';
import { campaignForks, campaignSchema, chapterCount, validateCampaignSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { CampaignSpec, Family, Palette } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import { archiveTrueClaim, proveArchive } from '../../../../../packages/runtime/src/campaign/archive.ts';
import { proveGrid } from '../../../../../packages/runtime/src/campaign/grid.ts';
import { proveVoyage } from '../../../../../packages/runtime/src/campaign/sail.ts';
import { proposeGenre, splitIdea } from '../../../../../packages/runtime/src/stage/intent.ts';
import { GenerationError } from '../model.ts';
import { biomeOf, seedOf, styleForBiome } from '../stage.ts';
import { buildArchiveCampaign } from './archive-content.ts';
import { buildGridCampaign } from './grid-content.ts';
import { buildSailCampaign } from './sail-content.ts';

type Clock = readonly [reference:number, machine:number, stamp:number, departure:number];
type BasePlan = { title:string; setting:string; seed:number; palette:Palette; source:string;
  style:GameStyle; difficulty:GameDifficulty; imageRef:boolean; beats:readonly string[] };
export type CampaignPlan = BasePlan & ({ family:'mystery'; feature:Vote; clock:Clock } |
  { family:'defense'; feature:Vote } | { family:'adventure'; feature:Vote; tide:number });
const familyInstructions:Record<Family,string> = {
  adventure:'循航标探路、调潮尺、接救援缆并守住双灯。各航结束可休整；你带走的装备会改变之后的操作。',
  defense:'布塔、配电，拦住危险涌流，给友方呼号留出通路。方向和负载每波变化；远征选择会改变后续电路。',
  mystery:'翻查原件、操作物证仪器、回访并提交可核验的结论。六案串成一条证据链，最终决定如何公开。',
};
const beats:Record<Family,readonly string[]> = {
  adventure:['探灯与补给','涨潮与双道','雾区拖带','开闸与激流','逆流追踪','攻守潮核','转运与复核','双灯终航'],
  defense:['双线与功率','听辨呼叫','干扰与取舍','反向来波','放行与反证','末站交班'],
  mystery:['校时','叠图','比对称重','追查引文源','印模排除','复原转运时间窗'],
};
// Names describe the trusted runner atlas and procedural layer, not new model output.
const artKits:Record<Family,readonly string[]> = {
  adventure:['港区图集：玩家艇、救援船、潮影、潮核','程序地形：水域、礁石与航标'],
  defense:['电轨图集：三种塔、来敌与友方信号','程序轨道：来波方向、射程与功率状态'],
  mystery:['卷宗图集：印记、物证、照片和时钟道具','可操作刻度与证据使用真实控件'],
};
const zh:Record<string,number>={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
const value=(s:string)=>zh[s]??Number(s);
const limited=(raw:string,n:number)=>[...raw.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'').trim()].slice(0,n).join('').trim();
const clockPatterns={stamp:'封袋机戳|机戳|邮戳|封条时刻|封袋时间',departure:'夜船|开船|离栈|发船|发车|出港|船'};
function timeFor(text:string,terms:string) {
  const found=[...text.matchAll(new RegExp(`(?:${terms})[^，、,。；;：:\n\\d]{0,8}\\s*[：:]?\\s*(\\d{1,2})\\s*[:点时]\\s*(\\d{1,2})`, 'gu')),
    ...text.matchAll(new RegExp(`(\\d{1,2})\\s*[:点时]\\s*(\\d{1,2})\\s*(?:${terms})`, 'gu'))];
  if(found.some(m=>Number(m[1])>=24||Number(m[2])>=60)) throw new GenerationError('MYSTERY_TIMES');
  const values=new Set(found.map(m=>Number(m[1])*60+Number(m[2])));
  if(values.size>1) throw new GenerationError('MYSTERY_TIMES');
  return values.values().next().value;
}
function clockFor(text:string):Clock {
  const deltas=new Set([...text.matchAll(/(?:钟|记录仪)(?:表|盘)?[^。；;,，\n快慢]{0,8}([快慢])\s*(\d{1,3}|[一二两三四五六七八九十])\s*(?:个)?分/gu)]
    .map(m=>value(m[2]!)*(m[1]==='快'?1:-1)));
  if(deltas.size>1)throw new GenerationError('MYSTERY_TIMES');
  const delta=deltas.values().next().value??4;
  const stamp=timeFor(text,clockPatterns.stamp)??137, departure=timeFor(text,clockPatterns.departure)??stamp-1;
  if(Math.abs(delta)>9||delta===0||stamp<60||stamp>1380||departure<60||departure>1380||stamp-delta===departure)throw new GenerationError('MYSTERY_TIMES');
  return [129,129+delta,stamp,departure];
}

export function planCampaign(prompt:string,prefs:GamePreferences,imageRef:boolean):CampaignPlan {
  const decision=proposeGenre(prompt,prefs), {title,text}=splitIdea(prompt);
  if(decision.error==='conflict') throw new GenerationError('PREFERENCE_CONFLICT');
  if(decision.error||decision.length!=='campaign'||decision.genre==='puzzle'||decision.genre==='arcade'||decision.genre==='rogue') throw new GenerationError('UNSUPPORTED_STAGE');
  const family=decision.genre;
  // A title is a label, never a key that dispatches to a different game.
  const scene=limited(text.match(/(?:故事发生|背景设|地点设)?在([^，、,。；;：:\n]{2,24})(?=[，、,。；;：:\n]|制作|调查|布塔|探险)/u)?.[1]??text.split(/[，、,。；;：:\n]/u)[0]!,28);
  const setting=limited(scene.replace(/^(?:请)?(?:帮我)?(?:做|制作|生成|创作)(?:一[个部款套])?/u,'').replace(/完整(?:的)?(?:战役|推理游戏|RPG|塔防|冒险)|长篇|完整|推理游戏|塔防战役/gu,'').replace(/(?:做|制作|创作|生成)(?:一[个部款套])?$/u,''),18);
  const biome=biomeOf(setting),seed=seedOf(`${family}:${setting}`);
  const palette:Palette=prefs.style ? ({aurora:'frost',moss:'moss',ember:'cinder',indigo:'tide'} as const)[prefs.style] : biome==='snow'?'frost':biome==='forest'||biome==='village'?'moss':biome==='desert'||biome==='ruins'?'cinder':'tide';
  const defaultName={adventure:'八夜航线',defense:'双轨远征',mystery:'死信卷宗'}[family];
  const base:BasePlan={title:limited(title??(setting?`${setting} · ${defaultName}`:defaultName),52)||defaultName,
    setting,seed,palette,source:decision.source,style:prefs.style??styleForBiome(biome),difficulty:prefs.difficulty??'normal',imageRef,beats:beats[family]};
  if(family==='mystery')return {...base,family,feature:(seed%2) as Vote,clock:clockFor(text)};
  if(family==='defense'){
    const lanes=[...text.matchAll(/(?:优先|重点|主要)(?:要)?(?:保护|守|防守)?(?:住|好)?\s*([上下南北])(?:轨|线|路)/gu)].map(m=>/[下南]/u.test(m[1]!)?1:0);
    if(new Set(lanes).size>1)throw new GenerationError('PREFERENCE_CONFLICT');
    return {...base,family,feature:(lanes[0]??seed%2) as Vote};
  }
  if(/不(?:要|用|许|能)?(?:击败怪物|战斗|打怪)|无战斗/u.test(text))throw new GenerationError('UNSUPPORTED_STAGE');
  const tideVotes=[...text.matchAll(/(?:潮尺|刻尺)[^，,。；;\n]{0,6}([0-9一二两三四五六七八九十])\s*格/gu)].map(m=>value(m[1]!));
  if(new Set(tideVotes).size>1||tideVotes.some(n=>n<2||n>5))throw new GenerationError('UNSUPPORTED_STAGE');
  return {...base,family,feature:(/先[^，,。；;]{0,8}(?:救援|拖带|拖船)/u.test(text)?1:0),tide:tideVotes[0]??2+seed%4};
}

export function campaignPlanSummary(plan:CampaignPlan) {
  return { ...designDirection(plan.family),family:plan.family, length:'campaign', source:plan.source, chapters:plan.beats.length, beats:plan.beats,
    difficulty:plan.difficulty, style:plan.style, hasPlayerImage:plan.imageRef, provider:'bounded-demo',
    endCondition:familyInstructions[plan.family], artKit:artKits[plan.family], artMode:'trusted-library',
    ...(plan.family==='mystery'?{clockDelta:plan.clock[1]-plan.clock[0],stamp:plan.clock[2],departure:plan.clock[3]}:
      plan.family==='defense'?{protectedLane:plan.feature===0?'upper':'lower'}:{tide:plan.tide,rescueFirst:plan.feature===1}) };
}

export function buildCampaign(plan:CampaignPlan):CampaignSpec {
  const base={schema:campaignSchema,title:plan.title,seed:plan.seed,style:plan.style,difficulty:plan.difficulty,palette:plan.palette,
    instructions:familyInstructions[plan.family],player:plan.imageRef?{imageRef:'player' as const}:{}};
  const flavor={feature:plan.feature,setting:plan.setting,canonical:false};
  switch(plan.family){
    case 'mystery': return buildArchiveCampaign(base,{...flavor,clock:plan.clock});
    case 'defense': return buildGridCampaign(base,flavor);
    case 'adventure': return buildSailCampaign(base,{...flavor,tide:plan.tide});
  }
}

export type CampaignIssue={code:'schema'|'intent'|'unreached';part?:number};
export type CampaignReview={spec:CampaignSpec;proof:{chapters:number;paths:number;actions:number;endings:number}}|{issue:CampaignIssue};
export function reviewCampaign(candidate:unknown,plan:CampaignPlan,signal?:AbortSignal):CampaignReview {
  let spec:CampaignSpec;
  try {spec=validateCampaignSpec(candidate);} catch {return {issue:{code:'schema'}};}
  if(new TextEncoder().encode(JSON.stringify(spec)).length>artifactBudget.jsonBytes)return {issue:{code:'schema'}};
  if(spec.family!==plan.family||spec.title!==plan.title||spec.seed!==plan.seed||spec.style!==plan.style||spec.palette!==plan.palette||
    spec.difficulty!==plan.difficulty||Boolean(spec.player.imageRef)!==plan.imageRef)return {issue:{code:'intent'}};
  if(spec.family==='mystery'&&plan.family==='mystery'&&plan.clock.some((v,i)=>v!==spec.chapters[0]!.readings[i]))return {issue:{code:'intent',part:0}};
  if(spec.family==='defense'&&plan.family==='defense'&&spec.chapters.some(room=>room.losses[plan.feature]!==0))return {issue:{code:'intent'}};
  if(spec.family==='adventure'&&plan.family==='adventure'&&(!spec.chapters[1]?.tasks.some(t=>t.op==='tune'&&t.value===plan.tide)||
    (spec.chapters[0]?.tasks[0]?.op==='tow')!==Boolean(plan.feature)))return {issue:{code:'intent'}};
  if(spec.endings[0].name===spec.endings[1].name||spec.endings[0].detail===spec.endings[1].detail)return {issue:{code:'schema'}};
  let paths=0,actions=0;
  const forks=campaignForks(spec);
  for(let part=0;part<chapterCount[spec.family];part++){
    const branches=forks.filter(i=>i<part).length;
    for(let mask=0;mask<1<<branches;mask++){
      signal?.throwIfAborted();
      const choices=Array.from({length:branches},(_,i)=>(mask>>i&1) as Vote);
      const replay=spec.family==='mystery'?proveArchive(spec,part,choices):spec.family==='defense'?proveGrid(spec,part,choices)?.actions:proveVoyage(spec,part,choices);
      if(!replay?.length||spec.family==='mystery'&&archiveTrueClaim(spec.chapters[part]!)===undefined) return {issue:{code:'unreached',part}};
      paths++;actions+=replay.length;
    }
  }
  return {spec,proof:{chapters:spec.chapters.length,paths,actions,endings:spec.endings.length}};
}

export function repairCampaign(candidate:CampaignSpec,issue:CampaignIssue):CampaignSpec|undefined {
  // CPU-only balance assist. Never rewrite explicit facts, structure, title,
  // difficulty, protection limits, decisions or endings; no silent downgrade.
  if(issue.code!=='unreached'||issue.part===undefined||candidate.family!=='defense')return;
  const part=issue.part;
  const room=candidate.chapters[part];if(!room||room.credits>=24&&room.watts>=16)return;
  return {...candidate,chapters:candidate.chapters.map((ch,i)=>i===part?{...ch,credits:Math.min(24,ch.credits+3),watts:Math.min(16,ch.watts+1)}:ch)};
}

export function describeCampaign(spec:CampaignSpec) {
  return {summary:`${spec.chapters.length}${spec.family==='adventure'?' 航':spec.family==='defense'?' 次远征':' 宗连案'} · ${familyInstructions[spec.family]}`,
    tags:['完整战役',spec.family==='adventure'?'探索 RPG':spec.family==='defense'?'布塔守线':'物证调查','本地演示']};
}
