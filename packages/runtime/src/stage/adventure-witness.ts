import { initialAdventure, noInput, stageClearTicks, stageStep, stepAdventure } from './adventure.ts';
import type { AdventureState, StageInput } from './adventure.ts';
import { gridPath, stageSize } from './spec.ts';
import type { Adventure, AdventureSpec, Cell } from './spec.ts';

export type AdventureWitness={ticks:number;defeated:number;remainingLife:number};
const toTile = (p:Cell):Cell => ({x:Math.floor(p.x),y:Math.floor(p.y)});
const distance = (a:Cell,b:Cell) => Math.hypot(a.x-b.x,a.y-b.y);
const center = (cell:Cell):Cell => ({x:cell.x+.5,y:cell.y+.5});
// Bounded replay, not a full search or a claim about average human difficulty.
const maxWitnessTicks=1500;

function simulate(spec:AdventureSpec,room:Adventure,dash:boolean,reverseEnemies:boolean,limit:number):AdventureWitness|undefined {
  let s:AdventureState=initialAdventure(spec);
  const active=()=>s.result==='playing'&&s.tick<limit;
  function push(input:Partial<StageInput>={}) {
    if(active()) s=stepAdventure(spec,s,{...noInput,...input});
  }
  function walk(tile:Cell,withDash=dash) {
    if(!gridPath(room.terrain,toTile(s.hero),tile))return false;
    const destination=center(tile);
    push({target:destination,dash:withDash});
    while(active()&&distance(s.hero,destination)>.24)push({dash:withDash});
    return active();
  }
  function fight() {
    const opponents=reverseEnemies?[...s.foes].reverse():s.foes;
    for(const foe of opponents){
      while(active()&&foe.life){
        const cell=toTile(foe);
        const aim=s.target&&toTile(s.target);
        const target=!aim||cell.x!==aim.x||cell.y!==aim.y?center(cell):undefined;
        push({target,attack:true,dash:dash&&distance(s.hero,foe)>1.4});
      }
      if(!active())return false;
    }
    return true;
  }
  if(room.goal==='escort'){
    if(!walk(room.guide))return;
    push({interact:true});if(!s.following)return;
    if(!walk(room.exit,false))return;
    const exit=center(room.exit);
    while(active()&&distance(s.guide,exit)>=1.28)push();
  }else if(room.goal==='clear'){
    if(!fight()||!walk(room.exit))return;
  }else{
    if(!walk(room.cache))return;
    push({interact:true});if(!s.item||!walk(room.exit))return;
  }
  push({interact:true});
  if(s.result==='won')return {ticks:s.tick,defeated:s.kills,remainingLife:s.life};
}

/** Each witness uses only public controls of the same engine the browser runs. */
export function proveAdventureRoom(full:AdventureSpec,room:Adventure,transitionTicks=0):AdventureWitness|undefined {
  const local={...full,rooms:[room]};
  const limit=Math.min(maxWitnessTicks,Math.floor((room.deadline||stageSize.maxSeconds)*1000/stageStep)-transitionTicks);
  return simulate(local,room,false,false,limit)??simulate(local,room,true,false,limit)??
    (room.goal==='clear'?simulate(local,room,true,true,limit):undefined);
}
export function proveAdventure(spec:AdventureSpec):AdventureWitness[]|undefined {
  const result:AdventureWitness[]=[];
  // Non-final rooms still consume the transition ticks under their local limit.
  for(const [i,room] of spec.rooms.entries()) {
    const route=proveAdventureRoom(spec,room,i<spec.rooms.length-1?stageClearTicks:0);
    if(!route)return;result.push(route);
  }
  const roomTransitions=(spec.rooms.length-1)*stageClearTicks;
  if((result.reduce((n,r)=>n+r.ticks,0)+roomTransitions)*stageStep>stageSize.maxSeconds*1000)return;
  return result;
}
