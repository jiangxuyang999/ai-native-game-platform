import { arrowKeys } from '../../../../packages/runtime/src/index.ts';
import type { ArrowKey } from '../../../../packages/runtime/src/index.ts';

export function arcadeInput(canvas: HTMLCanvasElement, pressed: Set<ArrowKey>, wake: () => void) {
  const arrows = new Set<string>(arrowKeys), physical = new Set<ArrowKey>(), contacts = new Map<number, ArrowKey>();
  const events = new AbortController(), opt = {signal:events.signal};
  let drag: { id: number; x: number; y: number } | null = null;
  const doc = canvas.ownerDocument, pad = doc.createElement('div'); pad.className = 'arcade-pad'; pad.setAttribute('aria-label','飞船方向键'); pad.setAttribute('role','group');
  doc.body.classList.add('arcade-frame'); doc.body.append(pad);
  canvas.setAttribute('aria-label','游戏画布：方向键移动；触屏可拖动或按住下方方向键');
  const buttons = new Map<ArrowKey, HTMLButtonElement>();
  function update() {
    pressed.clear(); for(const k of physical) pressed.add(k); for(const k of contacts.values()) pressed.add(k);
    for(const [k, b] of buttons) b.dataset.down = String(pressed.has(k));
    if (pressed.size) wake();
  }
  function clear() { drag = null; contacts.clear(); physical.clear(); update(); }
  for (const [key, icon, label] of [['ArrowLeft','←','左'],['ArrowUp','↑','上'],['ArrowDown','↓','下'],['ArrowRight','→','右']] as const) {
    const b = doc.createElement('button'); b.type='button'; b.textContent=icon; b.setAttribute('aria-label',`向${label}移动`);
    b.dataset.testid=`arcade-${key.slice(5).toLowerCase()}`; buttons.set(key,b); pad.append(b);
    b.addEventListener('pointerdown', e => {
      if(e.button !== 0) return; e.preventDefault(); canvas.focus({preventScroll:true}); b.setPointerCapture(e.pointerId); contacts.set(e.pointerId,key); update();
    },opt);
    for(const type of ['pointerup','pointercancel','lostpointercapture'] as const) b.addEventListener(type,e=>{contacts.delete(e.pointerId);update();},opt);
    b.addEventListener('keydown',e=>{ if(e.key===' '||e.key==='Enter'){e.preventDefault();physical.add(key);update();} },opt);
    b.addEventListener('keyup',e=>{ if(e.key===' '||e.key==='Enter'){e.preventDefault();physical.delete(key);update();} },opt);
    b.addEventListener('blur',clear,opt);
  }
  canvas.addEventListener('keydown', e => {
    if (!arrows.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); physical.add(e.key as ArrowKey); update();
  },opt);
  canvas.addEventListener('keyup', e => { if(arrows.has(e.key)){e.preventDefault();physical.delete(e.key as ArrowKey);update();} },opt);
  canvas.addEventListener('pointerdown', e => {
    if(e.button!==0) return; canvas.focus({preventScroll:true});
    if (e.pointerType !== 'mouse' && !drag) { e.preventDefault(); canvas.setPointerCapture(e.pointerId); drag={id:e.pointerId,x:e.clientX,y:e.clientY}; }
  },opt);
  canvas.addEventListener('pointermove', e => {
    if (e.pointerId !== drag?.id) return;
    const x=e.clientX-drag.x,y=e.clientY-drag.y;
    if(Math.max(Math.abs(x),Math.abs(y))<7) contacts.delete(e.pointerId);
    else contacts.set(e.pointerId, Math.abs(x)>Math.abs(y) ? x<0?'ArrowLeft':'ArrowRight' : y<0?'ArrowUp':'ArrowDown');
    update();
  },opt);
  for(const type of ['pointerup','pointercancel','lostpointercapture'] as const) canvas.addEventListener(type,e=>{if(drag?.id===e.pointerId){drag=null;contacts.delete(e.pointerId);update();}},opt);
  canvas.addEventListener('blur',clear,opt); window.addEventListener('blur',clear,opt); doc.addEventListener('visibilitychange',clear,opt);
  return { finish() { clear(); for(const b of buttons.values()) b.disabled=true; }, dispose() { events.abort(); clear(); pad.remove(); } };
}
