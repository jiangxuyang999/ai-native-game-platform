import { makeMysteryCheckpoint, restoreMystery } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { StageCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import { caseTime, decoyBatch, decoyDeparture, mysteryStats, referenceStamp, stepMystery } from '../../../../packages/runtime/src/stage/mystery.ts';
import type { MysteryAction, MysteryEvent, MysteryPlace, MysteryState, MysteryStats } from '../../../../packages/runtime/src/stage/mystery.ts';
import { stageSize } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Mystery, MysterySpec } from '../../../../packages/runtime/src/stage/spec.ts';

const places={clock:'校钟房',stamp:'物证台',archive:'调阅室'} as const;
const body='#172335', muted='#53636d', pale='#f7efdd', gold='#f0ce8c', ice='#a8d7d6';
const dial={x:263,y:318,r:123};
const rows=[297,381] as const;
const reasons:Record<MysteryEvent,string>={
  ready:'封袋时间可疑。先看校钟签，找两种钟源对不上在哪里。',station:'已切换现场。已记录的原件不会丢失。',inspected:'正面只有编号；查找另一面的原始信息。',
  'tag-flipped':'物证已翻面。背面带批号与机器时间。','calibration-note':'校钟签背面给出实际偏差；转动拨盘，把机钟和基准钟对上。',
  dial:'拨盘已移动。偏差和校钟签一致时才能记录。','offset-mismatch':'拨盘与校钟签不一致。先读背面的快／慢 分钟数。','clock-recorded':'已记录校钟签。接下来找机戳的原始时间。',
  'stamp-recorded':'原戳已记入。带着它去调阅室，才能打开原登记簿。','missing-stamp':'登记簿尚锁定：请在物证台翻面并记录这件原戳。',
  'drawer-open':'原件批号已核对，抽屉打开。把透明窗移到相同的批号。',overlay:'透明对照窗已滑动。批号一致才能采用这行记录。',
  'wrong-batch':'这行批号不属于本件，不能当证据。把透明窗移到正确的一行。','journal-recorded':'移到了同一批号，已记录基准钟的原始时间。',
  'evidence-gap':'至少一件原始证据未记录。三份证据都在右侧归档栏。',contradiction:'原戳经校钟后与这项判断冲突。查看两张时间卡，可撤回判断重新提交。',
  resolved:'三件物证互证成立。可以进入下一宗。','new-case':'新卷宗已交接；上一案原件不会混入。',complete:'已建立证据链。钟源先后成立，但不能据此证明谁亲手交接。',timeout:'卷宗操作超出本局上限。',
};
function rect(c:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,r:number,fill:string,stroke?:string){
  c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=fill;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=1.25;c.stroke();}
}
function line(c:CanvasRenderingContext2D,x:number,y:number,xx:number,yy:number,color:string,w=1){
  c.beginPath();c.moveTo(x,y);c.lineTo(xx,yy);c.strokeStyle=color;c.lineWidth=w;c.stroke();
}
function circle(c:CanvasRenderingContext2D,x:number,y:number,r:number,col:string,stroke?:string){
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=col;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=1.5;c.stroke();}
}
function text(c:CanvasRenderingContext2D,value:string,x:number,y:number,size:number,color:string,weight=550,align:CanvasTextAlign='left'){
  c.fillStyle=color;c.font=`${weight} ${size}px system-ui, sans-serif`;c.textAlign=align;c.textBaseline='middle';c.fillText(value,x,y);
}
function digit(c:CanvasRenderingContext2D,value:string,x:number,y:number,size:number,color:string,align:CanvasTextAlign='left'){
  c.fillStyle=color;c.font=`700 ${size}px ui-monospace, Consolas, monospace`;c.textAlign=align;c.textBaseline='middle';c.fillText(value,x,y);
}
const themes={aurora:['#14353c','#1c253a'],indigo:['#213550','#1a192c'],moss:['#2f4b3b','#252335'],ember:['#584230','#242138']} as const;
function background(spec:MysterySpec,place:MysteryPlace) {
  const s=document.createElement('canvas');s.width=960;s.height=600;const c=s.getContext('2d')!;
  const palette=themes[spec.style],idx=place==='clock'?0:place==='stamp'?1:2;
  const base=c.createLinearGradient(32,180,852,490);base.addColorStop(0,palette[0]);base.addColorStop(1,palette[1]);
  c.fillStyle=base;c.fillRect(0,0,960,600);
  let n=(spec.seed+idx*11239)>>>0;const random=(max:number)=>((n=(Math.imul(n,1664525)+1013904223)>>>0)>>>16)%max;
  for(let i=0;i<255;i++){const x=random(960),y=117+random(407);line(c,x,y,x+10+random(26),y,idx===2?'#e3d7a21a':'#b9e1ba19');}
  c.fillStyle='#101b26';c.fillRect(0,0,960,112);
  for(let i=0;i<8;i++){const x=i*132;line(c,x,115,x-185,525,'#f9efc513');}
  for(let i=0;i<3;i++)line(c,0,167+i*172,960,167+i*172,'#10152680',2);
  for(const [x,y] of [[27,135],[930,135],[27,496],[930,496]] as const){circle(c,x,y,6,'#283441','#567886');line(c,x-3,y,x+3,y,'#91a7ab');}
  return s;
}
function artifactFrame(c:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,tag:string) {
  rect(c,x+4,y+5,w,h,12,'#0a1427b0');rect(c,x,y,w,h,12,'#253345','#6d8389');
  for(const [px,py] of [[x+14,y+14],[x+w-14,y+14],[x+14,y+h-14],[x+w-14,y+h-14]])circle(c,px!,py!,3,'#132235','#7f8b8c');
  text(c,tag,x+25,y+25,13,ice,720);
}
function clockRoom(c:CanvasRenderingContext2D,r:Mystery,s:MysteryState) {
  artifactFrame(c,62,135,397,369,'01    基准校时装置');
  const {x,y,r:radius}=dial;
  circle(c,x+4,y+4,radius+10,'#111a27');
  circle(c,x,y,radius+9,'#685d59','#d0ac78');circle(c,x,y,radius+1,'#242b37','#e1bb81');
  circle(c,x,y,radius-7,'#ead1a4','#ffdea1');circle(c,x,y,radius-17,'#f7e8c3','#b3956a');
  for(let i=-9;i<=9;i++){
    const a=i*Math.PI/12,w=i%3===0?3:1.5,u=i%3===0?94:100;
    line(c,x+Math.sin(a)*u,y-Math.cos(a)*u,x+Math.sin(a)*106,y-Math.cos(a)*106,'#65544d',w);
    if(i%3===0)digit(c,i===0?'0':i>0?`+${i}`:`${i}`,x+Math.sin(a)*76,y-Math.cos(a)*76,15,body,'center');
  }
  const a=s.dial*Math.PI/12;
  c.save();c.translate(x,y);c.rotate(a);rect(c,-4,-98,8,105,3,'#a1464b','#e7886a');c.restore();
  circle(c,x,y,14,'#786257','#d6ae74');circle(c,x,y,6,'#d7aa72');
  const offset=s.dial===0?'无偏差':s.dial>0?`机钟快 ${s.dial} 分`:`机钟慢 ${-s.dial} 分`;
  text(c,offset,x,y+62,17,body,790,'center');text(c,`校准至${r.standard}`,x,y+86,13,muted,650,'center');
  text(c,'点击刻度转动拨盘',x,476,14,'#c0d8da',650,'center');
  c.save();c.translate(532,174);c.rotate(.029);
  rect(c,10,10,343,249,12,'#101a2ab3');rect(c,0,0,343,249,12,pale,'#af875b');
  rect(c,22,23,299,194,7,'#f9efd9','#d6ba91');circle(c,313,26,7,'#375454','#c1a77e');
  text(c,s.tagFlipped?'校钟签 · 背面':'校钟签 · 正面',44,58,24,body,810);
  line(c,43,86,305,86,'#bb9674',1.6);
  text(c,s.tagFlipped?'机器走时相对基准钟：':'巡检已盖章。详细偏差在背面。',43,115,17,muted,600);
  text(c,s.tagFlipped?`${r.clockDelta>0?'快':'慢'} ${Math.abs(r.clockDelta)} 分`:`归档  ${r.batch}`,45,164,29,s.tagFlipped?'#9f4e45':body,850);
  text(c,'翻面 ↻',279,201,15,'#44565d',760,'center');c.restore();
}
function stampRoom(c:CanvasRenderingContext2D,r:Mystery,s:MysteryState) {
  artifactFrame(c,58,132,835,370,'02    原戳检查台');
  c.save();c.translate(133,201);c.rotate(-.046);
  rect(c,14,11,402,236,21,'#101824bd');rect(c,0,0,402,236,21,s.stampFlipped?'#ab9276':'#657f91','#c4a77a');
  rect(c,15,15,372,206,15,s.stampFlipped?'#bca680':'#425c72','#f4d5a484');
  c.setLineDash([4,4]);line(c,31,32,370,32,'#f1dbab90',1.3);line(c,30,202,368,202,'#f1dbab90',1.3);c.setLineDash([]);
  if(s.stampFlipped){
    rect(c,62,55,276,130,8,pale,'#766a5e');text(c,'原机戳 · 不可直接与基准钟比较',78,79,13,muted,660);
    digit(c,caseTime(r.stamp),79,126,41,'#783e4c');digit(c,r.batch,290,155,17,body,'center');
  } else {
    line(c,33,36,201,126,'#d4bc89b0',2);line(c,368,36,201,126,'#d4bc89b0',2);
    circle(c,200,124,39,'#8d4852','#f3a680');circle(c,200,124,26,'#aa5255','#e3a777');
    text(c,'封',200,126,24,'#f9d7b1',850,'center');text(c,r.subject,193,176,19,'#f4ead7',750,'center');
  }
  c.restore();
  rect(c,598,211,216,216,10,'#ede2c8','#bfac87');
  text(c,'检验台便笺',620,241,19,body,820);line(c,618,269,792,269,'#b0a080');
  text(c,s.stampFlipped?'背面有批号和原始戳：':'正面只有封条。',620,296,15,muted,660);
  text(c,s.stampFlipped?'记录后用来调阅航次。':'把物件翻到背面核对。',620,322,15,muted,660);
  text(c,s.stampPinned?'已记录 · 可交验':'原戳未记录',620,362,16,s.stampPinned?'#346854':'#8b4a48',780);
  text(c,'点击物证翻面 ↻',619,397,14,'#3d505c',680);
}
function archiveRoom(c:CanvasRenderingContext2D,r:Mystery,s:MysteryState) {
  artifactFrame(c,51,137,557,370,'03    物证受理 / 抽屉');
  text(c,`${r.witness}  ·  ${s.drawerOpen?'原件通过，登记台已打开':'请先呈交原机戳'}`,79,187,16,'#e9edeb',730);
  if(!s.drawerOpen){
    rect(c,106,235,447,218,10,'#654e46','#a1826a');rect(c,125,252,409,183,9,'#775c4b','#b99872');
    for(let i=0;i<6;i++)line(c,135,280+i*23,523,280+i*23,'#4038496b');
    rect(c,271,301,135,37,10,'#362d39','#ddbb82');line(c,297,320,381,320,'#c9a26b',3.8);
    text(c,'登记簿未解锁',333,393,20,'#f2d7ae',740,'center');
  } else {
    rect(c,88,219,483,244,11,'#a0816c','#ffe2a9');rect(c,105,230,449,220,9,pale,'#956e5a');
    text(c,r.journal,126,252,16,body,800);text(c,r.standard+'时间',518,252,13,muted,700,'right');
    for(const row of [0,1] as const){
      const match=row===r.order,y=rows[row];
      rect(c,122,y-27,414,55,5,row===s.row?'#c1dbc8':'#e4d5b7',row===s.row?'#468473':'#af9e7c');
      if(row===s.row){rect(c,127,y-22,10,45,4,'#599483');text(c,'◀ 对照窗',416,y,13,'#396d62',710,'center');}
      digit(c,match?r.batch:decoyBatch(r),154,y,19,body);digit(c,caseTime(match?r.departure:decoyDeparture(r)),512,y,22,body,'right');
    }
    text(c,s.stampPinned?`原戳  ${r.batch}   ·   对准同批，再记录`:'先取得原戳',126,427,14,muted,660);
  }
  rect(c,627,143,283,360,12,'#141f31','#9b8471');text(c,'统一钟源后再判断',649,169,21,'#f4dbab',810);
  const known=s.clockPinned&&s.stampPinned;
  const st=known?caseTime(referenceStamp(r)):'--:--', j=s.journalPinned?caseTime(r.departure):'--:--';
  rect(c,652,201,234,65,8,'#2c3f4b','#657e82');text(c,`${r.stampLabel} / 折合${r.standard}`,665,221,14,'#c7dcdf');digit(c,st,665,246,23,'#c5f5e3');
  rect(c,652,276,234,65,8,'#2c3f4b','#658187');text(c,`${r.departureLabel} / 依据登记`,665,296,14,'#c7dcdf');digit(c,j,665,321,23,'#f6d7a6');
  if(known&&s.journalPinned){
    const first=referenceStamp(r)<r.departure;
    line(c,666,379,876,379,'#7098a1',1.8);line(c,867,375,876,379,'#7098a1',1.5);line(c,867,383,876,379,'#7098a1',1.5);
    circle(c,first?707:819,379,5,'#a8ead9');circle(c,first?819:707,379,5,'#f0c58c');
    text(c,first?r.stampLabel:r.departureLabel,707,403,12,'#d8e7e9',610,'center');
    text(c,first?r.departureLabel:r.stampLabel,819,403,12,'#d8e7e9',610,'center');
  }
  if(s.event==='contradiction')text(c,'结论被已记录的时间反证',653,458,16,'#ffc29e',790);
  else text(c,s.phase==='resolved'?'时间顺序成立':'证据只能证明这个时间顺序',653,458,15,'#c4d0d1',660);
}
function makePainter(c:CanvasRenderingContext2D,spec:MysterySpec,image:ImageBitmap|undefined){
  const backgrounds={clock:background(spec,'clock'),stamp:background(spec,'stamp'),archive:background(spec,'archive')};
  return (state:MysteryState)=>{
    const r=spec.rooms[state.part]!;c.drawImage(backgrounds[state.place],0,0);
    rect(c,23,21,4,70,2,gold);
    text(c,`卷宗 0${state.part+1}   /   ${places[state.place]}`,41,33,14,gold,780);
    text(c,r.name,39,65,29,'#fbf1dc',820);
    text(c,'航次 / 调查记录',41,92,13,'#a8bbbc',600);
    const sources=[['校钟签',state.clockPinned],['机戳',state.stampPinned],['登记簿',state.journalPinned]] as const;
    for(const [i,[name,active]] of sources.entries()){
      const x=552+i*116;rect(c,x,44,105,37,6,active?'#345759':'#263542',active?'#9bbfa7':'#66767e');
      circle(c,x+15,63,4,active?'#b4edc1':'#8b7774');text(c,name,x+28,64,15,'#e4ede4',740);
    }
    if(image){c.save();c.beginPath();c.roundRect(907,41,32,43,5);c.clip();const sc=32/Math.max(image.width,image.height),w=image.width*sc,h=image.height*sc;
      c.drawImage(image,923-w/2,62-h/2,w,h);c.restore();}
    if(state.place==='clock')clockRoom(c,r,state);else if(state.place==='stamp')stampRoom(c,r,state);else archiveRoom(c,r,state);
    const bad=['offset-mismatch','wrong-batch','missing-stamp','evidence-gap','contradiction'].includes(state.event);
    rect(c,26,528,908,54,9,bad?'#3d2836':'#152732','#837b73');text(c,reasons[state.event],43,554,17,bad?'#ffccb1':'#f1e6cc',690);
    if(state.phase==='resolved'){
      rect(c,139,249,682,113,11,'#132633f6','#d5d2a4');
      text(c,'三份原件互证完成',480,278,28,'#f4e3ac',830,'center');
      text(c,`${r.stampLabel} ${caseTime(referenceStamp(r))} / ${r.departureLabel} ${caseTime(r.departure)} · 统一为${r.standard}`,480,322,19,'#daebdd',700,'center');
    }
  };
}

export function startMystery(canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D,spec:MysterySpec,bitmap:ImageBitmap|undefined,
  checkpoint:StageCheckpoint|null,report:(kind:'READY'|'STATE'|'END',stats:MysteryStats,save?:StageCheckpoint)=>void,fail:()=>void) {
  canvas.width=stageSize.width;canvas.height=stageSize.height;
  canvas.setAttribute('aria-label','物证调查现场。1–3 切换现场，F 翻面，左右调节拨盘或透明窗，E 记录。下方控制台能完成全部操作。');
  let state=restoreMystery(spec,checkpoint),closed=false,dragging=false;
  const abort=new AbortController(),option={signal:abort.signal};const draw=makePainter(ctx,spec,bitmap);
  document.body.classList.add('mystery-frame');
  const consoleRoot=document.createElement('section');consoleRoot.className='mystery-console';consoleRoot.setAttribute('aria-label','物证调查操作台');
  const stationRow=document.createElement('div'),actionRow=document.createElement('div'),observation=document.createElement('div');
  stationRow.className=actionRow.className='mystery-console__row';observation.className='mystery-console__note';observation.setAttribute('aria-live','polite');
  consoleRoot.append(stationRow,actionRow,observation);document.body.append(consoleRoot);
  function act(a:MysteryAction){
    if(closed||state.result!=='playing')return;
    try{
      state=stepMystery(spec,state,a);draw(state);update();
      const save=['clock-recorded','stamp-recorded','drawer-open','journal-recorded','resolved','new-case'].includes(state.event)?makeMysteryCheckpoint(state):null;
      report(state.result==='playing'?'STATE':'END',mysteryStats(state),save??undefined);
    }catch{fail();}
  }
  function button(root:HTMLElement,id:string,label:string,action:()=>void){
    const el=document.createElement('button');el.type='button';el.dataset.testid=`mystery-${id}`;el.textContent=label;
    el.addEventListener('click',action,option);root.append(el);return el;
  }
  const stations=(Object.entries(places) as [MysteryPlace,string][]).map(([p,label])=>({p,el:button(stationRow,p,label,()=>act({type:'travel',place:p}))}));
  const flip=button(actionRow,'flip','翻面',()=>act({type:'inspect'}));
  const back=button(actionRow,'minus','偏差 −1',()=>{if(state.place==='clock')act({type:'adjust',value:state.dial-1});else act({type:'overlay',row:0});});
  const forward=button(actionRow,'plus','偏差 +1',()=>{if(state.place==='clock')act({type:'adjust',value:state.dial+1});else act({type:'overlay',row:1});});
  const pin=button(actionRow,'pin','记录',()=>act({type:'pin'}));
  const hand=button(actionRow,'handover','出示原戳',()=>act({type:'handover'}));
  const before=button(actionRow,'before','早于',()=>act({type:'submit',claim:'before'}));
  const after=button(actionRow,'after','晚于',()=>act({type:'submit',claim:'after'}));
  const next=button(actionRow,'next','下一卷',()=>act({type:'advance'}));
  function update(){
    const {place,phase,drawerOpen,result}=state,r=spec.rooms[state.part]!,active=phase==='search'&&result==='playing';
    const clock=place==='clock',stamp=place==='stamp',archive=place==='archive';
    for(const {el,p} of stations){el.setAttribute('aria-pressed',String(p===place));el.disabled=!active;}
    flip.hidden=!active||archive;back.hidden=forward.hidden=!active||stamp||archive&&!drawerOpen;
    back.textContent=clock?'偏差 −1':'选上行';forward.textContent=clock?'偏差 +1':'选下行';
    for(const [row,el] of [back,forward].entries()){
      if(!archive){el.removeAttribute('aria-pressed');el.removeAttribute('aria-label');continue;}
      const match=row===r.order,batch=match?r.batch:decoyBatch(r),time=caseTime(match?r.departure:decoyDeparture(r));
      el.textContent=batch;
      el.setAttribute('aria-label','选择'+(row===0?'上':'下')+'行 '+batch+' · '+time);
      el.setAttribute('aria-pressed',String(state.row===row));
    }
    pin.hidden=!active||archive&&!drawerOpen;pin.textContent=clock?'记录校钟签':stamp?'记录原戳':'记录该行';
    hand.hidden=!active||!archive||drawerOpen;
    before.hidden=after.hidden=!active||!archive;
    before.setAttribute('aria-label',`${r.stampLabel}早于${r.departureLabel}`);after.setAttribute('aria-label',`${r.stampLabel}晚于${r.departureLabel}`);
    next.hidden=phase!=='resolved'||result!=='playing';
    const dialReading=state.dial===0?'无偏差':state.dial>0?'快 '+state.dial+' 分':'慢 '+(-state.dial)+' 分';
    const tail=clock&&state.tagFlipped?`  签面：${r.clockDelta>0?'快':'慢'} ${Math.abs(r.clockDelta)} 分；拨盘：${dialReading}。`:
      stamp&&state.stampFlipped?`  原戳：${caseTime(r.stamp)}，${r.batch}。`:
      archive&&state.clockPinned&&state.stampPinned&&state.journalPinned?`  ${r.stampLabel} ${caseTime(referenceStamp(r))} / ${r.departureLabel} ${caseTime(r.departure)}。`:
      archive&&drawerOpen?`  原戳批号 ${r.batch}。`:'';
    observation.textContent=reasons[state.event]+tail;
  }
  const geometry=(event:PointerEvent)=>{const b=canvas.getBoundingClientRect();return {x:(event.clientX-b.left)*960/b.width,y:(event.clientY-b.top)*600/b.height};};
  function turn(x:number,y:number){
    const value=Math.max(-9,Math.min(9,Math.round(Math.atan2(x-dial.x,dial.y-y)*12/Math.PI)));
    if(value!==state.dial)act({type:'adjust',value});
  }
  canvas.addEventListener('pointerdown',event=>{
    if(!event.isPrimary||event.button!==0||state.phase!=='search'||state.result!=='playing')return;
    event.preventDefault();canvas.focus({preventScroll:true});const {x,y}=geometry(event);
    if(state.place==='clock') {
      const d=Math.hypot(x-dial.x,y-dial.y);
      if(d>30&&d<=dial.r+8){dragging=true;canvas.setPointerCapture(event.pointerId);turn(x,y);return;}
      if(x>526&&x<885&&y>172&&y<449)act({type:'inspect'});
    } else if(state.place==='stamp'&&x>120&&x<565&&y>173&&y<459)act({type:'inspect'});
    else if(state.place==='archive'&&x>105&&x<555&&y>220&&y<461){
      if(state.drawerOpen)act({type:'overlay',row:y<(rows[0]+rows[1])/2?0:1});else act({type:'handover'});
    }
  },option);
  canvas.addEventListener('pointermove',e=>{if(!dragging||state.place!=='clock'||!e.isPrimary)return;const {x,y}=geometry(e);if(Math.hypot(x-dial.x,y-dial.y)>30)turn(x,y);},option);
  for(const event of ['pointercancel','lostpointercapture','pointerup'] as const)canvas.addEventListener(event,()=>{dragging=false;},option);
  canvas.addEventListener('keydown',event=>{
    const k=event.key.toLowerCase();if(!['1','2','3','f','e','arrowleft','arrowright','arrowup','arrowdown'].includes(k)||event.altKey||event.ctrlKey||event.metaKey)return;
    event.preventDefault();if(event.repeat||state.phase!=='search')return;
    if(k==='1'||k==='2'||k==='3')act({type:'travel',place:k==='1'?'clock':k==='2'?'stamp':'archive'});
    else if(k==='f')act({type:'inspect'});
    else if(k==='e')act({type:'pin'});
    else if(state.place==='clock')act({type:'adjust',value:state.dial+(k==='arrowleft'||k==='arrowdown'?-1:1)});
    else if(state.place==='archive'&&state.drawerOpen)act({type:'overlay',row:k==='arrowdown'||k==='arrowright'?1:0});
  },option);
  draw(state);update();report('READY',mysteryStats(state));
  return ()=>{closed=true;abort.abort();consoleRoot.remove();document.body.classList.remove('mystery-frame');};
}
