import { artCell } from '../art/sheets.ts';
import type { Sheet } from '../art/sheets.ts';

export function archiveKit(doc: Document, art?: Sheet) {
  function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, value?: string, id?: string) {
    const node = doc.createElement(tag); if (cls) node.className = cls; if (value !== undefined) node.textContent = value;
    if (id) node.dataset.testid = id; return node;
  }
  function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
    const node = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v)); return node;
  }
  function press(id: string, value: string, run: () => void, cls?: string) {
    const b = el('button', cls, value, id); b.type = 'button'; b.addEventListener('click', run); return b;
  }
  function prop(index: number, cls: string, id?: string) {
    const node = el('canvas', cls, undefined, id); node.width = node.height = 128; node.setAttribute('aria-hidden', 'true');
    const c = node.getContext('2d');
    if (c && art) artCell(c, art, index, 64, 64, 128);
    else if (c) { c.fillStyle = '#cba569'; c.textBaseline = 'middle'; c.textAlign = 'center'; c.font = '76px Georgia, serif'; c.fillText(['◷', '✉', '⚖', '▤'][index] ?? '◇', 64, 62); }
    return node;
  }
  return { doc, el, svg, press, prop };
}
export type ArchiveKit = ReturnType<typeof archiveKit>;
export type DeskPoint = { x: number; y: number };
type Drag = { move: (p: DeskPoint) => void; finish: (p: DeskPoint) => void; cancel: () => void };

// A captured pointer may leave the frame, or a keyboard action may replace the entire desk.
// Previews are reversible; only dropping on a real target (or releasing a dial) dispatches reducer actions.
export function createDeskInput(root: HTMLElement, kit: ArchiveKit) {
  const { doc } = kit, bindings = new WeakMap<Element, (p: DeskPoint) => Drag>();
  let active: { node: HTMLElement; id: number; start: DeskPoint; factory: (p: DeskPoint) => Drag; drag?: Drag } | undefined;
  // SVG presentation attributes keep the cursor-following paper inside the iframe's hash CSP.
  const proxy = kit.svg('svg', { class: 'case-drag-proxy', 'aria-hidden': 'true', focusable: 'false', hidden: '' });
  const slip = kit.svg('g', {});
  const tag = kit.svg('text', { x: 0, y: 0, 'text-anchor': 'middle', 'dominant-baseline': 'middle' });
  slip.append(kit.svg('rect', { x: -68, y: -12, width: 136, height: 24, rx: 3 }), tag);
  proxy.append(slip); root.append(proxy);
  let swallowUntil = 0;
  const clear = (commit?: DeskPoint) => {
    const a = active; if (!a) return; active = undefined;
    if (a.node.hasPointerCapture(a.id)) a.node.releasePointerCapture(a.id);
    if (!a.drag) return;
    swallowUntil = performance.now() + 600; a.node.removeAttribute('data-held');
    if (commit) a.drag.finish(commit); else a.drag.cancel();
  };
  function bind(node: HTMLElement, factory: (p: DeskPoint) => Drag) { node.dataset.gesture = 'true'; bindings.set(node, factory); }
  root.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || active) return;
    swallowUntil = 0;
    const node = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-gesture]') : null;
    const factory = node && bindings.get(node); if (!factory || !node || node.matches(':disabled,[aria-disabled="true"]')) return;
    active = { node, id: e.pointerId, start: { x: e.clientX, y: e.clientY }, factory };
    node.setPointerCapture(e.pointerId);
  });
  function move(e: PointerEvent) {
    const a = active; if (!a || e.pointerId !== a.id) return;
    const p = { x: e.clientX, y: e.clientY };
    if (!a.drag && Math.hypot(p.x - a.start.x, p.y - a.start.y) >= 4) { a.drag = a.factory(a.start); a.node.dataset.held = 'true'; }
    if (a.drag) { e.preventDefault(); a.drag.move(p); }
  }
  root.addEventListener('pointermove', move);
  root.addEventListener('pointerup', e => { if (active?.id === e.pointerId) { move(e); clear({ x: e.clientX, y: e.clientY }); } });
  root.addEventListener('pointercancel', e => { if (active?.id === e.pointerId) clear(); });
  root.addEventListener('lostpointercapture', e => { if (active?.id === e.pointerId && active.node === e.target) clear(); });
  root.addEventListener('keydown', e => { if (active && e.key === 'Escape') { e.preventDefault(); clear(); } });
  root.addEventListener('click', e => {
    if (e.detail && performance.now() < swallowUntil) { e.preventDefault(); e.stopImmediatePropagation(); swallowUntil = 0; }
  }, true);
  function movable(node: HTMLButtonElement, label: string, accepts: (target: string) => boolean, drop: (target: string) => void) {
    bind(node, () => {
      const destinations = [...root.querySelectorAll<HTMLElement>('[data-drop]')].filter(n => accepts(n.dataset.drop!));
      for (const n of destinations) n.dataset.waiting = 'true';
      const letters = Array.from(label);
      tag.textContent = letters.length > 9 ? letters.slice(0, 9).join('') + '…' : label;
      proxy.removeAttribute('hidden');
      const targetAt = (p: DeskPoint) => destinations.find(n => n.contains(doc.elementFromPoint(p.x, p.y)));
      function clean() {
        proxy.setAttribute('hidden', '');
        for (const n of destinations) { delete n.dataset.waiting; delete n.dataset.over; }
      }
      return {
        move(p) {
          const x = Math.max(71, Math.min(p.x, doc.documentElement.clientWidth - 71));
          slip.setAttribute('transform', 'translate(' + x + ' ' + (p.y < 38 ? p.y + 22 : p.y - 22) + ') rotate(-5)');
          const over = targetAt(p);
          for (const n of destinations) n.dataset.over = String(n === over);
        },
        finish(p) { const over = targetAt(p); clean(); if (over) drop(over.dataset.drop!); }, cancel: clean,
      };
    });
  }
  return { bind, movable, cancel: () => clear() };
}
export type DeskInput = ReturnType<typeof createDeskInput>;
