import {
  gridCanShift, gridEnd, gridHull, gridLanes, gridOnline, gridPower, gridRange, gridReversed,
  gridTickMs, gridTowers, gridTowerStats, gridUpgradeCost, gridUpgradeStats, gridWave, startGrid, stepGrid,
} from '../../../../../packages/runtime/src/campaign/grid.ts';
import type { GridAction, GridLane, GridState, GridTowerKind, GridUnitKind } from '../../../../../packages/runtime/src/campaign/grid.ts';
import type { GridSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { Sheet } from '../art/sheets.ts';
import { railIcon, railPainter } from './grid-field.ts';
import type { RailFlash, Socket } from './grid-field.ts';
import { briefingExcerpt, chapterBriefing } from './chapter-briefing.ts';

const rails = ['上轨', '下轨'] as const;
const serial = (n: number) => String(n).padStart(2, '0');
const socketsName = ({ lane, slot }: Socket) => `${rails[lane]} ${serial(slot)}`;
const recipes = ['arc', 'piercer', 'reply'] as const, traffic = ['surge', 'armor', 'signal'] as const;
const targetNames = { surge: '浪涌', armor: '装甲', signal: '友军台呼' } as const;
const duty = { arc: '清浪涌 · 未验码会误伤友军', piercer: '破装甲 · 不伤友军台呼', reply: '验友军码 · 放行紫环' } as const;
const feedback: Record<GridState['notice'], string> = {
  ready: '防线就绪，选地台建塔吧。', built: '防御塔已上线！', upgraded: '火力升级完成！', 'no-upgrade': '这座塔已满级。',
  refunded: '已撤塔，电荷全额退还。', occupied: '这里已有塔，先撤塔再换装。', 'bad-slot': '此处不能建塔。',
  'no-credit': '电荷不够啦，可先撤回别处的塔。', locked: '激战中无法拆建，只能实时拨电！', started: '开闸放波！',
  shifted: '已向该轨紧急拨入 +1 W！', unavailable: '另一轨已达保底，或拨电冷却中。', intercept: '成功拦截敌波！', leak: '警告：有敌波突破防线！',
  answered: '友军紫环验码通过，安全放行！', delivered: '友军台呼已顺利出站！', next: '下一波逼近闸口！', clear: '全波守住，防线稳了！', lost: '防线失守！',
};
function text(node: HTMLElement, value: string) { if (node.textContent !== value) node.textContent = value; }

export function mountGrid(parent: HTMLElement, spec: GridSpec, part: number, choices: readonly Vote[], onClear: () => void, art?: Sheet): () => void {
  const doc = parent.ownerDocument, win = doc.defaultView!;
  function add<K extends keyof HTMLElementTagNameMap>(tag: K, host: HTMLElement, cls?: string, id?: string, value?: string) {
    const node = doc.createElement(tag); if (cls) node.className = cls; if (id) node.dataset.testid = id;
    if (value !== undefined) node.textContent = value; host.append(node); return node;
  }
  function button(host: HTMLElement, cls: string, id: string, value: string, click: (e: MouseEvent) => void) {
    const b = add('button', host, cls, id, value); b.type = 'button'; b.addEventListener('click', click); return b;
  }
  function sprite(host: HTMLElement, kind: GridTowerKind | GridUnitKind) {
    const node = add('canvas', host, 'rail-icon'); node.width = node.height = 64; node.setAttribute('aria-hidden', 'true');
    const c = node.getContext('2d'); if (c) railIcon(c, kind, 32, 32, 60, art);
  }
  let state = startGrid(spec, part, choices);
  let selected: Socket | undefined, trial: GridTowerKind | undefined, paused = false, closed = false, reported = false;
  let timer: number | undefined, previewWave = -1, queues: NonNullable<GridState['battle']>;
  let flashes: (RailFlash | undefined)[] = []; let payout = 0, introduced = false;
  const room = spec.chapters[part]!;
  const root = add('section', parent, 'campaign-grid', 'grid-runner'); root.setAttribute('aria-label', '双轨中继防线');
  const mast = add('header', root, 'rail-mast');
  const phase = add('strong', mast, 'rail-lamp'), waveTag = add('strong', mast, 'rail-wave', 'grid-wave');
  const marks = add('div', mast, 'rail-marks'); marks.setAttribute('aria-hidden', 'true');
  const marksList = state.field.waves.map(() => add('i', marks));
  const credits = add('strong', mast, 'rail-credit', 'grid-credits');

  const briefing = add('details', root, 'rail-briefing', 'grid-help');
  const briefingState = chapterBriefing(briefing, add('summary', briefing, '', undefined, '随车调度员 · 本站电讯'));
  const strict = gridLanes.filter(lane => state.field.losses[lane] === 0).map(lane => rails[lane]);
  const dutyLimit = strict.length ? `${strict.join('、')}须零损` : '守住双轨护壳';
  add('strong', briefing, 'rail-mission', 'grid-mission', `守完 ${state.field.waves.length} 波，${dutyLimit}${state.field.waves.some(w => w.signal.some(Boolean)) ? '，让友军台呼验码出站' : ''}。`);
  add('p', briefing, 'rail-voice', undefined, `${room.speaker}　${briefingExcerpt(room.opening)}`);
  add('p', briefing, 'rail-manual', undefined, '先看轨边预报和箭头，再点 ＋ 装塔。吸波塔截浪涌，穿甲塔破装甲，应答台给友军紫环验码。');
  add('p', briefing, 'rail-manual', undefined, '电荷用来购塔，W 决定哪些塔通电。备战可全额撤塔重排；开闸后可拨电、暂停来波。');
  const field = add('div', root, 'rail-field');
  const map = add('canvas', field, 'rail-map', 'grid-map'); map.setAttribute('aria-hidden', 'true'); const painter = railPainter(map, spec.palette, art);
  const lanes = gridLanes.map(lane => {
    const yard = add('section', field, 'rail-yard'); yard.dataset.lane = String(lane); yard.setAttribute('aria-label', `${rails[lane]}防线`);
    const sign = add('header', yard, 'rail-yard__sign');
    const dir = add('strong', sign, 'rail-dir', `grid-direction-${lane}`), hull = add('span', sign, 'rail-hull', `grid-hull-${lane}`);
    const shift = button(sign, 'rail-feed', `grid-power-${lane}`, '', () => apply({ type: 'power', lane }));
    const watts = add('span', shift, 'rail-feed__watts', `grid-watts-${lane}`); add('b', shift, '', undefined, '拨入 +1');
    const pads = add('div', yard, 'rail-pads'); pads.setAttribute('role', 'group'); pads.setAttribute('aria-label', `${rails[lane]}地台`);
    const buttons = new Map<number, HTMLButtonElement>(), badges = new Map<number, HTMLElement>();
    const slots = state.field.slots[lane];
    for (let slot = 0; slot <= gridEnd; slot++) {
      const cell = add('div', pads, 'rail-cell'); if (!slots.includes(slot)) continue;
      const b = button(cell, 'rail-pad', `grid-slot-${lane}-${slot}`, '', ev => {
        select({ lane, slot });
        if (ev.detail === 0 && state.phase === 'prep') inspector.querySelector<HTMLButtonElement>('button[data-command]:not([hidden]):not(:disabled)')?.focus({ preventScroll: true });
      });
      const gap = Math.min(3, ...slots.filter(v => v !== slot).map(v => Math.abs(v - slot))); b.dataset.gap = String(gap);
      add('span', b, 'rail-pad__plus', undefined, '+').setAttribute('aria-hidden', 'true');
      badges.set(slot, add('small', b, 'rail-pad__tag')); buttons.set(slot, b);
      b.addEventListener('keydown', e => {
        const nextLane: GridLane = e.key === 'ArrowUp' ? 0 : e.key === 'ArrowDown' ? 1 : lane;
        const xs = state.field.slots[nextLane];
        const next = e.key === 'ArrowLeft' ? xs.findLast(n => n < slot) : e.key === 'ArrowRight' ? xs.find(n => n > slot)
          : nextLane !== lane ? xs.reduce((a, b) => Math.abs(a - slot) <= Math.abs(b - slot) ? a : b) : undefined;
        if (next !== undefined) { e.preventDefault(); lanes[nextLane]!.buttons.get(next)?.focus(); select({ lane: nextLane, slot: next }); }
      });
    }
    const preview = add('div', yard, 'rail-incoming', `grid-preview-${lane}`);
    const caption = add('span', preview, 'rail-incoming__caption');
    const groups = traffic.map(kind => {
      const tag = add('span', preview, 'rail-traffic'); tag.dataset.kind = kind; sprite(tag, kind);
      const count = add('span', tag); return { kind, tag, count };
    });
    return { lane, yard, dir, hull, shift, watts, buttons, badges, caption, groups };
  });

  const dispatch = add('p', root, 'rail-dispatch', 'grid-story'); dispatch.setAttribute('role', 'status');
  const lesson = add('p', root, 'rail-lesson', 'grid-guide'); lesson.setAttribute('role', 'status');
  const inspector = add('section', root, 'rail-inspector'); inspector.setAttribute('aria-label', '选中地台');
  const selectedBar = add('div', inspector, 'rail-selected');
  const name = add('strong', selectedBar, '', 'grid-selection');
  button(selectedBar, 'rail-close', 'grid-dismiss', '收起 ×', () => dismiss());
  const kits = add('div', inspector, 'rail-kits'); kits.setAttribute('role', 'group'); kits.setAttribute('aria-label', '在这里架塔');
  const buy = recipes.map(kind => {
    const def = gridTowers[kind];
    const b = button(kits, 'rail-kit', `grid-buy-${kind}`, '', () => { if (selected) apply({ type: 'buy', ...selected, tower: kind }); });
    b.dataset.command = 'buy'; sprite(b, kind); const tag = add('span', b, 'rail-kit__tag');
    add('strong', tag, '', undefined, def.name); const price = add('small', tag); add('span', tag, 'rail-kit__duty', undefined, duty[kind]);
    const preview = () => { if (trial !== kind) { trial = kind; render(); } };
    b.addEventListener('pointerenter', preview); b.addEventListener('focus', preview);
    return { b, kind, price };
  });
  const refit = add('div', inspector, 'rail-refit');
  const detail = add('p', refit, 'rail-tune', 'grid-upgrade-preview'); detail.id = 'grid-upgrade-detail';
  const upgrade = button(refit, 'rail-upgrade', 'grid-upgrade', `强化 · ${gridUpgradeCost} 电荷`, () => { if (selected) apply({ type: 'upgrade', ...selected }); });
  upgrade.dataset.command = 'upgrade'; upgrade.setAttribute('aria-describedby', detail.id);
  const refund = button(refit, 'rail-refund', 'grid-refund', '撤塔', () => { if (selected) apply({ type: 'refund', ...selected }); }); refund.dataset.command = 'refund';
  const gate = add('footer', root, 'rail-gate');
  const radio = add('div', gate, 'rail-radio'); const status = add('strong', radio, '', 'grid-status'); status.setAttribute('role', 'status');
  const receipt = add('p', radio, 'rail-receipt', 'grid-receipt');
  const start = button(gate, 'rail-lever', 'grid-start', '', () => apply({ type: 'start' }));
  const pause = button(gate, 'rail-lever', 'grid-pause', '暂停来波', () => { if (state.phase === 'wave') { paused = !paused; render(); clock(); } });
  const retry = button(gate, 'rail-lever', 'grid-retry', '重新布防', () => apply({ type: 'retry' }));
  const cargo = add('details', root, 'rail-cargo'); add('summary', cargo, '', undefined, '随车器材');
  for (const note of state.field.notes) add('p', cargo, '', undefined, note);

  function select(s: Socket) { selected = s; trial = 'arc'; render(); }
  function dismiss() {
    const was = selected; selected = undefined; trial = undefined; render(); if (was) lanes[was.lane]!.buttons.get(was.slot)?.focus({ preventScroll: true });
  }
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && selected) { e.preventDefault(); dismiss(); } });
  function guidance(wave: ReturnType<typeof gridWave>, on: ReturnType<typeof gridOnline>): { step: string; line: string } | undefined {
    if (state.phase === 'won') return;
    if (state.phase === 'lost') return { step: 'retry', line: '点「重新布防」重排本站。来波方向、护壳额度和台呼预报都在轨边。' };
    if (paused) return { step: 'paused', line: '来波已暂停。看清入口与通电塔，点「继续」恢复。' };
    const socket = selected;
    const offline = state.towers.find(t => !on[t.lane].some(p => p.slot === t.slot));
    if (offline) return { step: 'power', line: `${socketsName(offline)} 断电。${gridCanShift(state, offline.lane) ? `点${rails[offline.lane]}「拨入 +1」供电` : state.phase === 'prep' ? '当前无法再拨电，可撤塔或减少强化耗电' : '拨电尚不可用，留意保底与冷却'}。` };
    if (state.phase === 'wave') {
      const unmarked = state.battle?.some(lane => lane.units.some(u => u.kind === 'signal' && !u.marked));
      if (unmarked) return { step: 'signal', line: '紫环是友军台呼。保住应答台供电，让它先验码，再经过吸波塔。' };
      if (state.battle?.some(lane => lane.stopped + lane.delivered > 0)) return;
      return { step: 'watch', line: '敌波已入轨。开闸期间可以拨电，塔会自动工作；需要看清局势时可暂停来波。' };
    }
    if (!state.towers.length && !selected) return { step: 'socket', line: '先看两轨入闸预报，再点轨旁 ＋ 选择地台。备战期间来波等待放行。' };
    if (socket && !state.towers.some(t => t.lane === socket.lane && t.slot === socket.slot)) {
      const lane = socket.lane;
      return { step: 'build', line: wave.signal[lane] ? `${rails[lane]}有友军台呼。把应答台接在箭头入口一侧，让紫环先验码。` : wave.armor[lane] ? `${rails[lane]}有装甲来波。穿甲塔能破甲；购买前可预览射程和耗电。` : '选设施装上地台。吸波塔适合截浪涌，金色范围显示它能覆盖的轨段。' };
    }
    const bare = gridLanes.find(lane => wave.hostile[lane] + wave.armor[lane] > 0 && !on[lane].some(t => t.kind !== 'reply'));
    if (bare !== undefined) return { step: 'cover', line: `${rails[bare]}有敌波，还缺通电火力。可补塔、拨电，或撤回别处的塔重排。` };
    const calls = gridLanes.find(lane => wave.signal[lane] > 0 && !on[lane].some(t => t.kind === 'reply'));
    if (calls !== undefined) return { step: 'reply', line: `本波${rails[calls]}有 ${wave.signal[calls]} 个友军台呼。应答台应放在${gridReversed(wave, calls) ? '右' : '左'}侧入口，先验码再让紫环穿过火力。` };
    const armor = gridLanes.find(lane => wave.armor[lane] > 0 && !on[lane].some(t => t.kind === 'piercer' || t.upgraded));
    if (armor !== undefined) return { step: 'armor', line: `${rails[armor]}将来装甲波。可试穿甲塔或强化火力，同时核对增加的耗电。` };
    return { step: 'launch', line: `布防后点「放行第 ${state.wave + 1} 波」。下一波备战还能撤塔重排，开闸后留意两轨供电。` };
  }
  function render() {
    const wave = gridWave(state), on = gridOnline(state), power = gridPower(state), hullLeft = gridHull(state);
    const powered = new Set(on.flatMap(ts => ts.map(t => `${t.lane}/${t.slot}`)));
    const prep = state.phase === 'prep', live = state.phase === 'wave', lost = state.phase === 'lost';
    if (state.battle) queues = state.battle;
    else if (prep && previewWave !== state.wave) { queues = stepGrid(state, { type: 'start' }).battle!; previewWave = state.wave; }
    root.dataset.phase = state.phase; root.dataset.wave = String(state.wave + 1); root.dataset.tick = String(state.tick);
    text(phase, prep ? '备战' : live ? paused ? '暂停' : '交战' : lost ? '失守' : '守住');
    text(waveTag, `第 ${state.wave + 1} / ${state.field.waves.length} 波`); text(credits, `电荷 ${state.credits}`);
    marksList.forEach((m, i) => { m.dataset.state = i < state.receipts.length ? 'done' : i === state.wave ? 'current' : 'waiting'; });
    for (const { lane, yard, dir, hull, shift, watts, buttons, badges, caption, groups } of lanes) {
      const back = gridReversed(wave, lane), margin = Math.max(0, state.field.losses[lane] - state.leaks[lane]);
      yard.dataset.reverse = String(back); yard.dataset.fault = String(state.failure?.lane === lane);
      text(dir, `${rails[lane]} ${back ? '←' : '→'}`); dir.title = back ? '由右入轨' : '由左入轨';
      text(hull, `壳 ${Math.max(0, hullLeft[lane])}/${state.field.hull[lane]} · ${margin ? `容损 ${margin}` : '须零损'}`); hull.dataset.strict = String(!margin);
      for (const [slot, b] of buttons) {
        const t = state.towers.find(t => t.lane === lane && t.slot === slot), online = powered.has(`${lane}/${slot}`);
        b.dataset.power = t ? online ? 'on' : 'off' : 'empty'; b.setAttribute('aria-pressed', String(selected?.lane === lane && selected.slot === slot));
        const label = `${socketsName({ lane, slot })} · ${t ? `${gridTowers[t.kind].name}${t.upgraded ? ' Ⅱ' : ''}（${online ? '通电' : '断电'}）` : '空地台'}`;
        b.setAttribute('aria-label', label); b.title = label; text(badges.get(slot)!, `${serial(slot)}${t?.upgraded ? ' Ⅱ' : ''}${t && !online ? ' ×' : ''}`);
      }
      const used = on[lane].reduce((n, t) => n + gridTowerStats(t).draw, 0); text(watts, `${used}/${power[lane]} W`);
      shift.disabled = !gridCanShift(state, lane); shift.title = `${rails[lane]}耗电 ${used} / 供电 ${power[lane]} W；从另一轨拨入 1 W${wave.reserve ? `（每轨保底 ${wave.reserve} W）` : ''}`;
      shift.setAttribute('aria-label', shift.title);
      const b = queues[lane], inbound = b.queue.slice(prep ? 0 : b.next);
      text(caption, prep ? inbound.length ? '入闸预报' : '此轨静默' : inbound.length ? '待入轨' : '闸口已空');
      for (const { kind, tag, count } of groups) {
        const n = inbound.filter(u => u.kind === kind).length; tag.hidden = !n; text(count, `${targetNames[kind]} ${n}`);
      }
    }
    const tower = selected && state.towers.find(t => t.lane === selected!.lane && t.slot === selected!.slot);
    const stats = tower && gridTowerStats(tower), next = tower && gridUpgradeStats(tower);
    const offline = tower && !powered.has(`${tower.lane}/${tower.slot}`);
    inspector.hidden = !selected || lost || state.phase === 'won' || live && !tower;
    kits.hidden = !prep || !!tower; refit.hidden = !prep || !tower;
    if (selected) text(name, `${socketsName(selected)}　${tower && stats ? `${stats.name}${tower.upgraded ? ' Ⅱ' : ''} · ${offline ? '断电' : `${stats.draw} W`} · 射程 ${gridRange(state.field, tower.kind)} 格` : `空地台 · ${prep ? `${gridTowers[trial ?? 'arc'].name}射程预览 ${gridRange(state.field, trial ?? 'arc')} 格` : '开闸中，暂不能装塔'}`}`);
    for (const { b, kind, price } of buy) {
      const def = gridTowers[kind]; b.disabled = !prep || !selected || !!tower || state.credits < def.cost;
      b.dataset.trial = String(trial === kind); text(price, `${def.cost} 电荷 · ${def.draw} W${state.credits < def.cost ? `（差 ${def.cost - state.credits}）` : ''}`);
      b.title = `${duty[kind]}；射程 ${gridRange(state.field, kind)} 格`;
    }
    upgrade.hidden = !next; upgrade.disabled = !prep || !next || state.credits < gridUpgradeCost;
    detail.hidden = !next; refund.disabled = !prep || !tower;
    if (stats && next && tower) {
      const plan = gridOnline({ ...state, towers: state.towers.map(t => t === tower ? { ...t, upgraded: true } : t) })[tower.lane];
      const displaced = on[tower.lane].filter(t => t.slot !== tower.slot && !plan.some(p => p.slot === t.slot));
      const warn = [state.credits < gridUpgradeCost ? `差 ${gridUpgradeCost - state.credits} 电荷` : '', !plan.some(p => p.slot === tower.slot) ? '此塔将断电' : '',
        displaced.length ? `${displaced.map(t => serial(t.slot)).join('、')} 号塔将断电` : ''].filter(Boolean);
      detail.dataset.warning = String(!!warn.length);
      text(detail, `${tower.kind === 'arc' ? `间隔 ${stats.cycle * gridTickMs / 1000} → ${next.cycle * gridTickMs / 1000} 秒` : `破甲 ${stats.armor} → ${next.armor}`} · ${stats.draw} → ${next.draw} W${warn.length ? ` ｜ ${warn.join('；')}` : ''}`);
    }
    if (stats) text(refund, `撤塔 · 退 ${stats.cost}`);
    start.hidden = !prep; pause.hidden = !live; retry.hidden = !lost; cargo.hidden = !prep || !state.field.notes.length;
    text(start, `放行第 ${state.wave + 1} 波　▶`); text(pause, paused ? '继续　▶' : '暂停　Ⅱ'); pause.setAttribute('aria-pressed', String(paused));
    const fault = state.failure, last = state.receipts.at(-1);
    const cause = fault?.reason === 'hull' ? '超出护壳损伤额度' : fault?.reason === 'signal-hit' ? '误截了未验码台呼' : '台呼未验码就到站';
    status.dataset.danger = String(!!fault || state.notice === 'leak' || !!offline);
    text(status, fault ? `${rails[fault.lane]}失守 · ${cause}。${fault.reason === 'hull' ? '在入口侧补防。' : '把应答台接在来信一侧。'}` : paused ? '来波暂停。'
      : prep && offline ? `${socketsName(tower!)} 已断电，向${rails[tower!.lane]}拨入电力。`
      : prep && state.notice === 'next' ? `上一波守住了，补给 +${payout} 电荷。按新来向调阵。`
      : prep && selected && !tower ? '选一种设施，装上这块地台。'
      : prep && state.notice === 'built' ? '塔已就位。可继续布防，或开闸。' : feedback[state.notice]);
    receipt.hidden = !live && !last;
    text(receipt, live && state.battle ? `本波 · 已截 ${state.battle[0].stopped + state.battle[1].stopped} · 舱损 ${state.battle[0].leaked + state.battle[1].leaked}${wave.signal[0] + wave.signal[1] ? ` · 友军出站 ${state.battle[0].delivered + state.battle[1].delivered}/${wave.signal[0] + wave.signal[1]}` : ''}`
      : last ? `上波回单 · 截 ${last.stopped.join(' / ')} · 台呼 ${last.delivered.join(' / ')} · 损 ${last.leaked.join(' / ')}` : '');
    const guide = guidance(wave, on); lesson.hidden = !guide; lesson.dataset.step = guide?.step ?? 'done';
    if (guide) text(lesson, guide.line);
    dispatch.hidden = !last || live;
    if (last && !live) {
      const previousWave = state.field.waves[last.wave];
      const direction = prep && previousWave && previousWave.reverse !== wave.reverse ? '来波改了入口，按新箭头重排。' : '';
      const supply = prep && previousWave && previousWave.watts > wave.watts ? `本波供电降到 ${wave.watts} W。` : '';
      const saved = last.delivered[0] + last.delivered[1];
      const loss = last.leaked[0] + last.leaked[1];
      text(dispatch, `第 ${last.wave + 1} 波回电 · ${saved ? `${saved} 个友军台呼已抵站` : loss ? `护壳受损 ${loss} 格，线路还通` : '双轨护壳完好'}。${direction}${supply}`);
    }
    painter.paint(state, powered, selected, prep ? trial : undefined, queues, flashes);
  }
  function clock() {
    if (!closed && !paused && state.phase === 'wave') timer ??= win.setInterval(() => apply(), gridTickMs);
    else if (timer !== undefined) { win.clearInterval(timer); timer = undefined; }
  }
  function apply(action?: GridAction) {
    if (closed) return;
    const before = state; state = stepGrid(state, action);
    if (action?.type === 'retry') { introduced = false; briefingState.reset(); }
    else if (!introduced && (state.towers !== before.towers || state.upper !== before.upper || state.phase !== before.phase)) {
      introduced = true; briefingState.advance();
    }
    if (action?.type === 'retry' || state.phase === 'prep' && before.phase === 'wave') {
      selected = undefined; trial = undefined; flashes = []; previewWave = -1; payout = state.credits - before.credits;
    }
    if (state.phase !== 'wave') paused = false;
    if (before.battle && state.battle && before.tick !== state.tick) for (const lane of gridLanes) {
      const old = before.battle[lane], now = state.battle[lane], exit = gridReversed(gridWave(state), lane) ? 0 : gridEnd;
      const hit = now.effects.find(e => e.kind === 'reply'), shot = now.effects.find(e => e.kind !== 'reply');
      const event = now.leaked > old.leaked ? { at: exit, text: `舱损 −${now.leaked - old.leaked}`, tint: '#ffa18c' }
        : now.delivered > old.delivered ? { at: exit, text: '友军出站', tint: '#a6f3d2' }
        : hit ? { at: hit.x, text: '已验码', tint: '#e3c1ff' }
        : now.stopped > old.stopped && shot ? { at: shot.x, text: '截断', tint: '#ffd29a' } : undefined;
      if (event) flashes[lane] = { ...event, until: state.tick + 9 };
    }
    render(); clock();
    if (action && (action.type === 'buy' || action.type === 'upgrade' || action.type === 'refund')) lanes[action.lane]!.buttons.get(action.slot)?.focus({ preventScroll: true });
    if (state.phase !== before.phase) {
      if (state.phase === 'lost') retry.focus({ preventScroll: true });
      else if (state.phase === 'prep') (before.phase === 'lost' ? lanes[0]!.buttons.values().next().value : start)?.focus({ preventScroll: true });
      else if (state.phase === 'wave' && doc.activeElement === doc.body) pause.focus({ preventScroll: true });
    }
    if (state.phase === 'won' && !reported) { reported = true; onClear(); }
  }
  const observer = new ResizeObserver(() => { if (!closed) { painter.resize(); render(); } });
  painter.resize(); render(); observer.observe(field);
  return () => { if (closed) return; closed = true; observer.disconnect(); clock(); root.remove(); };
}
