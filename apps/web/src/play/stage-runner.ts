import { adventureStats, noInput, stageStep, stepAdventure } from '../../../../packages/runtime/src/stage/adventure.ts';
import { restoreAdventure } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { AdventureCheckpoint, StageCheckpoint } from '../../../../packages/runtime/src/stage/checkpoint.ts';
import type { Actor, AdventureState, StageInput, StageStats } from '../../../../packages/runtime/src/stage/adventure.ts';
import { stageSize } from '../../../../packages/runtime/src/stage/spec.ts';
import type { Adventure, AdventureSpec, Cell, StageSpec } from '../../../../packages/runtime/src/stage/spec.ts';

const left=32,top=91,cw=56,ch=44;
const palettes = {
  aurora:['#0b172d','#354f59','#24394b','#79ecd8','#f7cd88'], moss:['#10252b','#435b43','#253a35','#bde583','#ffe4a0'],
  ember:['#271d30','#5a4a59','#382f46','#ffc295','#fbe0a1'], indigo:['#111a34','#445872','#2d4261','#a9dcff','#f8cd88'],
} as const;
const eventLabels = { start:'到达新区域 · 观察路线和标记', locked:'出口未满足目标 · 看左上方任务', escort:'护送对象已跟随', item:'获得补给 · 可继续前往出口', heal:'恢复体力', hit:'受伤 · 留意敌人蓄力线', evade:'闪步', 'clear-room':'已穿过区域 · 前往下一处', restored:'设备已点亮', complete:'任务完成', timeout:'任务超时', fallen:'体力耗尽' } as const;
const font = '"Microsoft YaHei UI","Noto Sans CJK SC",sans-serif';
const pt = (p:Cell) => ({ x:left+p.x*cw,y:top+p.y*ch });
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

function drawTerrain(ctx:CanvasRenderingContext2D,spec:StageSpec,room:Adventure) {
  const [base,surface,dark,ice,warm]=palettes[spec.style];
  fill(ctx,left-5,top-5,cw*16+10,ch*10+10,'#0a101d',12);
  fill(ctx,left,top,cw*16,ch*10,surface);
  for(let y=0;y<10;y++) for(let x=0;x<16;x++) {
    const dx=left+x*cw,dy=top+y*ch,t=room.terrain[y]![x];
    const n=(Math.imul(x+123,2654435761)^Math.imul(y+7,1597334677)^spec.seed)>>>0;
    fill(ctx,dx,dy,cw-1,ch-1,(x+y+n)%3===0?dark:surface);fill(ctx,dx,dy,cw-1,2,'#d9e8f016');
    if (t==='~') {
      fill(ctx,dx,dy,cw,ch,base);
      for(let i=0;i<4;i++) line(ctx,dx+((n>>>i)%12),dy+9+i*8,dx+34+((n>>>i)%18),dy+5+i*8,'#75d9f12d',2);
    } else if (t==='#') {
      if (x && x!==15 && y && y!==9) {
        fill(ctx,dx+4,dy+10,49,30,'#0c142999',6);
        if (spec.biome==='forest') {
          fill(ctx,dx+25,dy+12,7,20,'#47352d');oval(ctx,dx+26,dy+5,23,17,dark);oval(ctx,dx+19,dy,14,13,surface);oval(ctx,dx+26,dy-8,12,10,ice+'55');
        } else {
          fill(ctx,dx+7,dy+4,43,32,base,4);fill(ctx,dx+7,dy-5,43,24,dark,3);fill(ctx,dx+10,dy-4,40,3,ice+'57');
          line(ctx,dx+10,dy+10,dx+47,dy+10,ice+'3c');line(ctx,dx+23,dy-2,dx+23,dy+10,ice+'45');
          if ((n%4)===0) {fill(ctx,dx+32,dy+17,6,10,warm,2);light(ctx,dx+35,dy+22,24,warm);}
        }
      } else {
        fill(ctx,dx,dy+4,cw-1,ch-4,base);fill(ctx,dx+1,dy+4,cw-2,8,dark,2);line(ctx,dx,dy+12,dx+cw,dy+12,ice+'22');
        if (x%3===1 || y%3===1 && !x) { fill(ctx,dx+24,dy+10,5,9,warm,2);light(ctx,dx+25,dy+18,21,warm); }
      }
    } else if (t==='=') {
      fill(ctx,dx,dy+1,cw,ch-1,'#3b2835');
      for(let i=2;i<ch;i+=8) {fill(ctx,dx+1,dy+i,cw-2,6,'#97694f');line(ctx,dx+7,dy+i+1,dx+cw-7,dy+i+1,'#ffd19237');}
      fill(ctx,dx,dy+2,cw,3,warm+'8c');fill(ctx,dx,dy+ch-5,cw,3,warm+'5a');
    } else {
      for(let i=0;i<5;i++) fill(ctx,dx+5+((n>>>(i*3))%45),dy+6+((n>>>(i*4))%30),2+i%2,1,(i%2?ice:base)+'53');
      if (t==='+') {ctx.strokeStyle=ice+'52';ctx.strokeRect(dx+4,dy+4,cw-9,ch-9);}
    }
  }
}
function person(ctx:CanvasRenderingContext2D,a:Actor,tick:number,accent:string,hero:boolean,bitmap?:ImageBitmap) {
  const {x,y}=pt(a), bob=(a.moving?Math.sin(tick*.72)*3:Math.sin(tick*.09));
  oval(ctx,x,y+5,17,7,'#050713a6');
  if (bitmap) {
    const scale=37/Math.max(bitmap.width,bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;
    ctx.drawImage(bitmap,x-w/2,y-h+4+bob,w,h);return;
  }
  fill(ctx,x-11,y-9,22,13,hero?'#173c57':'#633c41',4);
  fill(ctx,x-9,y-7,6,13+Math.max(0,bob), '#152135',3);fill(ctx,x+3,y-7,6,13+Math.max(0,-bob),'#152135',3);
  fill(ctx,x-13,y-23+bob,26,17,hero?'#2b586b':'#83535a',5);
  fill(ctx,x-11,y-22+bob,4,15,accent+'b8',2);fill(ctx,x-4,y-24+bob,14,12,accent+'74',4);
  oval(ctx,x+a.fx*2,y-24+bob,10,10,hero?'#274968':'#644755');
  oval(ctx,x+a.fx*3+2,y-25+bob,7,7,hero?'#c7dbcd':'#e8b997');
  const sx=x+a.fx*4,sy=y-26+bob+a.fy*2;
  fill(ctx,sx+1,sy,4,2,'#273141',1);
  const lx=x+Math.sign(a.fx||1)*15,ly=y-11+bob;
  fill(ctx,lx-3,ly-5,7,9,accent,2);light(ctx,lx,ly,30,accent);
}
const actionRects = [{x:542,w:115,act:'dash',text:'闪步 · Shift'},{x:665,w:115,act:'attack',text:'挥击 · 空格'},{x:788,w:140,act:'interact',text:'交互 · E'}] as const;
const goalLabels = {escort:'护送同行者',deliver:'携物交付',clear:'击败威胁',restore:'恢复设备'} as const;
function adventurePainter(ctx:CanvasRenderingContext2D,spec:AdventureSpec,bitmap?:ImageBitmap) {
  const [base,,dark,accent,warm]=palettes[spec.style];
  const layer=document.createElement('canvas');layer.width=stageSize.width;layer.height=stageSize.height;
  const layerCtx=layer.getContext('2d')!;let cached=-1;
  return (s:AdventureState) => {
    const room=spec.rooms[s.part]!;
    if (cached!==s.part) {layerCtx.clearRect(0,0,layer.width,layer.height);drawTerrain(layerCtx,spec,room);cached=s.part;}
    fill(ctx,0,0,960,600,base);ctx.drawImage(layer,0,0);
    text(ctx,`0${s.part+1} / 0${spec.rooms.length}   ·   ${room.name}`,32,33,16,accent,true,440);
    const goal=room.goal==='escort'?`${room.guideName}也要到达${room.exitName}`:room.goal==='clear'?`击败威胁，再到${room.exitName}`:`取${room.itemName}，送到${room.exitName}`;
    text(ctx,`${goalLabels[room.goal]}  /  ${goal}`,32,67,22,'#f7f2df',true,630);
    for(let i=0;i<s.maxLife;i++) {fill(ctx,928-s.maxLife*17+i*17,23,13,10,i<s.life?'#f49592':'#324057',3);}
    text(ctx,room.deadline?`黎明倒数 / ${Math.max(0,room.deadline-Math.floor(s.age/30))} s`:'探索任务 / 无限时目标',742,63,14,'#c0d1e5',false,184);
    const gate=pt(mid(room.exit)), cache=pt(mid(room.cache));
    const open=room.goal==='escort'?s.following&&Math.hypot(s.guide.x-room.exit.x-.5,s.guide.y-room.exit.y-.5)<1.28:room.goal==='clear'?s.foes.every(e=>!e.life):s.item;
    light(ctx,gate.x,gate.y-10,68,open?accent:warm);
    oval(ctx,gate.x,gate.y+8,20,8,'#0a1220a6');
    fill(ctx,gate.x-17,gate.y-39,34,45,'#513945',6);fill(ctx,gate.x-13,gate.y-36,26,7,warm+'a0',3);
    fill(ctx,gate.x-11,gate.y-27,23,29,open?'#3d817d':'#25243a',3);crystal(ctx,gate.x+2,gate.y-11,5,open?accent:warm);
    text(ctx,room.exitName,gate.x-31,gate.y+22,13,'#fff3ce',true,88);
    if (!s.item) {
      light(ctx,cache.x,cache.y,45,warm);fill(ctx,cache.x-13,cache.y-9,26,16,'#744c3e',3);fill(ctx,cache.x-13,cache.y-9,26,5,warm,2);
      fill(ctx,cache.x-2,cache.y-6,5,6,'#f8edcd',1);text(ctx,room.itemName,cache.x-18,cache.y+22,12,'#fff1d0',true,82);
    }
    if (s.target) {const p=pt(s.target);oval(ctx,p.x,p.y,7,4,accent+'88');}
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
    }
    if(s.strike>=5) {
      const p=pt(s.hero);ctx.strokeStyle='#ffedb1';ctx.lineWidth=s.strike*.4;ctx.beginPath();ctx.ellipse(p.x,p.y-8,48,30,0,-2.7+s.strike*.24,2.7+s.strike*.22);ctx.stroke();
    }
    if(s.invincible&&s.tick%6<3) {const p=pt(s.hero);oval(ctx,p.x,p.y,20,7,'#fdc9e247');}
    fill(ctx,32,547,496,40,'#101925',9);
    const tip=s.tick<s.eventUntil?eventLabels[s.event]:'方向键 / WASD 移动 · 也可点地面寻路';
    text(ctx,tip,47,573,15,'#cfe4ef',true,463);
    for(const r of actionRects){fill(ctx,r.x,547,r.w,40,dark,8);text(ctx,r.text,r.x+13,573,15,r.act==='interact'?warm:'#ecf1f6',true,r.w-23);}
    if(s.clearTicks || s.result!=='playing') {
      fill(ctx,265,234,430,107,'#0b1326f2',13);text(ctx,s.result==='won'?'任务完成':s.result==='lost'?eventLabels[s.event]:'这处已通过',300,279,29,s.result==='lost'?'#fbb3ad':accent,true);
      text(ctx,s.result==='playing'?'正在前往首章的下一处…':s.result==='won'?'本章的行动已改变终点状态。':'可以从外层操作栏重开。',300,314,16,'#dce7f3');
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
      draw(state);
      if(state.result!=='playing'){ report('END',adventureStats(state));return; }
      if(state.tick>seen&&(save||state.tick-seen>=3)){ seen=state.tick;report('STATE',adventureStats(state),save);save=undefined; }
      raf=requestAnimationFrame(tick);
    } catch { fail(); }
  }
  function play(){if(!started){started=true;last=performance.now();raf=requestAnimationFrame(tick);}}
  function clear(){keys.clear();action=noInput;}
  const handlers=new AbortController();const opt={signal:handlers.signal};
  canvas.addEventListener('keydown',event=>{
    const k=event.key.toLowerCase();if (!allowed.has(k)||event.ctrlKey||event.metaKey||event.altKey) return;
    event.preventDefault();if(!event.repeat){if(k==='e')action={...action,interact:true};if(k==='shift')action={...action,dash:true};}
    keys.add(k);play();
  },opt);
  canvas.addEventListener('keyup',event=>{ const k=event.key.toLowerCase();if(allowed.has(k))event.preventDefault();keys.delete(k); },opt);
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0||!event.isPrimary) return;event.preventDefault();canvas.focus({preventScroll:true});
    const r=canvas.getBoundingClientRect(),x=(event.clientX-r.left)*960/r.width,y=(event.clientY-r.top)*600/r.height;
    const button=y>=547&&actionRects.find(b=>x>=b.x&&x<b.x+b.w);
    if(button) action={...action,[button.act]:true};
    else if(x>=left&&x<left+16*cw&&y>=top&&y<top+10*ch) action={...action,target:{x:(x-left)/cw,y:(y-top)/ch}};
    play();
  },opt);
  window.addEventListener('blur',clear,opt);canvas.addEventListener('blur',clear,opt);document.addEventListener('visibilitychange',clear,opt);
  draw(state);report('READY',adventureStats(state));
  return ()=>{closed=true;handlers.abort();cancelAnimationFrame(raf);};
}
