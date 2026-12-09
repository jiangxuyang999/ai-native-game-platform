import { chooseRogueUpgrade, rogueUpgradeChoices, rogueUpgradeInfo, buyRogue, canBuyRogue, canInstallRogueModule, equipped, freshRogue, installRogueModule, itemIds, repairRogue, rerollRogue, rogueBoss, rogueMaxHp,
  rogueModuleCost, rogueModuleInfo, rogueModules, rogueModuleUnlockWave, rogueRepairCost, rogueRollCost, rogueSeconds, rogueStats, rogueSurgeTicks,
  startRogueWave, tickRogue, weaponSlots } from '../../../../../packages/runtime/src/rogue/engine.ts';
import type { Item, Offer, RogueInput, RogueStats, RogueUpgrade } from '../../../../../packages/runtime/src/rogue/engine.ts';
import { rogueArena, rogueTickMs, rogueWeapons } from '../../../../../packages/runtime/src/rogue/spec.ts';
import type { RogueSpec, Weapon } from '../../../../../packages/runtime/src/rogue/spec.ts';
import { roguePainter } from './paint.ts';
import { rogueChapter } from './experience.ts';
import type { RogueArt } from '../art/sheets.ts';

type Report=(kind:'READY'|'STATE'|'END',stats:RogueStats)=>void;
const gear:Record<Weapon|Item,{name:string;mark:string;edge:string}>={
  repeater:{name:'薄荷连射',mark:'▰',edge:'远距点射'},sweep:{name:'碎铁横扫',mark:'◒',edge:'近身切割 · 击退'},
  arc:{name:'折跃链弧',mark:'ϟ',edge:'跳电穿过敌群'},mortar:{name:'琥珀爆破',mark:'✴',edge:'重弹范围爆破'},
  drive:{name:'轻型驱动',mark:'»',edge:'提速 · 缩短闪避冷却'},plating:{name:'复合护甲',mark:'⬡',edge:'耐久上限 +6 · 减伤 1'},
  magnet:{name:'回收磁圈',mark:'◎',edge:'扩大废料吸附范围'},amplifier:{name:'过载线圈',mark:'✚',edge:'所有武器增伤'},
};
const shift={
  yard:{place:'西侧废料场',open:'起重臂停了，那堆废铁却在自己往前爬。',shop:'卷帘只开半扇，修理工把还带余温的零件推了出来。',end:'监察机哑火，起重臂把最后一筐废铁吊过了围墙。'},
  glass:{place:'封存温室',open:'玻璃顶下亮起红灯，巡检机朝最后一排苗床转了过来。',shop:'育苗架翻过来就是工作台，桌沿还滴着水。',end:'监察机静了下来；温室开窗，第一阵风吹过了苗床。'},
  lunar:{place:'月背接驳坪',open:'接驳船亮了两下舷灯。坪上的回收机先醒了。',shop:'气闸合拢，值夜人从舱壁摘下备用件。',end:'监察机的尾灯熄了。舷梯终于碰到了月尘。'},
};
const axes:Record<string,readonly [number,number]>={KeyA:[-1,0],ArrowLeft:[-1,0],KeyD:[1,0],ArrowRight:[1,0],KeyW:[0,-1],ArrowUp:[0,-1],KeyS:[0,1],ArrowDown:[0,1]};
const roman=['','Ⅰ','Ⅱ','Ⅲ'] as const;
function soundRig(){let ctx:AudioContext|undefined;return {
  flip(){if(!ctx){ctx=new AudioContext();void ctx.resume().catch(()=>{});return true;}
    if(ctx.state==='running'){void ctx.suspend().catch(()=>{});return false;}void ctx.resume().catch(()=>{});return true;},
  ping(hz:number,seconds:number,type:OscillatorType='triangle'){if(ctx?.state!=='running')return;
    const o=ctx.createOscillator(),v=ctx.createGain(),at=ctx.currentTime;o.type=type;o.frequency.setValueAtTime(hz,at);o.frequency.exponentialRampToValueAtTime(hz*.67,at+seconds);
    v.gain.setValueAtTime(.06,at);v.gain.exponentialRampToValueAtTime(.002,at+seconds);o.connect(v);v.connect(ctx.destination);o.onended=()=>{o.disconnect();v.disconnect();};o.start(at);o.stop(at+seconds);},
  close(){if(ctx)void ctx.close().catch(()=>{});},
};}
function setText(el:HTMLElement,value:string){if(el.textContent!==value)el.textContent=value;}
function data(el:HTMLElement,key:string,value:string|number|boolean){const v=String(value);if(el.dataset[key]!==v)el.dataset[key]=v;}

export function startRogue(canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D,spec:RogueSpec,bitmap:ImageBitmap|undefined,art:RogueArt,report:Report,fail:()=>void){
  const doc=canvas.ownerDocument,view=doc.defaultView!,s=freshRogue(spec),story=shift[spec.field],sound=soundRig(),draw=roguePainter(ctx,spec,art,bitmap);
  const make=<K extends keyof HTMLElementTagNameMap>(tag:K,parent:HTMLElement,cls:string,text?:string,id?:string)=>{const e=doc.createElement(tag);e.className=cls;if(text)e.textContent=text;if(id)e.dataset.testid=id;parent.append(e);return e;};
  const btn=(p:HTMLElement,label:string,id:string,act:()=>void,cls='')=>{const b=make('button',p,cls,label,id);b.type='button';b.onclick=act;return b;};
  const root=make('section',doc.body,'rogue-ui',undefined,'rogue-run');root.dataset.art=art.deck?'salvage-deck-v1':'salvage-units-v1';
  const head=make('header',root,'rogue-ui__header'),id=make('div',head,'rogue-ui__identity');make('small',id,'rogue-ui__tag',story.place);
  const wave=make('strong',id,'rogue-ui__wave',undefined,'rogue-wave');
  const objective=make('span',id,'rogue-ui__objective',undefined,'rogue-objective'),buttons=make('div',head,'rogue-ui__actions');
  const mute=btn(buttons,'音效 关','rogue-audio',()=>{try{const on=sound.flip();mute.textContent=`音效 ${on?'开':'关'}`;mute.setAttribute('aria-pressed',String(on));}catch{mute.disabled=true;}});mute.setAttribute('aria-pressed','false');mute.title='切换动作音效';
  const helpButton=btn(buttons,'? 操作','rogue-help',openHelp);
  const pause=btn(buttons,'Ⅱ 暂停','rogue-pause',()=>setPaused(!paused));
  const bars=make('div',root,'rogue-ui__meters'),vitals=make('div',bars,'rogue-ui__vitals');
  const hull=make('strong',vitals,'rogue-ui__hull',undefined,'rogue-hull'),hpMeter=make('progress',vitals,'rogue-ui__hp-meter');hpMeter.setAttribute('aria-label','装甲剩余');
  const wallet=make('strong',bars,'rogue-ui__cash',undefined,'rogue-cash'),time=make('strong',bars,'rogue-ui__time',undefined,'rogue-time');
  const timer=make('progress',root,'rogue-ui__clock');timer.setAttribute('aria-label','本波剩余时间');
  const bossBar=make('div',root,'rogue-ui__boss',undefined,'rogue-boss'),bossText=make('span',bossBar,''),bossMeter=make('progress',bossBar,'');bossMeter.setAttribute('aria-label','监察机装甲');
  const viewport=make('div',root,'rogue-ui__arena');viewport.append(canvas);canvas.width=rogueArena.w;canvas.height=rogueArena.h;canvas.tabIndex=0;canvas.dataset.testid='rogue-canvas';
  canvas.setAttribute('aria-label','回收场。WASD 或方向键走位，空格闪避；触屏拖动走位。武器自动攻击。');
  const arrival=make('div',viewport,'rogue-ui__arrival',undefined,'rogue-arrival'),arrivalTag=make('b',arrival,''),arrivalText=make('span',arrival,'');
  const panel=make('section',viewport,'rogue-ui__panel',undefined,'rogue-panel');panel.tabIndex=-1;
  const footer=make('div',root,'rogue-ui__footer'),loadout=make('div',footer,'rogue-ui__loadout'),kit=make('p',loadout,'rogue-ui__kit',undefined,'rogue-kit');
  const moduleHUD=make('p',loadout,'rogue-ui__module-hud',undefined,'rogue-module-status'),dash=btn(footer,'闪避','rogue-dash',()=>{if(s.phase==='fight'&&!paused)dashQueued=true;});dash.title='闪避 (空格)';
  const line=make('div',root,'rogue-ui__channel'),threat=make('strong',line,'rogue-ui__threat',undefined,'rogue-threat'),notice=make('span',line,'rogue-ui__notice',undefined,'rogue-notice');
  const guide=make('div',root,'rogue-ui__guide',undefined,'rogue-guide');
  const guideLabel=make('strong',guide,''),guideText=make('span',guide,'');
  btn(guide,'收起','rogue-guide-skip',()=>{guideSkipped=true;guide.hidden=true;});
  const pressed=new Set<string>(),events=new AbortController(),opts={signal:events.signal};
  let stick:{id:number;sx:number;sy:number;x:number;y:number;dx:number;dy:number}|undefined;
  let helpOpen=false,guideSkipped=false;
  let paused=false,closed=false,frame=0,previous:number|undefined,lag=0,lastReport=0,lastSound=0,dashQueued=false;
  let waveKills=0,wavePicked=0,hasSteered=false,receipt='';
  const learned={move:false,pickup:false,dash:false};
  let distanceWalked=0;
  function clearInput(){pressed.clear();dashQueued=false;if(stick&&canvas.hasPointerCapture(stick.id))canvas.releasePointerCapture(stick.id);stick=undefined;}
  function focusSea(){canvas.focus({preventScroll:true});}
  function input():RogueInput{let x=stick?.dx??0,y=stick?.dy??0;for(const k of pressed){const dir=axes[k];if(dir){x+=dir[0];y+=dir[1];}}
    if(x||y)hasSteered=true;const dash=dashQueued;dashQueued=false;return {x,y,dash};}
  function battleLine(){
    const b=rogueBoss(s),wind=s.foes.filter(f=>f.wind>s.tick).sort((a,b)=>a.wind-b.wind)[0];
    const hit=s.fx.find(v=>v.kind==='hit'&&v.label<0),pick=s.fx.findLast(v=>v.kind==='scrap');
    if(wind){const dx=wind.x-s.player.x,dy=wind.y-s.player.y,side=Math.abs(dx)>Math.abs(dy)?dx>0?'东侧':'西侧':dy>0?'南侧':'北侧';
      return ['lock','锁定',`${side} · ${wind.kind==='overseer'?'监察机齐射':wind.kind==='lancer'?'冲锋':'炮口蓄能'}`];}
    if(hit)return ['impact','装甲受击',`−${Math.abs(hit.label)}`];
    if(s.shots.some(p=>p.hostile&&Math.hypot(s.player.x-p.x,s.player.y-p.y)<110))return ['crossfire','交叉火力','弹道逼近'];
    if(pick)return ['pickup','回收',`废料 +${pick.label}`];
    if(b)return ['boss','撤离口封锁',b.born>s.tick?'重型机正在落架':b.hp<b.maxHp*.48?'监察机火力全开':'监察机仍在巡场'];
    if(s.foes.some(f=>s.tick>=f.born&&Math.hypot(s.player.x-f.x,s.player.y-f.y)<70))return ['close','接敌','近身敌影'];
    if(s.scrap.length)return ['salvage','场内废料',`${s.scrap.length} 处待回收`];
    if(s.foes.some(f=>f.born>s.tick))return ['incoming','入场信号','边缘舱口亮起'];
    return ['clear','回收频道',hasSteered?'开放':'拖动走位 / 方向键'];
  }
  function hud(){const round=spec.waves[s.wave]!,b=rogueBoss(s),max=rogueMaxHp(s),gap=Math.max(0,s.dashReady-s.tick);
    for(const [k,v] of Object.entries({phase:paused?'pause':s.phase,wave:s.wave+1,module:s.module??'',hp:s.hp,cash:s.cash,picked:s.picked,kills:s.kills,drops:s.scrap.length,
      x:Math.round(s.player.x),y:Math.round(s.player.y),dashes:s.dashes,bossDead:s.bossDead,
      upgrades:Object.values(s.upgrades).reduce((a,b)=>a+b,0),upgradeWave:s.upgradeWave}))data(root,k,v);
    const chapter=rogueChapter(spec.field,s.wave,spec.waves.length);
    setText(objective,round.boss?'撤离目标 · 击破监察机':`当前目标 · 存活到气闸开启，拾取废料换装`);
    setText(wave,`${String(s.wave+1).padStart(2,'0')} / ${String(spec.waves.length).padStart(2,'0')}　${round.name}`);
    const total=rogueSeconds(spec,s),left=s.phase==='shop'?0:Math.max(0,total-s.time*rogueTickMs/1000);timer.max=total;timer.value=left;
    setText(time,`00:${String(Math.ceil(left)).padStart(2,'0')}`);setText(hull,`装甲 ${s.hp}/${max}`);hpMeter.max=max;hpMeter.value=s.hp;data(root,'critical',s.hp<=max*.3);
    setText(wallet,`◆ 废料 ${s.cash}`);data(wallet,'picked',s.fx.some(f=>f.kind==='scrap'));
    bossBar.hidden=!b||s.phase!=='fight';if(b){bossMeter.max=b.maxHp;bossMeter.value=Math.max(0,b.hp);setText(bossText,b.born>s.tick?'监察机 · 落架':b.wind>s.tick?'监察机 · 锁定齐射':b.hp<b.maxHp*.48?'监察机 · 超载':'监察机 · 主装甲');}
    helpButton.disabled=pause.disabled=s.phase!=='fight';setText(pause,paused?'▶ 继续':'Ⅱ 暂停');pause.setAttribute('aria-pressed',String(paused));dash.disabled=s.phase!=='fight'||paused||gap>0;
    setText(dash,gap?`闪避 ${(gap*rogueTickMs/1000).toFixed(1)}s`:'» 闪避');
    setText(kit,[...rogueWeapons.filter(w=>s.ranks[w]>0).map(w=>`${gear[w].mark} ${gear[w].name} ${roman[s.ranks[w]]}`),
      ...itemIds.filter(id=>s.items[id]>0).map(id=>`${gear[id].name}${roman[s.items[id]]}`)].join('　'));
    const surge=rogueSurgeTicks(s);moduleHUD.hidden=!s.module;data(moduleHUD,'hot',surge>0);
    if(s.module)setText(moduleHUD,`${rogueModuleInfo[s.module].name} · ${surge?`过载 ${(surge*rogueTickMs/1000).toFixed(1)}s`:'待机'}`);
    arrival.hidden=s.phase!=='fight'||paused||s.time>=(round.boss?180:s.wave===0?200:120);data(arrival,'boss',round.boss);
    if(!arrival.hidden){setText(arrivalTag,round.boss?`${chapter.speaker} · 终波警报`:s.wave===0?`${chapter.speaker} · 第 01 波`:`第 ${String(s.wave+1).padStart(2,'0')} 波 · ${round.name}`);setText(arrivalText,round.boss||s.wave===0?chapter.dialogue:chapter.objective);}
    footer.hidden=line.hidden=s.phase!=='fight';if(!line.hidden){const [kind,label,message]=battleLine();data(root,'threat',kind!);setText(threat,label!);setText(notice,message!);}else data(root,'threat','none');
    tutorial();
  }
  function tutorial(){
    guide.hidden=guideSkipped||s.phase!=='fight'||paused||s.wave>0;
    if(guide.hidden)return;
    const complete=learned.move&&learned.pickup&&learned.dash;
    guide.classList.toggle('is-complete',complete);
    if(!learned.move){setText(guideLabel,'先试试移动');setText(guideText,'WASD / 方向键走位，手机拖动场地。武器会自动瞄准开火。');}
    else if(!learned.pickup){setText(guideLabel,'把废料带回来');setText(guideText,'靠近敌人掉落的金色废料，它会被吸过来。波间可用来购买武器。');}
    else if(!learned.dash){setText(guideLabel,'试一次闪避');setText(guideText,'按空格，或点击右下方闪避。短暂冲刺可以穿过围堵和弹道。');}
    else{setText(guideLabel,'基本操作已掌握');setText(guideText,'坚持到倒计时结束。先免费选一次强化，再进修配站换装。');}
  }
  function openHelp(){if(s.phase!=='fight')return;helpOpen=true;if(!paused)setPaused(true);else{showPanel();panel.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});}}
  function help(){
    const body=make('div',panel,'rogue-ui__help');
    make('p',body,'rogue-ui__scene',rogueChapter(spec.field,s.wave,spec.waves.length).mission);
    const controls=make('dl',body,'rogue-ui__controls');
    for(const [key,action] of [['WASD / ↑↓←→','移动，武器自动攻击'],['空格 / 闪避按钮','朝当前方向冲刺，短暂免疫伤害'],['金色废料','走近吸取，波间用于买装备'],['波次结束','三选一免费强化 → 修配站 → 下一波'],['Esc / 暂停','暂停和继续']]){
      make('dt',controls,'',key);make('dd',controls,'',action);
    }
    make('p',body,'rogue-ui__scene','普通波次坚持到倒计时结束。最后一波必须在时限内击破监察机。装甲归零则本局结束。');
  }
  function draft(choices:RogueUpgrade[]){
    const body=make('div',panel,'rogue-ui__draft',undefined,'rogue-upgrade-draft');
    const chapter=rogueChapter(spec.field,s.wave,spec.waves.length);
    make('small',body,'rogue-ui__tag',`第 ${s.wave+1} 波完成 · 免费强化`);
    make('h2',body,'','从残骸中，带走一点本事');
    make('p',body,'rogue-ui__scene','选择一项，持续到本局结束。选择后进入修配站，废料可以另外买装备。');
    const cards=make('div',body,'rogue-ui__choices');
    for(const id of choices){
      const entry=rogueUpgradeInfo[id],rank=s.upgrades[id];
      const card=btn(cards,'',`rogue-upgrade-${id}`,()=>{
        if(!chooseRogueUpgrade(spec,s,id))return;
        receipt=`${entry.name} ${rank+1} 级已获得 · ${entry.effect}`;
        sound.ping(710,.18);showPanel();
        panel.querySelector<HTMLButtonElement>('[data-testid="rogue-next"]')?.focus({preventScroll:true});
      },'rogue-ui__choice');
      card.setAttribute('aria-label',`${entry.name}，${entry.effect}，选择后达到 ${rank+1} 级`);
      data(card,'path',entry.path);
      make('small',card,'rogue-ui__tag',`${entry.path} · ${rank+1} 级`);
      make('i',card,'rogue-ui__choice-icon',entry.mark).setAttribute('aria-hidden','true');
      make('strong',card,'rogue-ui__choice-name',entry.name);
      make('span',card,'rogue-ui__choice-effect',entry.effect);
      make('span',card,'rogue-ui__choice-flavor',entry.flavor);
    }
    const radio=make('div',body,'rogue-ui__chapter');
    make('strong',radio,'',`本波回收 · ${s.picked-wavePicked} 废料`);make('p',radio,'',`击破 ${s.kills-waveKills} 台 · 班费 +${spec.waves[s.wave]!.stipend} · ${chapter.title}`);
  }
  const makeGroup=(body:HTMLElement,title:string,id:string)=>{const group=make('section',body,'rogue-ui__group',undefined,id);make('h3',group,'',title);return make('div',group,'rogue-ui__stock');};
  function offer(host:HTMLElement,o:Offer){const id=o.id,w=id in s.ranks,rank=w?s.ranks[id as Weapon]:s.items[id as Item],part=gear[id],can=canBuyRogue(s,o);
    const card=btn(host,'',`rogue-buy-${id}`,()=>change(()=>buyRogue(s,o.key),`${part.name}已装入 · −${o.cost}`,`rogue-buy-${id}`),'rogue-ui__offer');
    card.disabled=!can;data(card,'sold',o.sold);data(card,'type',w?'weapon':'part');
    const icon=make('i',card,'rogue-ui__stamp',part.mark);icon.setAttribute('aria-hidden','true');const body=make('span',card,'rogue-ui__offer-body');
    make('strong',body,'',part.name);make('small',body,'',`${o.sold?roman[rank]:rank?`${roman[rank]} → ${roman[rank+1]}`:'新装'} · ${part.edge}`);
    make('b',card,'rogue-ui__price',o.sold?'已装':w&&!rank&&equipped(s)>=weaponSlots?'槽满':`◆ ${o.cost}`);if(!can&&!o.sold&&o.cost>s.cash)card.title=`还差 ${o.cost-s.cash} 废料`;
  }
  function change(act:()=>boolean,line:string,focus?:string){if(!act())return;receipt=line;sound.ping(560,.12);const y=panel.querySelector('.rogue-ui__shelves')?.scrollTop??0;showPanel();
    const shelves=panel.querySelector('.rogue-ui__shelves');if(shelves)shelves.scrollTop=y;
    const again=focus&&panel.querySelector<HTMLButtonElement>(`[data-testid="${focus}"]:not(:disabled)`);(again||panel.querySelector<HTMLButtonElement>('[data-testid="rogue-next"]'))?.focus({preventScroll:true});}
  function shop(){const header=make('header',panel,'rogue-ui__shop-head');make('small',header,'rogue-ui__tag',`第 ${s.wave+1} 波收工 · 武器槽 ${equipped(s)}/${weaponSlots}`);
    const top=make('div',header,'rogue-ui__shop-title');make('h2',top,'','闸后修配站');make('strong',top,'rogue-ui__balance',`◆ ${s.cash}`);
    const chapter=rogueChapter(spec.field,Math.min(s.wave+1,spec.waves.length-1),spec.waves.length);
    make('p',header,'rogue-ui__scene',story.shop,'rogue-shop-story');
    const previousChapter=rogueChapter(spec.field,s.wave,spec.waves.length);
    if(s.wave===0||chapter.index!==previousChapter.index){
      const radio=make('div',header,'rogue-ui__chapter');make('strong',radio,'',`${chapter.title} · ${chapter.speaker}`);make('p',radio,'',chapter.dialogue);
    }
    make('p',header,'rogue-ui__scene',`下一波 · ${chapter.objective}`);
    if(s.wave===0)make('p',header,'rogue-ui__scene','先补齐第二把武器，或升级已有武器。买入后立刻装好，废料不足也可以直接出闸。');const shelves=make('div',panel,'rogue-ui__shelves');shelves.tabIndex=0;shelves.setAttribute('aria-label','修配站货架');
    if(s.wave+1>=rogueModuleUnlockWave&&!s.module){const cores=makeGroup(shelves,`核心舱 · 本局只装一枚`,'rogue-cores');cores.classList.add('rogue-ui__cores');
      for(const core of rogueModules){const details=rogueModuleInfo[core],card=btn(cores,'',`rogue-module-${core}`,()=>change(()=>installRogueModule(s,core),`${details.name}已锁定 · −${rogueModuleCost}`),'rogue-ui__core');
        card.disabled=!canInstallRogueModule(s);make('i',card,'',core==='winch'?'◎':'ϟ').setAttribute('aria-hidden','true');const body=make('span',card,'');make('strong',body,'',details.name);
        make('small',body,'',core==='winch'?'拾荒触发过载':'闪避触发过载');make('b',card,'rogue-ui__price',`◆ ${rogueModuleCost}`);card.title=details.description;}}
    for(const weapon of [true,false]){const offers=s.stock.filter(o=>(o.id in s.ranks)===weapon);if(!offers.length)continue;
      const slots=makeGroup(shelves,weapon?'武器架':'机身配件',weapon?'rogue-weapons':'rogue-parts');for(const o of offers)offer(slots,o);}
    const dock=make('footer',panel,'rogue-ui__dock'),log=make('p',dock,'rogue-ui__receipt',receipt||`拾回 ${s.picked-wavePicked}　击破 ${s.kills-waveKills}　班费 +${spec.waves[s.wave]!.stipend}`,'rogue-shop-receipt');log.setAttribute('role','status');
    const tools=make('div',dock,'rogue-ui__tools');const repair=btn(tools,!spec.repairs?'禁止维修':s.healed?'已维修':`补甲 · ◆ ${rogueRepairCost}`,'rogue-repair',()=>change(()=>repairRogue(spec,s),'装甲已修复','rogue-repair'));
    repair.title='修补最多 11 点装甲';repair.disabled=!spec.repairs||s.healed||s.hp===rogueMaxHp(s)||s.cash<rogueRepairCost;
    const cost=rogueRollCost(s),roll=btn(tools,`换货 · ◆ ${cost}`,'rogue-reroll',()=>change(()=>rerollRogue(spec,s),`新货上架 · −${cost}`,'rogue-reroll'));roll.disabled=s.roll>=3||s.cash<cost;
    btn(tools,`出闸 · 第 ${s.wave+2} 波 →`,'rogue-next',next,'rogue-ui__primary');
  }
  function end(){const won=s.phase==='won',timeout=s.reason==='timeout';data(panel,'result',s.phase);
    make('div',panel,'rogue-ui__seal',won?'↗':'⊘').setAttribute('aria-hidden','true');make('small',panel,'rogue-ui__tag',won?'回收班 · 撤离信号':'回收班 · 失联');
    make('h2',panel,'',won?'接驳完成':timeout?'错过接驳':'装甲失压');make('p',panel,'rogue-ui__scene',won?story.end:timeout?'引航灯转暗，监察机还挡在闸口。':'无线电里只剩下你最后一次呼号。','rogue-ending-story');
    const haul=make('dl',panel,'rogue-ui__haul');for(const [label,value] of [['抵达波次',`${s.wave+1}/${spec.waves.length}`],['击破',s.kills],['拾回废料',s.picked]]){const block=make('div',haul,'');make('dt',block,'',String(label));make('dd',block,'',String(value));}
    if(s.module)make('p',panel,'rogue-ui__receipt',`${rogueModuleInfo[s.module].name} · 强化出手 ${s.boostedAttacks} 次`,'rogue-module-ending');
  }
  function showPanel(){hud();draw(s,stick);panel.replaceChildren();panel.hidden=s.phase==='fight'&&!paused;if(panel.hidden)return;
    data(panel,'mode',paused?'pause':s.phase);
    if(paused){make('small',panel,'rogue-ui__tag','静默频道');make('h2',panel,'','战斗暂停');if(helpOpen)help();btn(panel,'返回场地','rogue-resume',()=>setPaused(false),'rogue-ui__primary');}
    else if(s.phase==='shop'){const choices=rogueUpgradeChoices(spec,s);data(panel,'mode',choices.length?'draft':'shop');if(choices.length)draft(choices);else shop();}else if(s.phase==='won'||s.phase==='lost')end();}
  function arm(){if(!frame&&!closed&&!paused&&s.phase==='fight')frame=view.requestAnimationFrame(loop);}
  function setPaused(hold:boolean){if(closed||s.phase!=='fight'||hold===paused)return;paused=hold;if(!hold)helpOpen=false;clearInput();previous=undefined;
    view.cancelAnimationFrame(frame);frame=0;showPanel();if(hold)panel.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});else{focusSea();arm();}}
  function next(){if(!startRogueWave(spec,s))return;waveKills=s.kills;wavePicked=s.picked;receipt='';paused=false;previous=undefined;lag=0;clearInput();showPanel();focusSea();sound.ping(432,.12);arm();}
  function loop(now:number){frame=0;if(closed||paused||s.phase!=='fight')return;
    try {if(previous!==undefined)lag+=Math.min(100,Math.max(0,now-previous));previous=now;const was=s.tick;
      while(lag+.001>=rogueTickMs&&s.phase==='fight'){
        const x=s.player.x,y=s.player.y;tickRogue(spec,s,input());lag-=rogueTickMs;
        if(s.wave===0&&!guideSkipped){
          if(!learned.move)distanceWalked+=Math.hypot(s.player.x-x,s.player.y-y);
          learned.move=distanceWalked>=70;learned.pickup=s.picked>0;learned.dash=s.dashes>0;
        }
        if(s.tick-lastSound>=6){const fresh=s.fx.filter(f=>f.age===f.max),cue=fresh.find(f=>f.kind==='hit'&&f.label<0)??fresh.find(f=>f.kind==='scrap')??fresh.find(f=>f.kind!=='dash');
          if(cue){sound.ping(cue.kind==='scrap'?785:cue.label<0?96:275,.065);lastSound=s.tick;}}}
      if(s.phase!=='fight'){clearInput();showPanel();(panel.querySelector<HTMLButtonElement>('button:not(:disabled)')??panel).focus({preventScroll:true});const ended=s.phase==='won'||s.phase==='lost';sound.ping(ended?(s.phase==='won'?780:109):515,.25);
        report(ended?'END':'STATE',rogueStats(s));lastReport=s.tick;return;}
      if(was!==s.tick){hud();draw(s,stick);}if(s.tick>=lastReport+8){report('STATE',rogueStats(s));lastReport=s.tick;}arm();
    }catch{fail();}}
  view.addEventListener('keydown',e=>{if(s.phase!=='fight'||e.metaKey||e.ctrlKey||e.altKey||e.defaultPrevented)return;
    if(e.code==='KeyH'&&!e.repeat){e.preventDefault();openHelp();return;}
    if(e.code==='Escape'&&!e.repeat){e.preventDefault();setPaused(!paused);return;}if(paused)return;
    if(Object.hasOwn(axes,e.code)){e.preventDefault();pressed.add(e.code);}else if(e.code==='Space'&&!(e.target instanceof HTMLButtonElement)){e.preventDefault();if(!e.repeat)dashQueued=true;}
  },opts);view.addEventListener('keyup',e=>pressed.delete(e.code),opts);view.addEventListener('blur',clearInput,opts);
  doc.addEventListener('visibilitychange',()=>{clearInput();if(doc.hidden)setPaused(true);},opts);
  canvas.addEventListener('pointerdown',e=>{if(s.phase!=='fight'||paused||stick||e.button!==0)return;focusSea();canvas.setPointerCapture(e.pointerId);const r=canvas.getBoundingClientRect();
    stick={id:e.pointerId,sx:e.clientX,sy:e.clientY,x:(e.clientX-r.left)*canvas.width/r.width,y:(e.clientY-r.top)*canvas.height/r.height,dx:0,dy:0};},opts);
  canvas.addEventListener('pointermove',e=>{if(stick?.id!==e.pointerId)return;const x=e.clientX-stick.sx,y=e.clientY-stick.sy,n=Math.max(Math.hypot(x,y),24);stick.dx=x/n;stick.dy=y/n;},opts);
  for(const ev of ['pointerup','pointercancel','lostpointercapture'] as const)canvas.addEventListener(ev,e=>{if(stick?.id===e.pointerId)stick=undefined;},opts);
  // READY is the bridge's exact fresh-state handshake, not a second title screen. Only advancing engine ticks can produce STATE/END.
  const initial=rogueStats(s);next();report('READY',initial);
  return ()=>{closed=true;events.abort();view.cancelAnimationFrame(frame);sound.close();clearInput();root.before(canvas);root.remove();};
}
