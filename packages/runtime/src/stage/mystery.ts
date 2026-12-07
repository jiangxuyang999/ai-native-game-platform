import type { Mystery, MysterySpec } from './spec.ts';
import { stageSize } from './spec.ts';
import { stageStep } from './adventure.ts';

export const mysteryPlaces=['clock','stamp','archive'] as const;
export type MysteryPlace=(typeof mysteryPlaces)[number];
export type Claim='before'|'after';
export const mysteryEvents=['ready','station','inspected','tag-flipped','calibration-note','dial','offset-mismatch','clock-recorded',
  'stamp-recorded','missing-stamp','drawer-open','overlay','wrong-batch','journal-recorded','evidence-gap','contradiction',
  'resolved','new-case','complete','timeout'] as const;
export type MysteryEvent=(typeof mysteryEvents)[number];
export type MysteryAction={type:'travel';place:MysteryPlace}|{type:'inspect'}|{type:'adjust';value:number}|
  {type:'overlay';row:0|1}|{type:'pin'}|{type:'handover'}|{type:'submit';claim:Claim}|{type:'advance'};
export type MysteryState={
  part:number;tick:number;place:MysteryPlace;dial:number;row:0|1;tagFlipped:boolean;stampFlipped:boolean;drawerOpen:boolean;
  clockPinned:boolean;stampPinned:boolean;journalPinned:boolean; event:MysteryEvent; lastClaim:Claim|null; phase:'search'|'resolved';
  result:'playing'|'won'|'lost'; reason:'objective'|'timeout'|null;
};
export type MysteryStats={
  x:number;y:number;hp:1;score:number;elapsedMs:number;chapter:number;event:MysteryEvent;result:MysteryState['result'];reason:MysteryState['reason'];
  mystery:{place:MysteryPlace;dial:number;row:0|1;tagFlipped:boolean;stampFlipped:boolean;drawerOpen:boolean;
    clockPinned:boolean;stampPinned:boolean;journalPinned:boolean;lastClaim:Claim|null;phase:MysteryState['phase']};
};

export const referenceStamp=(room:Mystery)=>room.stamp-room.clockDelta;
export const trueClaim=(room:Mystery):Claim=>referenceStamp(room)<room.departure?'before':'after';
export const caseTime=(minutes:number)=>`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
export const decoyBatch=(r:Mystery)=>r.batch.replace(/\d$/u, digit=>String((Number(digit)+1)%10));
export const decoyDeparture=(r:Mystery)=>r.departure+3;
export function initialMystery(part=0,tick=0):MysteryState {
  return {part,tick,place:'clock',dial:0,row:0,tagFlipped:false,stampFlipped:false,drawerOpen:false,
    clockPinned:false,stampPinned:false,journalPinned:false,event:part?'new-case':'ready',lastClaim:null,phase:'search',result:'playing',reason:null};
}
export function mysteryStats(s:MysteryState):MysteryStats {
  const { place,dial,row,tagFlipped,stampFlipped,drawerOpen,clockPinned,stampPinned,journalPinned,lastClaim,phase }=s;
  const score=Number(clockPinned)+Number(stampPinned)+Number(journalPinned);
  return { x:mysteryPlaces.indexOf(place)+1,y:score,hp:1,score,elapsedMs:Math.round(s.tick*stageStep),chapter:s.part+1,
    event:s.event,result:s.result,reason:s.reason,mystery:{ place,dial,row,tagFlipped,stampFlipped,drawerOpen,clockPinned,stampPinned,journalPinned,lastClaim,phase } };
}
const report=(s:MysteryState,event:MysteryEvent)=>({...s,event});

export function stepMystery(spec:MysterySpec,state:MysteryState,a:MysteryAction):MysteryState {
  if(state.result!=='playing')return state;
  const s={...state,tick:state.tick+1},r=spec.rooms[s.part]!;
  if(s.tick*stageStep>stageSize.maxSeconds*1000)return {...s,result:'lost',reason:'timeout',event:'timeout'};
  if(s.phase==='resolved')return a.type==='advance'?initialMystery(s.part+1,s.tick):s;
  switch(a.type){
    case 'travel': return mysteryPlaces.includes(a.place)?{...s,place:a.place,event:'station'}:s;
    case 'inspect':
      if(s.place==='clock')return {...s,tagFlipped:!s.tagFlipped,event:s.tagFlipped?'inspected':'calibration-note'};
      if(s.place==='stamp')return {...s,stampFlipped:!s.stampFlipped,event:'tag-flipped'};
      return report(s,s.drawerOpen?'inspected':'missing-stamp');
    case 'adjust':
      if(s.place!=='clock'||!Number.isInteger(a.value))return s;
      return {...s,dial:Math.min(9,Math.max(-9,a.value)),event:'dial'};
    case 'handover':
      if(s.place!=='archive')return s;
      return s.stampPinned?{...s,drawerOpen:true,event:'drawer-open'}:report(s,'missing-stamp');
    case 'overlay':
      if(s.place!=='archive'||!s.drawerOpen||a.row!==0&&a.row!==1)return s;
      return {...s,row:a.row,event:'overlay'};
    case 'pin':
      if(s.place==='clock'){
        if(!s.tagFlipped)return report(s,'evidence-gap');
        if(s.dial!==r.clockDelta)return report(s,'offset-mismatch');
        return {...s,clockPinned:true,event:'clock-recorded'};
      }
      if(s.place==='stamp')return !s.stampFlipped?report(s,'evidence-gap'):{...s,stampPinned:true,event:'stamp-recorded'};
      if(!s.drawerOpen)return report(s,'missing-stamp');
      return s.row===r.order?{...s,journalPinned:true,event:'journal-recorded'}:report(s,'wrong-batch');
    case 'submit': {
      if(s.place!=='archive'||(a.claim!=='before'&&a.claim!=='after'))return s;
      const attempt={...s,lastClaim:a.claim};
      if(!s.clockPinned||!s.stampPinned||!s.journalPinned)return report(attempt,'evidence-gap');
      if(a.claim!==trueClaim(r))return report(attempt,'contradiction');
      if(s.part+1<spec.rooms.length)return {...attempt,phase:'resolved',event:'resolved'};
      return {...attempt,phase:'resolved',result:'won',reason:'objective',event:'complete'};
    }
    case 'advance':return s;
  }
}

export function proveMystery(spec:MysterySpec,r:Mystery):number|undefined {
  const local={...spec,rooms:[r]};let s=initialMystery();
  const act=(a:MysteryAction)=>{s=stepMystery(local,s,a);return s.event;};
  act({type:'travel',place:'archive'});
  if(act({type:'submit',claim:'before'})!=='evidence-gap'||act({type:'handover'})!=='missing-stamp')return;
  act({type:'travel',place:'clock'});act({type:'inspect'});
  if(act({type:'pin'})!=='offset-mismatch')return;
  act({type:'adjust',value:r.clockDelta});if(act({type:'pin'})!=='clock-recorded')return;
  act({type:'travel',place:'stamp'});act({type:'inspect'});if(act({type:'pin'})!=='stamp-recorded')return;
  if(act({type:'travel',place:'archive'})!=='station'||act({type:'handover'})!=='drawer-open')return;
  act({type:'overlay',row:(1-r.order) as 0|1});if(act({type:'pin'})!=='wrong-batch')return;
  act({type:'overlay',row:r.order});if(act({type:'pin'})!=='journal-recorded')return;
  const correct=trueClaim(r),incorrect=correct==='before'?'after':'before';
  if(act({type:'submit',claim:incorrect})!=='contradiction')return;
  if(act({type:'submit',claim:correct})!=='complete'||s.result!=='won')return;
  return s.tick;
}
