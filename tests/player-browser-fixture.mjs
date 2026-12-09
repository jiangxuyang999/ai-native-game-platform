// Companion to M1 --fixture: the real built Web and opaque runner, synthetic loopback artifacts.
// No DB, no fake positive localStorage records, no calls to a live generation service.
import assert from 'node:assert/strict';
import { buildMystery, planMystery } from '../apps/server/src/generation/mystery.ts';
import { enterPlayer } from './player-browser.mjs';

export function makeCheckpointSpec() {
  return buildMystery(planMystery('「夜岗回执」海港的物证调查。机戳 02:17，开船 02:16，分拣钟慢两分。', {}, false));
}

export async function checkSaveAcrossTabs(context, web, spec) {
  const playing = await context.newPage(), waiting = await context.newPage();
  const url = `${web}/games/fixture-checkpoint`, title = spec.title;
  const screen = tab => tab.getByTestId('play-title');
  const save = (scope, notice) => scope.locator(`[data-testid="play-progress"][data-save="${notice}"]`);
  try {
    await waiting.goto(url); await save(screen(waiting), 'none').waitFor();
    assert.equal(await screen(waiting).getByTestId('play-resume').count(), 0);
    await playing.bringToFront();
    await enterPlayer(playing, { title, open: () => playing.goto(url), titleSave: 'none' });
    const frame = playing.getByTestId('play-runner').contentFrame();
    await frame.getByTestId('mystery-flip').click();
    const delta = spec.rooms[0].clockDelta;
    for (let i = 0; i < Math.abs(delta); i++) await frame.getByTestId(delta < 0 ? 'mystery-minus' : 'mystery-plus').click();
    await frame.getByTestId('mystery-pin').click(); await save(playing, 'saved').waitFor();
    assert.equal(await playing.getByTestId('play-state').getAttribute('data-score'), '1');

    // Receiving a storage event may offer Continue, but must not start the already-open tab.
    await waiting.bringToFront();
    await enterPlayer(waiting, { title, action: 'continue', titleSave: 'available', observeIdle: true });
    await save(waiting, 'resumed').waitFor();
    assert.equal(await waiting.getByTestId('play-state').getAttribute('data-score'), '1');

    // Reset from a legitimate title action in the second tab, not a direct storage write.
    await playing.reload(); await save(screen(playing), 'available').waitFor();
    await waiting.reload(); await enterPlayer(waiting, { title, canContinue: true, titleSave: 'available' });
    await save(waiting, 'none').waitFor();
    await playing.bringToFront(); await enterPlayer(playing, { title, titleSave: 'none' });
    assert.equal(await playing.getByTestId('play-state').getAttribute('data-score'), '0');
    return { earnedScore: 1, continuedScore: 1, resetScore: 0, crossTabAvailability: true };
  } finally { await waiting.close(); await playing.close(); }
}
