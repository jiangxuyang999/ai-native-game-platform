import { stageStep } from './adventure.ts';
import { stageSize } from './spec.ts';
import type { Defense, DefenseSpec } from './spec.ts';

export type Lane = 0 | 1;
export const lanes = [0, 1] as const;
export const defenseTowers = {
  pulse: { cost: 2, range: 3.7, cooldown: 11, damage: 2, slowFor: 0 },
  anchor: { cost: 2, range: 3.25, cooldown: 18, damage: 1, slowFor: 30 },
} as const;
export type TowerKind = keyof typeof defenseTowers;
export const relayX = 7.4;
export const relayRange = 2.5;
export const relaySwitchTicks = 28;
export const maxDefenseCredits = 24;
export const defenseEndX = 14.7;
export const defenseEvents = ['ready','selected','built','sold','no-credit','cannot-build','wave','intercept','leak','wave-clear',
  'relay','relay-cooling','sector-clear','sector-open','complete','breach','timeout'] as const;
export type DefenseEvent = (typeof defenseEvents)[number];
export type DefensePhase = 'setup' | 'wave' | 'cleared';
export type DefenseAction = { type:'cursor'; lane:Lane; bay:number } | { type:'choose'; kind:TowerKind } |
  { type:'build' } | { type:'advance' } | { type:'relay'; lane:Lane };
export type DefenseResult = 'playing' | 'won' | 'lost';
export type DefenseReason = 'objective' | 'hpZero' | 'timeout';
type Tower = { kind:TowerKind; lane:Lane; bay:number; cooldown:number };
export type WaveUnit = { lane:Lane; x:number; hp:number; maxHp:number; type:'normal'|'scout'|'armored'; slowUntil:number; flashUntil:number };
export type DefenseBeam = { lane:Lane; from:number; to:number; kind:TowerKind|'relay'; until:number };
export interface DefenseState {
  part:number; tick:number; wave:number; waveTick:number; phase:DefensePhase;
  spawned:[number,number]; shields:[number,number]; leaks:[number,number]; credits:number; score:number;
  towers:Tower[]; units:WaveUnit[]; beams:DefenseBeam[];
  relay:Lane; relayNextSwitch:number; relayNextShot:number; selected:{lane:Lane; bay:number}; choice:TowerKind;
  event:DefenseEvent; eventLane:Lane|null; result:DefenseResult; reason:DefenseReason|null;
}
export type DefenseStats = {
  x:number; y:number; hp:number; score:number; elapsedMs:number; result:DefenseResult; reason:DefenseReason|null;
  chapter:number; event:DefenseEvent;
  defense:{ wave:number; phase:DefensePhase; shields:[number,number]; leaks:[number,number]; credits:number;
    relay:Lane; towers:number; eventLane:Lane|null };
};

export function initialDefense(spec:DefenseSpec, part=0, tick=0, score=0):DefenseState {
  const room=spec.rooms[part]!;
  return { part,tick,score,wave:0,waveTick:0,phase:'setup',spawned:[0,0],shields:[...room.protect],leaks:[0,0],credits:room.budget,
    towers:[],units:[],beams:[],relay:0,relayNextSwitch:0,relayNextShot:0,selected:{lane:0,bay:1},choice:'pulse',
    event:part?'sector-open':'ready',eventLane:null,result:'playing',reason:null };
}
export function defenseStats(spec:DefenseSpec,s:DefenseState):DefenseStats {
  const r=spec.rooms[s.part]!;
  return { x:r.bays[s.selected.lane][s.selected.bay]!,y:r.laneRows[s.selected.lane],hp:Math.min(...s.shields),score:s.score,
    elapsedMs:Math.round(s.tick*stageStep),result:s.result,reason:s.reason,chapter:s.part+1,event:s.event,
    defense:{ wave:s.wave+1,phase:s.phase,shields:[...s.shields],leaks:[...s.leaks],credits:s.credits,relay:s.relay,towers:s.towers.length,eventLane:s.eventLane } };
}
const signal = (s:DefenseState,event:DefenseEvent,lane:Lane|null=null) => { s.event=event;s.eventLane=lane; };

function useControl(spec:DefenseSpec,s:DefenseState,action:DefenseAction):DefenseState {
  const room=spec.rooms[s.part]!;
  switch(action.type) {
    case 'cursor':
      if ((action.lane===0 || action.lane===1) && Number.isInteger(action.bay) && room.bays[action.lane][action.bay]!==undefined) {
        s.selected={lane:action.lane,bay:action.bay};signal(s,'selected',action.lane);
      }
      break;
    case 'choose':
      if (Object.hasOwn(defenseTowers,action.kind)) {s.choice=action.kind;signal(s,'selected');}
      break;
    case 'build': {
      const { lane,bay }=s.selected;
      if (s.phase!=='setup') {signal(s,'cannot-build',lane);break;}
      const index=s.towers.findIndex(t=>t.lane===lane&&t.bay===bay);
      if (index!==-1) {
        const t=s.towers.splice(index,1)[0]!;
        s.credits=Math.min(maxDefenseCredits,s.credits+defenseTowers[t.kind].cost);signal(s,'sold',lane);break;
      }
      const cost=defenseTowers[s.choice].cost;
      if (s.credits<cost) {signal(s,'no-credit',lane);break;}
      s.credits-=cost;s.towers.push({lane,bay,kind:s.choice,cooldown:0});signal(s,'built',lane);break;
    }
    case 'relay':
      if ((action.lane!==0 && action.lane!==1) || action.lane===s.relay || s.phase==='cleared') break;
      if (s.phase==='wave' && s.tick<s.relayNextSwitch) {signal(s,'relay-cooling',action.lane);break;}
      s.relay=action.lane;s.relayNextSwitch=s.phase==='wave'?s.tick+relaySwitchTicks:0;signal(s,'relay',action.lane);break;
    case 'advance':
      if (s.phase==='cleared') return initialDefense(spec,s.part+1,s.tick,s.score);
      if (s.phase==='setup') {
        s.phase='wave';s.waveTick=0;s.spawned=[0,0];s.relayNextShot=0;s.relayNextSwitch=0;
        for (const tower of s.towers) tower.cooldown=0;
        signal(s,'wave');
      }
      break;
  }
  return s;
}

function target(s:DefenseState,lane:Lane,x:number,r:number,notAlreadySlowed=false):WaveUnit|undefined {
  let far:WaveUnit|undefined;
  for (const u of s.units) {
    if (u.lane!==lane || u.hp<=0 || Math.abs(u.x-x)>r) continue;
    if (notAlreadySlowed && u.slowUntil>s.tick+10) continue;
    if (!far || u.x>far.x) far=u;
  }
  return far;
}
function hit(s:DefenseState,unit:WaveUnit,from:number,kind:DefenseBeam['kind'],damage:number,slowFor=0) {
  unit.hp=Math.max(0,unit.hp-damage);unit.flashUntil=s.tick+4;
  if (slowFor) unit.slowUntil=Math.max(unit.slowUntil,s.tick+slowFor);
  s.beams.push({lane:unit.lane,from,to:unit.x,kind,until:s.tick+6});
  if (!unit.hp) {s.score++;signal(s,'intercept',unit.lane);}
}

export function stepDefense(spec:DefenseSpec,state:DefenseState,action?:DefenseAction):DefenseState {
  if (state.result!=='playing') return state;
  let s=state;
  s.tick++;
  if(s.tick*stageStep>stageSize.maxSeconds*1000){s.result='lost';s.reason='timeout';signal(s,'timeout');return s;}
  // Prep and cursor input are clocked by the runner only as they are used.
  s.beams=s.beams.filter(beam=>beam.until>s.tick);
  if (action) s=useControl(spec,s,action);
  if (s.phase!=='wave') return s;
  const room=spec.rooms[s.part]!, wave=room.waves[s.wave]!;
  const counts=[wave.north,wave.south] as const;
  const interval=spec.difficulty==='hard'?15:spec.difficulty==='relaxed'?21:18;
  for (const lane of lanes) {
    const index=s.spawned[lane];
    if (index>=counts[lane] || s.waveTick<index*interval+lane*4) continue;
    const type=wave.heavy&&index%3===0?'armored':index%3===1?'scout':'normal';
    const hp=type==='armored'?5:2;
    s.units.push({lane,x:.75,hp,maxHp:hp,type,slowUntil:0,flashUntil:0});s.spawned[lane]++;
  }
  for (const t of s.towers) {
    if (s.tick<t.cooldown) continue;
    const m=defenseTowers[t.kind],x=room.bays[t.lane][t.bay]!;
    const aim=target(s,t.lane,x,m.range,t.kind==='anchor') ?? (t.kind==='anchor'?target(s,t.lane,x,m.range):undefined);
    if (aim) {t.cooldown=s.tick+m.cooldown;hit(s,aim,x,t.kind,m.damage,m.slowFor);}
  }
  if (s.tick>=s.relayNextShot) {
    const aim=target(s,s.relay,relayX,relayRange);
    if (aim) { hit(s,aim,relayX,'relay',1);s.relayNextShot=s.tick+16; }
  }
  s.units=s.units.filter(u=>{
    if (!u.hp) return false;
    const speed=u.type==='scout'?.22:u.type==='armored'?.106:.158;
    u.x+=(s.tick<u.slowUntil?.48:1)*speed;
    if (u.x<defenseEndX) return true;
    s.leaks[u.lane]++;s.shields[u.lane]=Math.max(0,s.shields[u.lane]-1);signal(s,'leak',u.lane);
    return false;
  });
  const breach=s.shields[0]===0?0:s.shields[1]===0?1:null;
  if (breach!==null) {s.result='lost';s.reason='hpZero';signal(s,'breach',breach);return s;}
  s.waveTick++;
  if (s.units.length || counts.some((n,i)=>n!==s.spawned[i])) return s;
  if (s.wave+1===room.waves.length) {
    s.phase='cleared';
    if (s.part+1===spec.rooms.length) {s.result='won';s.reason='objective';signal(s,'complete');}
    else signal(s,'sector-clear');
  } else {
    s.phase='setup';s.wave++;s.credits=Math.min(maxDefenseCredits,s.credits+1);signal(s,'wave-clear');
  }
  return s;
}

export type DefenseProof = { relay:Lane; placed:{lane:Lane;bay:number;kind:TowerKind}[]; ticks:number };

// Bounded conservative search; every positive witness is played through the exact same wave engine.
// No solution found means “not attested by this builder”, not a theorem of impossibility.
export function proveDefense(spec:DefenseSpec,room:Defense):DefenseProof|undefined {
  const single={...spec,rooms:[room]};
  const priority:Lane=room.protect[1]<room.protect[0]?1:0;
  for (const a of [1,2,0,3]) for (const b of [1,2,0,3]) {
    if (room.bays[0][a]===undefined||room.bays[1][b]===undefined) continue;
    const base=[{lane:0 as const,bay:a,kind:'pulse' as const},{lane:1 as const,bay:b,kind:'pulse' as const}];
    const next=lanes.map((lane)=>{
      const primary=base[lane]!.bay;
      const others=room.bays[lane].map((_,i)=>i).filter(i=>i!==primary);
      return others.sort((i,j)=>Math.abs(room.bays[lane][i]!-room.bays[lane][primary]!)-Math.abs(room.bays[lane][j]!-room.bays[lane][primary]!))[0]!;
    });
    const layouts:DefenseProof['placed'][]=[[],[{lane:priority,bay:next[priority]!,kind:'pulse'}],
      lanes.map(lane=>({lane,bay:next[lane]!,kind:'pulse'})), lanes.map(lane=>({lane,bay:next[lane]!,kind:'anchor'})),
      [{lane:priority,bay:next[priority]!,kind:'anchor'}]];
    for (const extra of layouts) for (const relay of [priority, (1-priority) as Lane]) {
      const placed=[...base,...extra];
      if (placed.reduce((n,t)=>n+defenseTowers[t.kind].cost,0)>room.budget) continue;
      let state=initialDefense(single);
      state=stepDefense(single,state,{type:'relay',lane:relay});
      for (const t of placed) {
        state=stepDefense(single,state,{type:'cursor',lane:t.lane,bay:t.bay});
        state=stepDefense(single,state,{type:'choose',kind:t.kind});
        state=stepDefense(single,state,{type:'build'});
      }
      while(state.result==='playing' && state.tick<room.waves.length*440) {
        state=stepDefense(single,state,state.phase==='setup'?{type:'advance'}:undefined);
      }
      if (state.result==='won') return {relay,placed,ticks:state.tick};
    }
  }
  return undefined;
}
