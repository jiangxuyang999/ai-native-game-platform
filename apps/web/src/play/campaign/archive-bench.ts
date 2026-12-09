import { archiveActionTestId, archiveClockSeal, archiveDispatchTimes, archiveHandoffPoints, archiveSlots, archiveTime } from '../../../../../packages/runtime/src/campaign/archive.ts';
import type { ArchiveAction, ArchiveSlot, ArchiveState } from '../../../../../packages/runtime/src/campaign/archive.ts';
import type { ArchiveChapter } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { ArchiveKit, DeskInput, DeskPoint } from './archive-input.ts';

export const instruments = {
  clock: { name: '双钟校时环', tile: 0, task: '拨动分拣钟的长针，找回同一声夜铃。' },
  overlay: { name: '双潮透图板', tile: 1, task: '拖动透明片合上岸钉，再给七号窗落钉。' },
  weight: { name: '差重盘', tile: 2, task: '把内胆放上秤盘；照取袋条插入交接签。' },
  lineage: { name: '来源夹线板', tile: 3, task: '把抄件牵回出处，再把旁证夹入底账槽。' },
  imprint: { name: '六格印蜡夹', tile: 3, task: '把印片放入夹口，旋合登记线，比对断墨。' },
  dispatch: { name: '潮窗试派轨', tile: 1, task: '把班牌放上潮窗尺，按邮路插入接驳牌。' },
} as const;
const signed = (v: number) => v > 0 ? `+${v}` : String(v).replace('-', '−');
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const point = (step: number, period: number, r: number, x: number, y: number) => [x + Math.sin(step * 2 * Math.PI / period) * r, y - Math.cos(step * 2 * Math.PI / period) * r] as const;
const setEnd = (line: SVGElement, xy: readonly [number, number]) => { line.setAttribute('x2', String(xy[0])); line.setAttribute('y2', String(xy[1])); };
const ring = (n: number, r: number) => { const [sx, sy] = point(n + .14, 6, r, 80, 72), [ex, ey] = point(n - .14, 6, r, 80, 72); return `M${sx} ${sy} A${r} ${r} 0 1 1 ${ex} ${ey}`; };

export function instrumentBench(kit: ArchiveKit, input: DeskInput, room: ArchiveChapter, state: ArchiveState,
  act: (actions: ArchiveAction | readonly ArchiveAction[]) => void, putAway: () => void) {
  const { el, press, svg, prop } = kit, r = room.readings, tool = state.instrument, info = instruments[tool.kind];
  const bench = el('section', 'case-bench', undefined, 'archive-instrument'); bench.dataset.kind = tool.kind;
  const head = el('div', 'case-bench__head'), plate = el('div', 'case-bench__plate');
  plate.append(el('small', 'case-engrave', '证物台'), el('h3', '', info.name));
  head.append(prop(info.tile, 'case-bench__badge', 'archive-prop'), plate, press('archive-put-away', '回到桌面', putAway, 'case-link'));
  bench.append(head, el('p', 'case-bench__task', info.task));
  const surface = el('div', 'case-bench__surface'); bench.append(surface);
  const read = el('output', 'case-measure', '', `archive-${tool.kind}-read`); read.setAttribute('aria-live', 'off');
  function action(a: ArchiveAction, title: string, cls?: string) { const b = press(archiveActionTestId(a), title, () => act(a), cls); b.disabled = state.verified; return b; }
  function stepBy(n: number, each: (delta: -1 | 1) => ArchiveAction) { if (n) act(Array.from({ length: Math.abs(n) }, () => each(n < 0 ? -1 : 1))); }
  function knob(current: string, minus: ArchiveAction, plus: ArchiveAction, names: [string, string], disabled: [boolean, boolean] = [false, false]) {
    const strip = el('div', 'case-knob'), value = el('strong', '', current), a = action(minus, names[0]), b = action(plus, names[1]);
    a.disabled ||= disabled[0]; b.disabled ||= disabled[1]; strip.append(a, value, b); surface.append(strip); return value;
  }
  function slider(node: HTMLElement, id: string, title: string, lo: number, hi: number, curr: number, set: (delta: -1 | 1) => ArchiveAction, circular = false) {
    node.dataset.testid = id; node.tabIndex = state.verified ? -1 : 0; node.setAttribute('role', 'slider'); node.setAttribute('aria-label', title);
    node.setAttribute('aria-disabled', String(state.verified)); node.setAttribute('aria-valuemin', String(lo)); node.setAttribute('aria-valuemax', String(hi)); node.setAttribute('aria-valuenow', String(curr));
    node.addEventListener('keydown', e => {
      if (state.verified) return;
      const delta = ['ArrowRight','ArrowUp'].includes(e.key) ? 1 : ['ArrowLeft','ArrowDown'].includes(e.key) ? -1 : undefined;
      if (delta !== undefined) { e.preventDefault(); if (circular || curr + delta >= lo && curr + delta <= hi) act(set(delta)); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); stepBy((e.key === 'Home' ? lo : hi) - curr, set); }
    });
  }
  // Unwrap successive bearings so passing twelve o'clock never produces a full-revolution jump.
  function turnable(node: HTMLElement, cx: number, cy: number, degrees: number, direction: number, preview: (steps: number) => void, commit: (steps: number) => void) {
    if (state.verified) return;
    input.bind(node, p => {
      const box = node.getBoundingClientRect(), x = box.left + box.width * cx, y = box.top + box.height * cy;
      const bearing = (q: DeskPoint) => Math.atan2(q.x - x, y - q.y) * 180 / Math.PI;
      let before = bearing(p), angle = 0, steps = 0;
      return {
        move(q) { const after = bearing(q); angle += ((after - before + 540) % 360) - 180; before = after; steps = Math.round(direction * angle / degrees); preview(steps); },
        finish() { commit(steps); }, cancel() { preview(0); },
      };
    });
  }
  function objects(names: readonly string[], op: (slot: ArchiveSlot) => ArchiveAction, dest: string, chosen: ArchiveSlot | null, cls = '') {
    const rack = el('div', `case-rack ${cls}`);
    for (const slot of archiveSlots) {
      const b = action(op(slot), names[slot]!, 'case-token'); b.setAttribute('aria-pressed', String(slot === chosen));
      input.movable(b, names[slot]!, target => target === dest, () => act(op(slot))); rack.append(b);
    }
    return rack;
  }
  function sequence(names: readonly string[], order: readonly ArchiveSlot[], offer: readonly ArchiveSlot[], op: (slot: ArchiveSlot) => ArchiveAction) {
    const rail = el('ol', 'case-sequence'); rail.dataset.drop = 'sequence'; rail.setAttribute('aria-label', '交接路线槽');
    for (const i of archiveSlots) { const id = order[i], li = el('li'); li.dataset.filled = String(id !== undefined); li.append(el('small', '', String(i + 1)), el('span', '', id === undefined ? '待插牌' : names[id])); rail.append(li); }
    const rack = el('div', 'case-rack');
    for (const slot of offer) { const b = action(op(slot), names[slot]!, 'case-token'); b.setAttribute('aria-pressed', String(order.includes(slot)));
      input.movable(b, names[slot]!, d => d === 'sequence', () => { if (!order.includes(slot)) act(op(slot)); }); rack.append(b); }
    surface.append(rail, rack);
  }
  switch (tool.kind) {
    case 'clock': {
      const pair = el('div', 'case-dials');
      function face(title: string, draggable: boolean) {
        const stand = el('div', 'case-dial-stand'), body = el('div', 'case-dial'), dial = svg('svg', { viewBox:'0 0 128 128', 'aria-hidden':'true' });
        body.append(prop(0, 'case-clock-body'), dial); dial.append(svg('circle', { cx:64, cy:54, r:40, class:'case-face' }));
        for (let i = 0; i < 60; i++) {
          const [x1,y1] = point(i,60,i % 5 ? 36 : 32,64,54), [x2,y2] = point(i,60,38,64,54);
          dial.append(svg('line', { x1,y1,x2,y2, class:i % 5 ? 'case-tick' : 'case-tick--major' }));
        }
        const hour = svg('line', { x1:64,y1:54,class:'case-hour' }), minute = svg('line', { x1:64,y1:54,class:draggable ? 'case-minute--move' : 'case-minute' });
        dial.append(hour, minute, svg('circle',{cx:64,cy:54,r:3,class:'case-pin'}));
        const time = el('strong','case-time'); stand.append(body, time, el('small','',title)); pair.append(stand);
        const paint = (m: number) => { time.textContent = archiveTime(m); setEnd(hour, point(m,720,20,64,54)); setEnd(minute, point(m % 60,60,32,64,54)); };
        return { body, paint };
      }
      face(room.leads[0], false).paint(r[0]!); const moving = face('分拣钟 · 可拨针', true); surface.append(pair);
      const set = (delta: -1 | 1): ArchiveAction => ({ type:'clock-turn', delta });
      const value = knob('', set(-1), set(1), ['偏差 −1','偏差 +1'], [tool.offset <= -9, tool.offset >= 9]);
      slider(moving.body, 'archive-clock-dial', '拨动分拣钟长针，校正偏差', -9, 9, tool.offset, set);
      const paint = (offset: number) => {
        moving.paint(r[1]! - offset); value.textContent = `偏差 ${signed(offset)} 分`; moving.body.setAttribute('aria-valuenow', String(offset));
        read.textContent = `封袋 ${archiveTime(r[2]!)} → 港钟 ${archiveTime(archiveClockSeal(room,offset))}　｜　离栈 ${archiveTime(r[3]!)}`;
      };
      paint(tool.offset); turnable(moving.body, .5, 54/128, 6, -1, n => paint(clamp(tool.offset + n,-9,9)), n => stepBy(clamp(tool.offset+n,-9,9)-tool.offset,set));
      break;
    }
    case 'overlay': {
      const view = el('div','case-film'), sheet = svg('svg', {viewBox:'0 0 500 102', preserveAspectRatio:'none', 'aria-hidden':'true'});
      const [fixed, peg, pane] = r as [number,number,number], at = (i: number) => 100*i + 50;
      sheet.append(svg('path', { d:'M0 82 Q48 56 96 68 T192 53 Q250 46 303 57 T420 42 L500 37 V102 H0Z',class:'case-coast' }));
      for (let i=0;i<=5;i++) sheet.append(svg('line',{x1:i*100,y1:0,x2:i*100,y2:102,class:'case-survey'}));
      const diamond = (x:number,y:number,cls:string) => svg('path',{d:`M${x} ${y-10} l10 10 -10 10 -10 -10Z`,class:cls});
      sheet.append(diamond(at(fixed),50,'case-fixed-pin'));
      const film = svg('g', {}); film.append(svg('rect',{x:3,y:8,width:494,height:83,rx:3,class:'case-acetate'}));
      for(let i=0;i<5;i++) film.append(svg('line',{x1:at(i),x2:at(i),y1:12,y2:21,class:'case-film-mark'}));
      film.append(diamond(at(peg),50,'case-trace-pin'),svg('rect',{x:at(pane)-11,y:60,width:22,height:17,class:'case-window'}));
      const marks = svg('path',{d:`M${at(pane)} 60 v17 M${at(pane)-11} 68 h22`,class:'case-window-bars'}); film.append(marks); sheet.append(film);
      if (tool.pin !== null) sheet.append(svg('circle',{cx:at(tool.pin),cy:28,r:7,class:'case-map-tack'}));
      view.append(sheet); surface.append(el('p','case-key','◆ 石岸基准　◇ 描片岸钉　▣ 七号窗'), view);
      const cells = el('div','case-coordinates');
      for(let i=0;i<5;i++){ const b = action({type:'overlay-pin', column:i},`B${i}`, 'case-coordinate'); b.setAttribute('aria-label',`在 B${i} 落钉`); b.setAttribute('aria-pressed', String(tool.pin===i)); cells.append(b); } surface.append(cells);
      const set = (delta:-1|1):ArchiveAction=>({type:'overlay-shift',delta});
      slider(view,'archive-overlay-film','拖动透明底片；点图面落钉',-3,4,tool.shift,set);
      const value = knob('',set(-1),set(1),['左移一格','右移一格'],[tool.shift<=-3,tool.shift>=4]);
      const column = (x:number)=>x<0?'左缘外':x>4?'右缘外':`B${x}`;
      const paint=(dx:number)=>{ const rounded=Math.round(dx); film.setAttribute('transform',`translate(${dx*100} 0)`);
        view.setAttribute('aria-valuenow',String(rounded)); value.textContent=`偏移 ${signed(rounded)} 格`;
        read.textContent=`石岸 B${fixed} · 描片 ${column(peg+rounded)} · 窗 ${column(pane+rounded)} · 图钉 ${tool.pin===null?'未落':column(tool.pin)}`; };
      paint(tool.shift);
      if (!state.verified) {
        input.bind(view, start => { const dx = (p:DeskPoint)=>clamp(tool.shift+(p.x-start.x)*5/view.getBoundingClientRect().width,-3,4);
          return { move:p=>paint(dx(p)), finish:p=>{ const n=Math.round(dx(p)); paint(n); stepBy(n-tool.shift,set); }, cancel:()=>paint(tool.shift) }; });
        view.addEventListener('click',e=>{if(e.detail){const box=view.getBoundingClientRect();act({type:'overlay-pin',column:clamp(Math.floor((e.clientX-box.left)*5/box.width),0,4)});}});
      }
      break;
    }
    case 'weight': {
      const mass = tool.tray===null ? 0:r[tool.tray+2]!, expected=r[1]!-r[0]!, drift=clamp((mass-expected)*1.3,-13,13);
      const balance=el('div','case-balance'), scale=svg('svg',{viewBox:'0 0 270 94','aria-hidden':'true'});
      scale.append(svg('path',{d:'M113 86 H157 L135 33Z',class:'case-scale-foot'}),svg('line',{x1:43,x2:227,y1:32-drift,y2:32+drift,class:'case-scale-beam'}));
      for(const [x,y] of [[43,32-drift],[227,32+drift]] as const) scale.append(svg('path',{d:`M${x} ${y} l-28 24 h56 Z`,class:'case-scale-pan'}));
      balance.append(scale); const pan=el('div','case-pan-target',tool.tray===null?'放入内胆':`${mass} 枚`,'archive-weight-pan'); pan.dataset.drop='pan'; balance.append(pan);
      surface.append(balance,objects(room.leads.map((s,i)=>`${s} · ${r[i+2]} 枚`),slot=>({type:'weight-tray',slot}),'pan',tool.tray,'case-weights'));
      read.textContent=`秤条 ${r[1]} − ${r[0]} = ${expected} 枚 · ${tool.tray===null?'右盘空':`盘上 ${mass} 枚`}`;
      sequence(archiveHandoffPoints,tool.order,[2,0,1],point=>({type:'weight-order',point})); break;
    }
    case 'lineage': {
      const names=['岗亭抄件','桥室抄件','栈口抄件'];
      const board=el('div','case-wires');
      for(const i of archiveSlots) {
        const row=el('div','case-wire-row'); row.dataset.wired=tool.links[i]??'';
        const copy=el('button','case-copy',`${names[i]} #${r[i]}`,`archive-lineage-copy-${i}`); copy.type='button';
        const jack=el('div','case-jacks');
        copy.addEventListener('click',()=>jack.querySelector('button')?.focus());
        for(const origin of ['notice','independent'] as const) {
          const b=action({type:'lineage-link',copy:i,origin},origin==='notice'?`通知 #${r[0]}`:'独立旁证','case-jack'); b.dataset.drop=`jack-${i}-${origin}`;
          b.setAttribute('aria-pressed',String(tool.links[i]===origin)); jack.append(b);
        }
        input.movable(copy,names[i]!,d=>d===`jack-${i}-notice`||d===`jack-${i}-independent`,d=>act({type:'lineage-link',copy:i,origin:d.endsWith('-notice')?'notice':'independent'}));
        const wire=svg('svg',{viewBox:'0 0 42 40',preserveAspectRatio:'none','aria-hidden':'true'});
        wire.append(svg('path',{d:tool.links[i]==='independent'?'M0 20 C18 20 18 32 42 32':tool.links[i]==='notice'?'M0 20 C18 20 18 8 42 8':'M0 20 q12 0 15 7',class:'case-wire'})); row.append(copy,wire,jack); board.append(row);
      }
      const clip=el('div','case-tray',tool.source===null?'旁证底账夹':`${room.leads[tool.source]}　#${r[tool.source+3]}`);clip.dataset.drop='source';
      surface.append(board,clip,objects(room.leads.map((s,i)=>`${s} #${r[i+3]}`),slot=>({type:'lineage-source',slot}),'source',tool.source));
      read.textContent=`${tool.links.filter(l=>l==='notice').length} 份接往通知 · ${tool.source===null?'旁证夹空':`旁证来源 #${r[tool.source+3]}`}`;break;
    }
    case 'imprint': {
      const face=el('div','case-imprint'), stamp=svg('svg',{viewBox:'0 0 160 144','aria-hidden':'true'});face.dataset.drop='plate';
      stamp.append(svg('circle',{cx:80,cy:72,r:52,class:'case-wax'}),svg('path',{d:ring(r[0]!-1,43),class:'case-imprint-original'}),svg('path',{d:'M80 16V40',class:'case-register'}));
      for(let i=0;i<6;i++){const [x,y]=point(i,6,62,80,72), t=svg('text',{x,y,'text-anchor':'middle','dominant-baseline':'middle'});t.textContent=String(i+1);stamp.append(t);}
      const inner=svg('g',{}); if(tool.plate!==null) inner.append(svg('path',{d:ring(r[tool.plate+1]!-1,32),class:'case-imprint-inner'}),svg('path',{d:'M80 40V22',class:'case-imprint-inner'})); stamp.append(inner); face.append(stamp);
      surface.append(el('p','case-key','外圈：原印　内圈：候选片'),face,objects(room.leads,slot=>({type:'imprint-plate',slot}),'plate',tool.plate));
      const set=(delta:-1|1):ArchiveAction=>({type:'imprint-turn',delta});slider(face,'archive-imprint-dial','旋转印片登记线',0,5,tool.turn,set,true);
      const value=knob('',set(-1),set(1),['逆转一格','顺转一格']);
      const paint=(n:number)=>{const norm=((tool.turn+n)%6+6)%6;inner.setAttribute('transform',`rotate(${norm*60} 80 72)`);face.setAttribute('aria-valuenow',String(norm));
        value.textContent=norm===0?'登记线对齐':`已转 ${norm} 格`;
        read.textContent=`原印断墨 ${r[0]} 槽 · ${tool.plate===null?'夹口待放印片':`印片缺口 ${(r[tool.plate+1]!-1+norm)%6+1} 槽`}`;};
      paint(0); if(tool.plate!==null)turnable(face,.5,.5,60,1,paint,n=>stepBy(n%6,set));break;
    }
    case 'dispatch': {
      const rail=el('div','case-tide'), chart=svg('svg',{viewBox:'0 0 340 83','aria-hidden':'true'}); rail.dataset.drop='tide';
      const legs=archiveSlots.map(i=>archiveDispatchTimes(room,i)), min=Math.min(r[0]!,...legs.map(l=>l.departure))-1,max=Math.max(r[1]!,...legs.map(l=>l.arrival))+1;
      const x=(t:number)=>32+295*(t-min)/(max-min); chart.append(svg('rect',{x:x(r[0]!),y:2,width:x(r[1]!)-x(r[0]!),height:78,rx:3,class:'case-tide-window'}));
      for(const i of archiveSlots){const y=16+i*23,l=legs[i]!,t=svg('text',{x:5,y:y+4});t.textContent=['甲','乙','丙'][i]!;
        chart.append(t,svg('line',{x1:x(l.departure),x2:x(l.arrival),y1:y,y2:y,class:tool.slot===i?'case-route--picked':'case-route'}),...([l.departure,l.arrival].map(n=>svg('circle',{cx:x(n),cy:y,r:3,class:'case-route-end'}))));}
      rail.append(chart);surface.append(rail,objects(room.leads.map((s,i)=>`${s} ${archiveTime(legs[i]!.departure)}`),slot=>({type:'dispatch-slot',slot}),'tide',tool.slot));
      read.textContent=`潮窗 ${archiveTime(r[0]!)}–${archiveTime(r[1]!)} · 航程 ${r[5]} 分${tool.slot===null?'':` · ${archiveTime(legs[tool.slot]!.arrival)} 抵窗`}`;
      sequence(room.places,tool.stops,[1,2,0],stop=>({type:'dispatch-stop',stop}));break;
    }
  }
  surface.append(read);
  const actions=el('div','case-bench__actions'); actions.append(action({type:'verify'},state.verified?'已签验':'盖核验章','case-primary'),press('archive-reset-instrument','台面归零',()=>act({type:'reset-instrument'}),'case-link'));bench.append(actions);
  return bench;
}
