// Shared by the real Playwright suites. No service, route mock, JS click or game-state injection.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

export async function waitForPlayerState(page, expected = 'ready', timeout) {
  const state = page.getByTestId('play-status');
  await state.and(page.locator(`[data-state="${expected}"], [data-state="error"]`)).waitFor({ state: 'attached', timeout });
  assert.equal(await state.getAttribute('data-state'), expected, 'Unexpected Play state after the title decision');
}

// Fresh entry always requires the real title CTA, even when the game URL is opened directly.
// Continuing a save is a separate explicit decision, never an automatic fallback for Start.
export async function enterPlayer(page, { title, action = 'start', canContinue = action === 'continue',
  open, touch = false, observeIdle = false, capture, titleSave, expectedState = 'ready', timeout } = {}) {
  assert.ok(typeof title === 'string' && title.trim(), 'Expected a title from this catalog entry or verified spec');
  assert.ok(action === 'start' || action === 'continue' && canContinue);
  const screen = page.getByTestId('play-title');
  const start = screen.getByTestId('play-start'), resume = screen.getByTestId('play-resume');
  const cta = action === 'continue' ? resume : start;
  const width = page.viewportSize()?.width, narrow = width && width <= 430;
  const fitsWidth = () => page.evaluate(w => document.documentElement.scrollWidth <= w + 1, width);
  let framesAttached = 0;
  const onFrame = () => { framesAttached++; };
  page.on('frameattached', onFrame);
  try {
    if (open) await open(); // Observe even a transient frame during the card/preview navigation.
    await start.waitFor({ timeout }); // Do not accept the old auto-mounted runner as a title.
    await screen.getByRole('heading', { name: title, exact: true }).waitFor({ timeout });
    assert.equal(await screen.getByTestId('play-status').getAttribute('data-state'), 'title');
    const cover = screen.getByTestId('play-cover');
    await cover.waitFor({ timeout });
    assert.ok(await cover.evaluate(async img => { await img.decode(); return img.naturalWidth > 0 && img.naturalHeight > 0; }));
    if (titleSave) await screen.locator(`[data-testid="play-progress"][data-save="${titleSave}"]`).waitFor({ timeout });
    const checkIdle = async () => {
      assert.equal(await page.locator('iframe').count(), 0, 'A runner mounted before the title decision');
      assert.equal(await page.getByTestId('play-state').count(), 0, 'Live game state appeared before the title decision');
      assert.equal(framesAttached, 0, 'A frame attached transiently while the title was waiting');
    };
    await checkIdle();
    if (observeIdle) {
      // A gameplay key and several normal report intervals must not silently launch the game.
      await page.keyboard.press('ArrowRight');
      await delay(400); // Wall time; some in-game suites deliberately pause the browser clock.
    }
    if (canContinue) await resume.waitFor({ timeout });
    assert.equal(await resume.isVisible() && await resume.isEnabled(), canContinue,
      'Continue must be actionable only for a validated save in this view and identity');
    assert.equal(await page.getByTestId('play-version').isVisible(), false, 'Version receipts belong in diagnostics, not on the title');
    if (narrow) {
      // innerWidth alone can grow to fit overflow on mobile; compare against the emulated device width.
      assert.ok(await fitsWidth(), 'Horizontal overflow on the title');
      await cta.scrollIntoViewIfNeeded();
      const box = await cta.boundingBox();
      assert.ok(box && box.x >= -1 && box.x + box.width <= width + 1, 'Title CTA is clipped horizontally');
    }
    if (capture) await screen.screenshot({ path: capture, animations: 'disabled', timeout });
    await checkIdle();
    assert.equal(await start.isVisible(), true, 'Title disappeared without a decision');
  } finally { page.off('frameattached', onFrame); }
  if (touch) await cta.tap({ timeout }); else await cta.click({ timeout });
  await waitForPlayerState(page, expectedState, timeout);
  await page.getByTestId('play-runner').waitFor({ timeout });
  const hud = page.getByTestId('play-state');
  await hud.waitFor({ state: 'visible', timeout });
  assert.ok((await hud.getAttribute('aria-label'))?.trim(), 'Expected a labeled player-facing HUD');
  const metrics = hud.locator(':scope > div');
  await metrics.nth(1).waitFor({ state: 'visible', timeout });
  assert.ok(await metrics.count() >= 2, 'Expected multiple live gameplay HUD metrics');
  for (const metric of await metrics.all()) {
    const label = metric.locator('dt'), value = metric.locator('dd');
    await label.waitFor({ state: 'visible', timeout });
    await value.waitFor({ state: 'visible', timeout });
    assert.ok((await label.innerText()).trim(), 'Expected each HUD metric to have a label');
    assert.ok((await value.innerText()).trim(), 'Expected each HUD metric to have a live value');
  }
  if (narrow) assert.ok(await fitsWidth(), 'Horizontal overflow after entering the game');
  return { title, action, canContinue, idleKeyChecked: observeIdle, viewportWidth: width };
}
