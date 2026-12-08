import { artCell } from '../art/sheets.ts';
import type { Sheet } from '../art/sheets.ts';
import {
  archiveAccess, archiveActionTestId, archiveClockSeal, archiveClueBlock, archiveDispatchTimes,
  archiveHandoffPoints, archiveSlots, archiveTime, startArchive, stepArchive,
} from '../../../../../packages/runtime/src/campaign/archive.ts';
import type { ArchiveAction, ArchiveInstrument, ArchiveSlot } from '../../../../../packages/runtime/src/campaign/archive.ts';
import type { Vote } from '../../../../../packages/runtime/src/campaign/journey.ts';
import type { ArchiveSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';

const instruments = {
  clock: { name: '双钟校时环', verb: '核验校时', how: '一声夜铃，两只钟。转动校准环，使同时刻读数重合。' },
  overlay: { name: '双潮透图板', verb: '核验叠图', how: '移动带◇标的透明片；以石岸为基准，给描片上的七号窗落钉。' },
  weight: { name: '差重盘与交接槽', verb: '核验交接链', how: '给差重盘配一件内胆；按实际转手方向扣入签条。再点一次签条可取出。' },
  lineage: { name: '来源夹线板', verb: '核验独立来源', how: '给三张抄件接线，再夹一份能核实去向的独立底账。' },
  imprint: { name: '六格印蜡夹', verb: '核验印模', how: '取一片候选印模，旋到两道登记线重合，再对照断墨缺口。' },
  dispatch: { name: '潮窗试派轨', verb: '核验试派', how: '夹一枚发班牌，把接驳点依次扣入路线槽。再点一次可取出。' },
} as const;
const numberTag = (n: number) => String(n + 1).padStart(2, '0');
const svgNS = 'http://www.w3.org/2000/svg';
const dialPoint = (slot: number, count: number, radius: number, x: number, y: number) => {
  const angle = slot * 2 * Math.PI / count;
  return [x + Math.sin(angle) * radius, y - Math.cos(angle) * radius] as const;
};
const ringPath = (notch: number, radius: number) => {
  const [sx, sy] = dialPoint(notch + 0.13, 6, radius, 80, 75);
  const [ex, ey] = dialPoint(notch - 0.13, 6, radius, 80, 75);
  return `M ${sx} ${sy} A ${radius} ${radius} 0 1 1 ${ex} ${ey}`;
};

// archive.css is part of the runner's build-time hashed stylesheet. This mount
// creates no style/script nodes, network resources, or markup from packet text.
export function mountArchive(parent: HTMLElement, spec: ArchiveSpec, part: number, choices: readonly Vote[], onClear: () => void, art?: Sheet): () => void {
  const votes = [...choices];
  const room = spec.chapters[part]!, access = archiveAccess(room, votes), labels = instruments[room.instrument];
  const originals = access.visible.filter(id => !room.clues[id]!.interview);
  const r = room.readings;
  let state = startArchive(spec, part);
  let selected: number | undefined, closed = false;
  const doc = parent.ownerDocument;
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const partLabel = (label: string) => el('span', 'case-archive__label', label);
  const row = (className = 'case-archive__row') => el('div', className);
  const measured = (kind: string, text: string) => {
    const p = el('p', 'case-archive__measure', text);
    p.dataset.testid = `archive-${kind}-read`;
    return p;
  };
  function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
    const node = doc.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    return node;
  }
  function button(action: ArchiveAction, text: string, opts: { pressed?: boolean; disabled?: boolean; className?: string; label?: string } = {}) {
    const b = el('button', opts.className, text);
    b.type = 'button';
    b.dataset.testid = archiveActionTestId(action);
    if (opts.pressed !== undefined) b.setAttribute('aria-pressed', String(opts.pressed));
    if (opts.label !== undefined) b.setAttribute('aria-label', opts.label);
    b.disabled = opts.disabled === true;
    b.addEventListener('click', () => act(action));
    return b;
  }
  const log = el('section', 'case-archive');
  log.dataset.testid = 'archive';
  log.dataset.instrument = room.instrument;
  log.setAttribute('aria-label', `案卷 ${numberTag(part)}：${room.name}`);

  const rail = el('header', 'case-archive__rail');
  const mast = row('case-archive__mast');
  const mark = partLabel(`死信科 / 案卷 ${numberTag(part)}`);
  const progress = el('span', 'case-archive__count');
  progress.dataset.testid = 'archive-count';
  mast.append(mark, progress);
  const nav = el('nav', 'case-archive__sites');
  nav.setAttribute('aria-label', '调查地点');
  const sites = archiveSlots.map(place => button({ type: 'visit', place }, room.places[place], { pressed: place === 0 }));
  nav.append(...sites);
  const report = el('p', 'case-archive__feedback');
  report.dataset.testid = 'archive-feedback';
  report.setAttribute('role', 'status');
  report.setAttribute('aria-atomic', 'true');
  rail.append(mast, nav, report);

  const scroll = row('case-archive__scroll');
  const workspace = row('case-archive__workspace');
  const branch = access.note ? el('p', 'case-archive__branch', access.note) : undefined;
  if (branch) {
    branch.dataset.testid = 'archive-branch';
    scroll.append(branch);
  }
  const folio = el('details', 'case-archive__folio');
  folio.dataset.testid = 'archive-notebook';
  const summary = el('summary');
  const papers = el('ol', 'case-archive__papers');
  folio.append(summary, papers);
  const footer = row('case-archive__footer');
  const reset = el('details', 'case-archive__reset');
  reset.append(el('summary', undefined, '重开本案…'), el('p', undefined, '清空本案物证和台面，不影响前案决定。'),
    button({ type: 'reset-case' }, '确认重开'));
  const hint = button({ type: 'hint' }, '本案提示');
  footer.append(hint, reset);
  scroll.append(workspace, folio, footer);
  log.append(rail, scroll);
  parent.append(log);

  function act(action: ArchiveAction) {
    if (closed) return;
    const active = doc.activeElement && log.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).dataset.testid : undefined;
    const next = stepArchive(spec, part, votes, state, action);
    if (action.type === 'visit' && state.place !== next.place) {
      selected = undefined;
      scroll.scrollTop = 0;
    }
    if (action.type === 'reset-case' && next !== state) {
      reset.open = folio.open = false;
      selected = undefined;
      scroll.scrollTop = 0;
    }
    if (action.type === 'examine' && next.filed.includes(action.clue)) selected = action.clue;
    const didClear = state.phase !== 'cleared' && next.phase === 'cleared';
    state = next;
    render();
    if (active && (doc.activeElement === doc.body || !doc.activeElement)) {
      const replacement = log.querySelector<HTMLButtonElement>(`button[data-testid="${active}"]:not([disabled])`);
      if (replacement) replacement.focus({ preventScroll: true });
      else sites[state.place]!.focus({ preventScroll: true });
    }
    if (didClear) onClear();
  }

  function clockFace(minutes: number, title: string) {
    const face = svg('svg', { viewBox: '0 0 72 72', class: 'case-archive__clock-face', 'aria-hidden': 'true' });
    face.append(svg('circle', { cx: 36, cy: 36, r: 32, class: 'case-archive__dial' }));
    for (let i = 0; i < 12; i++) {
      const [x1, y1] = dialPoint(i, 12, i % 3 ? 27 : 24, 36, 36);
      const [x2, y2] = dialPoint(i, 12, 29, 36, 36);
      face.append(svg('line', { x1, y1, x2, y2, class: 'case-archive__tick' }));
    }
    const hand = (slot: number, count: number, size: number, className: string) => {
      const [x2, y2] = dialPoint(slot, count, size, 36, 36);
      return svg('line', { x1: 36, y1: 36, x2, y2, class: className });
    };
    face.append(hand(minutes / 60, 12, 17, 'case-archive__hand'), hand(minutes % 60, 60, 25, 'case-archive__minute'),
      svg('circle', { cx: 36, cy: 36, r: 2.7, class: 'case-archive__pivot' }));
    const tile = row('case-archive__clock-tile');
    tile.append(face, el('strong', undefined, archiveTime(minutes)), el('span', undefined, title));
    return tile;
  }
  function knob(minus: ArchiveAction, plus: ArchiveAction, display: string, minusLabel: string, plusLabel: string,
    disables: [boolean, boolean] = [false, false]) {
    const ctrl = row('case-archive__knob');
    ctrl.append(button(minus, minusLabel, { disabled: state.verified || disables[0] }), el('strong', undefined, display),
      button(plus, plusLabel, { disabled: state.verified || disables[1] }));
    return ctrl;
  }
  const choiceRow = (labels: readonly string[], actFor: (i: ArchiveSlot) => ArchiveAction, selection: ArchiveSlot | null) => {
    const controls = row('case-archive__choice-row');
    for (const i of archiveSlots) controls.append(button(actFor(i), labels[i]!, { pressed: selection === i, disabled: state.verified }));
    return controls;
  };
  function sequence(ids: readonly ArchiveSlot[], names: readonly string[], order: readonly ArchiveSlot[], actFor: (id: ArchiveSlot) => ArchiveAction) {
    const rail = el('ol', 'case-archive__sequence');
    for (const i of archiveSlots) {
      const id = order[i];
      const slot = el('li');
      slot.append(partLabel(`槽 ${i + 1}`), el('span', undefined, id === undefined ? '待插签条' : names[id]));
      slot.dataset.filled = String(id !== undefined);
      rail.append(slot);
    }
    const tokens = row('case-archive__choice-row');
    for (const i of ids) tokens.append(button(actFor(i), names[i]!, { pressed: order.includes(i), disabled: state.verified }));
    const stack = row('case-archive__sequence-block');
    stack.append(rail, tokens);
    return stack;
  }
  function drawBench(panel: HTMLElement, tool: ArchiveInstrument) {
    switch (tool.kind) {
      case 'clock': {
        const dial = row('case-archive__clocks');
        dial.append(clockFace(r[0]!, room.leads[0]), clockFace(r[1]! - tool.offset, '分拣钟 · 校后报时'));
        const offset = tool.offset === 0 ? '零分' : `${tool.offset > 0 ? '+' : '−'}${Math.abs(tool.offset)} 分`;
        panel.append(dial, knob({ type: 'clock-turn', delta: -1 }, { type: 'clock-turn', delta: 1 }, offset, '偏差 −1', '偏差 +1',
          [tool.offset === -9, tool.offset === 9]), measured('clock',
          `封袋 ${archiveTime(r[2]!)}（分拣钟） → ${archiveTime(archiveClockSeal(room, tool.offset))}（折合港钟） · 离栈 ${archiveTime(r[3]!)}`));
        break;
      }
      case 'overlay': {
        const [fixed, peg, pane] = r as [number, number, number];
        const sheet = row('case-archive__map');
        for (let i = 0; i <= 4; i++) {
          const marks = [fixed === i ? '◆' : '', peg + tool.shift === i ? '◇' : '', pane + tool.shift === i ? '▣' : ''].join('');
          const pins = [fixed === i ? '低潮岸钉' : '', peg + tool.shift === i ? '透明片岸钉' : '', pane + tool.shift === i ? '七号窗' : ''].filter(Boolean);
          const cell = button({ type: 'overlay-pin', column: i }, '', { pressed: tool.pin === i, disabled: state.verified,
            label: `在 B${i} 落钉${pins.length ? `：${pins.join('、')}` : ''}` });
          cell.dataset.anchor = String(fixed === i);
          cell.dataset.film = String(i >= tool.shift && i <= 4 + tool.shift);
          cell.append(el('span', 'case-archive__map-marks', marks || '·'), el('span', 'case-archive__map-coordinate', `B${i}`));
          sheet.append(cell);
        }
        panel.append(el('p', 'case-archive__legend', '◆ 低潮岸钉　◇ 透明片岸钉　▣ 七号窗'), sheet,
          knob({ type: 'overlay-shift', delta: -1 }, { type: 'overlay-shift', delta: 1 }, `偏移 ${tool.shift > 0 ? '+' : ''}${tool.shift} 格`, '透明片向左', '透明片向右',
            [tool.shift === -3, tool.shift === 4]),
          measured('overlay', `底图岸钉 B${fixed} · 透明片岸钉 ${onMap(peg + tool.shift)} · 窗 ${onMap(pane + tool.shift)} · 图钉 ${tool.pin === null ? '未落' : `B${tool.pin}`}`));
        break;
      }
      case 'weight': {
        const tray = tool.tray === null ? 0 : r[tool.tray + 2]!;
        const drift = Math.min(17, Math.max(-17, (tray - (r[1]! - r[0]!)) * 2));
        const scale = svg('svg', { viewBox: '0 0 230 85', class: 'case-archive__scale', 'aria-hidden': 'true' });
        scale.append(svg('path', { d: 'M100 77 H130 L115 37 Z', class: 'case-archive__plinth' }),
          svg('line', { x1: 34, x2: 196, y1: 36 - drift, y2: 36 + drift, class: 'case-archive__beam' }),
          ...[[-1, 34], [1, 196]].map(([dir, x]) => {
            const y = 36 + drift * dir!;
            return svg('path', { d: `M${x} ${y} l-19 19 h38 Z`, class: 'case-archive__pan' });
          }));
        panel.append(partLabel('① 选内胆上盘'), scale,
          measured('weight', `秤条 ${r[1]} − ${r[0]} = ${r[1]! - r[0]!} 枚 · ${tool.tray === null ? '内胆盘空' : `盘上 ${tray} 枚`}`),
          choiceRow(room.leads.map((name, i) => `${name} · ${r[i + 2]}`), slot => ({ type: 'weight-tray', slot }), tool.tray),
          partLabel('② 按原件顺序插签'), sequence([2, 0, 1], archiveHandoffPoints, tool.order, point => ({ type: 'weight-order', point })));
        break;
      }
      case 'lineage': {
        const tree = row('case-archive__tree');
        const names = ['报社剪样', '护桥摘录', '船务抄联'];
        for (const copy of archiveSlots) {
          const line = row('case-archive__tree-line');
          line.dataset.link = tool.links[copy] ?? 'unlinked';
          line.append(el('span', 'case-archive__copy', `${names[copy]} #${r[copy]}`), el('span', 'case-archive__wire', '→'));
          const links = row('case-archive__choice-row');
          for (const origin of ['notice', 'independent'] as const) {
            links.append(button({ type: 'lineage-link', copy, origin }, origin === 'notice' ? `通知 #${r[0]}` : '独立旁证',
              { pressed: tool.links[copy] === origin, disabled: state.verified }));
          }
          line.append(links);
          tree.append(line);
        }
        panel.append(partLabel('① 折回来源'), tree, partLabel('② 夹入旁证底账'),
          choiceRow(room.leads.map((name, i) => `${name} · #${r[i + 3]}`), slot => ({ type: 'lineage-source', slot }), tool.source),
          measured('lineage', `${tool.links.filter(link => link === 'notice').length} 份接往通知 · ${tool.source === null ? '旁证夹仍空' : `已夹入来源 #${r[tool.source + 3]}`}`));
        break;
      }
      case 'imprint': {
        const comparison = svg('svg', { viewBox: '0 0 160 145', class: 'case-archive__imprint', 'aria-hidden': 'true' });
        comparison.append(svg('circle', { cx: 80, cy: 75, r: 51, class: 'case-archive__dial' }),
          svg('path', { d: ringPath(r[0]! - 1, 44), class: 'case-archive__stamp-original' }),
          svg('line', { x1: 80, x2: 80, y1: 19, y2: 41, class: 'case-archive__registration' }));
        for (let i = 0; i < 6; i++) {
          const [x, y] = dialPoint(i, 6, 61, 80, 75);
          const tag = svg('text', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'middle' });
          tag.textContent = String(i + 1);
          comparison.append(tag);
        }
        if (tool.plate !== null) {
          comparison.append(svg('path', { d: ringPath((r[tool.plate + 1]! - 1 + tool.turn) % 6, 33), class: 'case-archive__stamp-plate' }));
          const [x1, y1] = dialPoint(tool.turn, 6, 33, 80, 75), [x2, y2] = dialPoint(tool.turn, 6, 55, 80, 75);
          comparison.append(svg('line', { x1, y1, x2, y2, class: 'case-archive__stamp-plate' }));
        }
        panel.append(el('p', 'case-archive__legend', '外环：退件封套　内环：所选印模'), comparison,
          choiceRow(room.leads, slot => ({ type: 'imprint-plate', slot }), tool.plate),
          knob({ type: 'imprint-turn', delta: -1 }, { type: 'imprint-turn', delta: 1 }, tool.turn === 0 ? '登记线对齐' : `已转 ${tool.turn} 格`, '逆转一格', '顺转一格'),
          measured('imprint', `原印断墨 ${r[0]} 槽 · ${tool.plate === null ? '未压印模' : `印模当前缺口 ${(r[tool.plate + 1]! - 1 + tool.turn) % 6 + 1} 槽`}`));
        break;
      }
      case 'dispatch': {
        const chart = svg('svg', { viewBox: '0 0 310 78', class: 'case-archive__tide', 'aria-hidden': 'true' });
        const starts = archiveSlots.map(i => archiveDispatchTimes(room, i));
        const min = Math.min(r[0]!, ...starts.map(s => s.departure)) - 1;
        const max = Math.max(r[1]!, ...starts.map(s => s.arrival)) + 1;
        const onAxis = (t: number) => 36 + 263 * (t - min) / (max - min);
        chart.append(svg('rect', { x: onAxis(r[0]!), y: 4, width: onAxis(r[1]!) - onAxis(r[0]!), height: 70, rx: 4, class: 'case-archive__tide-window' }));
        for (const i of archiveSlots) {
          const { departure, arrival } = starts[i]!;
          const y = 17 + i * 22, x1 = onAxis(departure), x2 = onAxis(arrival);
          const tag = svg('text', { x: 16, y: y + 4, 'text-anchor': 'middle' });
          tag.textContent = ['甲', '乙', '丙'][i]!;
          chart.append(tag, svg('line', { x1, y1: y, x2, y2: y, class: `case-archive__run${tool.slot === i ? ' case-archive__run--set' : ''}` }),
            svg('circle', { cx: x1, cy: y, r: 3.7, class: 'case-archive__run-dot' }), svg('circle', { cx: x2, cy: y, r: 3.7, class: 'case-archive__run-dot' }));
        }
        panel.append(measured('dispatch', `潮窗 ${archiveTime(r[0]!)}–${archiveTime(r[1]!)} · 试绳航程 ${r[5]} 分钟`), chart,
          choiceRow(room.leads.map((name, i) => `${name} ${archiveTime(starts[i]!.departure)} → ${archiveTime(starts[i]!.arrival)}`),
            slot => ({ type: 'dispatch-slot', slot }), tool.slot),
          partLabel('路线接驳'), sequence([1, 2, 0], room.places, tool.stops, stop => ({ type: 'dispatch-stop', stop })));
        break;
      }
    }
  }
  function onMap(col: number) { return col < 0 ? '滑出左缘' : col > 4 ? '滑出右缘' : `B${col}`; }

  function renderScene() {
    const scene = el('section', 'case-archive__panel case-archive__scene');
    const at = el('h3', undefined, room.places[state.place]);
    at.dataset.testid = 'archive-location';
    scene.append(partLabel('现场 / 原件'), at);
    const cards = row('case-archive__cards');
    for (const id of access.visible.filter(i => room.clues[i]!.place === state.place)) {
      const clue = room.clues[id]!, filed = state.filed.includes(id), block = archiveClueBlock(room, state, id);
      const item = row('case-archive__file');
      const b = button({ type: 'examine', clue: id }, clue.title, { pressed: selected === id, disabled: !!block });
      b.prepend(partLabel(`${numberTag(id)} / ${filed ? '已归档' : clue.interview ? '复问' : '原件'}`));
      item.append(b);
      if (block) item.append(el('p', 'case-archive__lock', block));
      cards.append(item);
    }
    scene.append(cards);
    if (selected !== undefined && state.filed.includes(selected)) {
      const clue = room.clues[selected]!;
      const file = el('article', 'case-archive__reading');
      file.dataset.testid = 'archive-reading';
      file.append(partLabel(clue.title), el('p', undefined, clue.note));
      scene.append(file);
    }
    return scene;
  }

  function renderDesk() {
    const panel = el('section', 'case-archive__panel case-archive__desk');
    if (state.place === 0) {
      panel.dataset.testid = 'archive-instrument';
      panel.append(partLabel('校验 / 证物台'), el('h3', undefined, labels.name), el('p', 'case-archive__muted', labels.how));
      if(art){
        const tile={clock:0,overlay:1,weight:2,lineage:3,imprint:3,dispatch:1}[room.instrument];
        const illustration=el('canvas','case-archive__prop');illustration.width=illustration.height=96;
        illustration.setAttribute('aria-hidden','true');illustration.dataset.testid='archive-prop';
        const illustrationContext=illustration.getContext('2d');
        if(illustrationContext){artCell(illustrationContext,art,tile,48,48,96);panel.append(illustration);}
      }
      const remaining = originals.filter(i => !state.filed.includes(i));
      if (remaining.length) {
        const next = room.clues[remaining.find(i => !archiveClueBlock(room, state, i)) ?? remaining[0]!]!;
        panel.append(el('p', 'case-archive__measure', `还差 ${remaining.length} 件原件。可先查${room.places[next.place]}的「${next.title}」。`));
        return panel;
      }
      drawBench(panel, state.instrument);
      const controls = row('case-archive__actions');
      controls.append(button({ type: 'verify' }, state.verified ? '已经核验' : labels.verb, { className: 'case-archive__primary', disabled: state.verified }),
        button({ type: 'reset-instrument' }, '台面归零'));
      panel.append(controls);
      if (state.verified) panel.append(el('p', 'case-archive__muted', '读数已固定。去带条件的访谈地点复问，再递交事实链。'));
    } else if (state.place === 2) {
      panel.dataset.testid = 'archive-conclusions';
      panel.append(partLabel('封存 / 可证伪结论'), el('h3', undefined, '只写证据能证明的事'),
        el('p', 'case-archive__muted', '核过台面并完成复问后，选择一条事实。公开范围不是事实的评分项。'));
      const claims = row('case-archive__claims');
      for (const claim of archiveSlots) claims.append(button({ type: 'submit', claim }, room.claims[claim]));
      panel.append(claims);
    } else {
      panel.append(partLabel('查访 / 取证顺序'), el('h3', undefined, state.verified ? '把核验带回现场' : '留住原件与出处'),
        el('p', 'case-archive__muted', state.verified ? `证物台已核验。复问后，到${room.places[2]}递交事实链。` :
          `从现场翻查原件；收齐后回${room.places[0]}操作${labels.name}。档案夹可随时重读。`));
    }
    return panel;
  }

  function renderDispatch() {
    const docket = el('section', 'case-archive__panel case-archive__delivery');
    const tool = state.instrument;
    if (tool.kind !== 'dispatch' || tool.slot === null) return docket;
    const { departure, arrival } = archiveDispatchTimes(room, tool.slot);
    const filed = state.phase === 'cleared', delivered = state.phase === 'delivered' || filed;
    docket.dataset.testid = delivered ? 'archive-receipt' : 'archive-delivery';
    const scope = votes[2] === 1 ? '路线 + 收件人本人授权的署名证词' : '仅公开路线，住户与证词留白';
    docket.append(partLabel(delivered ? '原信 / 手签回执' : '事实已封存 / 实际交接'), el('h3', undefined, delivered ? '七号窗收到原信' : '把原信带到七号窗'),
      measured('handoff', `${archiveTime(departure)} 发出 · ${archiveTime(arrival)} 抵窗 · ${scope}`));
    const route = el('ol', 'case-archive__sequence');
    for (const place of archiveSlots) {
      const station = el('li');
      station.dataset.filled = String(place < state.handoff);
      station.append(partLabel(place < state.handoff ? '已交接' : `第 ${place + 1} 站`), el('span', undefined, room.places[place]));
      route.append(station);
    }
    docket.append(route);
    if (delivered) {
      docket.append(el('p', undefined, '对方把写明时刻和公开范围的回执推出窗夹。'));
      if (!filed) docket.append(button({ type: 'file-receipt' }, '回执入卷 · 结束投递', { className: 'case-archive__primary' }));
    } else if (state.handoff !== 3) {
      docket.append(el('p', 'case-archive__muted', `下一站：${room.places[state.handoff]}。每站实际交接后，才能走下一段。`),
        button({ type: 'handoff' }, ['领原信 · 按核准班次发出', '验绳放行 · 带信过桥', '把原信递进窗夹'][state.handoff]!,
          { className: 'case-archive__primary', disabled: state.place !== state.handoff }));
    }
    return docket;
  }

  function render() {
    log.dataset.phase = state.phase;
    progress.textContent = `入卷 ${state.filed.length}/${access.visible.length}${state.verified ? ' · 核验完成' : ''}`;
    for (const [i, b] of sites.entries()) {
      b.setAttribute('aria-pressed', String(i === state.place));
      b.disabled = state.phase === 'delivered' || state.phase === 'cleared';
    }
    report.dataset.kind = state.feedback.kind;
    if (report.textContent !== state.feedback.text) report.textContent = state.feedback.text;
    workspace.replaceChildren();
    if (state.phase === 'investigate') workspace.append(renderScene(), renderDesk());
    else if (room.instrument === 'dispatch') workspace.append(renderDispatch());
    else workspace.append(el('section', 'case-archive__panel', room.closing));
    summary.textContent = `档案夹 · 已收 ${state.filed.length} 件`;
    papers.replaceChildren(...access.visible.filter(i => state.filed.includes(i)).map(i => {
      const evidence = room.clues[i]!;
      const li = el('li');
      li.dataset.testid = `archive-paper-${i}`;
      li.append(el('strong', undefined, `${numberTag(i)} · ${evidence.title}`), el('p', undefined, evidence.note));
      return li;
    }));
    folio.hidden = state.filed.length === 0;
    hint.hidden = state.phase !== 'investigate';
    reset.hidden = state.phase === 'delivered' || state.phase === 'cleared';
  }

  render();
  return () => { closed = true; log.remove(); };
}
