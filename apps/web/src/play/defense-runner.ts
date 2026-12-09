import { cancelGameFrame, gameFrame, gameNow } from './frame-clock.ts';
import { makeDefenseCheckpoint, restoreDefense } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { StageCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import { stageStep } from '../../../../packages/runtime/src/stage/adventure.ts';
import { defenseEndX, defenseStats, defenseTowers, lanes, relayRange, relayX, stepDefense } from '../../../../packages/runtime/src/stage/defense.ts';
import type { DefenseAction, DefenseEvent, DefenseState, DefenseStats, Lane, TowerKind, WaveUnit } from '../../../../packages/runtime/src/stage/defense.ts';
import { stageSize } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Defense, DefenseSpec } from '../../../../packages/runtime/src/stage/spec.ts';

const color=['#62e8d6','#ffc881'] as const;
const names=['上轨','下轨'] as const;
const towerNames={pulse:'脉冲塔',anchor:'束缚塔'} as const;
const messages:Record<DefenseEvent,string>={ ready:'先观察哪条线必须零漏，再在灯座布置射程合适的塔。', selected:'槽位与射程已选中；确认布置，或撤回现有设施。',
  built:'电荷已接通。开波前可继续布阵。',sold:'设施已撤回，电荷已退还。','no-credit':'电荷不足。可撤除其他塔回收电荷。',
  'cannot-build':'来波已进入轨道。可转接中继，暂不能移动固定设施。',wave:'本波已启动。注意标红的装甲波和漏过风险。',
  intercept:'成功截断一道来波。',leak:'一道来波突破舱门；该线损失一层护壳。','wave-clear':'波次结束，电荷 +1。可撤塔、重布再开下一波。',
  relay:'中继的额外火力已切换。','relay-cooling':'中继正在换向冷却，稍后再切换。','sector-clear':'这里的两条线都守住了；可转入下一防区。',
  'sector-open':'已抵达下一防区：槽位不同，来波更重。',complete:'两道输送轨恢复，货物成功过站。',breach:'舱门的护壳已耗尽，防线失守。',timeout:'本局超出时长上限。', };
const bx=(v:number)=>82+51*v;
const ly=(room:Defense,lane:Lane)=>128+room.laneRows[lane]*40;
const my=(room:Defense,lane:Lane)=>ly(room,lane)+(lane===0?-29:29);
const buttons=[{x:24,w:156},{x:188,w:156},{x:352,w:156},{x:516,w:176},{x:700,w:236}] as const;
const top=549, height=37;
const safety=(s:DefenseState)=>s.event==='breach'||s.event==='leak'||s.event==='no-credit';
function label(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,size:number,tint:string,opts:{weight?:number;align?:CanvasTextAlign}={}) {
  ctx.fillStyle=tint;ctx.font=`${opts.weight??500} ${size}px system-ui, sans-serif`;
  ctx.textAlign=opts.align??'left';ctx.textBaseline='middle';ctx.fillText(text,x,y);
}
function panel(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,r:number,fill:string,stroke?:string) {
  ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1;ctx.stroke();}
}
function line(ctx:CanvasRenderingContext2D,x:number,y:number,xx:number,yy:number,tint:string,width=1) {
  ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(xx,yy);ctx.strokeStyle=tint;ctx.lineWidth=width;ctx.stroke();
}
function dot(ctx:CanvasRenderingContext2D,x:number,y:number,r:number,tint:string,outline?:string) {
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=tint;ctx.fill();if(outline){ctx.strokeStyle=outline;ctx.lineWidth=1.5;ctx.stroke();}
}
function poly(ctx:CanvasRenderingContext2D,points:readonly (readonly [number,number])[],fill:string,stroke:string) {
  ctx.beginPath();ctx.moveTo(points[0]![0],points[0]![1]);for(const [x,y] of points.slice(1))ctx.lineTo(x,y);
  ctx.closePath();ctx.fillStyle=fill;ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle=stroke;ctx.stroke();
}

const palettes={aurora:['#081920','#0e3339'],indigo:['#0b1525','#1c3450'],moss:['#10201d','#244132'],ember:['#1d1521','#493341']} as const;
function makeBackdrop(spec:DefenseSpec,room:Defense,part:number) {
  const surface=document.createElement('canvas');surface.width=960;surface.height=600;
  const c=surface.getContext('2d')!,palette=palettes[spec.style];
  c.fillStyle='#08151b';c.fillRect(0,0,960,600);
  const shade=c.createLinearGradient(50,110,870,465);shade.addColorStop(0,palette[1]);shade.addColorStop(1,palette[0]);
  panel(c,23,94,914,407,12,'#07161e','#365157');
  c.fillStyle=shade;c.fillRect(30,101,900,393);
  c.save();c.beginPath();c.rect(30,101,900,393);c.clip();
  for(let x=42;x<930;x+=29)line(c,x,103,x,492,'#84c4bd0d');
  for(let y=106;y<491;y+=29)line(c,31,y,928,y,'#84c4bd0d');
  let s=(spec.seed+part*78341)>>>0;
  const random=(max:number)=>((s=(Math.imul(s,1664525)+1013904223)>>>0)>>>14)%max;
  for(let i=0;i<250;i++){const x=31+random(896),y=103+random(390);line(c,x,y,x+(i%5+1)*2,y,'#c1d29115');}
  for(let y=123;y<478;y+=44){panel(c,33,y,20,21,4,'#0b1e26','#385661');dot(c,43,y+10,2,'#548a8d');}
  for(const lane of lanes){
    const y=ly(room,lane),tint=color[lane];
    panel(c,56,y-14,829,28,12,'#0b1c25','#6a8f9575');
    for(let x=64;x<874;x+=22)line(c,x,y-10,x+6,y+10,'#51717695',3);
    line(c,61,y-7,878,y-7,tint+'69',1.4);line(c,61,y+8,878,y+8,tint+'69',1.4);
    for(let x=126;x<820;x+=56)poly(c,[[x-2,y-4],[x+7,y],[x-2,y+4],[x,y]],tint+'55',tint+'58');
    panel(c,49,y-27,38,54,6,'#182d36','#66838a');
    for(let q=-1;q<=1;q++)panel(c,54,y+q*12-3,20,5,2,tint+'5f');
    for(const bay of room.bays[lane]){
      const x=bx(bay),mount=my(room,lane);
      line(c,x,y,x,mount,tint+'60',2);dot(c,x,mount,18,'#112c34','#749799a3');dot(c,x,mount,12,'#15232c','#7a9094');
      line(c,x-5,mount,x+5,mount,tint+'92');line(c,x,mount-5,x,mount+5,tint+'92');
    }
    for(let x=104;x<900;x+=83)dot(c,x,y+(lane===0?61:-61),1.7,tint+'5c');
  }
  c.restore();
  panel(c,45,111,188,26,5,'#091a23d8','#496970');
  label(c,'线路监控  /  '+(spec.biome==='snow'?'白脊线路':spec.biome==='forest'?'林地线路':spec.biome==='ruins'?'遗迹线路':'远程输送'),56,124,13,'#b2c8cd',{weight:650});
  return surface;
}

function drawUnit(ctx:CanvasRenderingContext2D,room:Defense,u:WaveUnit,tick:number) {
  const x=bx(u.x),y=ly(room,u.lane), armored=u.type==='armored',scout=u.type==='scout',slow=u.slowUntil>tick;
  const tint=u.flashUntil>tick?'#fff0df':armored?'#ff8578':scout?'#f6cca9':'#f196ce';
  line(ctx,x-(scout?24:14),y,x-5,y,tint+'60',3);
  if(armored)poly(ctx,[[x-10,y-8],[x+3,y-11],[x+11,y],[x+3,y+11],[x-10,y+8]],'#301d2c',tint);
  else if(scout)poly(ctx,[[x-8,y-6],[x+11,y],[x-8,y+6],[x-4,y]],'#4c3234',tint);
  else dot(ctx,x,y,7,'#4c2861',tint);
  if(slow){ctx.beginPath();ctx.arc(x,y,14,0,Math.PI*2);ctx.strokeStyle='#9dcafe';ctx.lineWidth=1.5;ctx.stroke();}
  line(ctx,x-9,y-16,x+9,y-16,'#10202a',3);line(ctx,x-9,y-16,x-9+18*(u.hp/u.maxHp),y-16,tint,2);
}

function makePainter(ctx:CanvasRenderingContext2D,spec:DefenseSpec,bitmap:ImageBitmap|undefined) {
  const backdrops=spec.rooms.map((room,i)=>makeBackdrop(spec,room,i));
  return (state:DefenseState)=>{
    const {phase,choice,selected}=state,room=spec.rooms[state.part]!,focus=selected.lane,focusTint=color[focus];
    ctx.drawImage(backdrops[state.part]!,0,0);
    ctx.fillStyle='#0a1c23';ctx.fillRect(0,0,960,88);
    ctx.fillStyle='#74e6c7';ctx.fillRect(24,17,4,55);
    label(ctx,`防区 0${state.part+1} / 0${spec.rooms.length}   •   双轨调度`,40,26,14,'#a3d2cd',{weight:750});
    label(ctx,room.name,39,57,28,'#edf8f7',{weight:800});
    panel(ctx,594,17,148,55,8,'#152c35','#46646c');
    label(ctx,'波次',606,33,13,'#bed7d5');label(ctx,`${state.wave+1} / ${room.waves.length}`,606,55,18,'#effafa',{weight:740});
    panel(ctx,754,17,181,55,8,'#192e35','#596959');label(ctx,'剩余电荷',766,33,13,'#eacda7');
    label(ctx,`${state.credits}  ◇`,766,55,20,'#ffdda3',{weight:800});
    if(bitmap){ctx.save();ctx.beginPath();ctx.roundRect(887,25,38,38,5);ctx.clip();const ratio=38/Math.max(bitmap.width,bitmap.height);
      const w=bitmap.width*ratio,h=bitmap.height*ratio;ctx.drawImage(bitmap,906-w/2,44-h/2,w,h);ctx.restore();}
    else {poly(ctx,[[907,30],[922,44],[907,58],[892,44]],'#455947','#d5f5b3');dot(ctx,907,44,4,'#f0e2a7');}
    for(const lane of lanes){
      const y=ly(room,lane),tint=color[lane],st=state.shields[lane],strict=room.protect[lane]===1;
      panel(ctx,823,y-27,80,54,8,st?'#182e37':'#472733',st?tint:'#f0847b');
      label(ctx,strict?'零漏舱':'缓冲舱',863,y-10,13,st?'#e6f6f5':'#ffc1b8',{weight:750,align:'center'});
      for(let i=0;i<room.protect[lane];i++)panel(ctx,863-room.protect[lane]*8+i*16,y+6,13,6,2,i<st?tint:'#3e4250');
      label(ctx,`${names[lane]}  ›`,95,y+(lane===0?-47:46),14,tint,{weight:750});
    }
    const cx=bx(relayX),cy=(ly(room,0)+ly(room,1))/2;
    for(const lane of lanes){
      const live=state.relay===lane,tint=color[lane];
      ctx.setLineDash(live?[]:[4,6]);line(ctx,cx,cy,cx,ly(room,lane),live?tint+'b8':'#7794a269',live?2:1);ctx.setLineDash([]);
      if(live){const sy=ly(room,lane);line(ctx,bx(relayX-relayRange),sy+16,bx(relayX+relayRange),sy+16,tint+'5c',2);}
    }
    poly(ctx,[[cx,cy-17],[cx+19,cy],[cx,cy+17],[cx-19,cy]],'#1d4653',color[state.relay]);
    dot(ctx,cx,cy,4,color[state.relay]);label(ctx,'中继',cx+25,cy,13,'#daeeed',{weight:650});
    const fx=bx(room.bays[focus][selected.bay]!),fy=my(room,focus),boardY=ly(room,focus);
    if(phase==='setup'){
      const t=state.towers.find(t=>t.lane===focus&&t.bay===selected.bay),range=defenseTowers[t?.kind??choice].range;
      const x1=bx(Math.max(.75,room.bays[focus][selected.bay]!-range)),x2=bx(Math.min(defenseEndX,room.bays[focus][selected.bay]!+range));
      panel(ctx,x1,boardY-13,x2-x1,26,6,focusTint+'18',focusTint+'98');
      line(ctx,x1,boardY-17,x1,boardY+17,focusTint);line(ctx,x2,boardY-17,x2,boardY+17,focusTint);
    }
    dot(ctx,fx,fy,22,'#ffffff00',focusTint);
    for(const t of state.towers){
      const x=bx(room.bays[t.lane][t.bay]!),y=my(room,t.lane),tint=t.kind==='pulse'?'#f0eeac':'#a3d0ff';
      if(t.kind==='pulse'){poly(ctx,[[x-11,y+8],[x-11,y-4],[x,y-12],[x+11,y-4],[x+11,y+8]],'#3c483d',tint);dot(ctx,x,y,4,tint);}
      else {panel(ctx,x-11,y-10,22,20,4,'#1c405f',tint);line(ctx,x-7,y-6,x+7,y+6,tint,2);line(ctx,x+7,y-6,x-7,y+6,tint,2);}
    }
    for(const u of state.units) drawUnit(ctx,room,u,state.tick);
    for(const b of state.beams){const y=ly(room,b.lane),fromY=b.kind==='relay'?cy:my(room,b.lane),tint=b.kind==='anchor'?'#9ad0ff':b.kind==='relay'?color[b.lane]:'#f7e3ae';
      line(ctx,bx(b.from),fromY,bx(b.to),y,tint+'58',5);line(ctx,bx(b.from),fromY,bx(b.to),y,tint,1.6);dot(ctx,bx(b.to),y,3,tint);}
    panel(ctx,23,509,913,32,7,safety(state)?'#362731':'#14282e','#4e666d');
    label(ctx,(state.eventLane===null?'':`${names[state.eventLane]} · `)+messages[state.event],35,525,14,safety(state)?'#ffc7b7':'#d8eceb',{weight:640});
    const occupied=state.towers.some(t=>t.lane===focus&&t.bay===selected.bay);
    const targets=[`${towerNames.pulse} · 1`,`${towerNames.anchor} · 2`,occupied?'撤回 · Enter':'布置 · Enter',`支援→${names[(1-state.relay) as Lane]} · R`,
      phase==='cleared'?'下一防区 · 空格':phase==='wave'?'交战中 · 可转接支援':'启动波次 · 空格'];
    for(const [i,{x,w}] of buttons.entries()){
      const active=i===0&&choice==='pulse'||i===1&&choice==='anchor', primary=i===4&&phase!=='wave';
      panel(ctx,x,top,w,height,6,primary?'#285253':active?'#2c494c':'#172e36',primary||active?'#a6ecce':'#4e6d75');
      label(ctx,targets[i]!,x+w/2,top+height/2,14,'#e8f1ef',{weight:720,align:'center'});
    }
    if(state.result!=='playing'){
      panel(ctx,246,237,468,98,10,'#0b1724f5',state.result==='won'?'#96f0c5':'#ff9886');
      label(ctx,state.result==='won'?'输送完成':'防线失守',480,265,29,state.result==='won'?'#c0f7d9':'#ffd1c5',{weight:800,align:'center'});
      label(ctx,state.result==='won'?`${room.cargo}通过防区，拦截 ${state.score} 道来波。`:'重开本局，先守住零漏舱，再用中继救另一轨。',480,307,16,'#e1e9ef',{align:'center'});
    }
  };
}

export function startDefense(canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D,spec:DefenseSpec,bitmap:ImageBitmap|undefined,
  checkpoint:StageCheckpoint|null,report:(kind:'READY'|'STATE'|'END',stats:DefenseStats,save?:StageCheckpoint)=>void,fail:()=>void) {
  canvas.width=stageSize.width;canvas.height=stageSize.height;
  canvas.setAttribute('aria-label','双轨塔防：方向键选槽，1 或 2 选塔，Enter 布置或撤回，空格开波，R 转接支援。可用触屏。');
  let state=restoreDefense(spec,checkpoint),raf=0,last=0,pending=0,seen=state.tick,closed=false;
  const actions:DefenseAction[]=[],draw=makePainter(ctx,spec,bitmap);
  const abort=new AbortController(),option={signal:abort.signal};
  function frame(now:number) {
    raf=0;if(closed)return;
    try {
      pending+=Math.min(now-last,100);last=now;let input=false;
      while(pending+.001>=stageStep&&(actions.length||state.phase==='wave')&&state.result==='playing'){
        const action=actions.shift();input ||= Boolean(action);state=stepDefense(spec,state,action);pending-=stageStep;
      }
      draw(state);updateControls();
      if(state.result!=='playing'){ report('END',defenseStats(spec,state));return; }
      const working=actions.length>0||state.phase==='wave';
      if(state.tick>seen&&(input||!working||state.tick-seen>=3)){
        seen=state.tick;report('STATE',defenseStats(spec,state),makeDefenseCheckpoint(state)??undefined);
      }
      if(working)raf=gameFrame(frame);
    } catch {fail();}
  }
  function queue(action:DefenseAction){
    if(closed||state.result!=='playing'||actions.length>=6)return;
    actions.push(action);if(!raf){last=gameNow();pending=0;raf=gameFrame(frame);}
  }
  const relay=()=>({type:'relay',lane:(1-state.relay) as Lane} as const);
  function moveCursor(horizontal:number,vertical:Lane|undefined=undefined) {
    const room=spec.rooms[state.part]!,{lane,bay}=state.selected;
    if(vertical===undefined){queue({type:'cursor',lane,bay:Math.max(0,Math.min(room.bays[lane].length-1,bay+horizontal))});return;}
    const x=room.bays[lane][bay]!,next=room.bays[vertical].reduce((a,b,i)=>Math.abs(b-x)<Math.abs(room.bays[vertical][a]!-x)?i:a,0);
    queue({type:'cursor',lane:vertical,bay:next});
  }
  document.body.classList.add('defense-frame');
  const controls=document.createElement('section');controls.className='defense-console';controls.setAttribute('aria-label','双轨塔防操作台');
  const rows=[document.createElement('div'),document.createElement('div')];
  for(const row of rows){row.className='defense-console__row';controls.append(row);}
  function control(row:number,text:string,id:string,action:()=>void){
    const button=document.createElement('button');button.type='button';button.textContent=text;button.dataset.testid=id;
    button.addEventListener('click',action,option);rows[row]!.append(button);return button;
  }
  control(0,'← 上一槽','defense-prev',()=>moveCursor(-1));
  const slotButton=control(0,'切换选槽轨道','defense-lane',()=>moveCursor(0,(1-state.selected.lane) as Lane));
  slotButton.setAttribute('aria-label','切换选槽轨道');
  control(0,'下一槽 →','defense-next',()=>moveCursor(1));
  const pulseButton=control(1,'脉冲塔','defense-pulse',()=>queue({type:'choose',kind:'pulse'}));
  const anchorButton=control(1,'束缚塔','defense-anchor',()=>queue({type:'choose',kind:'anchor'}));
  const buildButton=control(1,'布置','defense-build',()=>queue({type:'build'}));
  const relayButton=control(1,'支援换轨','defense-relay',()=>queue(relay()));
  const startButton=control(1,'启动波次','defense-start',()=>queue({type:'advance'}));
  document.body.append(controls);
  function updateControls(){
    const {selected,phase,result,relay,choice}=state;
    slotButton.textContent=names[selected.lane]+' · 槽 '+(selected.bay+1);
    pulseButton.setAttribute('aria-pressed',String(choice==='pulse'));anchorButton.setAttribute('aria-pressed',String(choice==='anchor'));
    buildButton.textContent=state.towers.some(t=>t.lane===selected.lane&&t.bay===selected.bay)?'撤回':'布置';
    buildButton.disabled=phase!=='setup'||result!=='playing';
    relayButton.textContent=relay===0?'支援下轨':'支援上轨';relayButton.disabled=phase==='cleared'||result!=='playing';
    startButton.textContent=phase==='cleared'&&result==='playing'?'下一防区':phase==='wave'?'交战中':'启动波次';
    startButton.disabled=phase==='wave'||result!=='playing';
  }
  canvas.addEventListener('keydown',event=>{
    const key=event.key.toLowerCase();
    if(!['1','2',' ','enter','r','arrowup','arrowdown','arrowleft','arrowright'].includes(key)||event.altKey||event.ctrlKey||event.metaKey) return;
    event.preventDefault();if(event.repeat)return;
    if(key==='1'||key==='2')return queue({type:'choose',kind:key==='1'?'pulse':'anchor'});
    if(key==='enter')return queue({type:'build'});
    if(key===' ')return queue({type:'advance'});
    if(key==='r')return queue(relay());
    if(key==='arrowleft'||key==='arrowright')return moveCursor(key==='arrowleft'?-1:1);
    moveCursor(0,key==='arrowup'?0:1);
  },option);
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0||!event.isPrimary)return;
    event.preventDefault();canvas.focus({preventScroll:true});
    const bounds=canvas.getBoundingClientRect(),x=(event.clientX-bounds.left)*960/bounds.width,y=(event.clientY-bounds.top)*600/bounds.height;
    if(y>=top&&y<top+height){
      const button=buttons.findIndex(b=>x>=b.x&&x<b.x+b.w);
      const click:DefenseAction[]=[{type:'choose',kind:'pulse'},{type:'choose',kind:'anchor'},{type:'build'},relay(),{type:'advance'}];
      if(click[button])queue(click[button]);return;
    }
    const room=spec.rooms[state.part]!;
    for(const lane of lanes)for(const [bay,col] of room.bays[lane].entries())if(Math.hypot(x-bx(col),y-my(room,lane))<=25){queue({type:'cursor',lane,bay});return;}
  },option);
  draw(state);updateControls();report('READY',defenseStats(spec,state));
  return ()=>{closed=true;abort.abort();cancelGameFrame(raf);controls.remove();document.body.classList.remove('defense-frame');};
}
