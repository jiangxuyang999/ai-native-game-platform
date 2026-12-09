import { chooseRogueUpgrade, rogueUpgradeChoices, buyRogue, freshRogue, installRogueModule, repairRogue, rogueMaxHp, rogueMoveSpeed, rogueSurgeTicks, startRogueWave, tickRogue } from './engine.ts';
import type { Point, RogueInput, RogueModule, RogueState } from './engine.ts';
import { rogueArena, rogueTickMs } from './spec.ts';
import type { RogueSpec } from './spec.ts';

export const rogueControlTicks = 6;
export const proofRoutes = ['bulwark','volley'] as const;
export type ProofRoute = typeof proofRoutes[number];
export type RogueTape = { purchases: string[][]; controls: RogueInput[][] };
const dir = [{x:1,y:0},{x:1,y:1},{x:0,y:1},{x:-1,y:1},{x:-1,y:0},{x:-1,y:-1},{x:0,y:-1},{x:1,y:-1},{x:0,y:0}];
const distance = (a:Point,b:Point) => Math.hypot(a.x-b.x,a.y-b.y);
const { w, h } = rogueArena;
const items = { bulwark: ['sweep','plating','arc','magnet'], volley: ['mortar','repeater','drive','amplifier'] } as const;
export const proofModules = { bulwark:'winch', volley:'phasecoil' } as const satisfies Record<ProofRoute,RogueModule>;

function buyFor(spec:RogueSpec, s:RogueState, route:ProofRoute, log:string[]) {
  if (s.cash > 6 && s.hp <= rogueMaxHp(s) - 8 && repairRogue(spec,s)) log.push('repair');
  const module = proofModules[route];
  if (installRogueModule(s,module)) log.push(`module:${module}`);
  const priority = [...items[route]] as string[];
  // Specialize before branching out. The authored starter is always kept.
  const arsenal = route === 'bulwark' ? ['sweep','arc'] : ['mortar','repeater'];
  if (!arsenal.some(id => s.ranks[id as keyof typeof s.ranks] > 0)) priority.splice(1, 0, arsenal[1]!);
  for (const id of new Set(priority)) if (buyRogue(s,id)) log.push(id);
}

// A reproducible avoidance policy, not a claim about human difficulty. Keeps
// projectiles/charges in its cost field and may approach live enemies for damage.
function control(s:RogueState, route:ProofRoute):RogueInput {
  const me=s.player;
  const target=s.foes.filter(e=>e.born<=s.tick).reduce<typeof s.foes[number]|undefined>((best,e)=>
    !best||e.kind==='overseer'||(best.kind!=='overseer'&&distance(me,e)<distance(me,best)) ? e : best,undefined);
  const nearDrops=s.scrap.map(p=>({p,d:distance(me,p)})).sort((a,b)=>a.d-b.d).slice(0,4);
  const close=s.foes.filter(e=>distance(e,me)<330), threats=s.shots.filter(p=>p.hostile&&distance(p,me)<270);
  const walk=rogueMoveSpeed(s);
  const charged=rogueSurgeTicks(s)>0;
  const coilOpportunity=s.module==='phasecoil'&&!charged&&target&&distance(me,target)<280;
  let result:RogueInput={x:0,y:0,dash:false}, best=-Infinity;
  const risk=(p:Point,t:number)=>{
    let n=0;
    for (const e of close) {
      const v=distance(e,me)||1;
      const charge=e.kind==='lancer'&&(e.wind||e.stun>s.tick);
      const f=charge ? (e.stun>s.tick?345:170) : e.kind==='spitter' ? 40 : 95;
      const x=e.x+t*f*(charge?e.ax:(me.x-e.x)/v), y=e.y+t*f*(charge?e.ay:(me.y-e.y)/v);
      const d=Math.hypot(x-p.x,y-p.y), r=e.r+19;
      n+=d<r?22+(r-d)*0.15:d<r+26?(r+26-d)*0.23:0;
    }
    for (const b of threats) {
      const d=Math.hypot(b.x+b.vx*t-p.x,b.y+b.vy*t-p.y);
      if(d<32)n+=(32-d)*0.83;
    }
    return n;
  };
  const danger=risk(me,0.16);
  for(const v of dir) {
    for(const dash of ((danger>11||coilOpportunity)&&s.tick>=s.dashReady&&(v.x||v.y)?[false,true]:[false])) {
      const scale=Math.hypot(v.x,v.y)||1, dx=v.x/scale, dy=v.y/scale;
      const at=(t:number) => {
        const pixels=walk*t+(dash?Math.min(0.2,t)*(630-walk):0);
        return {x:Math.max(37,Math.min(w-37,me.x+dx*pixels)),y:Math.max(37,Math.min(h-37,me.y+dy*pixels))};
      };
      const spot=at(0.26);
      let merit=-risk(spot,0.26)*1.5-(dash?3+risk(at(0.36),0.36):risk(at(0.12),0.12));
      merit-=0.008*distance(spot,{x:w/2,y:h/2});
      const edge=Math.min(spot.x-37,w-37-spot.x,spot.y-37,h-37-spot.y);
      if(edge<75)merit-=(75-edge)*0.045;
      if(target) {
        const d=distance(target,spot);
        const bladeOnly=s.ranks.sweep>0 && !(s.ranks.arc||s.ranks.repeater||s.ranks.mortar);
        const preferred=bladeOnly?74:route==='bulwark'?117:s.ranks.arc?128:162;
        merit-=Math.abs(d-preferred)*(target.kind==='overseer'?0.038:0.020);
      }
      if(dash&&coilOpportunity&&target&&distance(target,spot)<230)merit+=6.5;
      if (nearDrops.length) merit+=Math.max(...nearDrops.map(({p})=>Math.max(-2,(120-distance(p,spot))*(route==='bulwark'?0.044:0.032))*Math.min(2,p.value)));
      merit+=dx*s.facing.x*0.25+dy*s.facing.y*0.25;
      if(merit>best){best=merit;result={...v,dash};}
    }
  }
  return result;
}

export function proveRogue(spec:RogueSpec, route:ProofRoute | 'stationary', opts:{tape?:boolean; signal?:AbortSignal; upgrades?:boolean}={}) {
  const s=freshRogue(spec), tape:RogueTape={purchases:[],controls:[]};
  const perWave: { wave:number; hp:number; picked:number; kills:number }[]=[];
  const spent=new Set<string>();
  for (let i=0;i<spec.waves.length;i++) {
    opts.signal?.throwIfAborted();
    if(s.phase==='lost'||s.phase==='won')break;
    const commands:string[]=[], controls:RogueInput[]=[];
    if(opts.upgrades && s.phase==='shop') {
      const choices=rogueUpgradeChoices(spec,s);
      const priority=route==='bulwark'?['guard','salvage','scope','power','stride','haste']:['power','haste','stride','scope','salvage','guard'];
      const chosen=priority.find(id=>choices.includes(id as typeof choices[number])) as typeof choices[number]|undefined;
      if(chosen && chooseRogueUpgrade(spec,s,chosen)) commands.push(`upgrade:${chosen}`);
    }
    buyFor(spec,s,route==='stationary'?'volley':route,commands);
    for(const id of commands)if(id!=='repair')spent.add(id);
    startRogueWave(spec,s);
    while(s.phase==='fight'){
      const input=route==='stationary'?{x:0,y:0,dash:false}:control(s,route);
      if(opts.tape)controls.push(input);
      for(let t=0;t<rogueControlTicks&&s.phase==='fight';t++)tickRogue(spec,s,{...input,dash:t===0&&input.dash});
    }
    if(opts.tape){tape.purchases.push(commands);tape.controls.push(controls);}
    perWave.push({wave:i+1,hp:s.hp,picked:s.picked,kills:s.kills});
  }
  return { route, won:s.phase==='won', failedWave:s.phase==='lost'?s.wave+1:undefined, hp:s.hp, bossDead:s.bossDead,
    reason:s.reason, module:s.module, boostedAttacks:s.boostedAttacks,
    kills:s.kills, picked:s.picked, dashes:s.dashes, seconds:Math.round(s.tick*rogueTickMs/1000),
    purchases:[...spent].sort(), perWave, tape:opts.tape?tape:undefined };
}
