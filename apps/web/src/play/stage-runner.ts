import { cancelGameFrame, gameFrame, gameNow } from './frame-clock.ts';
import { adventureStats, noInput, stageStep, stepAdventure } from '../../../../packages/runtime/src/stage/adventure.ts';
import { restoreAdventure } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { AdventureCheckpoint, StageCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { Actor, AdventureState, StageInput, StageStats } from '../../../../packages/runtime/src/stage/adventure.ts';
import { gridPath, stageSize } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Adventure, AdventureSpec, Cell } from '../../../../packages/runtime/src/stage/spec.ts';
import { at as pt, map, paintScenery } from './stage-scenery.ts';

const {left,top,w:cw,h:ch}=map;
const palettes = {
  aurora:['#0b172d','#354f59','#24394b','#79ecd8','#f7cd88'], moss:['#10252b','#435b43','#253a35','#bde583','#ffe4a0'],
  ember:['#271d30','#5a4a59','#382f46','#ffc295','#fbe0a1'], indigo:['#111a34','#445872','#2d4261','#a9dcff','#f8cd88'],
} as const;
const eventLabels = { start:'到达新区域', locked:'出口未开放', 'blocked-route':'过不去 · 障碍不能穿越，试着绕行或找栈桥。',
  'too-far':'还够不到 · 靠近物件、同行者或出口再交互。', escort:'护送对象已跟随', item:'获得补给 · 可继续前往出口', heal:'恢复体力', hit:'受伤 · 留意敌人蓄力线', evade:'闪步', 'clear-room':'已穿过区域 · 前往下一处', restored:'设备已点亮', complete:'任务完成', timeout:'任务超时', fallen:'体力耗尽' } as const;
const font = '"Microsoft YaHei UI","Noto Sans CJK SC",sans-serif';
const mid = (p:Cell):Cell => ({ x:p.x+.5,y:p.y+.5 });
function fill(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,color:string,r=0) {
  ctx.fillStyle=color;
  if (r) {ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();} else ctx.fillRect(x,y,w,h);
}
function text(ctx:CanvasRenderingContext2D,value:string,x:number,y:number,size:number,color:string,bold=false,max?:number) {
  ctx.font=`${bold?700:500} ${size}px ${font}`;ctx.fillStyle=color;ctx.textAlign='left';ctx.textBaseline='alphabetic';
  if (max) ctx.fillText(value,x,y,max); else ctx.fillText(value,x,y);
}
function oval(ctx:CanvasRenderingContext2D,x:number,y:number,rx:number,ry:number,color:string) {
  ctx.fillStyle=color;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fill();
}
function light(ctx:CanvasRenderingContext2D,x:number,y:number,rad:number,color:string) {
  const g=ctx.createRadialGradient(x,y,1,x,y,rad);
  g.addColorStop(0,`${color}40`);g.addColorStop(1,`${color}00`);
  ctx.fillStyle=g;ctx.fillRect(x-rad,y-rad,rad*2,rad*2);
}
function crystal(ctx:CanvasRenderingContext2D,x:number,y:number,sz:number,color:string) {
  ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(x,y-sz);ctx.lineTo(x+sz*.65,y);ctx.lineTo(x,y+sz);ctx.lineTo(x-sz*.65,y);ctx.closePath();ctx.fill();
}
function line(ctx:CanvasRenderingContext2D,x:number,y:number,tx:number,ty:number,color:string,w=1) {
  ctx.strokeStyle=color;ctx.lineWidth=w;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(tx,ty);ctx.stroke();
}

function person(ctx:CanvasRenderingContext2D,a:Actor,tick:number,accent:string,hero:boolean,bitmap?:ImageBitmap) {
  const {x,y}=pt(a), bob=a.moving?Math.sin(tick*.72)*2.3:0, facing=a.fx<-.08?-1:1;
  oval(ctx,x,y+6,17,7,'#061523b6');
  if(hero){ctx.strokeStyle=accent+'c9';ctx.lineWidth=1.5;ctx.beginPath();ctx.ellipse(x,y+6,17,7,0,0,Math.PI*2);ctx.stroke();}
  if(bitmap){
    const scale=41/Math.max(bitmap.width,bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;
    ctx.drawImage(bitmap,x-w/2,y-h+4+bob,w,h);return;
  }
  ctx.save();ctx.translate(x,y);ctx.scale(facing,1);
  const coat=hero?'#2c8293':'#b68153', trim=hero?'#80c9c3':'#f1c486',dark=hero?'#234052':'#684b55';
  fill(ctx,-10,-10,7,16+Math.max(0,bob),'#172337',2);fill(ctx,4,-10,7,16+Math.max(0,-bob),'#172337',2);
  fill(ctx,-11,2+Math.max(0,bob),8,4,'#394b56',2);fill(ctx,4,2+Math.max(0,-bob),9,4,'#394b56',2);
  fill(ctx,-16,-23+bob,10,21,dark,4);fill(ctx,-17,-20+bob,4,12,trim+'73',2);
  fill(ctx,-11,-25+bob,24,21,dark,5);fill(ctx,-11,-24+bob,22,16,coat,5);
  line(ctx,-6,-22+bob,0,-9+bob,trim,2.8);line(ctx,8,-21+bob,4,-12+bob,trim+'67',1.5);
  fill(ctx,-11,-9+bob,21,4,'#1b283d',1);fill(ctx,1,-10+bob,4,4,trim,1);
  oval(ctx,2,-27+bob,11,10,trim);oval(ctx,4,-28+bob,9,7,coat);
  const visor=a.fy<-.55?'#304e59':hero?'#143841':'#ecc69a';
  fill(ctx,0,-30+bob,13,7,visor,3);fill(ctx,4,-30+bob,7,2,hero?'#acfff0':'#fff0d1',1);
  fill(ctx,10,-19+bob,7,8,coat,3);fill(ctx,13,-13+bob,5,7,trim,2);light(ctx,16,-10+bob,26,accent);
  ctx.restore();
}
const goalLabels = {escort:'护送同行者',deliver:'携物交付',clear:'清理区域',restore:'恢复设备'} as const;
const actionButtons=[{act:'dash',label:'闪步',key:'Shift'},{act:'attack',label:'挥击',key:'空格'},{act:'interact',label:'交互',key:'E'}] as const;

function objective(s:AdventureState,room:Adventure):{ready:boolean;next:string} {
  if(room.goal==='escort'){
    if(!s.following)return {ready:false,next:`先靠近${room.guideName}，按「交互」请对方跟随。`};
    if(Math.hypot(s.guide.x-room.exit.x-.5,s.guide.y-room.exit.y-.5)>=1.28)
      return {ready:false,next:`带${room.guideName}到${room.exitName}；到门口后等对方靠近。`};
  }else if(room.goal==='clear'){
    const left=s.foes.filter(foe=>foe.life>0).length;
    if(left)return {ready:false,next:`还剩 ${left} 个威胁。靠近后挥击；看到蓄力线先闪开。`};
  }else if(!s.item)return {ready:false,next:`还没拿到${room.itemName}。靠近标记的补给箱，按「交互」拾取。`};
  return {ready:true,next:`已满足条件，靠近${room.exitName}后按「交互」。`};
}

function feedback(s:AdventureState,room:Adventure) {
  if(s.result==='won')return '任务完成，本章已通关。';
  if(s.reason==='timeout')return s.part>0?'时间已到。可以从本区域入口重试。':'时间已到。重开后先完成眼前的目标。';
  if(s.reason==='hpZero')return s.part>0?'体力耗尽。可以续用检查点，看到蓄力线时提前闪步。':'体力耗尽。重开后看到蓄力线时提前闪步。';
  if(s.clearTicks)return '这一区域已通过，正在转场。';
  if(s.tick<s.eventUntil&&s.event!=='start'){
    if(s.event==='locked'){const check=objective(s,room);return check.ready?check.next:`出口未开放：${check.next}`;}
    return eventLabels[s.event];
  }
  return objective(s,room).next;
}

function drawRoute(ctx:CanvasRenderingContext2D,s:AdventureState,room:Adventure,color:string){
  if(!s.target)return;
  const tile=(p:Cell)=>({x:Math.floor(p.x),y:Math.floor(p.y)});
  const route=gridPath(room.terrain,tile(s.hero),tile(s.target))??[];
  for(const spot of route.slice(0,22)){
    const p=pt(mid(spot));oval(ctx,p.x,p.y,3.5,2.2,color+'9a');
  }
  const p=pt(s.target);ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();ctx.ellipse(p.x,p.y,9,6,0,0,Math.PI*2);ctx.stroke();
}
function adventurePainter(ctx:CanvasRenderingContext2D,spec:AdventureSpec,bitmap?:ImageBitmap) {
  const [base,surface,dark,accent,warm]=palettes[spec.style];
  const layer=document.createElement('canvas');layer.width=stageSize.width;layer.height=stageSize.height;
  const layerCtx=layer.getContext('2d')!;let cached=-1;
  const sky=ctx.createLinearGradient(0,0,960,600);sky.addColorStop(0,base);sky.addColorStop(1,'#0b1726');
  return (s:AdventureState) => {
    const room=spec.rooms[s.part]!;
    if (cached!==s.part) {layerCtx.clearRect(0,0,layer.width,layer.height);paintScenery(layerCtx,room,spec.biome,spec.seed);cached=s.part;}
    ctx.fillStyle=sky;ctx.fillRect(0,0,960,600);ctx.drawImage(layer,0,0);
    fill(ctx,32,22,3,48,accent,1);
    text(ctx,`区段 ${String(s.part+1).padStart(2,'0')}/${String(spec.rooms.length).padStart(2,'0')}   ·   ${room.name}`,47,35,15,accent,true,440);
    const goal=room.goal==='escort'?`${room.guideName}也要到达${room.exitName}`:room.goal==='clear'?`击败威胁，再到${room.exitName}`:`取${room.itemName}，送到${room.exitName}`;
    text(ctx,`${goalLabels[room.goal]}  /  ${goal}`,47,67,22,'#f7f2df',true,630);
    for(let i=0;i<s.maxLife;i++) {fill(ctx,928-s.maxLife*17+i*17,23,13,10,i<s.life?'#f49592':'#324057',3);}
    text(ctx,room.deadline?`区域倒计时 · ${Math.max(0,room.deadline-Math.floor(s.age/30))} 秒`:'探索任务 · 无区域限时',742,63,14,'#c0d1e5',false,184);
    const gate=pt(mid(room.exit)), cache=pt(mid(room.cache));
    const open=objective(s,room).ready;
    drawRoute(ctx,s,room,accent);
    light(ctx,gate.x,gate.y-10,68,open?accent:warm);
    oval(ctx,gate.x,gate.y+8,20,8,'#0a1220a6');
    fill(ctx,gate.x-22,gate.y-40,44,48,dark,5);fill(ctx,gate.x-18,gate.y-41,36,7,surface,2);
    fill(ctx,gate.x-16,gate.y-31,32,34,'#0c1830',4);fill(ctx,gate.x-11,gate.y-27,22,29,open?'#3d817d':'#25243a',3);
    for(const side of [-1,1]){fill(ctx,gate.x+side*18-2,gate.y-25,4,18,open?accent:warm,1);}
    crystal(ctx,gate.x,gate.y-13,6,open?accent:warm);
    text(ctx,room.exitName,gate.x-31,gate.y+22,13,'#fff3ce',true,88);
    if (!s.item) {
      light(ctx,cache.x,cache.y,45,warm);fill(ctx,cache.x-13,cache.y-9,26,16,'#744c3e',3);fill(ctx,cache.x-13,cache.y-9,26,5,warm,2);
      fill(ctx,cache.x-2,cache.y-6,5,6,'#f8edcd',1);text(ctx,room.itemName,cache.x-18,cache.y+22,12,'#fff1d0',true,82);
    }
    for(const e of s.foes) if(e.life) {
      const p=pt(e);
      if(e.windup) {const range=e.kind==='charger'?2.9:4.5;line(ctx,p.x,p.y,p.x+e.fx*range*cw,p.y+e.fy*range*ch,e.kind==='charger'?'#f88a706e':'#fbbffe9f',e.kind==='charger'?13:4);}
      oval(ctx,p.x,p.y+3,18,8,'#071322aa');
      if(e.kind==='charger') {
        oval(ctx,p.x,p.y-5,18,e.windup?9:13,e.flash?'#fff1da':'#b56e69');oval(ctx,p.x,p.y-10,13,8,'#efac7a');
        fill(ctx,p.x-20,p.y-6,7,10,'#754b59',4);fill(ctx,p.x+13,p.y-6,7,10,'#754b59',4);fill(ctx,p.x-5,p.y-8,10,3,'#333150',2);
      } else {
        const lift=Math.sin((s.tick+p.x)*.1)*3;light(ctx,p.x,p.y-14,24,'#d295eb');crystal(ctx,p.x,p.y-16+lift,18,e.flash?'#fff':'#b09be7');crystal(ctx,p.x,p.y-17+lift,8,'#f8cff3');
      }
      for(let i=0;i<e.life;i++) fill(ctx,p.x-9+i*7,p.y-33,5,3,'#fa998f',1);
    }
    for(const bolt of s.bolts) {const p=pt(bolt);light(ctx,p.x,p.y,20,'#f7a1e0');crystal(ctx,p.x,p.y,7,'#fde2fe');}
    for (const char of [{a:s.guide,hero:false},{a:s.hero,hero:true}].sort((a,b)=>a.a.y-b.a.y)) {
      person(ctx,char.a,s.tick,char.hero?accent:warm,char.hero,char.hero?bitmap:undefined);
      if (!char.hero) {const p=pt(char.a);text(ctx,room.guideName,p.x-20,p.y+20,12,warm,true,75);}
      else if(s.item){const p=pt(char.a);fill(ctx,p.x+11,p.y-30,9,8,warm,2);fill(ctx,p.x+14,p.y-28,3,4,'#563b44',1);}
    }
    if(s.strike>=5) {
      const p=pt(s.hero);ctx.strokeStyle='#ffedb1';ctx.lineWidth=s.strike*.4;ctx.beginPath();ctx.ellipse(p.x,p.y-8,48,30,0,-2.7+s.strike*.24,2.7+s.strike*.22);ctx.stroke();
    }
    if(s.invincible&&s.tick%6<3) {const p=pt(s.hero);oval(ctx,p.x,p.y,20,7,'#fdc9e247');}
    fill(ctx,32,547,896,40,'#101925',8);
    fill(ctx,44,560,8,14,open?accent:warm,2);
    text(ctx,feedback(s,room),64,573,16,'#e3f0ed',true,650);
    text(ctx,open?'条件已满足':'出口尚未开放',795,573,14,open?accent:warm,true,116);
    if(s.clearTicks || s.result!=='playing') {
      fill(ctx,265,234,430,107,'#0b1326f2',13);text(ctx,s.result==='won'?'任务完成':s.result==='lost'?eventLabels[s.event]:'这处已通过',300,279,29,s.result==='lost'?'#fbb3ad':accent,true);
      text(ctx,s.result==='playing'?'正在前往首章的下一处…':s.result==='won'?'这一程走完了。':s.part>0?'从上次存档处再试一次。':'从头重开，再试一次。',300,314,16,'#dce7f3');
    }
  };
}

export function startStage(canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D,spec:AdventureSpec,bitmap:ImageBitmap|undefined,
  checkpoint:StageCheckpoint|null,report:(kind:'READY'|'STATE'|'END',stats:StageStats,save?:StageCheckpoint)=>void,fail:()=>void) {
  canvas.width=stageSize.width;canvas.height=stageSize.height;
  canvas.setAttribute('aria-label','二维探索画布：方向键或 WASD 移动，E 交互，空格挥击，Shift 闪步。也可触屏点地面和动作键。');
  const draw=adventurePainter(ctx,spec,bitmap), keys=new Set<string>();
  const allowed=new Set(['arrowup','arrowdown','arrowleft','arrowright','w','a','s','d','e','shift',' ']);
  let state=restoreAdventure(spec,checkpoint), raf=0,last=0,pending=0,seen=state.tick,started=false,closed=false;
  let save:AdventureCheckpoint|undefined;
  let action:Pick<StageInput,'attack'|'interact'|'dash'|'target'>={ attack:false,interact:false,dash:false };
  const handlers=new AbortController();const opt={signal:handlers.signal};
  document.body.classList.add('adventure-frame');
  const controls=document.createElement('section');controls.className='adventure-console';controls.setAttribute('aria-label','RPG 操作台');
  const row=document.createElement('div');row.className='adventure-console__row';
  const note=document.createElement('p');note.className='adventure-console__note';note.dataset.testid='adventure-feedback';note.setAttribute('role','status');
  controls.append(row,note);document.body.append(controls);
  const buttons=actionButtons.map(({act,label,key})=>{
    const button=document.createElement('button');button.type='button';button.dataset.testid=`adventure-${act}`;
    button.textContent=`${label} · ${key}`;button.addEventListener('click',()=>{action={...action,[act]:true};play();},opt);
    row.append(button);return button;
  });
  function updateControls(){
    const tip=feedback(state,spec.rooms[state.part]!);
    if(note.textContent!==tip)note.textContent=tip;
    for(const button of buttons)button.disabled=state.result!=='playing'||state.clearTicks>0;
  }
  function tick(now:number) {
    if(closed) return;
    try {
      pending+=Math.min(now-last,100);last=now;
      while(pending+.001>=stageStep && state.result==='playing') {
        const dx=Number(keys.has('d')||keys.has('arrowright'))-Number(keys.has('a')||keys.has('arrowleft'));
        const dy=Number(keys.has('s')||keys.has('arrowdown'))-Number(keys.has('w')||keys.has('arrowup'));
        const part=state.part;
        state=stepAdventure(spec,state,{...action,dx,dy,attack:action.attack||keys.has(' ')});
        if(state.part>part)save={kind:'adventure',part:state.part,tick:state.tick};
        action=noInput;pending-=stageStep;
      }
      draw(state);updateControls();
      if(state.result!=='playing'){ report('END',adventureStats(state));return; }
      if(state.tick>seen&&(save||state.tick-seen>=3)){ seen=state.tick;report('STATE',adventureStats(state),save);save=undefined; }
      raf=gameFrame(tick);
    } catch { fail(); }
  }
  function play(){if(!started&&state.result==='playing'){started=true;last=gameNow();raf=gameFrame(tick);}}
  function clear(){keys.clear();action=noInput;}
  canvas.addEventListener('keydown',event=>{
    const k=event.key.toLowerCase();if (!allowed.has(k)||event.ctrlKey||event.metaKey||event.altKey) return;
    event.preventDefault();if(!event.repeat){if(k==='e')action={...action,interact:true};if(k==='shift')action={...action,dash:true};}
    keys.add(k);play();
  },opt);
  canvas.addEventListener('keyup',event=>{ const k=event.key.toLowerCase();if(allowed.has(k))event.preventDefault();keys.delete(k); },opt);
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0||!event.isPrimary) return;event.preventDefault();canvas.focus({preventScroll:true});
    const r=canvas.getBoundingClientRect(),x=(event.clientX-r.left)*960/r.width,y=(event.clientY-r.top)*600/r.height;
    if(x>=left&&x<left+stageSize.cols*cw&&y>=top&&y<top+stageSize.rows*ch){
      action={...action,target:{x:(x-left)/cw,y:(y-top)/ch}};play();
    }
  },opt);
  window.addEventListener('blur',clear,opt);canvas.addEventListener('blur',clear,opt);document.addEventListener('visibilitychange',clear,opt);
  draw(state);updateControls();report('READY',adventureStats(state));
  return ()=>{closed=true;handlers.abort();cancelGameFrame(raf);controls.remove();document.body.classList.remove('adventure-frame');};
}
