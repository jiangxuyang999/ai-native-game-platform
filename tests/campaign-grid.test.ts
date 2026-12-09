import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildGridCampaign } from '../apps/server/src/generation/campaign/grid-content.ts';
import { advanceJourney, clearJourney, endingOf, launchJourney } from '../packages/runtime/src/campaign/journey.ts';
import type { Vote } from '../packages/runtime/src/campaign/journey.ts';
import {
  gridCanShift, gridField, gridHull, gridOnline, gridPower, gridReversed, gridTickMs, gridTowers, gridUnitX,
  proveGrid, startGrid, stepGrid,
} from '../packages/runtime/src/campaign/grid.ts';
import type { GridAction, GridReplayStep, GridState } from '../packages/runtime/src/campaign/grid.ts';
import { campaignForks, campaignSchema, validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import type { GridSpec, Wave } from '../packages/runtime/src/campaign/spec.ts';

const base = {
  schema: campaignSchema, title: '磁暴回廊：借道的雷', instructions: '布塔配电，拦下浪涌，为台呼验码。',
  seed: 78, style: 'indigo', difficulty: 'normal', palette: 'tide', player: {},
} as const;
const build = (difficulty: GridSpec['difficulty'] = 'normal', feature?: Vote) =>
  buildGridCampaign({ ...base, difficulty }, { canonical: feature === undefined, feature: feature ?? 0, setting: '雪站' });
const buy = (lane: 0 | 1, slot: number, tower: keyof typeof gridTowers = 'arc'): GridAction => ({ type: 'buy', lane, slot, tower });
function ticks(state: GridState, count: number): GridState {
  for (let i = 0; i < count; i++) state = stepGrid(state);
  return state;
}
function replay(state: GridState, actions: readonly GridReplayStep[]): GridState {
  for (const action of actions) state = action.type === 'ticks' ? ticks(state, action.count) : stepGrid(state, action);
  return state;
}
function trial({ hostile = [1, 0], armor = [0, 0], signal = [0, 0], reverse = 0, power = 0 }: Partial<Wave> = {}): GridSpec {
  const spec = build(), chapter = spec.chapters[0]!;
  Object.assign(chapter, { slots: [[2, 7, 16], [2, 7, 16]], credits: 8, hull: [3, 3], losses: [0, 0], watts: 4 });
  chapter.waves[0] = { hostile, armor, signal, reverse, power };
  return spec;
}

test('all six authored expeditions validate; a priority variant changes the outcome of an identical layout', () => {
  const a = build('normal', 0), b = build('normal', 1), canonical = build();
  for (const spec of [a, b, canonical]) assert.deepEqual(validateCampaignSpec(JSON.parse(JSON.stringify(spec))), spec);
  assert.deepEqual(canonical.chapters.map(c => c.waves.length), [4, 5, 5, 6, 6, 7]);
  assert.deepEqual(campaignForks(canonical), [0, 2, 4]);
  assert.equal(new Set(canonical.chapters.map(c => JSON.stringify(c.slots))).size, 6);
  assert.equal(new Set(canonical.chapters.map(c => c.name)).size, 6);
  assert.notEqual(canonical.endings[0].detail, canonical.endings[1].detail);
  assert.match(a.chapters[0]!.location, /^雪站/u);
  assert.match(a.chapters[1]!.opening, /上轨接的是呼吸泵/u);
  assert.match(b.chapters[1]!.opening, /下轨接的是呼吸泵/u);
  assert.doesNotThrow(() => validateCampaignSpec(buildGridCampaign(base, { feature: 0, canonical: false, setting: '冰' + '🌘'.repeat(12) })));
  assert.deepEqual(a.chapters.map(c => c.waves), b.chapters.map(c => c.waves));
  assert.deepEqual(a.chapters.map(c => c.slots), b.chapters.map(c => c.slots));
  const proof = proveGrid(b, 0, [])!;
  assert.equal(replay(startGrid(b, 0, []), proof.actions).phase, 'won');
  assert.equal(replay(startGrid(a, 0, []), proof.actions).phase, 'lost');
});

test('prep buys and refunds time-free; layout freezes in combat and a timely live power shift saves the hull', () => {
  const spec = trial();
  const fresh = startGrid(spec, 0, []);
  let state = stepGrid(fresh, buy(0, 2));
  assert.equal(fresh.towers.length, 0);
  assert.equal(state.credits, fresh.credits - gridTowers.arc.cost);
  assert.equal(state.tick, 0);
  assert.equal(stepGrid(state, buy(0, 2, 'piercer')).notice, 'occupied');
  assert.equal(stepGrid(state, buy(0, 5)).notice, 'bad-slot');
  state = stepGrid(state, { type: 'refund', lane: 0, slot: 2 });
  assert.deepEqual([state.credits, state.towers.length, state.tick], [fresh.credits, 0, 0]);
  state = replay(state, [buy(0, 2), buy(1, 2, 'piercer')]);
  assert.equal(stepGrid(state, buy(0, 7, 'reply')).notice, 'no-credit');
  state = replay(state, [{ type: 'power', lane: 1 }, { type: 'start' }]);
  assert.equal(stepGrid(state, buy(0, 7)).notice, 'locked');
  assert.equal(stepGrid(state, { type: 'refund', lane: 0, slot: 2 }).notice, 'locked');
  assert.equal(ticks(state, 50).failure?.reason, 'hull');
  const visible = stepGrid(state);
  assert.equal(visible.battle?.[0].units[0]?.progress, 5);
  const shifted = stepGrid(visible, { type: 'power', lane: 0 });
  assert.deepEqual(gridPower(shifted), [2, 2]);
  assert.equal(shifted.tick, visible.tick);
  assert.equal(gridCanShift(shifted, 1), false);
  assert.equal(stepGrid(shifted, { type: 'power', lane: 1 }).upper, shifted.upper);
  const result = ticks(shifted, 50);
  assert.deepEqual(result.receipts[0]?.stopped, [1, 0]);
  assert.deepEqual(result.receipts[0]?.leaked, [0, 0]);
  assert.equal(result.phase, 'prep');
  assert.equal(result.credits, shifted.credits + 2);
});

test('the first powered tower follows ingress direction; armored enemies reward piercing more than indiscriminate arcs', () => {
  for (const reverse of [0, 1]) {
    const state = replay(startGrid(trial({ reverse }), 0, []), [buy(0, 2), buy(0, 16), { type: 'start' }]);
    assert.equal(gridOnline(state)[0][0]?.slot, reverse ? 16 : 2);
    const moved = stepGrid(replay(startGrid(trial({ reverse }), 0, []), [{ type: 'start' }]));
    assert.equal(gridUnitX(moved.battle![0].units[0]!, Boolean(reverse)), reverse ? 17.5 : 0.5);
  }
  const packed = trial({ hostile: [0, 0], armor: [1, 0] });
  packed.difficulty = 'hard';
  packed.chapters[0]!.slots[0][0] = 1;
  const arc = replay(startGrid(packed, 0, []), [buy(0, 1), { type: 'start' }, { type: 'ticks', count: 90 }]);
  const piercing = replay(startGrid(packed, 0, []), [buy(0, 1, 'piercer'), { type: 'start' }, { type: 'ticks', count: 90 }]);
  assert.equal(arc.failure?.reason, 'hull');
  assert.equal(arc.leaks[0], 2);
  assert.equal(piercing.receipts[0]?.stopped[0], 1);
});

test('ally signal loss is real; correct answer/reply placement is safe in both directions', () => {
  for (const reverse of [0, 1]) {
    const start = startGrid(trial({ signal: [1, 0], reverse }), 0, []);
    const near = reverse ? 16 : 2, far = reverse ? 2 : 16;
    const a = [{ type: 'power', lane: 0 }] as const;
    const run = (...build: GridAction[]) => replay(start, [...a, ...build, { type: 'start' }, { type: 'ticks', count: 90 }]);
    assert.equal(run(buy(0, near), buy(0, far, 'reply')).failure?.reason, 'signal-hit');
    assert.equal(run(buy(0, 7, 'piercer')).failure?.reason, 'signal-missed');
    const safe = run(buy(0, near, 'reply'), buy(0, 7));
    assert.deepEqual(safe.receipts[0], { wave: 0, stopped: [1, 0], leaked: [0, 0], delivered: [1, 0] });
    assert.equal(run(buy(0, 7, 'piercer'), buy(0, far, 'reply')).receipts[0]?.delivered[0], 1);
  }
});

test('interlude decisions alter actual fields through the finale; retry resets only the current expedition', () => {
  const spec = build();
  const relay = gridField(spec, 1, [0]), shells = gridField(spec, 1, [1]);
  assert.equal(relay.waves[0]!.watts, shells.waves[0]!.watts + 1);
  assert.equal(shells.hull[0], relay.hull[0] + 1);
  assert.equal(shells.losses[1], 0, 'the clinic must stay pristine');
  const mirror = gridField(spec, 3, [0, 0]), repair = gridField(spec, 3, [0, 1]);
  assert.equal(mirror.replyBonus, 1);
  assert.equal(repair.credits, mirror.credits + 2);
  assert.ok(mirror.waves.every((w, i) => gridReversed(w, 1) !== gridReversed(repair.waves[i]!, 1)));
  const shared = gridField(spec, 5, [1, 0, 0]), local = gridField(spec, 5, [1, 0, 1]);
  assert.deepEqual(shared.waves.at(-1)?.signal, [4, 0]);
  assert.deepEqual(local.waves.at(-1)?.signal, [2, 2]);
  assert.equal(shared.waves.at(-1)!.watts, local.waves.at(-1)!.watts + 2);
  assert.equal(local.waves.at(-1)?.reserve, 2);
  assert.notEqual(gridReversed(shared.waves.at(-1)!, 0), gridReversed(local.waves.at(-1)!, 0));
  let journey = launchJourney();
  for (let i = 0; i < 5; i++) journey = advanceJourney(spec, clearJourney(spec, journey), i % 2 === 0 ? 1 : undefined);
  assert.deepEqual(journey.choices, [1, 1, 1]);
  const passed = structuredClone(journey);
  assert.equal(passed.part, 5);
  const fresh = startGrid(spec, journey.part, journey.choices);
  const lost = replay(fresh, [{ type: 'start' }, { type: 'ticks', count: 150 }]);
  assert.equal(lost.phase, 'lost');
  assert.equal(stepGrid(lost).phase, 'lost');
  const retry = stepGrid(lost, { type: 'retry' });
  assert.deepEqual(retry, fresh);
  assert.equal(retry.field, fresh.field);
  assert.deepEqual(journey, passed);
  assert.equal(endingOf(spec, journey.choices), 1);
  assert.equal(endingOf(spec, [1, 1, 0]), 0);
});

test('a JSON player replay clears every branch prefix for each difficulty and protection priority', () => {
  const used = new Set<string>();
  let paths = 0;
  for (const difficulty of ['relaxed', 'normal', 'hard'] as const) for (const feature of [undefined, 0, 1] as const) {
    const spec = validateCampaignSpec(build(difficulty, feature));
    assert.equal(spec.family, 'defense');
    for (const [part] of spec.chapters.entries()) {
      const branches = campaignForks(spec).filter(i => i < part).length;
      for (let mask = 0; mask < (1 << branches); mask++) {
        const choices = Array.from({ length: branches }, (_, i) => ((mask >> i) & 1) as Vote);
        const proof = proveGrid(spec, part, choices);
        assert.ok(proof, `${difficulty}/${feature}: ${part}/${choices}`);
        const actions: GridReplayStep[] = JSON.parse(JSON.stringify(proof.actions));
        const initial = startGrid(spec, part, choices);
        const final = replay(initial, actions);
        assert.equal(final.phase, 'won');
        assert.equal(final.tick, proof.ticks);
        assert.deepEqual(gridHull(final), proof.hull);
        assert.deepEqual(final.receipts, proof.receipts);
        assert.equal(final.receipts.length, initial.field.waves.length);
        for (const [i, receipt] of final.receipts.entries()) {
          assert.deepEqual(receipt.delivered, initial.field.waves[i]!.signal, 'all predicted calls made it out');
        }
        for (const action of actions) used.add(action.type === 'buy' ? action.tower : action.type);
        paths++;
      }
    }
  }
  assert.equal(paths, 189);
  assert.deepEqual([...used].sort(), ['arc', 'piercer', 'power', 'refund', 'reply', 'start', 'ticks']);
});

// Optional real-browser sidecar replay, no API, database, network or app wiring needed:
// set GRID_BROWSER to an installed Edge/Chromium binary and run this same test file.
const browserPath = process.env.GRID_BROWSER;
test('browser: replay all six expeditions through the real controls in an opaque CSP iframe', { skip: !browserPath, timeout: 75_000 }, async () => {
  const { build: bundle } = await import('vite');
  const { chromium } = await import('playwright-core');
  const gridView = fileURLToPath(new URL('../apps/web/src/play/campaign/grid-view.ts', import.meta.url));
  const result = await bundle({
    configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
    build: { write: false, minify: true, lib: { entry: gridView, name: 'GridSidecarFixture', formats: ['iife'] } },
  });
  const output = Array.isArray(result) ? result.flatMap(r => r.output) : 'output' in result ? result.output : [];
  assert.equal(output.length, 1);
  const chunk = output[0];
  assert.ok(chunk?.type === 'chunk');
  const script = `${chunk.code}
    const app = document.getElementById('app');
    const {spec, part, choices} = JSON.parse(document.getElementById('config').textContent);
    GridSidecarFixture.mountGrid(app, spec, part, choices, () => { app.dataset.clears = String(Number(app.dataset.clears) + 1); });
  `.replace(/\r\n?/gu, '\n');
  const css = (await readFile(new URL('../apps/web/src/play/campaign/grid.css', import.meta.url), 'utf8')).replace(/\r\n?/gu, '\n');
  const digest = (s: string) => createHash('sha256').update(s).digest('base64');
  const csp = `default-src 'none'; script-src 'sha256-${digest(script)}'; style-src 'sha256-${digest(css)}'; style-src-attr 'none'; connect-src 'none'`;
  const escaped = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const browser = await chromium.launch({ executablePath: browserPath, args: ['--no-first-run', '--disable-background-networking', '--disable-component-update'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1_000);
    // A routed loopback origin requires neither a listening server nor network egress.
    const fixture = 'http://127.0.0.1:4179/grid-test';
    await page.route(fixture, route => route.fulfill({ contentType: 'text/html', body: '<iframe title="grid" sandbox="allow-scripts" width="380" height="820"></iframe>' }));
    await page.goto(fixture);
    const frame = page.frameLocator('iframe');
    const control = (id: string) => frame.getByTestId(id);
    const click = async (id: string) => {
      const el = control(id);
      assert.ok(await el.isEnabled(), id);
      await el.evaluate(node => (node as HTMLButtonElement).click());
    };
    const liveSpec = build();
    Object.assign(liveSpec.chapters[0]!, {
      slots: [[4], [4]], credits: 8, hull: [3, 3], losses: [0, 0], watts: 4,
      waves: [
        { hostile: [0, 0], armor: [0, 0], signal: [0, 0], reverse: 0, power: 0 },
        { hostile: [0, 0], armor: [1, 0], signal: [0, 0], reverse: 0, power: 0 },
      ],
    });
    const liveHtml = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
      `<meta http-equiv="Content-Security-Policy" content="${csp}"><style>${css}</style>` +
      `<div id="config" hidden>${escaped(JSON.stringify({ spec: liveSpec, part: 0, choices: [] }))}</div>` +
      `<main id="app" data-clears="0"></main><script>${script}</script>`;
    await page.locator('iframe').evaluate((el, source) => { (el as HTMLIFrameElement).srcdoc = source; }, liveHtml);
    const liveRoot = control('grid-runner');
    await liveRoot.waitFor({ state: 'visible' });
    await click('grid-slot-0-4');
    await click('grid-buy-piercer');
    await click('grid-upgrade');
    assert.equal(await control('grid-credits').textContent(), '电荷 1');
    assert.equal(await control('grid-slot-0-4').getAttribute('data-power'), 'off');
    await click('grid-start');
    await page.clock.runFor(gridTickMs);
    assert.equal(await liveRoot.getAttribute('data-phase'), 'prep');
    assert.equal(await liveRoot.getAttribute('data-wave'), '2');
    assert.equal(await control('grid-credits').textContent(), '电荷 3');
    assert.match((await control('grid-status').textContent())!, /补给 \+2 电荷/u);
    assert.match((await control('grid-preview-0').textContent())!, /装甲 1/u);
    await click('grid-start');
    const map = control('grid-map');
    const beforeMovement = await map.evaluate(node => (node as HTMLCanvasElement).toDataURL());
    await page.clock.runFor(gridTickMs);
    assert.notEqual(await map.evaluate(node => (node as HTMLCanvasElement).toDataURL()), beforeMovement,
      'the in-flight armored unit must be painted into the actual track');
    assert.equal(await control('grid-slot-0-4').getAttribute('data-power'), 'off');
    assert.match((await control('grid-receipt').textContent())!, /已截 0/u);
    await click('grid-power-0');
    assert.equal(await control('grid-slot-0-4').getAttribute('data-power'), 'on');
    assert.equal(await control('grid-watts-0').textContent(), '3/3 W');
    await page.clock.runFor(gridTickMs);
    assert.equal(await liveRoot.getAttribute('data-phase'), 'won');
    assert.match((await control('grid-receipt').textContent())!, /截 1 \/ 0/u);
    assert.equal(await control('grid-hull-0').textContent(), '壳 3/3 · 须零损');

    const spec = build(), route = [0, 0, 1] as const;
    let journey = launchJourney();
    for (const [part, chapter] of spec.chapters.entries()) {
      const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
        `<meta http-equiv="Content-Security-Policy" content="${csp}"><style>${css}</style>` +
        `<div id="config" hidden>${escaped(JSON.stringify({ spec, part, choices: journey.choices }))}</div>` +
        `<main id="app" data-clears="0"></main><script>${script}</script>`;
      await page.locator('iframe').evaluate((el, source) => { (el as HTMLIFrameElement).srcdoc = source; }, html);
      const root = control('grid-runner');
      await root.waitFor({ state: 'visible' });
      assert.equal(await root.getAttribute('data-phase'), 'prep');
      assert.equal(await root.evaluate(el => getComputedStyle(el).display), 'grid');
      assert.equal(await root.evaluate(el => el.scrollWidth <= el.clientWidth && !el.querySelector('[style]')), true);
      if (part === 0) {
        const release = await control('grid-start').boundingBox();
        assert.ok(release);
        await page.touchscreen.tap(release.x + release.width / 2, release.y + release.height / 2);
        await page.clock.runFor(gridTickMs);
        assert.equal(await root.getAttribute('data-tick'), '1');
        await click('grid-pause');
        await page.clock.runFor(gridTickMs * 10);
        assert.equal(await root.getAttribute('data-tick'), '1');
        await click('grid-pause');
        await page.clock.runFor(gridTickMs * 120);
        assert.equal(await root.getAttribute('data-phase'), 'lost');
        await click('grid-retry');
        assert.equal(await root.getAttribute('data-wave'), '1');
        assert.equal(await root.getAttribute('data-tick'), '0');
        assert.equal(await frame.locator('#app').getAttribute('data-clears'), '0');
      }
      const proof = proveGrid(spec, part, journey.choices)!;
      for (const action of proof.actions) switch (action.type) {
        case 'buy': case 'refund':
          await click(`grid-slot-${action.lane}-${action.slot}`);
          await click(action.type === 'buy' ? `grid-buy-${action.tower}` : 'grid-refund');
          break;
        case 'power': await click(`grid-power-${action.lane}`); break;
        case 'start': await click('grid-start'); break;
        case 'retry': await click('grid-retry'); break;
        case 'ticks': await page.clock.runFor(action.count * gridTickMs); break;
      }
      assert.equal(await root.getAttribute('data-phase'), 'won', chapter.name);
      assert.equal(await root.getAttribute('data-tick'), String(proof.ticks));
      assert.equal(await frame.locator('#app').getAttribute('data-clears'), '1');
      journey = clearJourney(spec, journey);
      if (journey.phase === 'interlude') journey = advanceJourney(spec, journey, chapter.fork ? route[journey.choices.length] : undefined);
    }
    assert.equal(journey.phase, 'ending');
    assert.equal(endingOf(spec, journey.choices), 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
