import { gridPath, onFloor, stageSize } from './spec.ts';
import type { Adventure, AdventureSpec, Cell, Foe, StageSpec } from './spec.ts';

export const stageStep = 1000/30;
export const stageClearTicks = 24;
export const stageEvents = ['start','locked','blocked-route','too-far','escort','item','heal','hit','evade','clear-room','restored','complete','timeout','fallen'] as const;
export type StageEvent = (typeof stageEvents)[number];
export const stageReasons = ['objective','hpZero','timeout'] as const;
export type StageStats = { x:number; y:number; hp:number; score:number; elapsedMs:number; result:'playing'|'won'|'lost';
  reason:(typeof stageReasons)[number]|null; chapter:number; event:StageEvent };
export type StageInput = { dx:number; dy:number; attack:boolean; dash:boolean; interact:boolean; target?:Cell };
export const noInput: StageInput = { dx:0,dy:0,attack:false,dash:false,interact:false };
export type Actor = Cell & { fx:number; fy:number; moving:boolean };
export type Enemy = Actor & { kind:Foe['kind']; life:number; cooldown:number; windup:number; rush:number; flash:number };
export type Bolt = { x:number; y:number; dx:number; dy:number; ttl:number };
export interface AdventureState {
  readonly type:'adventure'; part:number; tick:number; age:number; hero:Actor; guide:Actor; following:boolean; item:boolean;
  life:number; maxLife:number; kills:number; result:StageStats['result']; reason:StageStats['reason']; event:StageEvent;
  eventUntil:number; clearTicks:number; strike:number; dash:number; invincible:number; foes:Enemy[]; bolts:Bolt[]; target?:Cell;
}
const center = (p:Cell):Actor => ({ x:p.x+.5,y:p.y+.5,fx:1,fy:0,moving:false });
const tile = (a:Cell):Cell => ({x:Math.floor(a.x),y:Math.floor(a.y)});
const dist = (a:Cell,b:Cell) => Math.hypot(a.x-b.x,a.y-b.y);
export const adventureLife = (spec:StageSpec) => spec.difficulty==='relaxed'?9:spec.difficulty==='hard'?5:7;

export function initialAdventure(spec:AdventureSpec, part=0, tick=0):AdventureState {
  const room = spec.rooms[part]!;
  const hp=adventureLife(spec);
  return { type:'adventure', part, tick, age:0, hero:center(room.start),guide:center(room.guide), following:false,item:false,
    life:hp,maxLife:hp,kills:0,result:'playing',reason:null,event:'start',eventUntil:tick+100,clearTicks:0,strike:0,dash:0,invincible:0,
    foes:room.foes.map((f,i) => ({...center(f), kind:f.kind, life:f.kind==='charger'?2:3,cooldown:35+i*19,windup:0,rush:0,flash:0})), bolts:[] };
}
export function adventureStats(state:AdventureState):StageStats {
  return { x:state.hero.x,y:state.hero.y,hp:state.life,score:state.kills,elapsedMs:Math.round(state.tick*stageStep),
    result:state.result,reason:state.reason,chapter:state.part+1,event:state.event };
}
function notify(s:AdventureState,event:StageEvent,ticks=85) { s.event=event; s.eventUntil=s.tick+ticks; }
function passable(room:Adventure,p:Cell,r=.19) {
  return [-r,r].every(dx=>[-r,r].every(dy=>onFloor(room.terrain,Math.floor(p.x+dx),Math.floor(p.y+dy))));
}
function move(room:Adventure,a:Actor,dx:number,dy:number,speed:number) {
  if (!dx&&!dy) { a.moving=false; return; }
  const divisor=Math.max(1,Math.hypot(dx,dy));
  const nx=a.x+dx*speed/divisor,ny=a.y+dy*speed/divisor;
  a.fx=dx/divisor; a.fy=dy/divisor;
  a.moving=false;
  if (passable(room,{x:nx,y:a.y})) { a.moving ||= nx!==a.x; a.x=nx; }
  if (passable(room,{x:a.x,y:ny})) { a.moving ||= ny!==a.y; a.y=ny; }
}
function steer(room:Adventure, from:Actor, goal:Cell):[number,number] {
  const p=gridPath(room.terrain,tile(from),tile(goal))?.[0];
  if (!p) return [goal.x-from.x,goal.y-from.y];
  const t=tile(from), cx=t.x+.5,cy=t.y+.5;
  if (p.x!==t.x && Math.abs(cy-from.y)>.13) return [0,(cy-from.y)*7];
  if (p.y!==t.y && Math.abs(cx-from.x)>.13) return [(cx-from.x)*7,0];
  return [p.x+.5-from.x,p.y+.5-from.y];
}
function hurt(s:AdventureState) {
  if (s.invincible || s.result!=='playing') return;
  s.life=Math.max(0,s.life-1); s.invincible=45;
  if (!s.life) { s.reason='hpZero'; s.result='lost'; notify(s,'fallen'); }
  else notify(s,'hit');
}
function attack(s:AdventureState) {
  s.strike=12;
  for (const e of s.foes) {
    if (!e.life || dist(s.hero,e)>1.18) continue;
    e.life-=1; e.flash=7; e.windup=0; e.rush=0; e.cooldown=46;
    if (!e.life) {
      s.kills++;
      if (s.kills%2===0 && s.life<s.maxLife) { s.life++; notify(s,'heal'); }
    }
  }
}
export function stepAdventure(spec:AdventureSpec,s:AdventureState,input:StageInput):AdventureState {
  if (s.result!=='playing') return s;
  s.tick++; s.age++;
  if (s.age*stageStep>1000*(spec.rooms[s.part]!.deadline || stageSize.maxSeconds) || s.tick*stageStep>stageSize.maxSeconds*1000) {
    s.result='lost'; s.reason='timeout'; notify(s,'timeout'); return s;
  }
  if (s.clearTicks) return --s.clearTicks===0 ? initialAdventure(spec,s.part+1,s.tick) : s;
  const room=spec.rooms[s.part]!;
  if (s.invincible) s.invincible--;
  if (s.strike) s.strike--;
  if (s.dash) s.dash--;
  if (input.target) {
    const goal=tile(input.target);
    // Snap to the traversable center, not to a wall's collision margin.
    if (gridPath(room.terrain,tile(s.hero),goal)) s.target={x:goal.x+.5,y:goal.y+.5};
    else { s.target=undefined;notify(s,'blocked-route',60); }
  }
  if (input.dx||input.dy||s.target&&dist(s.hero,s.target)<=.16) s.target=undefined;
  const direction=s.target ? steer(room,s.hero,s.target) : [input.dx,input.dy] as const;
  if (input.dash&&!s.dash) { s.dash=35;s.invincible=Math.max(s.invincible,10);notify(s,'evade',20); }
  move(room,s.hero,direction[0],direction[1],s.dash>25?.235:.125);
  if (s.following && dist(s.guide,s.hero)>.60) {
    const [dx,dy]=steer(room,s.guide,s.hero);
    move(room,s.guide,dx,dy,.113);
  } else s.guide.moving=false;
  if (input.attack&&!s.strike) attack(s);
  for (const e of s.foes) {
    if (!e.life) continue;
    e.moving=false;
    if (e.flash) e.flash--;
    if (e.rush) {
      e.rush--;
      move(room,e,e.fx,e.fy,.205);
      if (dist(e,s.hero)<.45) hurt(s);
      continue;
    }
    if (e.windup) {
      e.windup--;
      if (!e.windup) {
        if (e.kind==='charger') e.rush=13;
        else if (s.bolts.length<24) s.bolts.push({x:e.x,y:e.y,dx:e.fx*.21,dy:e.fy*.21,ttl:35});
        e.cooldown=e.kind==='charger'?67:83;
      }
      continue;
    }
    const d=dist(e,s.hero);
    if (e.cooldown) e.cooldown--;
    if (!e.cooldown && d< (e.kind==='charger'?3.5:5.9) && d>.05) {
      e.fx=(s.hero.x-e.x)/d; e.fy=(s.hero.y-e.y)/d; e.windup=e.kind==='charger'?20:28;
    } else if (e.kind==='charger' && d<4 && d>.70 && e.cooldown<38) {
      const [dx,dy]=steer(room,e,s.hero); move(room,e,dx,dy,.033);
    }
  }
  s.bolts=s.bolts.filter(b=>{
    b.x+=b.dx; b.y+=b.dy;
    if (--b.ttl<=0 || !onFloor(room.terrain,Math.floor(b.x),Math.floor(b.y))) return false;
    if (dist(b,s.hero)<.36) { hurt(s);return false; }
    return true;
  });
  if (!input.interact || s.result!=='playing') return s;
  if (dist(s.hero,center(room.exit))<1.0) {
    const ok = room.goal==='clear' ? s.foes.every(e=>!e.life) : room.goal==='escort' ? s.following && dist(s.guide,center(room.exit))<1.28 : s.item;
    if (!ok) notify(s,'locked');
    else if (s.part===spec.rooms.length-1) { s.result='won';s.reason='objective';notify(s,'complete'); }
    else { s.clearTicks=stageClearTicks;notify(s,room.goal==='restore'?'restored':'clear-room'); }
  } else if (!s.following && dist(s.hero,s.guide)<1.02) {
    if (room.goal==='escort') { s.following=true;notify(s,'escort'); }
    else { if (s.life<s.maxLife) {s.life=Math.min(s.maxLife,s.life+2);notify(s,'heal');} else notify(s,'start'); }
  } else if (!s.item && dist(s.hero,center(room.cache))<1.02) {
    s.item=true;
    if (room.goal==='escort' || room.goal==='clear') s.life=Math.min(s.maxLife,s.life+2);
    notify(s,'item');
  } else notify(s,'too-far',60);
  return s;
}
