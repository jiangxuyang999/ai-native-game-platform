import {
  gridCanShift, gridEnd, gridHull, gridLanes, gridOnline, gridPower, gridRange, gridReversed,
  gridTickMs, gridTowers, gridTowerStats, gridUnitX, gridUpgradeCost, gridUpgradeStats, gridWave, startGrid, stepGrid,
} from '../../../../../packages/runtime/src/campaign/grid.ts';
import type { GridAction, GridLane, GridState, GridTowerKind } from '../../../../../packages/runtime/src/campaign/grid.ts';
import { artCell } from '../art/sheets.ts';
import type { Sheet } from '../art/sheets.ts';
import type { Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { GridSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';

type Socket = { lane: GridLane; slot: number };
const rails = ['上轨', '下轨'] as const;
const socketNo = (slot: number) => String(slot).padStart(2, '0');
const socketText = (s: Socket) => `${rails[s.lane]} ${socketNo(s.slot)}`;
const seconds = (ticks: number) => ticks * gridTickMs / 1000;
const recipes = ['arc', 'piercer', 'reply'] as const;
const glyph = { arc: 'ϟ', piercer: '◆', reply: '◎' } as const;
const towerHelp = { arc: '擅截普通浪涌，也会误击未验码台呼', piercer: '重创装甲，不会攻击台呼', reply: '保护射程内的台呼并验码，使它能出站' } as const;
const feedback: Record<GridState['notice'], string> = {
  ready: '先看两轨的来波和供电，布好塔再放行。',
  built: '已装塔。留意电力够不够接通它。', upgraded: '已强化。放行前确认塔仍然通电。',
  'no-upgrade': '只能强化未强化过的吸波塔和穿甲塔。', refunded: '设施已撤回，电荷全额退还。',
  occupied: '槽位已占用。先撤回现有设施。', 'bad-slot': '没有这座槽位。', 'no-credit': '电荷不足，可撤塔回收。',
  locked: '来波中不能拆装或强化设施，仍可换供电。', started: '信号灯转绿，来波入轨。', shifted: '电力已转接。',
  unavailable: '备用电不足，或中继正在换向。', intercept: '已截断浪涌。', leak: '有浪涌越过接收舱，护壳受损。',
  answered: '应答台已验码，吸波塔会放过这段台呼。', delivered: '台呼已安全出站。',
  next: '收到上一波回单，电荷 +2。可撤塔重布。', clear: '最后一波已安全结算，远征完成。', lost: '本次远征失守。',
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, options: { css?: string; text?: string; id?: string } = {}): HTMLElementTagNameMap[K] {
  const el = parent.ownerDocument.createElement(tag);
  if (options.css) el.className = options.css;
  if (options.id) el.dataset.testid = options.id;
  if (options.text) el.textContent = options.text;
  parent.append(el);
  return el;
}
function button(parent: HTMLElement, id: string, text: string, click: () => void, css?: string) {
  const el = element('button', parent, { id, text, css });
  el.type = 'button';
  el.addEventListener('click', click);
  return el;
}
function text(el: HTMLElement, value: string) { if (el.textContent !== value) el.textContent = value; }

const towerTile = { arc: 0, piercer: 1, reply: 2 } as const;
const boardW = 900, boardH = 248, rim = 74;
const row = [81, 171] as const;
const laneColor = ['#8be4d9', '#f6c48a'] as const;
const toolColor = { arc: '#ffc87f', piercer: '#7bdff6', reply: '#d4acff' } as const;
const panelColors = { tide: ['#111e28', '#22313b'], frost: ['#142236', '#30405a'], moss: ['#182821', '#304039'], cinder: ['#261d28', '#4c343c'] } as const;
const bx = (v: number) => rim + (boardW - 2 * rim) * v / gridEnd;
const mountY = (lane: GridLane) => row[lane] + (lane === 0 ? -28 : 28);

function drawBoard(c: CanvasRenderingContext2D, s: GridState, online: Set<string>, palette: GridSpec['palette'], pick: Socket | undefined, hover: GridTowerKind | undefined, art?: Sheet) {
  const [dark, edge] = panelColors[palette], wave = gridWave(s);
  const line = (x: number, y: number, toX: number, toY: number, color: string, width = 1) => {
    c.beginPath(); c.moveTo(x, y); c.lineTo(toX, toY); c.strokeStyle = color; c.lineWidth = width; c.stroke();
  };
  const box = (x: number, y: number, width: number, height: number, color: string, round = 4) => {
    c.beginPath(); c.roundRect(x, y, width, height, round); c.fillStyle = color; c.fill();
  };
  const dot = (x: number, y: number, radius: number, fill: string, outline: string, width = 2) => {
    c.beginPath(); c.arc(x, y, radius, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); c.strokeStyle = outline; c.lineWidth = width; c.stroke();
  };
  const poly = (pts: readonly (readonly [number, number])[], fill: string, stroke: string) => {
    c.beginPath(); c.moveTo(...pts[0]!); for (const p of pts.slice(1)) c.lineTo(...p);
    c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 2; c.stroke();
  };
  const label = (value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center') => {
    c.font = `700 ${size}px system-ui, sans-serif`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(value, x, y);
  };
  const base = c.createLinearGradient(0, 0, boardW, boardH);
  base.addColorStop(0, dark); base.addColorStop(1, '#101820'); c.fillStyle = base; c.fillRect(0, 0, boardW, boardH);
  for (let x = 22; x < boardW; x += 22) line(x, 0, x, boardH, '#91becc0b');
  for (let y = 12; y < boardH; y += 18) line(0, y, boardW, y, '#91becc0b');
  line(19, 125, boardW - 19, 125, edge, 2);
  label('•  RELAY BUS  •', boardW / 2, 125, 11, '#94aeb5');
  for (const lane of gridLanes) {
    const reversed = gridReversed(wave, lane), begin = reversed ? gridEnd : 0, end = gridEnd - begin;
    const y = row[lane], rail = laneColor[lane];
    box(27, y - 19, boardW - 54, 38, '#0d171e', 8);
    line(bx(0), y, bx(gridEnd), y, edge, 8);
    line(bx(0), y, bx(gridEnd), y, rail, 1);
    for (let slot = 0; slot <= gridEnd; slot++) line(bx(slot), y - 7, bx(slot), y + 7, '#c5dadd44', 1);
    for (const at of [1.4, 5.3, 9.3, 13.3, 16.6]) {
      const x = bx(at), d = reversed ? -1 : 1;
      line(x - d * 4, y - 6, x + d * 3, y, rail, 2); line(x + d * 3, y, x - d * 4, y + 6, rail, 2);
    }
    const entry = bx(begin), receive = bx(end);
    poly([[entry, y - 13], [entry + 13, y], [entry, y + 13], [entry - 13, y]], '#23333a', rail);
    box(receive - 13, y - 14, 26, 28, s.failure?.lane === lane ? '#8d433f' : '#24474b');
    label('入', entry, y + 1, 12, '#dcebf1'); label('舱', receive, y + 1, 12, '#ecfaf8');
    label(`${rails[lane]} ${reversed ? '◂' : '▸'}`, 18, lane === 0 ? 24 : 225, 13, rail, 'left');
    for (const slot of s.field.slots[lane]) {
      const x = bx(slot), sy = mountY(lane), selected = pick?.lane === lane && pick.slot === slot;
      const tower = s.towers.find(t => t.lane === lane && t.slot === slot), kind = tower?.kind ?? (selected ? hover : undefined);
      const tint = tower ? toolColor[tower.kind] : rail, powered = online.has(`${lane}/${slot}`);
      if (kind && selected) {
        const range = gridRange(s.field, kind), l = bx(Math.max(0, slot - range)), r = bx(Math.min(gridEnd, slot + range));
        box(l, y - 13, r - l, 26, `${toolColor[kind]}33`);
        line(l, y + 13, r, y + 13, toolColor[kind], 1.5);
      }
      line(x, sy, x, y, powered || selected ? tint : '#526570', powered ? 2 : 1);
      dot(x, sy, selected ? 14 : 11, powered ? '#223945' : '#17252e', selected ? '#f8f8e4' : powered ? tint : '#526976');
      if(tower && art){c.save();c.globalAlpha=powered?1:.56;artCell(c,art,towerTile[tower.kind],x,sy-2,38);c.restore();}
      else label(tower ? glyph[tower.kind] : String(slot), x, sy, tower ? 16 : 11, powered ? tint : '#b6c8cd');
      if (tower?.upgraded) label('Ⅱ', x, sy + (lane === 0 ? -19 : 19), 12, '#ffde9f');
      if (tower && !powered) dot(x + 10, sy + 9, 3, '#5d3a42', '#f6c68e', 1);
    }
    for (const effect of s.battle?.[lane].effects ?? []) line(bx(effect.slot), mountY(lane), bx(effect.x), y, toolColor[effect.kind], 2.5);
    for (const unit of s.battle?.[lane].units ?? []) {
      const x = bx(gridUnitX(unit, reversed));
      if (unit.kind === 'signal') {
        dot(x, y, 8, '#291d42', unit.marked ? '#8ff5d6' : '#d8a5ff', 2.5);
        dot(x, y, 2.5, unit.marked ? '#a5ffe4' : '#dfa8ff', '#242234', 1);
      } else if (art) {
        c.save();c.translate(x,y);if(reversed)c.scale(-1,1);
        artCell(c,art,unit.kind==='armor'?4:3,0,0,unit.kind==='armor'?32:24);c.restore();
        if(unit.kind==='armor')line(x - 8, y - 12, x - 8 + 16 * unit.hp / unit.maxHp, y - 12, '#ffd4a6', 2);
      } else if (unit.kind === 'armor') {
        poly([[x - 11, y - 8], [x + 7, y - 8], [x + 11, y - 3], [x + 11, y + 8], [x - 8, y + 8], [x - 11, y + 3]], '#60372d', '#ffb083');
        line(x - 8, y - 12, x - 8 + 16 * unit.hp / unit.maxHp, y - 12, '#ffd4a6', 2);
      } else {
        const d = reversed ? -1 : 1;
        poly([[x - d * 9, y - 6], [x - d * 2, y - 6], [x + d * 8, y], [x - d * 2, y + 6], [x - d * 9, y + 6], [x - d * 4, y]], '#8d5336', '#ffcf8c');
      }
    }
  }
}

export function mountGrid(parent: HTMLElement, spec: GridSpec, part: number, choices: readonly Vote[], onClear: () => void, art?: Sheet): () => void {
  let state = startGrid(spec, part, choices);
  const view = parent.ownerDocument.defaultView!;
  const root = element('section', parent, { css: 'campaign-grid', id: 'grid-runner' });
  root.setAttribute('aria-label', '双轨布防控制台');
  let selected: Socket | undefined, hover: GridTowerKind | undefined;
  let timer: number | undefined, paused = false, stopped = false, reported = false;

  const top = element('div', root, { css: 'campaign-grid__top' });
  const progress = element('strong', top, { css: 'campaign-grid__progress', id: 'grid-wave' });
  const badges = element('div', top, { css: 'campaign-grid__wave-dots' });
  const dots = state.field.waves.map((_, i) => element('span', badges, { text: String(i + 1) }));
  badges.setAttribute('aria-hidden', 'true');
  const credits = element('strong', top, { css: 'campaign-grid__credit', id: 'grid-credits' });
  const map = element('canvas', root, { css: 'campaign-grid__map', id: 'grid-map' });
  map.width = boardW; map.height = boardH; map.setAttribute('aria-hidden', 'true');
  const context = map.getContext('2d');
  const legend = element('p', root, { css: 'campaign-grid__legend', text: '▸ 浪涌　 ▰ 装甲（破舱 −2）　 ◎ 台呼（须验码出站）' });
  const cards = element('div', root, { css: 'campaign-grid__lanes' });
  const controls = gridLanes.map(lane => {
    const card = element('div', cards, { css: `campaign-grid__lane campaign-grid__lane--${lane}` });
    const info = element('div', card, { css: 'campaign-grid__lane-top' });
    const title = element('strong', info, { id: `grid-direction-${lane}` });
    const hull = element('span', info, { id: `grid-hull-${lane}`, css: 'campaign-grid__hull' });
    const preview = element('p', card, { id: `grid-preview-${lane}`, css: 'campaign-grid__preview' });
    const sockets = element('div', card, { css: 'campaign-grid__sockets' });
    sockets.setAttribute('role', 'group'); sockets.setAttribute('aria-label', `${rails[lane]}布防槽`);
    const buttons = state.field.slots[lane].map(slot => ({ slot, el: button(sockets, `grid-slot-${lane}-${slot}`, socketNo(slot), () => select({ lane, slot })) }));
    const power = element('div', card, { css: 'campaign-grid__lane-power' });
    const watts = element('span', power, { id: `grid-watts-${lane}` });
    const shift = button(power, `grid-power-${lane}`, '调入 1 W', () => apply({ type: 'power', lane }));
    shift.setAttribute('aria-label', `给${rails[lane]}调入 1 W`);
    return { lane, title, hull, preview, buttons, watts, shift };
  });
  const selection = element('p', root, { css: 'campaign-grid__selection', id: 'grid-selection' });
  const upgradePreview = element('p', root, { css: 'campaign-grid__upgrade-preview', id: 'grid-upgrade-preview' });
  upgradePreview.id = 'grid-upgrade-detail';
  const actionArea = element('div', root, { css: 'campaign-grid__action-area' });
  const build = element('div', actionArea, { css: 'campaign-grid__build' });
  build.setAttribute('role', 'group'); build.setAttribute('aria-label', '购买、强化或拆除设施');
  const toolButtons = recipes.map(kind => {
    const t = gridTowers[kind];
    const control = button(build, `grid-buy-${kind}`, `${glyph[kind]} ${t.name} · ${t.cost}`, () => {
      if (selected) apply({ type: 'buy', ...selected, tower: kind });
    });
    control.dataset.tower = kind;
    const previewRange = () => { hover = kind; paint(); };
    const clearRange = () => { if (hover === kind) { hover = undefined; paint(); } };
    control.addEventListener('pointerenter', previewRange); control.addEventListener('focus', previewRange);
    control.addEventListener('pointerleave', clearRange); control.addEventListener('blur', clearRange);
    return { kind, control };
  });
  const upgrade = button(build, 'grid-upgrade', `强化 · ${gridUpgradeCost} 电荷`, () => {
    if (selected) apply({ type: 'upgrade', ...selected });
  }, 'campaign-grid__upgrade');
  upgrade.setAttribute('aria-describedby', upgradePreview.id);
  const refund = button(build, 'grid-refund', '撤塔退款', () => { if (selected) apply({ type: 'refund', ...selected }); });
  const actions = element('div', actionArea, { css: 'campaign-grid__dispatch' });
  const start = button(actions, 'grid-start', '放行本波', () => apply({ type: 'start' }), 'campaign-grid__primary');
  const pause = button(actions, 'grid-pause', '暂停', () => {
    if (state.phase === 'wave') { paused = !paused; render(); clock(); }
  });
  const retry = button(actions, 'grid-retry', '立即重试本章', () => apply({ type: 'retry' }), 'campaign-grid__primary');
  const status = element('p', root, { css: 'campaign-grid__status', id: 'grid-status' });
  status.setAttribute('role', 'status');
  const log = element('p', root, { css: 'campaign-grid__report', id: 'grid-receipt' });
  const brief = element('details', root, { css: 'campaign-grid__brief' });
  element('summary', brief, { text: state.field.notes.length ? '接线说明与已带器材' : '接线说明' });
  element('p', brief, { text: '每条轨的电力从入波端依次分给设施，电不够就跳过该塔。放行前可任意调电；来波中每次转接需间隔半秒。开波前可装塔或强化战斗塔；撤塔会退回装塔与强化的全部电荷。' });
  element('p', brief, { text: '吸波塔擅截普通浪涌，也会误截未验码台呼。穿甲塔专打装甲且不攻击紫环。应答台先验码，已验码的台呼才可出舱。未验码或误截任何台呼都会失守。' });
  for (const note of state.field.notes) element('p', brief, { text: note });

  map.addEventListener('click', e => {
    const box = map.getBoundingClientRect();
    const x = (e.clientX - box.left) * boardW / box.width, y = (e.clientY - box.top) * boardH / box.height;
    const lane: GridLane = y < (row[0] + row[1]) / 2 ? 0 : 1;
    const slot = state.field.slots[lane].find(slot => Math.abs(x - bx(slot)) <= 20 && Math.abs(y - mountY(lane)) < 24);
    if (slot !== undefined) select({ lane, slot });
  });

  function select(socket: Socket) { selected = socket; hover = undefined; render(); }
  function paint(powered = new Set(gridOnline(state).flatMap(lane => lane.map(t => `${t.lane}/${t.slot}`)))) {
    if (context) drawBoard(context, state, powered, spec.palette, selected, hover, art);
  }
  function render() {
    const wave = gridWave(state), power = gridPower(state), remaining = gridHull(state);
    const online = gridOnline(state), powered = new Set(online.flatMap(lane => lane.map(t => `${t.lane}/${t.slot}`)));
    const running = state.phase === 'wave', prepping = state.phase === 'prep', lost = state.phase === 'lost';
    root.dataset.phase = state.phase; root.dataset.wave = String(state.wave + 1); root.dataset.tick = String(state.tick);
    status.dataset.danger = String(lost || state.notice === 'leak');
    text(progress, `波 ${state.wave + 1} / ${state.field.waves.length} · ${wave.watts} W${wave.power ? `（波谱 ${wave.power > 0 ? '+' : ''}${wave.power}）` : ''}`);
    text(credits, `电荷 ${state.credits}`);
    for (const [i, dot] of dots.entries()) dot.dataset.state = i < state.receipts.length ? 'done' : i === state.wave ? 'active' : 'next';
    for (const { lane, title, hull, preview, buttons, watts, shift } of controls) {
      const back = gridReversed(wave, lane), reserve = state.field.losses[lane] - state.leaks[lane];
      text(title, `${rails[lane]} ${back ? '←' : '→'}`); title.title = back ? '右入左出' : '左入右出';
      text(hull, `壳 ${Math.max(0, remaining[lane])}/${state.field.hull[lane]} · 容损 ${Math.max(0, reserve)}`);
      hull.dataset.strict = String(reserve <= 0);
      text(preview, `浪涌 ${wave.hostile[lane]} · 装甲 ${wave.armor[lane]} · 台呼 ${wave.signal[lane]}`);
      for (const { slot, el } of buttons) {
        const tower = state.towers.find(t => t.lane === lane && t.slot === slot);
        const on = powered.has(`${lane}/${slot}`);
        text(el, `${socketNo(slot)}${tower ? ` ${glyph[tower.kind]}${tower.upgraded ? 'Ⅱ' : ''}` : ' ·'}`);
        el.dataset.power = tower ? on ? 'on' : 'off' : 'empty';
        el.setAttribute('aria-pressed', String(selected?.lane === lane && selected.slot === slot));
        el.setAttribute('aria-label', `${socketText({ lane, slot })}：${tower ? `${gridTowers[tower.kind].name}（${tower.upgraded ? '已强化，' : ''}${on ? '通电' : '断电'}）` : '空槽'}`);
      }
      const used = online[lane].reduce((n, t) => n + gridTowerStats(t).draw, 0);
      text(watts, `${used}/${power[lane]} W${wave.reserve ? ` · 保底 ${wave.reserve}` : ''}`);
      shift.disabled = !gridCanShift(state, lane);
    }
    const socket = selected;
    const occupant = socket && state.towers.find(t => t.lane === socket.lane && t.slot === socket.slot);
    const stats = occupant && gridTowerStats(occupant), next = occupant && gridUpgradeStats(occupant);
    for (const { kind, control } of toolButtons) {
      const def = gridTowers[kind];
      control.disabled = !prepping || !selected || !!occupant || state.credits < def.cost;
      control.title = `${def.name} · ${def.cost} 电荷 · ${def.draw} W · 射程 ${gridRange(state.field, kind)} 格；${towerHelp[kind]}`;
    }
    upgrade.hidden = !prepping || !next;
    upgrade.disabled = upgrade.hidden || state.credits < gridUpgradeCost;
    upgradePreview.hidden = !prepping;
    upgradePreview.dataset.warning = 'false';
    if (prepping && occupant && stats && next) {
      const benefit = occupant.kind === 'arc' ? `射击间隔 ${seconds(stats.cycle)} → ${seconds(next.cycle)} 秒`
        : `对装甲伤害 ${stats.armor} → ${next.armor} / 击`;
      // Forecast with the same ingress-priority power rule that will run the wave.
      const forecast = gridOnline({ ...state, towers: state.towers.map(t => t === occupant ? { ...t, upgraded: true } : t) })[occupant.lane];
      const offline = !forecast.some(t => t.slot === occupant.slot);
      const displaced = online[occupant.lane].filter(t => t !== occupant && !forecast.some(f => f.slot === t.slot));
      upgradePreview.dataset.warning = String(offline || displaced.length > 0 || upgrade.disabled);
      const warnings = [upgrade.disabled ? '电荷不足' : '', offline ? '当前配电会使此塔断电' : '',
        displaced.length ? `槽 ${displaced.map(t => socketNo(t.slot)).join('、')} 会断电` : ''];
      text(upgradePreview, [`强化：${gridUpgradeCost} 电荷`, `${stats.draw} → ${next.draw} W`, benefit, '射程不变', ...warnings].filter(Boolean).join(' · '));
    } else {
      text(upgradePreview, `${gridUpgradeCost} 电荷可加建一座吸波塔，或强化一座战斗塔。强化多耗电、不增射程；应答台不可强化。`);
    }
    refund.disabled = !prepping || !occupant;
    text(refund, stats ? `撤塔 · 退 ${stats.cost}` : '撤塔退款');
    start.hidden = lost || state.phase === 'won'; start.disabled = !prepping;
    pause.hidden = !running; pause.setAttribute('aria-pressed', String(paused)); text(pause, paused ? '继续' : '暂停');
    retry.hidden = !lost;
    const effect = occupant?.upgraded && stats ? occupant.kind === 'arc' ? ` / 每 ${seconds(stats.cycle)} 秒一击` : ` / 对装甲 ${stats.armor} / 击` : '';
    text(selection, socket ? `${socketText(socket)} · ${occupant && stats ? `${stats.name}${occupant.upgraded ? ' Ⅱ（已强化）' : ''} / ${stats.draw} W / 射程 ${gridRange(state.field, occupant.kind)} 格${effect}` : '空槽（选设施）'}`
      : '选空槽装塔，或选已装塔查看强化与退款。');
    const fault = state.failure;
    text(status, fault ? `${rails[fault.lane]}失守 · ${fault.reason === 'hull' ? '超出护壳损伤额度' : fault.reason === 'signal-hit' ? '误截了未验码台呼' : '台呼未验码就到站'}。重试只重置本章。`
      : paused ? '已暂停；继续后推进来波。' : feedback[state.notice]);
    const receipt = state.receipts.at(-1), live = running ? state.battle : null;
    text(log, live ? `本波 · 截 ${live[0].stopped + live[1].stopped} · 台呼 ${live[0].delivered + live[1].delivered}/${wave.signal[0] + wave.signal[1]}`
      : receipt ? `上波回单 · 截 ${receipt.stopped[0]} / ${receipt.stopped[1]} · 台呼 ${receipt.delivered[0]} / ${receipt.delivered[1]} · 损 ${receipt.leaked[0]} / ${receipt.leaked[1]}` : '回单 · 等待首次放行');
    legend.dataset.signal = String(wave.signal.some(n => n > 0));
    paint(powered);
  }
  function clock() {
    if (!stopped && !paused && state.phase === 'wave') {
      timer ??= view.setInterval(() => apply(), gridTickMs);
    } else if (timer !== undefined) { view.clearInterval(timer); timer = undefined; }
  }
  function apply(action?: GridAction) {
    if (stopped) return;
    const before = state.phase;
    if (action?.type === 'retry') { selected = undefined; hover = undefined; paused = false; }
    state = stepGrid(state, action);
    if (state.phase !== 'wave') paused = false;
    render(); clock();
    if (action?.type === 'upgrade' && state.notice === 'upgraded') {
      controls[action.lane]?.buttons.find(b => b.slot === action.slot)?.el.focus({ preventScroll: true });
    }
    if (before !== 'lost' && state.phase === 'lost') retry.focus({ preventScroll: true });
    if (before === 'lost' && state.phase === 'prep') controls[0]?.buttons[0]?.el.focus({ preventScroll: true });
    if (state.phase === 'won' && !reported) { reported = true; onClear(); }
  }
  render();
  return () => { if (!stopped) { stopped = true; clock(); root.remove(); } };
}
