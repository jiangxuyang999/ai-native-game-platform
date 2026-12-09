import { chartFoes, chartPositions } from './spec.ts';
import type { Position, SailChapter, SailSpec, SailTask } from './spec.ts';
import type { Vote } from './journey.ts';

export const headings=[[0,-1],[1,0],[0,1],[-1,0]] as const;
export type Heading=0|1|2|3;
const directions=[0,1,2,3] as const;
export type SailInput={type:'move';dir:Heading}|{type:'dial';delta:-1|1}|{type:'scan'|'action'|'rope'|'shoot'|'wait'};
export type Flotsam=Position & {kind:'flare'|'patch'};
type SeaFoe=Position & {kind:'m'|'p'|'Z';hp:number;flash:number};
// Local to the current voyage; campaign artifacts and checkpoints do not store combat state.
type BossBeats=1|2;
export type SailBoss={phase:'wired'}|{phase:'guard'}|{phase:'tell';at:Position;beats:BossBeats}|{phase:'exposed';beats:BossBeats};
export type SailState={x:number;y:number;heading:Heading;hp:number;maxHp:number;task:number;turn:number;lit:number;dial:number;open:number;
  tow:Position|null;trail:Position[];rope:'long'|'short';foes:SeaFoe[];boss:SailBoss|null;loot:Flotsam[];flares:number;taken:number;recovered:string[];shots:number;cleared:boolean;last:string};
export const distance=(a:Position,b:Position)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y);
const vectors:Partial<Record<string,Heading>>={'^':0,'>':1,'v':2,'<':3};
export const sailPerks=(votes:readonly Vote[])=>({sounder:votes[0]===1,winch:votes[0]===0,amplified:votes[1]===0,rest:votes[1]===1,houses:votes[2]===0});
export function sailTask(room:SailChapter,s:SailState,part:number,votes:readonly Vote[]):SailTask|undefined {
  const task=room.tasks[s.task];
  return task&&part===7&&votes[2]===1&&task.at==='h'&&task.op==='tow'?{...task,at:'i',title:'接上公渡的船尾缆',hint:'按港务会安排，从西侧把公渡拖进双灯。'}:task;
}
export function startSail(spec:SailSpec,part:number,votes:readonly Vote[]):SailState {
  const room=spec.chapters[part]!, spots=chartPositions(room.map), perks=sailPerks(votes), hp=(spec.difficulty==='hard'?8:spec.difficulty==='relaxed'?14:11)+(perks.rest?2:0);
  const foes=chartFoes(room.map).map(f=>({...f,hp:f.kind==='Z'?9:f.kind==='m'?2:3,flash:0}));
  return {...spots['@']!,heading:1,hp,maxHp:hp,task:0,turn:0,lit:0,dial:0,open:0,tow:null,trail:[],rope:'long',foes,
    boss:foes.some(f=>f.kind==='Z')?{phase:room.tasks[0]?.op==='clear'?'guard':'wired'}:null,
    loot:[],flares:0,taken:0,recovered:[],shots:0,cleared:false,last:'从发光的航标开始；按 Q 探测，E 与近处目标交互。'};
}
export function sailCell(room:SailChapter,p:Position):string{return room.map[p.y]?.[p.x]??'#';}
function canEnter(room:SailChapter,s:SailState,p:Position){
  const tile=sailCell(room,p);
  return tile!=='#'&&(!/[012]/u.test(tile)||Boolean(s.open&1<<Number(tile)))&&(!(tile==='='||tile==='~')||!s.tow||s.rope==='short')&&
    (tile!=='~'||s.dial>=2);
}
export function sailNeighbor(room:SailChapter,s:SailState,from:Position,dir:Heading,votes:readonly Vote[]):Position|undefined {
  const [dx,dy]=headings[dir],mid={x:from.x+dx,y:from.y+dy};
  if(!canEnter(room,s,mid))return;
  const drift=vectors[sailCell(room,mid)];
  if(drift!==undefined&&!(s.tow&&s.rope==='short'&&sailPerks(votes).winch)){
    const [ax,ay]=headings[drift],to={x:mid.x+ax,y:mid.y+ay};
    if(canEnter(room,s,to))return to;
  }
  return mid;
}
function sailPath(room:SailChapter,s:SailState,votes:readonly Vote[],accept:(p:Position)=>boolean):Heading[]|undefined {
  const q:{p:Position;prev:number;dir:Heading}[]=[{p:s,prev:-1,dir:0}], seen=new Set([`${s.x}/${s.y}`]);
  for(let i=0;i<q.length;i++){
    const {p}=q[i]!;
    if(accept(p)){
      const path:Heading[]=[];for(let j=i;j>0;){const node=q[j]!;path.push(node.dir);j=node.prev;}return path.reverse();
    }
    for(const d of directions){
      const dest=sailNeighbor(room,s,p,d,votes);if(!dest)continue;
      const key=`${dest.x}/${dest.y}`;if(seen.has(key))continue;seen.add(key);q.push({p:dest,prev:i,dir:d});
    }
  }
  return;
}
export function sailRoute(room:SailChapter,s:SailState,votes:readonly Vote[],target:Position){return sailPath(room,s,votes,p=>distance(p,target)===0);}
function rangeFor(op:SailTask['op'],votes:readonly Vote[]){return op==='scan'?(sailPerks(votes).sounder?4:2):op==='dock'?0:1;}
export const sailBeamRange=(votes:readonly Vote[])=>sailPerks(votes).amplified?4:3;
export const sailBossDanger=(boss:SailBoss|null,p:Position)=>boss?.phase==='tell'&&distance(boss.at,p)<=1;
function attackable(s:SailState,votes:readonly Vote[]){
  const inRange=s.foes.filter(f=>distance(s,f)<=sailBeamRange(votes)).sort((a,b)=>distance(s,a)-distance(s,b));
  const core=inRange.find(f=>f.kind==='Z');
  // A shielded core doesn't soak shots meant for nearby foes; an exposed one takes priority.
  return (s.boss?.phase==='exposed'?core:undefined)??inRange.find(f=>f.kind!=='Z')??core;
}
function advanceBoss(room:SailChapter,s:SailState,votes:readonly Vote[]){
  const core=s.foes.find(f=>f.kind==='Z');
  if(!core){s.boss=null;return;}
  if(s.cleared||s.hp<=0)return;
  if(room.tasks[s.task]?.op!=='clear'){s.boss={phase:'wired'};return;}
  const b=s.boss;
  if(!b||b.phase==='wired'){s.boss={phase:'guard'};return;}
  if(b.phase==='guard'){
    if(distance(s,core)<=sailBeamRange(votes))s.boss={phase:'tell',at:{x:s.x,y:s.y},beats:2};
  }else if(b.phase==='exposed'){
    s.boss=b.beats===2?{phase:'exposed',beats:1}:{phase:'guard'};
  }else if(b.beats===2){
    s.boss={...b,beats:1};
  }else if(sailBossDanger(b,s)){
    s.boss={phase:'guard'};s.hp=Math.max(0,s.hp-2);
    s.last=s.hp?'涌浪击中船壳（−2）。潮核仍有护盾；下次驶出标记水格。':'船壳被涌浪击破。本航可以重来，之前的选择仍在。';
  }else{
    s.boss={phase:'exposed',beats:2};s.last='涌浪落空！潮核失去护盾，趁回流前用波束反击。';
  }
}
function travel(s:SailState,from:Position){
  if(!s.tow)return;
  s.trail=[...s.trail,from];
  const lag=s.rope==='short'?1:3;
  if(s.trail.length>=lag){s.tow=s.trail[s.trail.length-lag]!;s.trail=s.trail.slice(-lag);}
}
export function sailStep(spec:SailSpec,part:number,votes:readonly Vote[],previous:SailState,input:SailInput):SailState {
  if(previous.cleared||previous.hp<=0)return previous;
  const room=spec.chapters[part]!,spots=chartPositions(room.map),task=sailTask(room,previous,part,votes),perks=sailPerks(votes);
  const s={...previous,turn:previous.turn+1,shots:Math.max(0,previous.shots-1),lit:Math.max(0,previous.lit-1),
    foes:previous.foes.map(f=>({...f,flash:Math.max(0,f.flash-1)}))};
  const target=task&&spots[task.at],near=target&&task&&distance(target,s)<=rangeFor(task.op,votes);
  if(input.type==='move'){
    const p=sailNeighbor(room,s,s,input.dir,votes);
    s.heading=input.dir;
    if(p){travel(s,{x:s.x,y:s.y});s.x=p.x;s.y=p.y;}
    else {const [dx,dy]=headings[input.dir],tile=sailCell(room,{x:s.x+dx,y:s.y+dy});
      s.last=/[012]/u.test(tile)?'闸门还没供电；找本航的配电或船闩。':tile==='~'&&s.dial<2?'浅滩深度不够，请按测深标记调潮尺。':(tile==='='||tile==='~')&&s.tow?'长缆会卡住，按 R 收短再过。':'礁石不可穿越，沿亮水航道绕行。';}
  }else if(input.type==='rope'){
    s.rope=s.rope==='long'?'short':'long';
    s.last=s.rope==='short'?'短缆：能穿窄闸；浮驳贴同一条航迹。':'长缆：拖带距离增大；进窄门前要收缆。';
  }else if(input.type==='dial'){
    s.dial=(s.dial+input.delta+6)%6;s.last=`潮尺转到 ${s.dial} 格。到刻尺旁按 E 确认。`;
  }else if(input.type==='scan'){
    const boosted=s.flares>0; if(boosted)s.flares--;
    s.lit=(perks.sounder?18:12)+(boosted?8:0);
    if(task?.op==='scan'&&near){s.task++;s.last=`收到回声：${task.title}。`;}
    else s.last=boosted?'备用灯芯燃起，远水多亮八拍。':'远处航标回了一道微光。';
  }else if(input.type==='shoot'){
    s.shots=2;const hit=attackable(s,votes);
    if(!hit)s.last='波束外没有目标；靠近再试。';
    else if(hit.kind==='Z'&&(task?.op!=='clear'||s.boss?.phase!=='exposed'))s.last=task?.op==='clear'?'回流盾挡住波束。让涌浪落空，潮核才会露出。':'潮核仍连着岸上电路，先拆灯标和闸桥。';
    else {
      const damage=(perks.amplified?2:1)+Number(hit.kind==='Z');
      hit.hp-=damage;hit.flash=3;s.foes=s.foes.filter(f=>f.hp>0);
      if(hit.hp<=0&&hit.kind!=='Z')s.loot=[...s.loot,{x:hit.x,y:hit.y,kind:hit.kind==='p'?'flare':'patch'}];
      s.last=hit.kind==='Z'?(hit.hp<=0?'潮核已击退。':`波束命中裸露潮核，削减 ${damage} 格。`):hit.hp<=0?'目标已击退。':'命中并打断预警。';
    }
  }else if(input.type==='action'){
    if(task&&near&&task.op!=='scan'&&task.op!=='clear'){
      if(task.op==='tune'&&s.dial!==task.value)s.last=`校尺没对齐。${task.hint}`;
      else if(task.op==='dock'&&s.tow&&distance(s,s.tow)>(perks.winch?3:2))s.last='你到了，船尾没有进接收圈。收短缆，绕一下把船尾拖到灯内。';
      else {
        s.task++;s.last=`已完成：${task.title}。`;
        if(task.op==='work')s.open|=1<<task.value;
        if(task.op==='tow'){s.tow={...target!};s.trail=[];}
        if(task.op==='dock')s.cleared=true;
      }
    }else if(sailCell(room,s)==='+'&&!s.recovered.includes(`${s.x}/${s.y}`)){
      s.recovered=[...s.recovered,`${s.x}/${s.y}`];s.hp=Math.min(s.maxHp,s.hp+3);s.last='捡到维修物资，恢复最多三格船壳。';
    }else s.last=task?.op==='scan'&&near?'这是无线电回声，请按 Q 探测。':'还不在交互点。看航图上标记的位置和航向。';
  }
  if(input.type==='move' && (s.x!==previous.x||s.y!==previous.y) && s.loot.some(item=>distance(item,s)<=1)){
    const caught=s.loot.filter(item=>distance(item,s)<=1);s.loot=s.loot.filter(item=>distance(item,s)>1);
    const patches=caught.filter(item=>item.kind==='patch').length; const lamps=caught.length-patches;
    s.hp=Math.min(s.maxHp,s.hp+2*patches);s.flares+=lamps;s.taken+=caught.length;
    s.last=lamps?'捞起备用灯芯。下一束探灯会照得更久。':'捞起铆片，补好了船壳。';
  }
  if(task?.op==='clear'&&!s.foes.length){s.task++;s.last=previous.boss?'潮核已击退，航道安静下来了。继续下一个目标。':'航道安静下来了，继续下一个目标。';}
  if(!s.cleared)for(const f of s.foes){
    if(f.kind==='Z')continue;
    const d=distance(f,s),period=f.kind==='p'?7:6;
    if(!f.flash&&d<=(f.kind==='m'?1:2)&&s.turn%period===period-1){s.hp=Math.max(0,s.hp-1);s.last=s.hp?'船壳受损：离出射线，再回头打。':'船壳破裂。本航可以重来，之前的选择仍在。';}
    if(f.kind==='m'&&!f.flash&&d>=2&&d<=3&&s.turn%4===1){
      const dest=headings.map(([dx,dy])=>({x:f.x+dx,y:f.y+dy})).find(p=>distance(s,p)<d&&canEnter(room,s,p));
      if(dest){f.x=dest.x;f.y=dest.y;}
    }
  }
  // Inputs resolve first: the last advertised dodge is legal, and the two
  // exposed beats are the next two inputs, not the action that dodged the surge.
  advanceBoss(room,s,votes);
  return s;
}

function dodgeTell(spec:SailSpec,part:number,votes:readonly Vote[],initial:SailState,core:Position):SailInput|undefined {
  const room=spec.chapters[part]!,reach=sailBeamRange(votes);
  let best:SailInput|undefined,score=-1;
  // The warning has at most two beats. Try legal moves/waits against the real
  // step function, favoring a safe landing with more of the window in range.
  function search(s:SailState,first?:SailInput){
    if(s.hp<=0)return;
    if(s.boss?.phase==='exposed'&&first){
      const route=sailPath(room,s,votes,p=>distance(p,core)<=reach);
      const shots=route?Math.max(0,s.boss.beats-route.length):0;
      const rank=shots*(s.maxHp+1)+s.hp;
      if(rank>score){score=rank;best=first;}
    }else if(s.boss?.phase==='tell'){
      const actions:SailInput[]=[{type:'wait'}];
      for(const dir of directions)if(sailNeighbor(room,s,s,dir,votes))actions.push({type:'move',dir});
      for(const a of actions)search(sailStep(spec,part,votes,s,a),first??a);
    }
  }
  search(initial);return best;
}

// This witness uses precisely the moves available to the player. A bounded search
// is a constructive test, not a claim that every build or careless route wins.
export function proveVoyage(spec:SailSpec,part:number,votes:readonly Vote[],initial?:SailState):SailInput[]|undefined {
  const room=spec.chapters[part]!,spots=chartPositions(room.map),out:SailInput[]=[],reach=sailBeamRange(votes);
  let s=initial??startSail(spec,part,votes);
  const step=(a:SailInput)=>{out.push(a);s=sailStep(spec,part,votes,s,a);};
  for(let n=0;n<560&&s.hp>0&&!s.cleared;n++){
    const task=sailTask(room,s,part,votes);if(!task)break;
    if(s.tow&&s.rope==='long'){step({type:'rope'});continue;}
    const core=s.foes.find(f=>f.kind==='Z');
    if(core&&s.boss?.phase==='tell'){
      const reply=dodgeTell(spec,part,votes,s,core);if(!reply)return;step(reply);continue;
    }
    if(core&&s.boss?.phase==='exposed'&&distance(s,core)>reach){
      const path=sailPath(room,s,votes,p=>distance(p,core)<=reach);
      if(path?.length&&path.length<s.boss.beats){step({type:'move',dir:path[0]!});continue;}
    }
    const foe=attackable(s,votes);
    if(foe&&(foe.kind!=='Z'||s.boss?.phase==='exposed')){step({type:'shoot'});continue;}
    if(task.op==='clear'){
      if(!s.foes.length||foe?.kind==='Z'){step({type:'wait'});continue;}
      const path=sailPath(room,s,votes,p=>s.foes.some(f=>distance(p,f)<=reach));
      if(!path?.length)return;step({type:'move',dir:path[0]!});continue;
    }
    const target=spots[task.at];if(!target)return;
    if(distance(s,target)>rangeFor(task.op,votes)){
      const path=sailPath(room,s,votes,p=>distance(p,target)<=rangeFor(task.op,votes));if(!path?.length)return;
      step({type:'move',dir:path[0]!});continue;
    }
    if(task.op==='tune'&&s.dial!==task.value){step({type:'dial',delta:((task.value-s.dial+6)%6)<=3?1:-1});continue;}
    if(task.op==='dock'&&s.tow&&distance(s,s.tow)>2){
      const free=directions.find(d=>sailNeighbor(room,s,s,d,votes));if(free===undefined)return;
      step({type:'move',dir:free});continue;
    }
    step({type:task.op==='scan'?'scan':'action'});
  }
  return s.cleared?out:undefined;
}
