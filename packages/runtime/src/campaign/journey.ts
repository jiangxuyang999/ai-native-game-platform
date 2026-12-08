import { campaignForks, exactCampaign, wholeCampaign } from './spec.ts';
import type { CampaignSpec } from './spec.ts';

export type Vote=0|1;
export type JourneyPhase='chapter'|'interlude'|'ending';
export type CampaignCheckpoint={kind:'campaign';part:number;tick:number;phase:JourneyPhase;choices:Vote[]};
// This is a progress ordinal in a legacy stats envelope, not active playtime.
export const campaignStepMs=100;
export function launchJourney():CampaignCheckpoint{return {kind:'campaign',part:0,tick:0,phase:'chapter',choices:[]};}
export function endingOf(spec:CampaignSpec,choices:readonly Vote[]):Vote {
  // This is the operational decision made at each story's final junction, not a hidden morality score.
  return choices[campaignForks(spec).length-1]??0;
}
export function advanceJourney(spec:CampaignSpec,j:CampaignCheckpoint,vote?:Vote):CampaignCheckpoint {
  if(j.phase!=='interlude'||j.part+1>=spec.chapters.length||Boolean(spec.chapters[j.part]!.fork)!==(vote===0||vote===1))return j;
  return {...j,phase:'chapter',part:j.part+1,tick:j.tick+1,choices:vote===undefined?[...j.choices]:[...j.choices,vote]};
}
export function clearJourney(spec:CampaignSpec,j:CampaignCheckpoint):CampaignCheckpoint {
  if(j.phase!=='chapter')return j;
  return {...j,tick:j.tick+1,phase:j.part+1===spec.chapters.length?'ending':'interlude'};
}
export function parseCampaignCheckpoint(raw:unknown,spec:CampaignSpec):CampaignCheckpoint|undefined {
  if(!exactCampaign(raw,['kind','part','tick','phase','choices'])||raw.kind!=='campaign'||!wholeCampaign(raw.part,0,spec.chapters.length-1)||
    !wholeCampaign(raw.tick,0,spec.chapters.length*2-1)||!Array.isArray(raw.choices))return;
  const {part,tick,phase}=raw,expected=campaignForks(spec).filter(i=>i<part).length;
  if(raw.choices.length!==expected||Object.keys(raw.choices).length!==expected)return;
  const choices:Vote[]=[];
  for(let i=0;i<expected;i++){const x=Object.getOwnPropertyDescriptor(raw.choices,String(i));if(!x?.enumerable||(x.value!==0&&x.value!==1))return;choices.push(x.value);}
  if(phase!=='chapter'&&phase!=='interlude'&&phase!=='ending'||phase==='ending'&&part+1!==spec.chapters.length||
    phase==='interlude'&&part+1===spec.chapters.length||tick!==part*2+Number(phase!=='chapter'))return;
  return {kind:'campaign',part,tick,phase,choices};
}
export type CampaignStats={x:0;y:0;hp:number;score:number;elapsedMs:number;result:'playing'|'won';reason:'objective'|null;
  chapter:number;event:'sailing'|'dispatch'|'investigating'|'clear'|'ending';campaign:{phase:JourneyPhase;choices:Vote[];ending:-1|Vote}};
export function campaignStats(spec:CampaignSpec,j:CampaignCheckpoint):CampaignStats {
  const ended=j.phase==='ending',cleared=j.phase!=='chapter';
  return {x:0,y:0,hp:1,score:j.part+Number(cleared),elapsedMs:j.tick*campaignStepMs,result:ended?'won':'playing',reason:ended?'objective':null,
    chapter:j.part+1,event:ended?'ending':cleared?'clear':spec.family==='adventure'?'sailing':spec.family==='defense'?'dispatch':'investigating',
    campaign:{phase:j.phase,choices:[...j.choices],ending:ended?endingOf(spec,j.choices):-1}};
}
export function campaignReport(value:unknown,spec:CampaignSpec):value is CampaignStats {
  if(!exactCampaign(value,['x','y','hp','score','elapsedMs','result','reason','chapter','event','campaign'])||
    !exactCampaign(value.campaign,['phase','choices','ending'])||!wholeCampaign(value.chapter,1,spec.chapters.length)||
    !wholeCampaign(value.elapsedMs,0,(spec.chapters.length*2-1)*campaignStepMs)||value.elapsedMs%campaignStepMs)return false;
  const cp=parseCampaignCheckpoint({kind:'campaign',part:value.chapter-1,tick:value.elapsedMs/campaignStepMs,phase:value.campaign.phase,choices:value.campaign.choices},spec);
  if(!cp)return false;
  const expected=campaignStats(spec,cp);
  return value.x===0&&value.y===0&&value.hp===1&&value.score===expected.score&&value.result===expected.result&&
    value.reason===expected.reason&&value.event===expected.event&&value.campaign.ending===expected.campaign.ending;
}
