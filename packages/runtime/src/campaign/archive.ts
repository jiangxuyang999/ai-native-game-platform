import type { Vote } from './journey.ts';
import type { ArchiveChapter, ArchiveSpec, Clue } from './spec.ts';

export type ArchiveSlot = 0 | 1 | 2;
export type ArchiveOrigin = 'notice' | 'independent';
export const archiveSlots = [0, 1, 2] as const;
export const archiveHandoffPoints = ['装袋台', '船边吊槽', '背巷滑轨'] as const;
const dispatchOrder = [0, 1, 2] as const;

export type ArchiveAction =
  | { type: 'visit'; place: Clue['place'] }
  | { type: 'examine'; clue: number }
  | { type: 'clock-turn' | 'overlay-shift' | 'imprint-turn'; delta: -1 | 1 }
  | { type: 'overlay-pin'; column: number }
  | { type: 'weight-tray' | 'lineage-source' | 'imprint-plate' | 'dispatch-slot'; slot: ArchiveSlot }
  | { type: 'weight-order'; point: ArchiveSlot }
  | { type: 'lineage-link'; copy: ArchiveSlot; origin: ArchiveOrigin }
  | { type: 'dispatch-stop'; stop: Clue['place'] }
  | { type: 'submit'; claim: ArchiveSlot }
  | { type: 'verify' | 'handoff' | 'file-receipt' | 'hint' | 'reset-instrument' | 'reset-case' };

export type ArchiveInstrument =
  | { kind: 'clock'; offset: number }
  | { kind: 'overlay'; shift: number; pin: number | null }
  | { kind: 'weight'; tray: ArchiveSlot | null; order: ArchiveSlot[] }
  | { kind: 'lineage'; links: [ArchiveOrigin | null, ArchiveOrigin | null, ArchiveOrigin | null]; source: ArchiveSlot | null }
  | { kind: 'imprint'; plate: ArchiveSlot | null; turn: number }
  | { kind: 'dispatch'; slot: ArchiveSlot | null; stops: ArchiveSlot[] };

export type ArchiveState = {
  place: Clue['place']; filed: number[]; instrument: ArchiveInstrument; verified: boolean;
  phase: 'investigate' | 'fact-locked' | 'delivered' | 'cleared'; hints: number; handoff: 0 | 1 | 2 | 3;
  feedback: { kind: 'note' | 'gap' | 'contradiction' | 'record'; text: string };
};

// For street archives the branch payloads are ordinary clue cards in the bundle.
// Their positions here are part of the instrument's clue layout, not new wire fields.
const branchFor = {
  lineage: { vote: 0, cards: [[4], [5, 6]], notes: ['匿名借阅：到船务房核对封卷航簿。', '公开复核：封卷不外借，到渡口找连续两联原封。'] },
  imprint: { vote: 1, cards: [[4], [5, 6]], notes: ['封存借模：到印蜡台登记原模玻片。', '公开复刻：先取馆藏拓片，再到印蜡台拼成双拓。'] },
  dispatch: { vote: 2, cards: [[7], [8]], notes: ['仅公开可投递路线。收件人只授权公布路线。', '路线照常核验。附上署名证词前，必须先取到本人的许可。'] },
} as const;

export function archiveAccess(room: ArchiveChapter, choices: readonly Vote[]) {
  const branch = room.instrument in branchFor ? branchFor[room.instrument as keyof typeof branchFor] : undefined;
  const vote = choices[branch?.vote ?? 0] === 1 ? 1 : 0;
  const omitted: readonly number[] = branch?.cards[vote === 0 ? 1 : 0] ?? [];
  const required: readonly number[] = branch?.cards[vote] ?? [];
  return {
    visible: room.clues.map((_, id) => id).filter(id => !omitted.includes(id)),
    required,
    note: branch?.notes[vote],
  };
}

export const archiveTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const archiveClockSeal = (room: ArchiveChapter, offset: number) => room.readings[2]! - offset;
export const archiveTideSlot = (room: ArchiveChapter) => archiveSlots.find(i => {
  const [start, end, , , , span] = room.readings;
  const leave = room.readings[i + 2]!;
  return leave >= start! && leave + span! <= end!;
});
export const archiveDispatchTimes = (room: ArchiveChapter, slot: ArchiveSlot) => {
  const departure = room.readings[2 + slot]!;
  return { departure, arrival: departure + room.readings[5]! };
};
const weightMatch = (r: readonly number[]) => archiveSlots.find(i => r[i + 2] === r[1]! - r[0]!);
const originMatch = (r: readonly number[]) => archiveSlots.find(i => r[i + 3] !== r[0]);
const plateMatch = (r: readonly number[]) => archiveSlots.find(i => r[i + 1] === r[0]);

export function archiveTrueClaim(room: ArchiveChapter): ArchiveSlot | undefined {
  switch (room.instrument) {
    case 'clock': {
      const stamp = archiveClockSeal(room, room.readings[1]! - room.readings[0]!);
      const departure = room.readings[3]!;
      return stamp < departure ? 0 : stamp > departure ? 1 : undefined;
    }
    case 'overlay': return 1;
    case 'weight': return 2;
    case 'lineage': return 0;
    case 'imprint': return 1;
    case 'dispatch': return archiveTideSlot(room);
  }
}

function freshInstrument(kind: ArchiveChapter['instrument']): ArchiveInstrument {
  switch (kind) {
    case 'clock': return { kind, offset: 0 };
    case 'overlay': return { kind, shift: 0, pin: null };
    case 'weight': return { kind, tray: null, order: [] };
    case 'lineage': return { kind, links: [null, null, null], source: null };
    case 'imprint': return { kind, plate: null, turn: 1 };
    case 'dispatch': return { kind, slot: null, stops: [] };
  }
}

export function startArchive(spec: ArchiveSpec, part: number): ArchiveState {
  const room = spec.chapters[part];
  if (!room) throw new RangeError('Unknown archive case');
  return {
    place: 0, filed: [], instrument: freshInstrument(room.instrument), verified: false, phase: 'investigate', hints: 0, handoff: 0,
    feedback: { kind: 'note', text: '从现场翻查原件，再回证物台。先核事实，后议公开方式。' },
  };
}

export function archiveClueBlock(room: ArchiveChapter, state: ArchiveState, id: number): string | undefined {
  const clue = room.clues[id];
  if (!clue) return '本卷没有这件证物。';
  if (state.filed.includes(id)) return;
  const missing = clue.after.find(i => !state.filed.includes(i));
  if (missing !== undefined) {
    const need = room.clues[missing]!;
    return `先到${room.places[need.place]}查「${need.title}」。`;
  }
  if (clue.interview && !state.verified) return '带经证物台核验的读数回来，再作复问。';
  return;
}

const feedback = (s: ArchiveState, kind: ArchiveState['feedback']['kind'], text: string): ArchiveState => ({ ...s, feedback: { kind, text } });
const sameOrder = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const toggleOrder = (order: ArchiveSlot[], id: ArchiveSlot) => order.includes(id) ? order.filter(i => i !== id) : [...order, id];
const signedMinutes = (n: number) => n === 0 ? '零分' : `${n > 0 ? '+' : '−'}${Math.abs(n)} 分`;

function verifyInstrument(room: ArchiveChapter, tool: ArchiveInstrument): [kind: 'gap' | 'contradiction' | 'record', text: string] {
  const [a, b, c, d, , f] = room.readings as [number, number, number, number, number, number];
  switch (tool.kind) {
    case 'clock':
      if (b - tool.offset !== a) return ['contradiction', `同一声报时，校后的分拣钟仍是 ${archiveTime(b - tool.offset)}，港钟是 ${archiveTime(a)}。拨到两钟同刻再换算机戳。`];
      return ['record', `已校正 ${signedMinutes(tool.offset)}：封袋折合 ${archiveTime(archiveClockSeal(room, tool.offset))}，离栈 ${archiveTime(d)}。封袋戳不等于上船签收。`];
    case 'overlay':
      if (b + tool.shift !== a) return ['contradiction', `两层图上的岸钉还没压在同一格。岸钉固定，移动的是透明底图；不要拿窗格当基准。`];
      if (tool.pin === null) return ['gap', '对准后，按下透明图上七号窗所在格的图钉。'];
      if (tool.pin !== c + tool.shift) return ['contradiction', '岸钉已经重合，图钉却不在透明片上的窗格。窗随图层一起移动。'];
      return ['record', `两层岸钉在 B${a} 对齐，七号窗落在 B${tool.pin}：这里记的是可移动窗口位置，不是沿街门牌。`];
    case 'weight':
      if (tool.tray === null) return ['gap', '先给差重盘放上一件候选内件。'];
      if (room.readings[tool.tray + 2] !== b - a) return ['contradiction', `盘上是 ${room.readings[tool.tray + 2]} 枚砝码，原秤条差重是 ${b - a} 枚。袋重不能直接当内件重。`];
      if (tool.order.length < 3) return ['gap', '按时间把三个交接点放进槽里，再封存差重和顺序。'];
      if (!sameOrder(tool.order, [0, 1, 2])) return ['contradiction', '封装点先交出蓝袋；取袋条背面记的是「船边吊槽交给背巷滑轨」，不是岸柜签收。可抽出错位的签条再排。'];
      return ['record', '蓝袋内胆重量吻合。已复原装袋台 → 船边吊槽 → 背巷滑轨；这条链没有岸柜签收。'];
    case 'lineage': {
      if (tool.links.some(x => x === null)) return ['gap', '三个抄件都要接到来源；再夹一份独立底账。'];
      const wrong = tool.links.findIndex((root, i) => root !== (room.readings[i] === a ? 'notice' : 'independent'));
      if (wrong >= 0) return ['contradiction', `第 ${wrong + 1} 份抄件的来源号是 ${room.readings[wrong]}，通知底单也是 ${a}。不同转述不是独立目击。`];
      if (tool.source === null) return ['gap', '同源只能去重。还要夹上航簿或双封条能核对到的独立来源。'];
      if (room.readings[tool.source + 3] === a) return ['contradiction', `这份夹页仍出自通知 ${a}。换成实物旁证上的来源号，而不是另一份同号抄件。`];
      return ['record', `三张抄件折回通知 ${a}；一份独立底账（来源 ${room.readings[tool.source + 3]}）补足了真实航向。`];
    }
    case 'imprint':
      if (tool.plate === null) return ['gap', '先选一片印模压到封套上。'];
      if (tool.turn !== 0) return ['contradiction', '正向登记线还没有合拢。转对方向后再比缺口，不能靠旋转把不同代章凑成同一个。'];
      if (room.readings[tool.plate + 1] !== a) return ['contradiction', `登记线已合拢，但候选缺口在 ${room.readings[tool.plate + 1]} 槽，封套在 ${a} 槽。这是另一枚章。`];
      return ['record', `印模与原信同缺第 ${a} 槽。再用启用告示和调岗表区分刻章人、用章人。`];
    case 'dispatch': {
      if (tool.slot === null) return ['gap', '在发班表上选一趟，不用等现实钟表。'];
      const { departure, arrival } = archiveDispatchTimes(room, tool.slot);
      if (departure < a) return ['contradiction', `这班 ${archiveTime(departure)} 出发，但 ${archiveTime(a)} 才开浮桥。即使到达够早，也还不能发班。`];
      if (arrival > b) return ['contradiction', `这班 ${archiveTime(departure)} 出发，${archiveTime(arrival)} 才能抵窗；浮桥 ${archiveTime(b)} 已关。记得加上航程。`];
      if (tool.stops.length < 3) return ['gap', '把邮线的三个交接点按先后扣进路线槽。'];
      if (!sameOrder(tool.stops, dispatchOrder)) return ['contradiction', '原信从死信科发出；浮桥岗先验绳，七号窗最后交收。路线可以重新排，不必再查证。'];
      return ['record', `试派成功：${archiveTime(departure)} 发，${archiveTime(arrival)} 抵七号窗，赶在退桥前。还没有投递原信。`];
    }
  }
}

const methodHints: Record<ArchiveInstrument['kind'], [string, string]> = {
  clock: ['先把同时刻记录校到同一个时间。封条和离栈簿不能直接按表面时间比。', '分拣钟快就填正数，慢就填负数；从封袋机戳减去偏差。'],
  overlay: ['先找两张图上那个不会随潮走的东西。', '移动透明片让两枚岸钉重合，然后把图钉压在透明片画出的七号窗格。'],
  weight: ['同色不等于同一件。先从载重里扣除空袋重。', '翻看取袋条背面找交接方向；船边吊槽不是岸柜。'],
  lineage: ['翻到转发底单，看来源号，不看抄件抬头。', '三个同号抄件应接到同一通知；航簿或连续封条才给出另一来源。'],
  imprint: ['先合上登记线，再看缺口。不对向就不能认章。', '用启用日期和调岗表确认谁用过匹配的章，不要把刻章当用章。'],
  dispatch: ['整段航程要落在可过桥的潮窗内，不只是到达时落在里面。', '用发班时刻加试绳耗时，再让路线先到浮桥岗、最后到七号窗。'],
};

export function stepArchive(spec: ArchiveSpec, part: number, choices: readonly Vote[], s: ArchiveState, action: ArchiveAction): ArchiveState {
  const room = spec.chapters[part];
  if (!room || s.phase === 'cleared') return s;
  if (s.phase === 'delivered') return action.type === 'file-receipt'
    ? feedback({ ...s, phase: 'cleared' }, 'record', '回执入卷。原信交付完成。') : s;
  if (action.type === 'reset-case') return startArchive(spec, part);
  if (action.type === 'visit' && archiveSlots.includes(action.place))
    return feedback({ ...s, place: action.place }, 'note', `到达${room.places[action.place]}。已有的证据随卷带来。`);
  if (action.type === 'handoff') {
    if (s.phase !== 'fact-locked' || room.instrument !== 'dispatch' || !s.verified ||
        s.instrument.kind !== 'dispatch' || s.instrument.slot === null || s.handoff === 3)
      return feedback(s, 'gap', '先核完邮路、证据与收件许可，再按路线交原信。');
    if (s.place !== dispatchOrder[s.handoff]) return feedback(s, 'gap', `下一站是${room.places[dispatchOrder[s.handoff]]}，不能跳过交接。`);
    const { departure, arrival } = archiveDispatchTimes(room, s.instrument.slot);
    if (s.handoff === 0) return feedback({ ...s, handoff: 1 }, 'record', `${archiveTime(departure)}，原信已随核准班次发出；下一站是浮桥岗。`);
    if (s.handoff === 1) return feedback({ ...s, handoff: 2 }, 'record', '岗上验绳放行。带原信走完浮桥，不要留在验绳岗。');
    return feedback({ ...s, handoff: 3, phase: 'delivered' }, 'record', `${archiveTime(arrival)}，七号窗收了原信；对方从窗夹里推出一张回执。`);
  }
  if (s.phase !== 'investigate') return s;
  const access = archiveAccess(room, choices);
  const benchIds = access.visible.filter(i => !room.clues[i]!.interview);
  const required = [...new Set([...benchIds, ...room.core, ...access.required])];
  const missing = (ids: readonly number[]) => ids.find(i => !s.filed.includes(i));
  const gapFor = (i: number) => {
    const need = room.clues[i];
    return need ? `证据链还有一格：到${room.places[need.place]}查「${need.title}」。` : '这个取证分支缺少可核对的原件。';
  };
  switch (action.type) {
    case 'examine': {
      const clue = room.clues[action.clue];
      if (!clue || !access.visible.includes(action.clue)) return feedback(s, 'gap', '本次案卷不开放这件原件，请走当前取证路线。');
      if (clue.place !== s.place) return feedback(s, 'gap', `原件在${room.places[clue.place]}，要到现场核对。`);
      const blocker = archiveClueBlock(room, s, action.clue);
      if (blocker) return feedback(s, 'gap', blocker);
      if (s.filed.includes(action.clue)) return feedback(s, 'note', `重读「${clue.title}」。`);
      return feedback({ ...s, filed: [...s.filed, action.clue] }, 'record', `已归档${clue.interview ? '证词' : '原件'}「${clue.title}」。`);
    }
    case 'submit': {
      if (s.place !== 2) return feedback(s, 'gap', `到${room.places[2]}提交事实链。`);
      if (!s.verified) return feedback(s, 'gap', '只有结论不够。先在证物台核验原件之间的关系。');
      const left = missing(required);
      if (left !== undefined) return feedback(s, 'gap', gapFor(left));
      if (action.claim !== archiveTrueClaim(room)) {
        let text = room.contradiction;
        if (room.instrument === 'clock' && action.claim !== 2) {
          const offset = room.readings[1]! - room.readings[0]!;
          text = `校过的封袋时刻是 ${archiveTime(archiveClockSeal(room, offset))}，离栈是 ${archiveTime(room.readings[3]!)}；先后须按港钟比较。`;
        }
        if (room.instrument === 'dispatch' && archiveSlots.includes(action.claim)) {
          const { departure, arrival } = archiveDispatchTimes(room, action.claim);
          text = `${archiveTime(departure)} → ${archiveTime(arrival)} 不全落在潮窗 ${archiveTime(room.readings[0]!)}–${archiveTime(room.readings[1]!)} 内。`;
        }
        return feedback(s, 'contradiction', text);
      }
      const dispatch = room.instrument === 'dispatch';
      return feedback({ ...s, phase: dispatch ? 'fact-locked' : 'cleared' }, 'record', dispatch
        ? '事实链已封存。回死信科领原信，按核准的路线交接。' : room.closing);
    }
    case 'hint': {
      const pending = access.visible.find(i => !s.filed.includes(i) && !archiveClueBlock(room, s, i));
      if (pending !== undefined) return feedback(s, 'note', gapFor(pending));
      if (s.verified) return feedback(s, 'note', `带卷宗到${room.places[2]}，只提交原件能证明的事实。`);
      return feedback({ ...s, hints: Math.min(s.hints + 1, 2) }, 'note', methodHints[room.instrument][s.hints === 0 ? 0 : 1]);
    }
  }
  if (action.type === 'file-receipt') return s;
  if (s.place !== 0) return feedback(s, 'gap', `证物台在${room.places[0]}，到场才能调仪器。`);
  if (action.type === 'reset-instrument') return feedback({ ...s, instrument: freshInstrument(room.instrument), verified: false, hints: 0 },
    'note', '证物台已归零；原件和已经取得的证词仍在卷内。');
  if (s.verified) return s;
  const tool = s.instrument;
  if (action.type === 'verify') {
    const absent = missing([...benchIds, ...access.required.filter(i => !room.clues[i]?.interview)]);
    if (absent !== undefined) return feedback(s, 'gap', gapFor(absent));
    const [kind, text] = verifyInstrument(room, tool);
    return feedback({ ...s, verified: kind === 'record' }, kind, text);
  }
  const adjust = (next: ArchiveInstrument) => feedback({ ...s, instrument: next }, 'note', '台面已调整。觉得能互证了，再按核验。');
  switch (action.type) {
    case 'clock-turn':
      if (tool.kind === 'clock' && (action.delta === -1 || action.delta === 1))
        return adjust({ ...tool, offset: Math.max(-9, Math.min(9, tool.offset + action.delta)) });
      break;
    case 'overlay-shift':
      if (tool.kind === 'overlay' && (action.delta === -1 || action.delta === 1))
        return adjust({ ...tool, shift: Math.max(-3, Math.min(4, tool.shift + action.delta)) });
      break;
    case 'overlay-pin':
      if (tool.kind === 'overlay' && Number.isInteger(action.column) && action.column >= 0 && action.column <= 4) return adjust({ ...tool, pin: action.column });
      break;
    case 'weight-tray':
      if (tool.kind === 'weight' && archiveSlots.includes(action.slot)) return adjust({ ...tool, tray: action.slot });
      break;
    case 'weight-order':
      if (tool.kind === 'weight' && archiveSlots.includes(action.point)) return adjust({ ...tool, order: toggleOrder(tool.order, action.point) });
      break;
    case 'lineage-link':
      if (tool.kind === 'lineage' && archiveSlots.includes(action.copy) && (action.origin === 'notice' || action.origin === 'independent')) {
        const links: typeof tool.links = [...tool.links];
        links[action.copy] = action.origin;
        return adjust({ ...tool, links });
      }
      break;
    case 'lineage-source':
      if (tool.kind === 'lineage' && archiveSlots.includes(action.slot)) return adjust({ ...tool, source: action.slot });
      break;
    case 'imprint-plate':
      if (tool.kind === 'imprint' && archiveSlots.includes(action.slot)) return adjust({ ...tool, plate: action.slot });
      break;
    case 'imprint-turn':
      if (tool.kind === 'imprint' && (action.delta === -1 || action.delta === 1)) return adjust({ ...tool, turn: (tool.turn + action.delta + 6) % 6 });
      break;
    case 'dispatch-slot':
      if (tool.kind === 'dispatch' && archiveSlots.includes(action.slot)) return adjust({ ...tool, slot: action.slot });
      break;
    case 'dispatch-stop':
      if (tool.kind === 'dispatch' && archiveSlots.includes(action.stop)) return adjust({ ...tool, stops: toggleOrder(tool.stops, action.stop) });
      break;
  }
  return s;
}

// Same mapping for controls and replay: every action is one native button click.
export function archiveActionTestId(action: ArchiveAction): string {
  const op = `archive-${action.type}`;
  switch (action.type) {
    case 'visit': return `${op}-${action.place}`;
    case 'examine': return `${op}-${action.clue}`;
    case 'clock-turn': case 'overlay-shift': case 'imprint-turn': return `${op}-${action.delta < 0 ? 'minus' : 'plus'}`;
    case 'overlay-pin': return `${op}-${action.column}`;
    case 'weight-tray': case 'lineage-source': case 'imprint-plate': case 'dispatch-slot': return `${op}-${action.slot}`;
    case 'weight-order': return `${op}-${action.point}`;
    case 'lineage-link': return `${op}-${action.copy}-${action.origin}`;
    case 'dispatch-stop': return `${op}-${action.stop}`;
    case 'submit': return `${op}-${action.claim}`;
    default: return op;
  }
}

export function proveArchive(spec: ArchiveSpec, part: number, choices: readonly Vote[]): ArchiveAction[] | undefined {
  const room = spec.chapters[part];
  if (!room) return;
  const access = archiveAccess(room, choices), r = room.readings;
  const actions: ArchiveAction[] = [];
  let s = startArchive(spec, part);
  const act = (action: ArchiveAction) => { actions.push(action); s = stepArchive(spec, part, choices, s, action); };
  const visit = (place: Clue['place']) => { if (s.place !== place) act({ type: 'visit', place }); };
  const collect = (interviews: boolean) => {
    for (const id of access.visible) {
      const clue = room.clues[id]!;
      if (clue.interview !== interviews) continue;
      visit(clue.place);
      act({ type: 'examine', clue: id });
      if (!s.filed.includes(id)) return false;
    }
    return true;
  };
  if (!collect(false)) return;
  visit(0);
  switch (room.instrument) {
    case 'clock': {
      const offset = r[1]! - r[0]!;
      for (let i = 0; i < Math.abs(offset); i++) act({ type: 'clock-turn', delta: offset > 0 ? 1 : -1 });
      break;
    }
    case 'overlay': {
      const shift = r[0]! - r[1]!;
      for (let i = 0; i < Math.abs(shift); i++) act({ type: 'overlay-shift', delta: shift > 0 ? 1 : -1 });
      act({ type: 'overlay-pin', column: r[2]! + shift });
      break;
    }
    case 'weight': {
      const slot = weightMatch(r);
      if (slot === undefined) return;
      act({ type: 'weight-tray', slot });
      for (const point of archiveSlots) act({ type: 'weight-order', point });
      break;
    }
    case 'lineage': {
      const slot = originMatch(r);
      if (slot === undefined) return;
      for (const copy of archiveSlots) act({ type: 'lineage-link', copy, origin: 'notice' });
      act({ type: 'lineage-source', slot });
      break;
    }
    case 'imprint': {
      const slot = plateMatch(r);
      if (slot === undefined) return;
      act({ type: 'imprint-plate', slot });
      act({ type: 'imprint-turn', delta: -1 });
      break;
    }
    case 'dispatch': {
      const slot = archiveTideSlot(room);
      if (slot === undefined) return;
      act({ type: 'dispatch-slot', slot });
      for (const stop of dispatchOrder) act({ type: 'dispatch-stop', stop });
      break;
    }
  }
  act({ type: 'verify' });
  if (!s.verified || !collect(true)) return;
  visit(2);
  const claim = archiveTrueClaim(room);
  if (claim === undefined) return;
  act({ type: 'submit', claim });
  if (room.instrument === 'dispatch') {
    for (const place of dispatchOrder) {
      visit(place);
      act({ type: 'handoff' });
    }
    act({ type: 'file-receipt' });
  }
  return s.phase === 'cleared' ? actions : undefined;
}
