import { buyRogue, canBuyRogue, canInstallRogueModule, equipped, freshRogue, installRogueModule, itemIds, repairRogue, rerollRogue, rogueBoss, rogueMaxHp,
  rogueModuleCost, rogueModuleInfo, rogueModules, rogueModuleUnlockWave, rogueRepairCost, rogueRollCost, rogueSeconds, rogueStats, rogueSurgeTicks,
  startRogueWave, tickRogue, weaponSlots } from '../../../../../packages/runtime/src/rogue/engine.ts';
import type { Item, RogueInput, RogueStats } from '../../../../../packages/runtime/src/rogue/engine.ts';
import { rogueArena, rogueTickMs, rogueWeapons } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { RogueSpec, Weapon } from '../../../../../packages/runtime/src/rogue/spec.ts';
import { roguePainter } from './paint.ts';
import type { RogueArt } from '../art/sheets.ts';

type Report=(kind:'READY'|'STATE'|'END',stats:RogueStats)=>void;
const info:Record<Weapon|Item,{name:string; detail:string; mark:string}>={
  repeater:{name:'薄荷连射',detail:'远距自动点射；满阶多一股侧射。',mark:'▰'},
  sweep:{name:'碎铁横扫',detail:'近身全向切割，击退周围敌人。',mark:'◒'},
  arc:{name:'折跃链弧',detail:'在邻近敌人间跳接，敌群越密越有效。',mark:'ϟ'},
  mortar:{name:'琥珀爆破',detail:'较慢但伤害集中的爆炸弹，能覆盖装甲集群。',mark:'✴'},
  drive:{name:'轻型驱动',detail:'移动速度增加，闪避冷却更短。',mark:'»'},
  plating:{name:'复合护甲',detail:'生命上限 +6，承受伤害 −1；不回血。',mark:'⬡'},
  magnet:{name:'回收磁圈',detail:'扩大废料吸附距离，省下折返时间。',mark:'◎'},
  amplifier:{name:'过载线圈',detail:'全部武器增加伤害。',mark:'✚'},
};
function el<K extends keyof HTMLElementTagNameMap>(type:K,parent:HTMLElement,cls:string,text?:string,id?:string) {
  const item=document.createElement(type);if(cls)item.className=cls;if(text)item.textContent=text;if(id)item.dataset.testid=id;
  parent.append(item);return item;
}
function button(parent:HTMLElement,label:string,id:string,action:()=>void,cls='') {
  const b=el('button',parent,cls,label,id);b.type='button';b.addEventListener('click',action);return b;
}
function audio() {
  let ctx:AudioContext|undefined;
  return { flip:()=>{
    if(!ctx){ctx=new AudioContext();void ctx.resume().catch(()=>{});return true;}
    if(ctx.state==='running'){void ctx.suspend().catch(()=>{});return false;}
    void ctx.resume().catch(()=>{});return true;
  }, ping:(hz:number,duration:number,type:OscillatorType='sine')=>{
    if(ctx?.state!=='running')return;const o=ctx.createOscillator(),vol=ctx.createGain(),now=ctx.currentTime;
    o.type=type;o.frequency.setValueAtTime(hz,now);o.frequency.exponentialRampToValueAtTime(hz*0.63,now+duration);
    vol.gain.setValueAtTime(0.064,now);vol.gain.exponentialRampToValueAtTime(0.002,now+duration);
    o.connect(vol).connect(ctx.destination);o.start();o.stop(now+duration);
  }, stop:()=>{if(ctx)void ctx.close().catch(()=>{});}};
}
export function startRogue(canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D,spec:RogueSpec,bitmap:ImageBitmap|undefined,art:RogueArt,report:Report,fail:()=>void) {
  const s=freshRogue(spec),sound=audio(),draw=roguePainter(ctx,spec,art,bitmap);
  const root=el('section',document.body,'rogue-ui',undefined,'rogue-run');
  root.dataset.art=art.deck?'salvage-deck-v1':'salvage-units-v1';
  const head=el('header',root,'rogue-ui__header');
  const identity=el('div',head,'rogue-ui__identity');el('small',identity,'rogue-ui__tag','夜班档案 / NIGHT SHIFT');
  el('h1',identity,'',spec.title);
  const controls=el('div',head,'rogue-ui__actions');
  const mute=button(controls,'音效：关','rogue-audio',()=>{try{const on=sound.flip();mute.textContent=`音效：${on?'开':'关'}`;mute.setAttribute('aria-pressed',String(on));}catch{mute.disabled=true;}});
  mute.setAttribute('aria-pressed','false');
  let paused=false,frame=0,previous=0,lag=0,lastReport=0,cue=0;
  const pause=button(controls,'暂停','rogue-pause',()=>{if(s.phase!=='fight')return;paused=!paused;clear();show();if(!paused)canvas.focus({preventScroll:true});});
  const hud=el('div',root,'rogue-ui__hud');
  const wave=el('strong',hud,'',undefined,'rogue-wave'),time=el('strong',hud,'rogue-ui__time',undefined,'rogue-time');
  const hull=el('strong',hud,'rogue-ui__hull',undefined,'rogue-hull'),wallet=el('strong',hud,'rogue-ui__cash',undefined,'rogue-cash');
  const timer=el('progress',root,'rogue-ui__meter');timer.setAttribute('aria-label','本波剩余时间'); timer.max=100;
  const bossBar=el('div',root,'rogue-ui__boss');el('span',bossBar,'','监察机 / 装甲');
  const bossMeter=el('progress',bossBar,'');bossMeter.setAttribute('aria-label','首领生命');bossMeter.max=100;
  const viewport=el('div',root,'rogue-ui__arena');viewport.append(canvas);
  canvas.width=rogueArena.w;canvas.height=rogueArena.h;canvas.dataset.testid='rogue-canvas';canvas.setAttribute('aria-label','回收场，方向键或WASD移动，空格闪避，触屏可拖动');
  const overlay=el('section',viewport,'rogue-ui__overlay',undefined,'rogue-panel');
  const bottom=el('div',root,'rogue-ui__footer');
  const kit=el('p',bottom,'rogue-ui__kit',undefined,'rogue-kit');
  const moduleHUD=el('p',bottom,'rogue-ui__module-hud',undefined,'rogue-module-status');
  const dash=button(bottom,'闪避 · 空格','rogue-dash',()=>{if(!paused&&s.phase==='fight')dashQueued=true;});
  const notice=el('p',root,'rogue-ui__notice',undefined,'rogue-notice');
  const pressed=new Set<string>();const axes:Record<string,[number,number]>={KeyA:[-1,0],ArrowLeft:[-1,0],KeyD:[1,0],ArrowRight:[1,0],KeyW:[0,-1],ArrowUp:[0,-1],KeyS:[0,1],ArrowDown:[0,1]};
  let dashQueued=false;
  let stick:undefined|{id:number;sx:number;sy:number;x:number;y:number;dx:number;dy:number};
  function clear(){pressed.clear();dashQueued=false;stick=undefined;}
  function hudValues(){
    const round=spec.waves[s.wave]!,b=rogueBoss(s);
    root.dataset.phase=paused?'pause':s.phase;root.dataset.wave=String(s.wave+1);
    root.dataset.module=s.module??'';
    wave.textContent=`波次 ${String(s.wave+1).padStart(2,'0')} / ${spec.waves.length}  ·  ${round.name}`;
    const left=s.phase==='shop'||s.phase==='won'?0:Math.max(0,rogueSeconds(spec,s)-s.time*rogueTickMs/1000);
    time.textContent=`${Math.ceil(left)} 秒`;timer.value=100*left/round.seconds;
    hull.textContent=`装甲 ${s.hp} / ${rogueMaxHp(s)}`;wallet.textContent=`废料 ${s.cash}`;
    bossBar.hidden=!b;if(b)bossMeter.value=100*b.hp/b.maxHp;
    const gap=Math.max(0,s.dashReady-s.tick);
    dash.textContent=gap?`闪避 ${(gap*rogueTickMs/1000).toFixed(1)}s`:'闪避 · 空格';dash.disabled=s.phase!=='fight'||paused||gap>0;
    pause.disabled=s.phase!=='fight';pause.textContent=paused?'继续':'暂停';
    kit.textContent=[...rogueWeapons.filter(id=>s.ranks[id]>0).map(id=>`${info[id].mark} ${info[id].name} ${'ⅠⅡⅢ'[s.ranks[id]-1]}`),
      ...itemIds.filter(id=>s.items[id]>0).map(id=>`${info[id].name} ${'ⅠⅡⅢ'[s.items[id]-1]}`)].join('　');
    const surge=rogueSurgeTicks(s);
    moduleHUD.hidden=!s.module;moduleHUD.classList.toggle('rogue-ui__module-hud--surging',surge>0);
    moduleHUD.textContent=s.module?`${rogueModuleInfo[s.module].name} · ${surge>0?`过载 ${(surge*rogueTickMs/1000).toFixed(1)}s`:'待触发'}`:'';
    notice.textContent=s.notice;
  }
  function soundBuy(ok:boolean){if(ok)sound.ping(540,0.11,'triangle');}
  function show(){
    hudValues();draw(s,stick);
    overlay.replaceChildren();overlay.hidden=s.phase==='fight'&&!paused;
    if(overlay.hidden)return;
    overlay.classList.toggle('rogue-ui__overlay--shop',s.phase==='shop');
    if(paused){el('small',overlay,'rogue-ui__tag','SHIFT ON HOLD');el('h2',overlay,'','暂缓作业');button(overlay,'继续战斗','rogue-resume',()=>pause.click(),'rogue-ui__primary');return;}
    if(s.phase==='brief'){
      el('small',overlay,'rogue-ui__tag','星港回收部门 • 任务 09');el('h2',overlay,'','走位、拾荒、改装。');
      const entry={
        yard:'废料厂的调度网断线了。回收机把夜班工人当作待销毁废铁。',
        glass:'封存温室的应急灯亮了。失控的检疫机械正在锁死每道闸门。',
        lunar:'月背打捞场失去了和接驳船的联系。不关掉监察机，船就不能靠岸。',
      }[spec.field];
      el('p',overlay,'rogue-ui__story',`${entry} 捡来的废料可以在波间换装备；第 ${rogueModuleUnlockWave} 波结束后，选一个核心改变本局打法。`);
      el('p',overlay,'rogue-ui__meta',`${spec.waves.length} 波 / ${info[spec.start].name} / ${spec.repairs?'可花废料维修':'本局无维修'} / 同时装 ${weaponSlots} 种武器`);
      button(overlay,'进入回收场  →','rogue-begin',next,'rogue-ui__primary');
      el('p',overlay,'rogue-ui__micro','WASD 或方向键移动 · 空格闪避 · 触屏拖画面');return;
    }
    if(s.phase==='shop'){
      el('small',overlay,'rogue-ui__tag',`间歇工作台 / ${equipped(s)} / ${weaponSlots} 武器槽`);
      el('h2',overlay,'',`准备 ${String(s.wave+2).padStart(2,'0')} 波`);
      if(s.wave+1>=rogueModuleUnlockWave&&!s.module){
        el('strong',overlay,'rogue-ui__fork-label',`核心改装 · 二选一 · ${rogueModuleCost} 废料`);
        const choices=el('div',overlay,'rogue-ui__stock rogue-ui__fork');
        for(const id of rogueModules){
          const card=rogueModuleInfo[id];
          const b=button(choices,card.name,`rogue-module-${id}`,()=>{
            soundBuy(installRogueModule(s,id));show();overlay.querySelector<HTMLElement>('[data-testid="rogue-next"]')?.focus();
          },'rogue-ui__offer');
          b.disabled=!canInstallRogueModule(s);el('small',b,'',card.description);
        }
      }
      const stock=el('div',overlay,'rogue-ui__stock');
      for(const item of s.stock){
        const id=item.id,rank=id in s.ranks?s.ranks[id as Weapon]:s.items[id as Item],text=info[id];
        const b=button(stock,`${text.mark} ${text.name} · ${item.sold?'已购':`${item.cost} 废料`}`,`rogue-buy-${id}`,()=>{
          soundBuy(buyRogue(s,id));show();overlay.querySelector<HTMLElement>(`[data-testid="rogue-buy-${id}"]:not(:disabled)`)?.focus();
          if(!overlay.contains(document.activeElement))overlay.querySelector<HTMLElement>('[data-testid="rogue-next"]')?.focus();
        },'rogue-ui__offer');
        b.disabled=!canBuyRogue(s,item);el('small',b,'',`${rank?'阶位 '+rank+(item.sold?'':' → '+(rank+1)):'新装备'} · ${text.detail}`);
      }
      const actions=el('div',overlay,'rogue-ui__shop-actions');
      const heal=button(actions,spec.repairs?s.healed?'已维修':`维修 +11 · ${rogueRepairCost}`:'本局禁止维修','rogue-repair',()=>{soundBuy(repairRogue(spec,s));show();});
      heal.disabled=!spec.repairs||s.hp===rogueMaxHp(s)||s.healed||s.cash<rogueRepairCost;
      const refresh=button(actions,`换货 · ${rogueRollCost(s)}`,'rogue-reroll',()=>{soundBuy(rerollRogue(spec,s));show();});refresh.disabled=s.roll>=3||s.cash<rogueRollCost(s);
      button(actions,'开始下一波  →','rogue-next',next,'rogue-ui__primary');return;
    }
    el('small',overlay,'rogue-ui__tag',s.phase==='won'?'SHIFT COMPLETE / 完成撤离':'SHIFT LOST / 本局结束');
    el('h2',overlay,'',s.phase==='won'?'全员撤离。':s.reason==='timeout'?'错过交班。':'护甲耗尽。');
    el('p',overlay,'rogue-ui__story',s.phase==='won'?'监察机已停转。闸门另一边，有人替你留了一盏灯。':s.notice);
    el('p',overlay,'rogue-ui__meta',`第 ${s.wave+1} 波 · ${s.kills} 次击破 · ${s.picked} 废料拾取 · ${s.dashes} 次闪避`);
    if(s.module)el('p',overlay,'rogue-ui__micro',`${rogueModuleInfo[s.module].name} · 强化出手 ${s.boostedAttacks} 次`,'rogue-module-ending');
    el('p',overlay,'rogue-ui__micro','从页面的「重开本局」可选另一套构筑。');
  }
  function input():RogueInput{
    let x=stick?.dx??0,y=stick?.dy??0;for(const key of pressed){const dir=axes[key];if(dir){x+=dir[0];y+=dir[1];}}
    const queued=dashQueued;dashQueued=false;return {x,y,dash:queued};
  }
  function loop(now:number){
    try{
      if(s.phase==='fight'&&!paused){
        if(previous)lag+=Math.min(100,Math.max(0,now-previous));previous=now;
        while(lag+0.001>=rogueTickMs&&s.phase==='fight'){
          tickRogue(spec,s,input());lag-=rogueTickMs;
          if(s.tick-cue>7){const fx=s.fx.find(v=>v.age===v.max);if(fx){sound.ping(fx.kind==='scrap'?740:fx.kind==='hit'&&fx.label<0?101:268,0.055,'triangle');cue=s.tick;}}
        }
        if(s.phase!=='fight'){
          clear();show();const terminal=s.phase==='won'||s.phase==='lost';if(terminal)sound.ping(s.phase==='won'?790:109,0.34,'triangle');
          if(s.tick>lastReport){report(terminal?'END':'STATE',rogueStats(s));lastReport=s.tick;}
        }else{
          hudValues();draw(s,stick);
          if(s.tick>=lastReport+8){report('STATE',rogueStats(s));lastReport=s.tick;}
        }
      }else previous=0;
      frame=requestAnimationFrame(loop);
    }catch{fail();}
  }
  function next(){
    if(!startRogueWave(spec,s))return;paused=false;clear();previous=0;lag=0;show();canvas.focus({preventScroll:true});sound.ping(432,0.12,'triangle');
  }
  function keydown(event:KeyboardEvent){
    if(s.phase!=='fight'||event.metaKey||event.ctrlKey||event.altKey)return;
    if(event.code==='Escape'&&!event.repeat){event.preventDefault();pause.click();return;}
    if(paused)return;
    if(Object.hasOwn(axes,event.code)){event.preventDefault();pressed.add(event.code);}
    if(event.code==='Space'&&!(event.target instanceof HTMLButtonElement)){event.preventDefault();if(!event.repeat)dashQueued=true;}
  }
  function keyup(e:KeyboardEvent){pressed.delete(e.code);}
  function reduced(){clear();if(document.hidden&&s.phase==='fight'){paused=true;show();}}
  canvas.addEventListener('pointerdown',e=>{
    if(s.phase!=='fight'||paused||stick)return;canvas.focus({preventScroll:true});
    if(e.pointerType==='mouse')return;
    canvas.setPointerCapture(e.pointerId);const r=canvas.getBoundingClientRect();
    stick={id:e.pointerId,sx:e.clientX,sy:e.clientY,x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height,dx:0,dy:0};
  });
  canvas.addEventListener('pointermove',e=>{if(stick?.id!==e.pointerId)return;const x=e.clientX-stick.sx,y=e.clientY-stick.sy,n=Math.max(Math.hypot(x,y),24);stick.dx=x/n;stick.dy=y/n;});
  for(const ev of ['pointerup','pointercancel','lostpointercapture'] as const)canvas.addEventListener(ev,e=>{if(stick?.id===(e as PointerEvent).pointerId)stick=undefined;});
  window.addEventListener('keydown',keydown);window.addEventListener('keyup',keyup);window.addEventListener('blur',clear);document.addEventListener('visibilitychange',reduced);
  show();report('READY',rogueStats(s));frame=requestAnimationFrame(loop);
  return ()=>{cancelAnimationFrame(frame);sound.stop();clear();window.removeEventListener('keydown',keydown);window.removeEventListener('keyup',keyup);window.removeEventListener('blur',clear);document.removeEventListener('visibilitychange',reduced);};
}
