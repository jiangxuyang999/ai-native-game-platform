import type { PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import type { Atmosphere, PlayStats } from './runner-protocol.ts';
import { holdGameClock } from './frame-clock.ts';

// All actions stay in this frame. A HOLD command has no game data, save/advance
// capability or network target. Only a validated game END can end the host session.
export function frameControls(spec: PlaySpec, changed: (state: Atmosphere) => void) {
  const doc = document, events = new AbortController(), opt = { signal: events.signal };
  const dialog = doc.createElement('dialog'); dialog.className = 'frame-hold'; dialog.dataset.testid = 'play-hold';
  const title = doc.createElement('h2'); title.id = 'frame-hold-title'; title.textContent = '游戏已暂停';
  dialog.setAttribute('aria-labelledby', title.id);
  const name = doc.createElement('p'); name.textContent = spec.title;
  const back = doc.createElement('button'); back.type = 'button'; back.dataset.testid = 'play-unpause'; back.textContent = '继续游戏';
  dialog.append(name,title,back); doc.body.append(dialog);
  let last: PlayStats | undefined, previous: Atmosphere | undefined, focus: HTMLElement | null = null, autoHeld = false, closed = false;
  const byId = <E extends HTMLElement>(id: string) => doc.querySelector<E>(`[data-testid="${id}"]`);
  const rogue = () => isRogue(spec) ? byId('rogue-run') : null;
  const grid = () => isCampaign(spec) && spec.family === 'defense' ? byId('grid-runner') : null;
  function nativeHold() {
    // These two live arenas have their own real clocks and resume/step controls.
    // Use those controls, don't cover them with a second pause menu.
    const phase = rogue()?.dataset.phase;
    if (phase === 'fight' || phase === 'pause') return { button: byId<HTMLButtonElement>('rogue-pause'), held: phase === 'pause' };
    if (grid()?.dataset.phase === 'wave') {
      const button = byId<HTMLButtonElement>('grid-pause');
      return { button, held: button?.getAttribute('aria-pressed') === 'true' };
    }
    return null;
  }
  function atmosphere(): Atmosphere {
    const phase = rogue()?.dataset.phase, battle = grid()?.dataset.phase;
    const boss = isCampaign(spec) && spec.family === 'adventure' ? byId('sail-runner')?.dataset.bossPhase : '';
    const rest = phase === 'shop' || (last && 'campaign' in last && last.campaign.phase === 'interlude');
    const danger = battle === 'wave' || boss === 'tell' || boss === 'exposed' ||
      (last && ('defense' in last ? last.defense.phase === 'wave' : 'rogue' in last ? isRogue(spec) && (last.rogue.wave === spec.waves.length || last.hp <= 8) :
        !('campaign' in last || 'mystery' in last) && last.hp <= 1));
    return { paused: dialog.open || !!nativeHold()?.held, mood: rest ? 'rest' : danger ? 'danger' : 'play' };
  }
  function sync() {
    if (closed || !last || last.result !== 'playing') return;
    const value = atmosphere();
    if (value.paused !== previous?.paused || value.mood !== previous?.mood) { previous = value; changed(value); }
  }
  function gameFocus() {
    const node = byId('sail-chart') ?? byId('rogue-canvas') ?? doc.querySelector<HTMLElement>('#arcade:not([hidden]),.campaign-scene__body button:not(:disabled)');
    node?.focus({preventScroll:true});
  }
  function setPaused(hold: boolean) {
    if (closed || !last || last.result !== 'playing') return;
    const local = nativeHold();
    if (!dialog.open && local?.button && !local.button.disabled) {
      if (local.held !== hold) local.button.click();
    } else if (hold && !dialog.open) {
      focus = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : null;
      holdGameClock(true); dialog.showModal(); back.focus({preventScroll:true});
    } else if (!hold && dialog.open) {
      dialog.close(); holdGameClock(false);
      if (focus?.isConnected) focus.focus({preventScroll:true}); else gameFocus();
    }
    sync();
  }
  back.addEventListener('click', () => setPaused(false), opt);
  dialog.addEventListener('cancel', e => { e.preventDefault(); setPaused(false); }, opt);
  window.addEventListener('keydown', e => {
    if (!last || last.result !== 'playing' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) setPaused(!atmosphere().paused); }
  }, { ...opt, capture: true });
  for (const event of ['click','keyup']) doc.addEventListener(event, () => queueMicrotask(sync), opt);
  function visibility() {
    if (!last || last.result !== 'playing') return;
    if (doc.hidden) { autoHeld = !atmosphere().paused; if (autoHeld) setPaused(true); }
    else if (autoHeld) { autoHeld = false; setPaused(false); }
    queueMicrotask(sync);
  }
  doc.addEventListener('visibilitychange', visibility, {...opt, capture:true});
  return { setPaused,
    report(kind: 'READY'|'STATE'|'END', stats: PlayStats) {
      last = stats;
      if (kind === 'READY') { if (doc.hidden) visibility(); else gameFocus(); }
      sync();
    },
    dispose() { closed = true; events.abort(); if (dialog.open) dialog.close(); holdGameClock(false); dialog.remove(); },
  };
}
