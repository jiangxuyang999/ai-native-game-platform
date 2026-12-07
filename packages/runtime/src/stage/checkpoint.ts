import { adventureStats, initialAdventure, stageClearTicks, stageStep } from './adventure.ts';
import { defenseStats, defenseTowers, initialDefense, maxDefenseCredits } from './defense.ts';
import type { DefenseState, Lane, TowerKind } from './defense.ts';
import { initialMystery, mysteryPlaces, mysteryStats, trueClaim } from './mystery.ts';
import type { MysteryPlace, MysteryState } from './mystery.ts';
import { isAdventure, isDefense, isMystery, stageSize } from './spec.ts';
import type { AdventureSpec, DefenseSpec, MysterySpec, PlayableStageSpec } from './spec.ts';

export type AdventureCheckpoint={kind:'adventure';part:number;tick:number};
export type DefenseCheckpoint={kind:'defense';part:number;tick:number;wave:number;phase:'setup'|'cleared';
  leaks:[number,number];credits:number;score:number;relay:Lane;selected:{lane:Lane;bay:number};choice:TowerKind;
  towers:{kind:TowerKind;lane:Lane;bay:number}[]};
export type MysteryCheckpoint={kind:'mystery';part:number;tick:number;place:MysteryPlace;
  clockPinned:boolean;stampPinned:boolean;drawerOpen:boolean;journalPinned:boolean;resolved:boolean};
export type StageCheckpoint=AdventureCheckpoint|DefenseCheckpoint|MysteryCheckpoint;

function exact(value:unknown,keys:readonly string[]):value is Record<string,unknown> {
  return typeof value==='object'&&value!==null&&Object.getPrototypeOf(value)===Object.prototype&&
    Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
const whole=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&min<=v&&v<=max;
const laneOf=(v:unknown):v is Lane=>v===0||v===1;
const towerKind=(v:unknown):v is TowerKind=>v==='pulse'||v==='anchor';
const capTicks=Math.floor(stageSize.maxSeconds*1000/stageStep);

/** A checkpoint is a small local continuation, never a new source of rules or assets. */
export function parseCheckpoint(raw:unknown,spec:PlayableStageSpec):StageCheckpoint|undefined {
  if(typeof raw!=='object'||raw===null||Object.getPrototypeOf(raw)!==Object.prototype)return;
  const v=raw as Record<string,unknown>;
  if(!whole(v.part,0,spec.rooms.length-1)||!whole(v.tick,1,capTicks))return;
  if(v.kind==='adventure'&&isAdventure(spec)){
    if(!exact(v,['kind','part','tick'])||v.part<1||v.tick<stageClearTicks*v.part)return;
    return {kind:'adventure',part:v.part,tick:v.tick};
  }
  if(v.kind==='mystery'&&isMystery(spec)){
    if(!exact(v,['kind','part','tick','place','clockPinned','stampPinned','drawerOpen','journalPinned','resolved'])||
        typeof v.clockPinned!=='boolean'||typeof v.stampPinned!=='boolean'||typeof v.drawerOpen!=='boolean'||
        typeof v.journalPinned!=='boolean'||typeof v.resolved!=='boolean')return;
    const place=mysteryPlaces.find(p=>p===v.place);
    const nextCase=v.part>0&&place==='clock'&&!v.resolved;
    if(!place || !v.clockPinned&&!v.stampPinned&&!nextCase || v.drawerOpen&&!v.stampPinned || v.journalPinned&&!v.drawerOpen ||
        v.resolved&&(place!=='archive'||!v.clockPinned||!v.journalPinned||v.part+1>=spec.rooms.length))return;
    return {kind:'mystery',part:v.part,tick:v.tick,place,clockPinned:v.clockPinned,stampPinned:v.stampPinned,
      drawerOpen:v.drawerOpen,journalPinned:v.journalPinned,resolved:v.resolved};
  }
  if(v.kind!=='defense'||!isDefense(spec)||!exact(v,['kind','part','tick','wave','phase','leaks','credits','score','relay','selected','choice','towers']))return;
  const room=spec.rooms[v.part]!;
  if(!whole(v.wave,0,room.waves.length-1)||(v.phase!=='setup'&&v.phase!=='cleared')||
    v.phase==='cleared'&&(v.part+1===spec.rooms.length||v.wave+1!==room.waves.length)||
    !laneOf(v.relay)||!towerKind(v.choice)||!exact(v.selected,['lane','bay'])||!laneOf(v.selected.lane)||
    !whole(v.selected.bay,0,room.bays[v.selected.lane].length-1)||!Array.isArray(v.towers)||v.towers.length>8||
    !Array.isArray(v.leaks)||v.leaks.length!==2||!whole(v.leaks[0],0,room.protect[0]-1)||!whole(v.leaks[1],0,room.protect[1]-1)||
    !whole(v.credits,0,maxDefenseCredits)||!whole(v.score,0,576))return;
  const towers:DefenseCheckpoint['towers']=[], seen=new Set<string>();let spending=0;
  for(const t of v.towers as unknown[]) {
    if(!exact(t,['kind','lane','bay'])||!towerKind(t.kind)||!laneOf(t.lane)||!whole(t.bay,0,room.bays[t.lane].length-1))return;
    const id=`${t.lane}/${t.bay}`;if(seen.has(id))return;seen.add(id);
    towers.push({kind:t.kind,lane:t.lane,bay:t.bay});spending+=defenseTowers[t.kind].cost;
  }
  if(v.credits+spending!==room.budget+v.wave)return;
  const [upper,lower]=v.leaks as [number,number],completed=room.waves.slice(0,v.wave+Number(v.phase==='cleared'));
  const units=completed.reduce((sum,w)=>[sum[0]!+w.north,sum[1]!+w.south],[0,0]);
  const priorUnits=spec.rooms.slice(0,v.part).reduce((n,r)=>n+r.waves.reduce((sum,w)=>sum+w.north+w.south,0),0);
  const caught=units[0]!+units[1]!-upper-lower;
  if(upper>units[0]!||lower>units[1]!||!whole(v.score,caught,caught+priorUnits))return;
  return {kind:'defense',part:v.part,tick:v.tick,wave:v.wave,phase:v.phase,leaks:[upper,lower],credits:v.credits,score:v.score,relay:v.relay,
    selected:{lane:v.selected.lane,bay:v.selected.bay},choice:v.choice,towers};
}

export function restoreAdventure(spec:AdventureSpec,cp:StageCheckpoint|null) {
  return cp?.kind==='adventure'?initialAdventure(spec,cp.part,cp.tick):initialAdventure(spec);
}
export function makeDefenseCheckpoint(s:DefenseState):DefenseCheckpoint|null {
  if(s.phase==='wave'||s.result!=='playing')return null;
  return {kind:'defense',part:s.part,tick:s.tick,wave:s.wave,phase:s.phase,leaks:[...s.leaks],credits:s.credits,score:s.score,relay:s.relay,
    selected:{...s.selected},choice:s.choice,towers:s.towers.map(({kind,lane,bay})=>({kind,lane,bay}))};
}
export function restoreDefense(spec:DefenseSpec,cp:StageCheckpoint|null):DefenseState {
  if(cp?.kind!=='defense')return initialDefense(spec);
  const state=initialDefense(spec,cp.part,cp.tick,cp.score),room=spec.rooms[cp.part]!;
  return {...state,wave:cp.wave,phase:cp.phase,leaks:[...cp.leaks],shields:[room.protect[0]-cp.leaks[0],room.protect[1]-cp.leaks[1]],
    credits:cp.credits,relay:cp.relay,selected:{...cp.selected},choice:cp.choice,towers:cp.towers.map(t=>({...t,cooldown:0})),
    event:cp.phase==='cleared'?'sector-clear':cp.wave>0?'wave-clear':cp.part?'sector-open':'ready'};
}
export function makeMysteryCheckpoint(s:MysteryState):MysteryCheckpoint|null {
  if(s.result!=='playing'||(!s.clockPinned&&!s.stampPinned&&!(s.part>0&&s.event==='new-case')))return null;
  const {part,tick,place,clockPinned,stampPinned,drawerOpen,journalPinned}=s;
  return {kind:'mystery',part,tick,place,clockPinned,stampPinned,drawerOpen,journalPinned,resolved:s.phase==='resolved'};
}
export function restoreMystery(spec:MysterySpec,cp:StageCheckpoint|null):MysteryState {
  if(cp?.kind!=='mystery')return initialMystery();
  const r=spec.rooms[cp.part]!;
  const {place,clockPinned,stampPinned,drawerOpen,journalPinned,resolved}=cp;
  return {...initialMystery(cp.part,cp.tick),place,clockPinned,stampPinned,drawerOpen,journalPinned,
    dial:clockPinned?r.clockDelta:0,row:journalPinned?r.order:0,tagFlipped:clockPinned,stampFlipped:stampPinned,
    event:resolved?'resolved':clockPinned||stampPinned?'station':'new-case', phase:resolved?'resolved':'search',lastClaim:resolved?trueClaim(r):null};
}
export function expectedStageStart(spec:PlayableStageSpec,cp:StageCheckpoint|null){
  return isDefense(spec)?defenseStats(spec,restoreDefense(spec,cp)):isMystery(spec)?mysteryStats(restoreMystery(spec,cp)):
    adventureStats(restoreAdventure(spec,cp));
}
