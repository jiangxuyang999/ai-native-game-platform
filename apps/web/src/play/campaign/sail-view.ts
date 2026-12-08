import { chartPositions, sailHeight, sailWidth } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { SailSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';
import { distance, sailBeamRange, sailBossDanger, sailCell, sailRoute, sailStep, sailTask, startSail } from '../../../../../packages/runtime/src/campaign/sail.ts';
import type { Heading, SailInput } from '../../../../../packages/runtime/src/campaign/sail.ts';
import type { Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';

import { artCell } from '../art/sheets.ts';
import type { Sheet } from '../art/sheets.ts';

const ink={tide:['#131f31','#243e48','#06233c','#0a3351','#5fd4c9'],frost:['#263444','#476075','#12314a','#19405a','#a0eaff'],moss:['#243b2e','#405944','#0f3435','#16474a','#c1e49b'],cinder:['#3a2c38','#684556','#15273c','#223952','#ffbf88']} as const;
const keys:Partial<Record<string,SailInput>>={ArrowUp:{type:'move',dir:0},ArrowRight:{type:'move',dir:1},ArrowDown:{type:'move',dir:2},ArrowLeft:{type:'move',dir:3},
  w:{type:'move',dir:0},d:{type:'move',dir:1},s:{type:'move',dir:2},a:{type:'move',dir:3},q:{type:'scan'},e:{type:'action'},r:{type:'rope'},' ':{type:'shoot'},
  '[':{type:'dial',delta:-1},']':{type:'dial',delta:1},'.':{type:'wait'}};
const actionId=(a:SailInput)=>a.type==='move'?`sail-move-${a.dir}`:a.type==='dial'?`sail-dial-${a.delta<0?'minus':'plus'}`:`sail-${a.type}`;
const U=28, W=U*sailWidth,H=U*sailHeight;

export function mountSail(parent:HTMLElement,spec:SailSpec,part:number,choices:readonly Vote[],onClear:()=>void,bitmap?:ImageBitmap,art?:Sheet) {
  const doc=parent.ownerDocument, room=spec.chapters[part]!, anchors=chartPositions(room.map), colors=ink[spec.palette];
  const create=<K extends keyof HTMLElementTagNameMap>(tag:K,css:string,id?:string)=>{const el=doc.createElement(tag);el.className=css;if(id)el.dataset.testid=id;return el;};
  let s=startSail(spec,part,choices),dead=false;
  const root=create('section','sail-ui','sail-runner'), hud=create('div','sail-ui__row'), hp=create('span','sail-ui__hp','sail-health'), gauges=create('span','sail-ui__gauges','sail-gauges');
  const stage=create('canvas','sail-ui__chart','sail-chart');stage.width=W;stage.height=H;stage.tabIndex=0;stage.setAttribute('aria-label','航海地图；点击寻路，方向键移动');
  const ctx=stage.getContext('2d',{alpha:false});
  if(!ctx)throw new Error('Canvas unavailable'); const c=ctx;
  const task=create('strong','sail-ui__target','sail-target'), feedback=create('p','sail-ui__status','sail-feedback');feedback.setAttribute('aria-live','polite');
  const bossCue=create('p','sail-ui__boss','sail-boss');bossCue.setAttribute('role','status');
  const keyboard=create('div','sail-ui__actions'), movement=create('div','sail-ui__actions');
  const reset=create('button','sail-ui__reset','sail-retry');reset.textContent='重开本航';reset.type='button';reset.onclick=()=>{s=startSail(spec,part,choices);show();stage.focus({preventScroll:true});};
  const center=(x:number,y:number)=>[x*U+U/2,y*U+U/2] as const;
  function blip(x:number,y:number,r:number,fill:string){c.fillStyle=fill;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();}
  const pad=(a:SailInput,label:string,line:HTMLElement)=>{const b=create('button','sail-ui__control',actionId(a));b.type='button';b.textContent=label;b.onclick=()=>push(a);line.append(b);return b;};
  const commands=[pad({type:'scan'},'Q 探灯',keyboard),pad({type:'action'},'E 交互',keyboard),pad({type:'rope'},'R 收/放缆',keyboard),pad({type:'shoot'},'空格 波束',keyboard),pad({type:'dial',delta:-1},'潮尺 −',keyboard),pad({type:'dial',delta:1},'潮尺 +',keyboard),pad({type:'wait'},'停一拍',keyboard)];
  (['↑','→','↓','←'] as const).forEach((label,i)=>commands.push(pad({type:'move',dir:i as Heading},label,movement)));
  const note=create('span','sail-ui__legend');note.textContent='● 航标　▮ 闸门　≈ 浅滩　✛ 维修物资';movement.append(note);
  hud.append(hp,gauges,reset);root.append(hud,stage,bossCue,task,feedback,movement,keyboard);parent.append(root);
  function draw() {
    c.fillStyle=colors[2];c.fillRect(0,0,W,H);
    const t=s.turn, current=sailTask(room,s,part,choices), target=current&&current.op!=='clear'?anchors[current.at]:undefined;
    for(const [y,row] of room.map.entries())for(const [x,cell] of [...row].entries()){
      const a=x*U,b=y*U,[cx,cy]=center(x,y),grain=(x*17+y*31+spec.seed)%13;
      if(cell==='#'){
        c.fillStyle=colors[0];c.fillRect(a,b,U,U);c.fillStyle=colors[1];c.fillRect(a+1,b+2,26,4);c.fillRect(a+5+grain/2,b+9,10,1);
        c.strokeStyle='#0006';c.beginPath();c.moveTo(a,b+9);c.lineTo(a+9,b+22);c.lineTo(a+27,b+18);c.stroke();continue;
      }
      c.fillStyle=(x+y)%3===0?colors[2]:colors[3];c.fillRect(a,b,U,U);
      c.fillStyle='#9cd7e325';c.fillRect(a+(grain+t)%17,b+7+grain%12,7+grain%4,1);
      if(cell==='~'||cell==='='){
        c.strokeStyle=cell==='~'?'#b8d69c9c':'#bce8de78';for(let q=0;q<3;q++){c.beginPath();c.moveTo(a+2,b+7+q*6);c.quadraticCurveTo(a+11,b+1+q*6,a+23,b+7+q*6);c.stroke();}
      }
      if(/[012]/u.test(cell)){const on=Boolean(s.open&(1<<Number(cell)));c.fillStyle=on?'#579b777e':'#b76859';c.fillRect(a+2,b+10,24,8);c.fillRect(a+4,b+6,3,16);c.fillRect(a+21,b+6,3,16);}
      if('^>v<'.includes(cell)){c.font='bold 17px system-ui';c.textAlign='center';c.fillStyle='#83bfd5';c.fillText('↑→↓←'['^>v<'.indexOf(cell)]!,cx,cy+6);}
      if(cell==='+'){c.fillStyle='#82ddac';c.fillRect(cx-6,cy-1,12,2);c.fillRect(cx-1,cy-6,2,12);}
      if(/[a-jX]/u.test(cell)){
        const active=target?.x===x&&target.y===y;
        if(!room.fog||s.lit>0||active||cell==='X'){
          const tone=active?'#fff0b0':cell==='X'?'#8bffd2':'#80aaba';
          c.strokeStyle=tone;c.lineWidth=active?2:1;c.strokeRect(cx-8,cy-8,16,16);
          blip(cx,cy,active?4:2,tone);if(active){c.beginPath();c.arc(cx,cy,11+t%4,0,Math.PI*2);c.stroke();}
        }
      }
      if(room.fog&&s.lit===0&&Math.abs(s.x-x)+Math.abs(s.y-y)>5){c.fillStyle='#0813274c';c.fillRect(a,b,U,U);}
      if(sailBossDanger(s.boss,{x,y})){
        c.fillStyle='#9e4c23b8';c.fillRect(a+1,b+1,U-2,U-2);c.strokeStyle='#ffca87';c.lineWidth=1.5;
        c.strokeRect(a+2,b+2,U-4,U-4);c.beginPath();c.moveTo(a+5,b+U-5);c.lineTo(a+U-5,b+5);c.stroke();
      }
    }
    if(s.lit>0){const [x,y]=center(s.x,s.y);c.strokeStyle='#adf5e443';c.lineWidth=1;c.beginPath();c.arc(x,y,U*(2+(t%3)*0.36),0,Math.PI*2);c.stroke();}
    if(s.tow){const [x,y]=center(s.x,s.y),[a,b]=center(s.tow.x,s.tow.y);c.strokeStyle='#f8c985';c.lineWidth=2;c.setLineDash([4,2]);c.beginPath();c.moveTo(x,y);c.lineTo(a,b);c.stroke();c.setLineDash([]);if(art){c.save();c.translate(a,b);c.rotate(Math.atan2(y-b,x-a)+Math.PI/2);artCell(c,art,1,0,0,30);c.restore();}else{c.fillStyle='#925c48';c.fillRect(a-10,b-7,20,14);c.fillStyle='#fff1c1';c.fillRect(a-6,b-4,12,8);}}
    for(const foe of s.foes){const [x,y]=center(foe.x,foe.y),r=foe.kind==='Z'?15:9;
      if(foe.kind==='Z'&&s.boss){
        const phase=s.boss.phase;
        c.strokeStyle=phase==='tell'?'#ffc080':phase==='exposed'?'#77efcf':'#ab8fb9';c.lineWidth=2;
        c.setLineDash(phase==='exposed'?[9,8]:phase==='tell'?[3,3]:[]);
        c.beginPath();c.arc(x,y,r+5,0,Math.PI*2);c.stroke();c.setLineDash([]);
      }
      c.save();c.translate(x,y);c.rotate((foe.kind==='p'?Math.PI/4:0)+t*.14);
      if(art){artCell(c,art,foe.kind==='Z'?3:2,0,0,foe.kind==='Z'?43:25);if(foe.flash)blip(0,0,3,'#ffdfb2');}else{
      c.fillStyle=foe.flash?'#ffdfb2':foe.kind==='Z'?(s.boss?.phase==='exposed'?'#77efcf':'#d466a3'):'#b96878';
      c.beginPath();for(let i=0;i<6;i++){const a=i*Math.PI/3;c.lineTo(Math.cos(a)*r,Math.sin(a)*r);}c.closePath();c.fill();blip(1,0,3,'#522343');}c.restore();
      c.fillStyle='#eb9d9d';c.fillRect(x-r,y+r+4,Math.min(r*2,3*foe.hp),2);
    }
    const [x,y]=center(s.x,s.y);
    c.save();c.translate(x,y);c.rotate(s.heading*Math.PI/2);c.fillStyle='#8bddcd';c.shadowColor=colors[4];c.shadowBlur=8;
    if(art&&!bitmap){artCell(c,art,0,0,0,34);c.shadowBlur=0;}else{
    c.beginPath();c.moveTo(0,-12);c.lineTo(10,8);c.lineTo(6,12);c.lineTo(-6,12);c.lineTo(-10,8);c.closePath();c.fill();c.shadowBlur=0;
    if(bitmap){const scale=18/Math.max(bitmap.width,bitmap.height), w=bitmap.width*scale,h=bitmap.height*scale;c.drawImage(bitmap,-w/2,-h/2,w,h);}
    else {c.fillStyle='#1d5769';c.fillRect(-4,-3,8,10);c.fillStyle='#fff5a8';c.fillRect(-2,-8,4,4);}}
    if(s.shots){c.strokeStyle='#e6fff3';c.lineWidth=2;c.beginPath();c.arc(0,0,U*2.6,Math.PI*1.16,Math.PI*1.84);c.stroke();}
    c.restore();
  }
  function showBoss(){
    const b=s.boss,core=s.foes.find(f=>f.kind==='Z');
    root.dataset.bossPhase=b?.phase??'none';root.dataset.bossBeats=b&&'beats' in b?String(b.beats):'0';
    bossCue.hidden=!b||!core||s.hp<=0;
    if(!b||!core||s.hp<=0)return;
    const inReach=distance(s,core)<=sailBeamRange(choices);
    const cue=b.phase==='wired'?'仍连着岸上回路，先完成岸上目标。':
      b.phase==='guard'?(inReach?'回流盾护住潮核；下一拍锁定船位。':'回流盾护住潮核；驶入波束射程引出涌浪。'):
      b.phase==='tell'?`涌浪预警：${b.beats} 拍后落下。${sailBossDanger(b,s)?'驶出斜线水格（锁定点与上下左右）。':'已驶出危险格，别折回。'}`:
      `潮核裸露：还剩 ${b.beats} 拍。${inReach?'已在射程内，用波束反击！':'不在射程内；靠近再用波束。'}`;
    const text=`潮核 ${core.hp} 格 · ${cue}`;
    if(bossCue.textContent!==text)bossCue.textContent=text;
  }
  function show(){
    const next=sailTask(room,s,part,choices);root.dataset.hp=String(s.hp);root.dataset.task=String(s.task);root.dataset.turn=String(s.turn);
    root.dataset.dial=String(s.dial);root.dataset.rope=s.rope;
    hp.textContent=`船壳 ${s.hp}/${s.maxHp}`;gauges.textContent=`潮尺 ${s.dial}/5 · ${s.rope==='short'?'短缆':'长缆'}`;
    task.textContent=next?`任务 ${s.task+1}/${room.tasks.length} · ${next.title}`:'本航完成';
    feedback.textContent=s.last+(next?.op==='tune'?` ${next.hint}`:'');commands.forEach(b=>b.disabled=s.hp<=0);
    showBoss();draw();
  }
  function push(a:SailInput){if(dead||s.hp<=0||s.cleared)return;s=sailStep(spec,part,choices,s,a);show();if(s.cleared)onClear();}
  const singleBeat=()=>s.boss?.phase==='tell'||s.boss?.phase==='exposed';
  stage.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    const a=keys[e.key.toLowerCase()]??keys[e.key];
    if(a){e.preventDefault();if(!e.repeat||!singleBeat())push(a);}
  };
  stage.onclick=e=>{
    stage.focus({preventScroll:true});if(dead||s.hp<=0)return;const b=stage.getBoundingClientRect();
    const x=Math.floor((e.clientX-b.left)/b.width*sailWidth),y=Math.floor((e.clientY-b.top)/b.height*sailHeight);
    if(sailCell(room,{x,y})==='#')return;
    const path=sailRoute(room,s,choices,{x,y});if(!path){feedback.textContent='暂时没有通路。先看闸门、流向和潮尺。';return;}
    for(const dir of path.slice(0,10)){
      const phase=s.boss?.phase,one=singleBeat();
      push({type:'move',dir});
      // Never auto-sail across a tell or spend the whole open shield window in one click.
      if(dead||s.hp<=0||one||s.boss?.phase!==phase)break;
    }
  };
  show();return()=>{dead=true;root.remove();};
}
