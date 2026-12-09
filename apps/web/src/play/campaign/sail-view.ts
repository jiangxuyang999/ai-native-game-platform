import { cancelGameFrame, gameFrame, gameNow } from '../frame-clock.ts';
import { chartPositions, sailHeight, sailWidth } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { Position, SailSpec, SailTask } from '../../../../../packages/runtime/src/campaign/spec.ts';
import { distance, headings, sailBeamRange, sailBossDanger, sailCell, sailNeighbor, sailPerks, sailStep, sailTask, startSail } from '../../../../../packages/runtime/src/campaign/sail.ts';
import type { Heading, SailInput, SailState } from '../../../../../packages/runtime/src/campaign/sail.ts';
import type { Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { Sheet } from '../art/sheets.ts';
import { sailPainter, stationName } from './sail-chart.ts';
import type { Bearing, Ripple } from './sail-chart.ts';
import { briefingExcerpt, chapterBriefing } from './chapter-briefing.ts';

const keys:Partial<Record<string,SailInput>>={ArrowUp:{type:'move',dir:0},ArrowRight:{type:'move',dir:1},ArrowDown:{type:'move',dir:2},ArrowLeft:{type:'move',dir:3},
  w:{type:'move',dir:0},d:{type:'move',dir:1},s:{type:'move',dir:2},a:{type:'move',dir:3},q:{type:'scan'},e:{type:'action'},r:{type:'rope'},' ':{type:'shoot'},
  '[':{type:'dial',delta:-1},']':{type:'dial',delta:1},'.':{type:'wait'}};
const actions:Record<SailTask['op'],string>={scan:'探灯',tow:'接缆',work:'送电',tune:'校尺',take:'取电池',dock:'靠泊',clear:'波束'};
const compass=['北','东','南','西'] as const, dirs=[0,1,2,3] as const;
const pos=(p:Position):Position=>({x:p.x,y:p.y});
const onBeat=(s:SailState)=>s.boss?.phase==='tell'||s.boss?.phase==='exposed';
const STEP_MS=155, GLIDE_MS=125;

export function mountSail(parent:HTMLElement,spec:SailSpec,part:number,choices:readonly Vote[],onClear:()=>void,bitmap?:ImageBitmap,art?:Sheet) {
  const doc=parent.ownerDocument,view=doc.defaultView!,room=spec.chapters[part]!,spots=chartPositions(room.map);
  const make=<K extends keyof HTMLElementTagNameMap>(tag:K,cls:string,id?:string)=>{const el=doc.createElement(tag);el.className=cls;if(id)el.dataset.testid=id;return el;};
  const btn=(label:string,cls:string,id:string)=>{const b=make('button',cls,id);b.type='button';b.textContent=label;return b;};
  const root=make('section','sail-ui','sail-runner'), hud=make('div','sail-ui__row');
  const hull=make('div','sail-ui__hull'), hp=make('strong','sail-ui__hp','sail-health'), life=make('meter','sail-ui__life');life.setAttribute('aria-label','船壳');hull.append(hp,life);
  const gauges=make('span','sail-ui__gauges','sail-gauges'),reset=btn('↺','sail-ui__reset','sail-retry');reset.title='重开本航';reset.setAttribute('aria-label','重开本航');hud.append(hull,gauges,reset);
  const field=make('div','sail-ui__field'), chart=make('canvas','sail-ui__chart','sail-chart');chart.tabIndex=0;
  chart.setAttribute('aria-label','航道。按住方向键或 WASD 连续掌舵，拖动水面改变舵向，Q 探灯、E 应答；也可轻点目标标定航路。');field.append(chart);
  const strip=make('div','sail-ui__bearing'),mark=make('i','sail-ui__signal');mark.setAttribute('aria-hidden','true');
  const progress=make('small','sail-ui__progress','sail-progress');
  const task=make('strong','sail-ui__target','sail-target'),range=make('span','sail-ui__distance','sail-bearing');strip.append(mark,progress,task,range);
  const radio=make('div','sail-ui__radio'),speaker=make('b','sail-ui__speaker'),feedback=make('span','sail-ui__status','sail-feedback');feedback.setAttribute('role','status');radio.append(speaker,feedback);
  const bossCue=make('p','sail-ui__boss','sail-boss');bossCue.setAttribute('role','status');
  const helm=make('div','sail-ui__helm'),wheel=make('div','sail-ui__wheel'),rack=make('div','sail-ui__rack'),secondary=make('div','sail-ui__secondary');
  const hot=(a:SailInput,label:string,id:string,host:HTMLElement)=>{const b=btn(label,'sail-ui__key',id);b.onclick=()=>{stop();push(a);focusSea();};host.append(b);return b;};
  const scan=hot({type:'scan'},'探灯','sail-scan',rack),action=hot({type:'action'},'应答','sail-action',rack);
  const tools=btn('⋯','sail-ui__tools','sail-tools');tools.title='其余船具';tools.setAttribute('aria-label','其余船具');rack.append(tools);
  const minus=hot({type:'dial',delta:-1},'尺 −','sail-dial-minus',secondary),plus=hot({type:'dial',delta:1},'尺 +','sail-dial-plus',secondary);
  minus.setAttribute('aria-label','潮尺减一格');plus.setAttribute('aria-label','潮尺加一格');
  const rope=hot({type:'rope'},'收缆','sail-rope',secondary),shoot=hot({type:'shoot'},'波束','sail-shoot',secondary),wait=hot({type:'wait'},'停船','sail-wait',secondary);
  scan.title='探灯 (Q)';action.title='就地互动 (E)';rope.title='收 / 放缆 (R)';shoot.title='波束 (空格)';wait.title='等一拍 (.)';minus.title='潮尺 − ([)';plus.title='潮尺 + (])';
  const dpad=dirs.map(dir=>{const b=btn('↑→↓←'[dir]!,'sail-ui__oar',`sail-move-${dir}`);b.dataset.dir=String(dir);b.setAttribute('aria-label',`向${compass[dir]}掌舵`);wheel.append(b);return b;});
  const controls=make('div','sail-ui__levers');controls.append(rack,secondary);helm.append(wheel,controls);
  const briefing=make('details','sail-ui__orders','sail-help');
  const briefingTitle=make('summary','sail-ui__orders-title');briefingTitle.textContent='救援艇掌舵员 · 航令与船具';
  const briefingState=chapterBriefing(briefing,briefingTitle);
  const mission=make('strong','sail-ui__mission','sail-mission');mission.textContent=room.tasks.at(-1)!.title;
  const situation=make('p','sail-ui__situation');situation.textContent=`${room.speaker}　${briefingExcerpt(room.opening)}`;
  const manual=make('p','sail-ui__manual');manual.textContent='按住方向键 / WASD 或拖水面掌舵；轻点航标可循路靠近。';
  const toolHelp=make('p','sail-ui__manual','sail-tool-help');
  briefing.append(briefingTitle,mission,situation,manual,toolHelp);
  const lesson=make('p','sail-ui__lesson','sail-guide');lesson.setAttribute('role','status');
  root.append(briefing,field,hud,strip,lesson,radio,bossCue,helm);parent.append(root);

  let s=startSail(spec,part,choices), nav:Bearing={near:false,label:'',route:[]}, orders:Heading[]=[];
  const landmarks=room.tasks.map((t,i)=>sailTask(room,{...s,task:i},part,choices)??t),draw=sailPainter(chart,spec,room,landmarks,bitmap,art);
  const signal=new AbortController(), motion=view.matchMedia('(prefers-reduced-motion: reduce)');
  let closed=false, expanded=false,frame=0,lastPaint=-Infinity,nextBeat=0, since=-Infinity,font=15;
  let introduced=false, sailed=false, lastLog='';
  const practiced=new Set<SailTask['op']>();
  let from=pos(s),wake:Position[]=[],ripples:Ripple[]=[], held:{dir:Heading;source:string}|undefined;
  let pointer:{id:number;x:number;y:number;drag:boolean;latched?:boolean}|undefined, rudder:{x:number;y:number;dir:Heading}|undefined;
  const focusSea=()=>{if(!closed&&s.hp>0)chart.focus({preventScroll:true});};
  const current=()=>sailTask(room,s,part,choices);
  const alive=()=>!closed&&s.hp>0&&!s.cleared;
  const reachFor=(op:SailTask['op'])=>op==='scan'?(sailPerks(choices).sounder?4:2):op==='dock'?0:op==='clear'?sailBeamRange(choices):1;
  const nearestFoe=()=>s.foes.reduce<SailState['foes'][number]|undefined>((a,b)=>!a||distance(s,b)<distance(s,a)?b:a,undefined);
  // Search legal helm inputs, including drift, shallow water and tow restrictions. Stop inside the real interaction range.
  function course(to:Position,reach:number):Heading[]|undefined {
    const todo:{at:Position;back:number;dir:Heading}[]=[{at:s,back:-1,dir:0}], seen=new Set([s.y*sailWidth+s.x]);
    for(let i=0;i<todo.length;i++){
      const here=todo[i]!;if(distance(here.at,to)<=reach){const path:Heading[]=[];for(let k=i;k>0;k=todo[k]!.back)path.push(todo[k]!.dir);return path.reverse();}
      for(const dir of dirs){const p=sailNeighbor(room,s,here.at,dir,choices);if(!p)continue;const n=p.y*sailWidth+p.x;
        if(!seen.has(n)){seen.add(n);todo.push({at:p,back:i,dir});}}
    }
  }
  function plotted(sequence:readonly Heading[]){let at:Position=s;const points:Position[]=[];for(const dir of sequence){const p=sailNeighbor(room,s,at,dir,choices);if(!p)break;points.push(p);at=p;}return points;}
  function syncNav(){const t=current(),target=t?.op==='clear'?nearestFoe():t&&spots[t.at],near=!!(target&&t&&distance(s,target)<=reachFor(t.op));
    const name=t?.op==='clear'&&target&&'kind' in target&&target.kind==='Z'?'潮核':t?stationName[t.op]:'';
    nav={target,op:t?.op,near,label:t?near?`${name} · ${t.op==='tune'?t.value+' 格':actions[t.op]}`:name:'',route:plotted(orders.length?orders:target&&t?course(target,reachFor(t.op))??[]:[])};
  }

  function say(who:string,text:string){speaker.textContent=who;if(feedback.textContent!==text)feedback.textContent=text;}
  function guidance(): {step:string;line:string} | undefined {
    const t=current(), b=s.boss;
    if(s.hp<=0)return {step:'lost',line:'本航失联。用右上角 ↺ 重新出航，再循航标找回船路。'};
    if(s.cleared||!t)return;
    if(b?.phase==='tell')return {step:'dodge',line:sailBossDanger(b,s)?'涌浪锁定了这片水格。立即掌舵驶出亮起的锁区。':'已离开锁区。用停船（.）等涌浪落空，随后反击。'};
    if(b?.phase==='exposed')return {step:'strike',line:`潮核护盾敞开，只剩 ${b.beats} 拍。${s.foes.some(f=>f.kind==='Z'&&distance(s,f)<=sailBeamRange(choices))?'按空格或点波束反击。':'先进入波束射程，再按空格。'}`};
    if(!sailed&&s.task===0)return {step:'helm',line:`${room.fog?'雾里先认亮起的航标。':'亮起的航标是下一处联络点。'}按住方向键、拖水面，或轻点航标靠近。`};
    if(s.tow&&s.rope==='long')return {step:'rope',line:'小艇已接上长缆。按 R 或点「收短缆」，让船尾跟着航迹过窄闸。'};
    if(t.op==='tune'&&nav.near)return {step:'tune',line:s.dial===t.value?'潮尺已对准。按 E 或点「校尺」交回读数。':`标柱是 ${t.value} 格，船尺是 ${s.dial} 格。按 [ / ] 或点尺 − / ＋ 调齐，再按 E 确认。`};
    if(t.op==='dock'&&nav.near)return {step:'dock',line:s.tow?'把船尾也拖进接收圈，再按 E 靠泊。收短缆后可绕行一格带入船尾。':'船头已在接收圈，按 E 或点「靠泊」交班。'};
    if(t.op==='clear')return {step:'combat',line:b?.phase==='wired'?'岸上回路仍在供电，先完成开闸航令。':b?.phase==='guard'?'护盾闭合。用停船（.）等它蓄浪，留好驶出锁区的水路。':`${t.hint} 按空格或点「波束」射击。`};
    if(nav.near&&!practiced.has(t.op))return {step:t.op,line:t.op==='scan'?'已进入回声距离。按 Q 或点「探灯」，听岸上回电。':`已靠近${stationName[t.op]}。按 E 或点「${actions[t.op]}」。`};
    if(!practiced.has(t.op))return {step:'approach',line:`循亮航标靠近${stationName[t.op]}。${t.hint}`};
  }
  function show(){
    syncNav();const t=current(),b=s.boss,core=s.foes.find(f=>f.kind==='Z');
    Object.assign(root.dataset,{hp:String(s.hp),x:String(s.x),y:String(s.y),turn:String(s.turn),task:String(s.task),dial:String(s.dial),rope:s.rope,
      target:t?.at??'',near:String(nav.near),open:String(s.open),towing:String(!!s.tow),drops:String(s.loot.length),flares:String(s.flares),taken:String(s.taken),
      bossPhase:b?.phase??'none',bossBeats:String(b&&'beats' in b?b.beats:0)});
    hp.textContent=`船壳 ${s.hp}/${s.maxHp}`;life.max=s.maxHp;life.low=Math.ceil(s.maxHp*.3);life.optimum=s.maxHp;life.value=s.hp;
    gauges.textContent=[...(t?.op==='tune'||s.dial?[`潮尺 ${s.dial}`]:[]),...(s.tow?[s.rope==='short'?'短缆拖带':'长缆拖带']:[]),...(s.flares?[`探灯弹 ×${s.flares}`]:[])].join('　') || (s.turn?`航向 ${compass[s.heading]}`:'按住方向键掌舵');
    progress.textContent=`${s.task}/${landmarks.length}`;progress.setAttribute('aria-label',`航令已完成 ${s.task} 项，共 ${landmarks.length} 项`);
    task.textContent=s.hp<=0?'船壳破裂':t?.title??'灯船靠泊';range.textContent=!alive()?'':nav.near?(t?.op==='dock'?'已在灯区':t?.op==='clear'?'波束射程内':'可操作'):nav.target?`距${t?.op==='clear'?'目标':'标'} ${distance(s,nav.target)} 格`:'';
    const supply=sailCell(room,s)==='+'&&!s.recovered.includes(`${s.x}/${s.y}`);
    action.textContent=t&&nav.near&&t.op!=='scan'&&t.op!=='clear'?actions[t.op]:supply?'取物资':'应答';scan.textContent=s.flares?`强光 ×${s.flares}`:'探灯';
    scan.dataset.lit=String(s.flares>0);scan.dataset.primary=String(t?.op==='scan');action.dataset.primary=String(t?.op!=='scan'&&t?.op!=='clear');shoot.dataset.primary=String(t?.op==='clear');
    const shallow=dirs.some(d=>{const [dx,dy]=headings[d];return sailCell(room,{x:s.x+dx,y:s.y+dy})==='~';});
    minus.hidden=plus.hidden=!expanded&&t?.op!=='tune'&&!shallow;rope.hidden=!expanded&&!s.tow;shoot.hidden=!expanded&&!s.foes.length;wait.hidden=!expanded&&!b&&t?.op!=='clear';
    rope.textContent=s.rope==='short'?'放长缆':'收短缆';tools.setAttribute('aria-expanded',String(expanded));
    for(const el of [...dpad,scan,action,tools,rope,minus,plus,shoot,wait])el.disabled=!alive();
    const guide=guidance();lesson.hidden=!guide;lesson.dataset.step=guide?.step??'done';
    if(guide&&lesson.textContent!==guide.line)lesson.textContent=guide.line;
    const help=t?`当前航令 · ${t.title}。${t.hint} ${t.op==='scan'?'Q 探灯':t.op==='clear'?'空格 波束':'E 确认'}。R 收放缆；[ / ] 调尺；. 等一拍。`:'本航的灯号已交回岸上。';
    const log=lastLog?`已记入航志 · ${lastLog}。` : '';
    const reference=log ? `${log}${help}` : help;
    if(toolHelp.textContent!==reference)toolHelp.textContent=reference;
    bossCue.hidden=!b||!core||!alive();if(b&&core){const text=`潮核 ${core.hp}　${b.phase==='wired'?'岸上回路仍在供电':b.phase==='guard'?'回流盾闭合':b.phase==='tell'?`涌浪 ${b.beats} 拍 · ${sailBossDanger(b,s)?'锁定船位':'已离锁区'}`:`护盾敞开 ${b.beats} 拍 · ${distance(s,core)<=sailBeamRange(choices)?'波束射程内':'尚未入射程'}`}`;
      if(bossCue.textContent!==text)bossCue.textContent=text;}
  }
  function boatAt(now:number){const f=motion.matches?1:Math.min(1,Math.max(0,(now-since)/GLIDE_MS)),k=1-(1-f)**2;return {x:from.x+(s.x-from.x)*k,y:from.y+(s.y-from.y)*k};}
  function paint(now:number){ripples=ripples.filter(f=>now-f.since<650);draw(s,nav,boatAt(now),wake,ripples,now,font,rudder,motion.matches,!!(held||orders.length||now-since<GLIDE_MS));lastPaint=now;}
  function schedule(){if(!frame&&!closed&&!doc.hidden)frame=gameFrame(loop);}
  function stop(){held=undefined;orders=[];rudder=undefined;}
  function fx(kind:Ripple['kind'],at:Position,word?:string,origin:Position=s){ripples.push({kind,at:pos(at),from:pos(origin),word,since:gameNow()});if(ripples.length>6)ripples.shift();}
  function push(a:SailInput){
    if(!alive())return;const prev=s,t=current(),spot=t&&spots[t.at],now=gameNow(),start=boatAt(now);
    s=sailStep(spec,part,choices,prev,a);let event:string=a.type;
    if(distance(s,prev))sailed=true;
    if(t&&s.task>prev.task)practiced.add(t.op);
    if(!introduced&&(sailed||s.task>prev.task||s.dial!==prev.dial||s.rope!==prev.rope||s.lit>prev.lit)){
      introduced=true;briefingState.advance();
    }
    if(distance(s,prev)){wake=[...wake.slice(-5),pos(prev)];from=start;since=now;}
    if(a.type==='scan')fx('echo',s,s.lit>prev.lit&&prev.flares>s.flares?'强光':undefined);
    if(a.type==='shoot'){
      const inRange=prev.foes.filter(f=>distance(prev,f)<=sailBeamRange(choices)).sort((a,b)=>distance(prev,a)-distance(prev,b));
      const aim=(prev.boss?.phase==='exposed'?inRange.find(f=>f.kind==='Z'):undefined)??inRange.find(f=>f.kind!=='Z')??inRange[0];
      if(aim){fx('beam',aim,aim.kind==='Z'&&prev.boss?.phase!=='exposed'?'护盾':'命中',prev);}else{const [dx,dy]=headings[prev.heading];fx('miss',{x:prev.x+dx*2,y:prev.y+dy*2},undefined,prev);}
    }
    if(t&&s.task>prev.task){event=t.op;fx('contact',t.op==='clear'?s:spot??s,{scan:'回电',work:'开闸',take:'入舱',tune:'校准',tow:'接缆',dock:'靠泊',clear:'净空'}[t.op]);
      const answer={scan:`收到回声：${t.title}。`,work:'闸梁抬起，另一侧的水涌了进来。',take:'备用电池入舱。',tune:`两根标柱对上了 ${s.dial} 格。`,tow:`绞盘已完成接缆：${t.title}。`,dock:'泊灯转绿，岸上有人来系缆。',clear:'回流声停了，水道重开。'}[t.op];say(room.speaker,answer);
      lastLog=t.title;
    }else if(a.type==='move'&&!distance(s,prev)){event='blocked';fx('blocked',s,'受阻');say('舵台',s.last);}
    else if(s.recovered.length>prev.recovered.length){event='supply';fx('contact',s,'维修');say('甲板','维修物资已收进船舱。');}
    else if(a.type==='action'&&t?.op==='tune'&&nav.near){say('标柱',`刻痕 ${t.value} 格，船尺 ${s.dial} 格。`);fx('blocked',spot??s,'未对齐');}
    else if(a.type==='action'&&!nav.near&&!s.last.includes('维修'))say('无线电','还不在交互点，岸上只传来水声。');
    else if(a.type==='scan')say('探灯',prev.flares>s.flares?'探灯弹点亮了远处的航道。':'光圈扫过水面。');
    else if(a.type==='dial')say('舵台',`船尺 ${s.dial} 格${t?.op==='tune'?`，标柱 ${t.value} 格`:''}。`);
    else if(a.type==='rope')say('绞盘',s.rope==='short'?'短缆绷紧。':'长缆放出。');
    else if(a.type==='wait')say('舵台','停桨一拍。');
    else if(a.type!=='move')say('甲板',s.last);
    else if(!nav.near&&t&&spot&&distance(s,spot)<=reachFor(t.op))say(room.speaker,`${stationName[t.op]}就在船边。`);
    if(s.hp<prev.hp){event='damage';fx('damage',s,`船壳 −${prev.hp-s.hp}`);say('甲板',s.hp?'船壳受击。':'船底进水，本航失联。');}
    if(s.taken>prev.taken){event='pickup';const found=prev.loot.filter(v=>!s.loot.some(n=>n.x===v.x&&n.y===v.y&&n.kind===v.kind));
      const word=found.some(v=>v.kind==='flare')?'探灯弹入舱':'补片入舱';fx('contact',found[0]??s,word);say('甲板',`${word}。${s.hp>prev.hp?`船壳 +${s.hp-prev.hp}。`:''}`);}
    else if(s.loot.length>prev.loot.length){const drop=s.loot.find(v=>!prev.loot.some(n=>n.x===v.x&&n.y===v.y&&n.kind===v.kind));if(drop)fx('contact',drop,drop.kind==='flare'?'探灯弹':'补片');}
    if(onBeat(prev)||prev.boss?.phase!==s.boss?.phase||s.hp<prev.hp||!alive()||(a.type==='move'&&!distance(s,prev))){if(pointer?.drag)pointer.latched=true;stop();}
    root.dataset.event=event;show();paint(now);schedule();if(s.cleared)onClear();
  }
  function loop(now:number){frame=0;if(closed||doc.hidden)return;
    if((held||orders.length)&&now>=nextBeat){nextBeat=now+STEP_MS;const dir=held?.dir??orders.shift();if(dir!==undefined)push({type:'move',dir});}
    if(closed)return;
    if(now-lastPaint>=(now-since<GLIDE_MS||ripples.length?16:32))paint(now);
    if(alive()&&(!motion.matches||held||orders.length||ripples.length)||ripples.length)schedule();
  }
  function steer(dir:Heading,source:string){if(!alive())return;orders=[];held={dir,source};nextBeat=gameNow()+STEP_MS;push({type:'move',dir});}
  function choose(to:Position){
    if(!alive())return;stop();const t=current(),land=!!nav.target&&distance(nav.target,to)===0;
    if(land&&nav.near&&t){push({type:t.op==='scan'?'scan':t.op==='clear'?'shoot':'action'});return;}
    if(!distance(s,to)&&sailCell(room,to)==='+'){push({type:'action'});return;}
    const route=course(to,land&&t?reachFor(t.op):0);
    if(!route?.length){if(!route){fx('blocked',to,'无航路');say('舵台','这条水路不通。');}show();paint(gameNow());schedule();return;}
    orders=route;nextBeat=gameNow()+STEP_MS;push({type:'move',dir:orders.shift()!});
  }
  function atPointer(e:PointerEvent){const box=chart.getBoundingClientRect();return {x:(e.clientX-box.left)/box.width*sailWidth,y:(e.clientY-box.top)/box.height*sailHeight};}
  const opts={signal:signal.signal};
  chart.addEventListener('pointerdown',e=>{if(!alive()||pointer||e.button!==0)return;stop();focusSea();chart.setPointerCapture(e.pointerId);pointer={id:e.pointerId,x:e.clientX,y:e.clientY,drag:false};},opts);
  chart.addEventListener('pointermove',e=>{if(!pointer||pointer.latched||pointer.id!==e.pointerId)return;const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
    if(Math.hypot(dx,dy)<10){if(pointer.drag){held=undefined;rudder=undefined;}return;}
    const dir:Heading=Math.abs(dx)>Math.abs(dy)?dx>0?1:3:dy>0?2:0,source=`surface:${e.pointerId}`;
    const changed=!pointer.drag||rudder?.dir!==dir;pointer.drag=true;
    const box=chart.getBoundingClientRect();rudder={x:(pointer.x-box.left)/box.width*sailWidth,y:(pointer.y-box.top)/box.height*sailHeight,dir};
    if(changed)steer(dir,source);
  },opts);
  chart.addEventListener('pointerup',e=>{if(pointer?.id!==e.pointerId)return;const tap=!pointer.drag;pointer=undefined;held=undefined;rudder=undefined;
    if(tap){const p=atPointer(e);choose({x:Math.floor(p.x),y:Math.floor(p.y)});}},opts);
  const release=(e:PointerEvent)=>{if(pointer?.id===e.pointerId){pointer=undefined;stop();}};
  chart.addEventListener('pointercancel',release,opts);chart.addEventListener('lostpointercapture',release,opts);
  for(const dir of dirs){const b=dpad[dir]!,source=`pad:${dir}`;
    b.addEventListener('pointerdown',e=>{if(!alive()||e.button!==0)return;e.preventDefault();b.setPointerCapture(e.pointerId);focusSea();steer(dir,source);},opts);
    const up=()=>{if(held?.source===source)held=undefined;};for(const ev of ['pointerup','pointercancel','lostpointercapture'] as const)b.addEventListener(ev,up,opts);
    b.onclick=e=>{if(e.detail===0){stop();push({type:'move',dir});focusSea();}};
  }
  doc.addEventListener('keydown',e=>{if(!alive()||e.altKey||e.ctrlKey||e.metaKey||e.defaultPrevented||(e.target instanceof Element&&e.target.closest('dialog[open]')))return;
    if(e.key===' '&&e.target instanceof Element&&e.target.closest('button,summary'))return;
    const key=e.key.length===1?e.key.toLowerCase():e.key,a=keys[key];if(!a)return;e.preventDefault();if(e.repeat)return;
    if(a.type==='move')steer(a.dir,`key:${key}`);else{stop();push(a);}
  },opts);
  doc.addEventListener('keyup',e=>{if(held?.source===`key:${e.key.length===1?e.key.toLowerCase():e.key}`)held=undefined;},opts);
  const interrupt=()=>{stop();pointer=undefined;syncNav();};view.addEventListener('blur',interrupt,opts);doc.addEventListener('focusin',e=>{if(e.target instanceof Element&&e.target.closest('dialog[open]'))interrupt();},opts);
  doc.addEventListener('visibilitychange',()=>{interrupt();if(doc.hidden){cancelGameFrame(frame);frame=0;}else schedule();},opts);
  tools.onclick=()=>{expanded=!expanded;show();};reset.onclick=()=>{stop();pointer=undefined;s=startSail(spec,part,choices);from=pos(s);since=-Infinity;wake=[];ripples=[];expanded=false;introduced=sailed=false;practiced.clear();lastLog='';briefingState.reset();root.dataset.event='launch';say('舵台','等候掌舵。');show();paint(gameNow());schedule();focusSea();};
  const resize=new ResizeObserver(()=>{font=Math.min(27,Math.max(14,12*chart.width/Math.max(1,chart.clientWidth)));paint(gameNow());});resize.observe(chart);
  root.dataset.event='launch';say('舵台','等候掌舵。');show();paint(gameNow());focusSea();schedule();
  return ()=>{closed=true;signal.abort();resize.disconnect();cancelGameFrame(frame);stop();root.remove();};
}
