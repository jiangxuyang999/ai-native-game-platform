import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { artifactBudget } from '@starport/contracts';
import { buildArchiveCampaign } from '../apps/server/src/generation/campaign/archive-content.ts';
import {
  archiveAccess, archiveActionTestId, archiveClockSeal, archiveTrueClaim, proveArchive, startArchive, stepArchive,
} from '../packages/runtime/src/campaign/archive.ts';
import type { ArchiveAction, ArchiveState } from '../packages/runtime/src/campaign/archive.ts';
import { advanceJourney, clearJourney, endingOf, launchJourney, parseCampaignCheckpoint } from '../packages/runtime/src/campaign/journey.ts';
import type { Vote } from '../packages/runtime/src/campaign/journey.ts';
import { archiveOps, campaignForks, campaignSchema, validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import type { ArchiveSpec } from '../packages/runtime/src/campaign/spec.ts';

const base = {
  schema: campaignSchema, title: '星环快递：查无此街', instructions: '回访原件；核验台面，提交可证伪的事实。',
  seed: 20261208, style: 'moss', difficulty: 'normal', palette: 'tide', player: {},
} as const;
const fast = [129, 133, 137, 136] as const;
const slow = [129, 127, 137, 136] as const;
function make(feature: Vote = 0, clock?: readonly [number, number, number, number]) {
  const flavor = { feature, canonical: true, setting: '星港', ...(clock ? { clock } : {}) };
  const built = buildArchiveCampaign(base, flavor);
  const json = JSON.stringify(built);
  assert.ok(Buffer.byteLength(json) <= artifactBudget.jsonBytes);
  const checked = validateCampaignSpec(JSON.parse(json));
  assert.equal(checked.family, 'mystery');
  assert.deepEqual(checked, built);
  return checked;
}
const getWitness = (spec: ArchiveSpec, part: number, votes: readonly Vote[] = []): ArchiveAction[] => {
  const witness = proveArchive(spec, part, votes);
  assert.ok(witness, `missing witness: ${part} / ${votes}`);
  assert.deepEqual(JSON.parse(JSON.stringify(witness)), witness);
  return witness;
};
const replay = (spec: ArchiveSpec, part: number, votes: readonly Vote[], actions: readonly ArchiveAction[], state = startArchive(spec, part)) =>
  actions.reduce((s, action) => stepArchive(spec, part, votes, s, action), state);
const split = (witness: ArchiveAction[]) => ({
  verify: witness.findIndex(a => a.type === 'verify'), submit: witness.findIndex(a => a.type === 'submit'),
  firstTool: witness.findIndex(a => /^(?:clock|overlay|weight|lineage|imprint|dispatch)-/u.test(a.type)),
});

const paths: Vote[][] = Array.from({ length: 8 }, (_, n) => [(n & 1) as Vote, ((n >> 1) & 1) as Vote, ((n >> 2) & 1) as Vote]);
test('strict six-case packets certify all earlier fork votes and reach both journey endings', () => {
  for (const feature of [0, 1] as const) {
    const spec = make(feature);
    assert.deepEqual(spec.chapters.map(ch => ch.instrument), [...archiveOps]);
    assert.deepEqual(campaignForks(spec), [1, 3, 4]);
    assert.deepEqual(make(feature), spec);
    for (const path of paths) {
      let j = launchJourney(), fork = 0;
      for (const [part, room] of spec.chapters.entries()) {
        assert.equal(j.part, part);
        const witness = getWitness(spec, part, j.choices);
        const places = new Set([0, ...witness.flatMap(a => a.type === 'visit' ? [a.place] : [])]);
        assert.deepEqual([...places].sort(), [0, 1, 2]);
        const cleared = replay(spec, part, j.choices, witness);
        assert.equal(cleared.phase, 'cleared');
        assert.ok(cleared.filed.length >= 6);
        assert.ok(cleared.filed.some(id => room.clues[id]!.interview));
        j = clearJourney(spec, j);
        assert.deepEqual(parseCampaignCheckpoint(JSON.parse(JSON.stringify(j)), spec), j);
        if (j.phase === 'interlude') j = advanceJourney(spec, j, room.fork ? path[fork++] : undefined);
      }
      assert.deepEqual(j.choices, path);
      assert.equal(j.phase, 'ending');
      assert.equal(endingOf(spec, j.choices), path[2]);
    }
  }
});

test('flavor clock A/B holds the stamp, boat and later cases fixed; the same verdict is contradicted', () => {
  const first = make(0, fast), second = make(0, slow);
  assert.deepEqual(first.chapters[0]!.readings, [...fast]);
  assert.deepEqual(second.chapters[0]!.readings, [...slow]);
  assert.deepEqual(first.chapters.slice(1), second.chapters.slice(1));
  assert.deepEqual(make(0).chapters[0], make(1).chapters[0]);
  assert.notDeepEqual(make(0).chapters.slice(1), make(1).chapters.slice(1));
  assert.equal(archiveClockSeal(first.chapters[0]!, 4), 133);
  assert.equal(archiveClockSeal(second.chapters[0]!, -2), 139);
  assert.match(first.chapters[0]!.closing, /早于/u);
  assert.match(second.chapters[0]!.closing, /晚于/u);
  const submit = { type: 'submit', claim: 0 } as const;
  const prepare = (spec: ArchiveSpec) => {
    const w = getWitness(spec, 0);
    return replay(spec, 0, [], w.slice(0, split(w).submit));
  };
  assert.equal(stepArchive(first, 0, [], prepare(first), submit).phase, 'cleared');
  const ready = prepare(second);
  const wrong = stepArchive(second, 0, [], ready, submit);
  assert.equal(wrong.feedback.kind, 'contradiction');
  assert.match(wrong.feedback.text, /02:19.*02:16/u);
  assert.deepEqual(wrong.filed, ready.filed);
  assert.equal(stepArchive(second, 0, [], wrong, { type: 'submit', claim: 1 }).phase, 'cleared');
});

test('every case requires a local visit, original chain, verified instrument and a gated return interview', () => {
  const spec = make();
  for (let part = 0; part < spec.chapters.length; part++) {
    const room = spec.chapters[part]!, w = getWitness(spec, part), { verify, submit } = split(w);
    const claim = archiveTrueClaim(room)!;
    const outside = room.clues.findIndex(c => c.place !== 0 && !c.interview);
    const missing = stepArchive(spec, part, [], startArchive(spec, part), { type: 'examine', clue: outside });
    assert.equal(missing.feedback.kind, 'gap');
    assert.deepEqual(missing.filed, []);
    const guessed = replay(spec, part, [], [{ type: 'visit', place: 2 }, { type: 'submit', claim }]);
    assert.equal(guessed.phase, 'investigate');
    assert.equal(guessed.feedback.kind, 'gap');
    const interviewId = room.clues.findIndex(c => c.interview), where = room.clues[interviewId]!.place;
    const beforeProof = replay(spec, part, [], w.slice(0, verify));
    const blocked = replay(spec, part, [], [{ type: 'visit', place: where }, { type: 'examine', clue: interviewId }], beforeProof);
    assert.equal(blocked.feedback.kind, 'gap');
    assert.match(blocked.feedback.text, /带经证物台核验/u);
    assert.ok(!blocked.filed.includes(interviewId));
    const verified = replay(spec, part, [], w.slice(0, verify + 1));
    const noInterview = replay(spec, part, [], [{ type: 'visit', place: 2 }, { type: 'submit', claim }], verified);
    assert.equal(noInterview.phase, 'investigate');
    assert.equal(noInterview.feedback.kind, 'gap');
    const ready = replay(spec, part, [], w.slice(0, submit));
    const bad = stepArchive(spec, part, [], ready, { type: 'submit', claim: part === 0 ? 2 : claim === 0 ? 1 : 0 });
    assert.equal(bad.phase, 'investigate');
    assert.equal(bad.feedback.kind, 'contradiction');
    assert.deepEqual(bad.filed, ready.filed);
    assert.equal(bad.verified, true);
    assert.equal(replay(spec, part, [], w.slice(submit), bad).phase, 'cleared');
  }
});

test('each physical instrument rejects a false configuration without erasing evidence, and can be reset', () => {
  const spec = make();
  const faults: ArchiveAction[][][] = [
    [[{ type: 'clock-turn', delta: 1 }]],
    [[{ type: 'overlay-shift', delta: -1 }], [{ type: 'overlay-pin', column: 2 }]],
    [[{ type: 'weight-tray', slot: 0 }], [{ type: 'weight-order', point: 0 }, { type: 'weight-order', point: 0 }]],
    [[{ type: 'lineage-link', copy: 1, origin: 'independent' }], [{ type: 'lineage-source', slot: 0 }]],
    [[{ type: 'imprint-turn', delta: 1 }], [{ type: 'imprint-plate', slot: 0 }]],
    [[{ type: 'dispatch-slot', slot: 0 }], [{ type: 'dispatch-slot', slot: 2 }], [{ type: 'dispatch-stop', stop: 0 }, { type: 'dispatch-stop', stop: 0 }]],
  ];
  for (let part = 0; part < spec.chapters.length; part++) {
    const w = getWitness(spec, part), { verify, firstTool } = split(w);
    const ready = replay(spec, part, [], w.slice(0, verify));
    for (const errors of faults[part]!) {
      const invalid = replay(spec, part, [], [...errors, { type: 'verify' }], ready);
      assert.equal(invalid.feedback.kind, 'contradiction', `part ${part} / ${JSON.stringify(errors)}`);
      assert.equal(invalid.verified, false);
      assert.deepEqual(invalid.filed, ready.filed);
      const reset = stepArchive(spec, part, [], invalid, { type: 'reset-instrument' });
      assert.deepEqual(reset.instrument, startArchive(spec, part).instrument);
      assert.deepEqual(reset.filed, ready.filed);
      const cleared = replay(spec, part, [], w.slice(firstTool), reset);
      assert.equal(cleared.phase, 'cleared');
    }
    const cleanSlate = stepArchive(spec, part, [], ready, { type: 'reset-case' });
    assert.deepEqual(cleanSlate, startArchive(spec, part));
  }
});

test('privacy and custody votes require different actual originals, not just different narration', () => {
  const spec = make();
  for (const [part, left, right] of [
    [3, [0], [1]], [4, [0, 0], [0, 1]], [5, [0, 0, 0], [0, 0, 1]],
  ] as const) {
    const room = spec.chapters[part]!;
    const one = getWitness(spec, part, left), two = getWitness(spec, part, right);
    const oneEvidence = one.flatMap(a => a.type === 'examine' ? [a.clue] : []), twoEvidence = two.flatMap(a => a.type === 'examine' ? [a.clue] : []);
    assert.notDeepEqual(oneEvidence, twoEvidence);
    assert.equal(one.find(a => a.type === 'submit')!.claim, two.find(a => a.type === 'submit')!.claim);
    for (const [votes, play] of [[left, one], [right, two]] as const) {
      const needed = archiveAccess(room, votes).required;
      assert.ok(needed.length > 0);
      for (const id of needed) {
        const incomplete = replay(spec, part, votes, play.filter(a => a.type !== 'examine' || a.clue !== id));
        assert.equal(incomplete.phase, 'investigate', `part ${part} allowed skipping proof item ${id}`);
      }
    }
    assert.equal(replay(spec, part, left, two).phase, 'investigate');
    assert.equal(replay(spec, part, right, one).phase, 'investigate');
  }
});

test('the last case locks the fact, requires all three physical handoffs, and only clears on filing the receipt', () => {
  const spec = make(), part = 5, votes = [0, 0, 1] as const, w = getWitness(spec, part, votes);
  const s = replay(spec, part, votes, w.slice(0, split(w).submit + 1));
  assert.equal(s.phase, 'fact-locked');
  assert.equal(s.place, 2);
  assert.equal(s.handoff, 0);
  const impossible = replay(spec, part, votes, [{ type: 'handoff' }, { type: 'file-receipt' }], s);
  assert.equal(impossible.phase, 'fact-locked');
  assert.match(impossible.feedback.text, /不能跳过/u);
  const d = replay(spec, part, votes, w.slice(split(w).submit + 1, -1), s);
  assert.equal(d.handoff, 3);
  assert.equal(d.phase, 'delivered');
  assert.equal(d.place, 2);
  assert.ok(d.filed.includes(8));
  assert.ok(!d.filed.includes(7));
  assert.equal(stepArchive(spec, part, votes, d, { type: 'reset-case' }), d);
  const done = stepArchive(spec, part, votes, d, { type: 'file-receipt' });
  assert.equal(done.phase, 'cleared');
  assert.equal(stepArchive(spec, part, votes, done, { type: 'file-receipt' }), done);
});

// Optional local Chromium/Edge verification. The real view is bundled in memory,
// inside an opaque, hash-CSP frame; no server, downloaded object, or install.
test('browser click replay clears all six cases and a second receipt path under the frame CSP', {
  skip: process.env.ARCHIVE_BROWSER !== '1', timeout: 120_000,
}, async () => {
  const { chromium } = await import('playwright-core');
  const { build } = await import('vite');
  const web = new URL('../apps/web/', import.meta.url);
  const entry = fileURLToPath(new URL('src/play/campaign/archive-view.ts', web));
  const artifact = await build({
    root: fileURLToPath(web), configFile: false, envDir: false, logLevel: 'warn',
    build: { write: false, minify: true, lib: { entry, name: 'ArchiveFixture', formats: ['iife'] }, rolldownOptions: { output: { codeSplitting: false } } },
  });
  const built = Array.isArray(artifact) ? artifact[0] : artifact;
  assert.ok(built && 'output' in built && built.output.length === 1);
  const chunk = built.output[0];
  assert.ok(chunk?.type === 'chunk');
  const script = `${chunk.code}\nwindow.mountCase=(spec,part,votes)=>{window.closeCase?.();document.body.dataset.clears='0';window.closeCase=ArchiveFixture.mountArchive(document.body,spec,part,votes,()=>{document.body.dataset.clears=String(Number(document.body.dataset.clears)+1)});};`;
  const css = (await Promise.all(['src/play/runner-frame.css', 'src/play/campaign/archive.css'].map(file =>
    readFile(new URL(file, web), 'utf8')))).join('\n');
  const lf = (code: string) => code.replace(/\r\n?/gu, '\n');
  const hash = (code: string) => createHash('sha256').update(lf(code)).digest('base64');
  const csp = `default-src 'none'; script-src 'sha256-${hash(script)}'; script-src-attr 'none'; style-src 'sha256-${hash(css)}'; style-src-attr 'none'; connect-src 'none'`;
  const frameHTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${lf(css)}</style></head><body><script>${lf(script)}</script></body></html>`;
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-networking'], ...(process.env.BROWSER_EXECUTABLE
    ? { executablePath: process.env.BROWSER_EXECUTABLE } : { channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined) }) });
  try {
    const context = await browser.newContext({ offline: true, viewport: { width: 1024, height: 720 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if (/violat.*Content Security Policy/u.test(msg.text())) errors.push(msg.text()); });
    const fixture = 'https://archive-fixture.invalid/';
    const embedded = frameHTML.replace(/[&"<>]/gu, c => `&#${c.charCodeAt(0)};`);
    await context.route('**/*', route => route.request().url() === fixture
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<iframe sandbox="allow-scripts" width="900" height="560" title="archive fixture" srcdoc="${embedded}"></iframe>` })
      : route.abort());
    await page.goto(fixture);
    const frame = page.frames().find(f => f.parentFrame() !== null)!;
    type Controls = { mountCase: (spec: ArchiveSpec, part: number, votes: readonly Vote[]) => void; closeCase: () => void };
    const target = frame.getByTestId('archive');
    await frame.waitForFunction(() => typeof (window as unknown as Controls).mountCase === 'function');
    const click = (a: ArchiveAction) => frame.getByTestId(archiveActionTestId(a)).click();
    const run = async (spec: ArchiveSpec, part: number, votes: readonly Vote[]) => {
      await frame.evaluate(({ spec, part, votes }) => (window as unknown as Controls).mountCase(spec, part, votes), { spec, part, votes });
      assert.equal(await target.getAttribute('data-instrument'), archiveOps[part]);
      if (part === 0) {
        const original = frame.getByTestId('archive-examine-0');
        const inspection = frame.getByTestId('archive-inspection-mat');
        await original.scrollIntoViewIfNeeded();
        await inspection.scrollIntoViewIfNeeded();
        assert.equal(await frame.getByTestId('archive-count').textContent(), '入卷 0/6');
        assert.equal(await inspection.getByTestId('archive-reading').count(), 0);
        const from = await original.boundingBox(), to = await inspection.boundingBox();
        assert.ok(from && to);
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
        await page.mouse.up();
        assert.equal(await frame.getByTestId('archive-count').textContent(), '入卷 1/6');
        assert.equal(await frame.getByTestId('archive-examine-0').getAttribute('data-filed'), 'true');
        assert.match((await inspection.getByTestId('archive-reading').innerText()), /港钟 02:09，分拣钟 02:13/u);
      }
      const w = getWitness(spec, part, votes), { verify, submit } = split(w);
      for (const [i, a] of w.entries()) {
        if (part === 0 && i === verify) {
          const dial = frame.getByTestId('archive-clock-dial');
          const readout = frame.getByTestId('archive-clock-read');
          const baseOffset = Number(await dial.getAttribute('aria-valuenow'));
          const direction = baseOffset < 7 ? 1 : -1;
          const initialReading = await readout.textContent();
          await dial.press(direction > 0 ? 'ArrowRight' : 'ArrowLeft');
          assert.equal(await dial.getAttribute('aria-valuenow'), String(baseOffset + direction));
          const keyboardReading = await readout.textContent();
          assert.notEqual(keyboardReading, initialReading);
          const bounds = await dial.boundingBox();
          assert.ok(bounds);
          const centerX = bounds.x + bounds.width / 2;
          const centerY = bounds.y + bounds.height * 54 / 128;
          const radius = Math.min(bounds.width, bounds.height) * 0.24;
          const angle = -direction * 12 * Math.PI / 180;
          const startX = centerX, startY = centerY - radius;
          const endX = centerX + Math.sin(angle) * radius, endY = centerY - Math.cos(angle) * radius;
          await page.mouse.move(startX, startY);
          await page.mouse.down();
          await page.mouse.move(endX, endY, { steps: 5 });
          await page.mouse.up();
          assert.equal(await dial.getAttribute('aria-valuenow'), String(baseOffset + direction * 3));
          assert.notEqual(await readout.textContent(), keyboardReading);
          for (let step = 0; step < 3; step++) await dial.press(direction > 0 ? 'ArrowLeft' : 'ArrowRight');
          assert.equal(await dial.getAttribute('aria-valuenow'), String(baseOffset));
          assert.equal(await readout.textContent(), initialReading);
          await click({ type: 'clock-turn', delta: 1 });
          await click({ type: 'verify' });
          assert.equal(await frame.getByTestId('archive-feedback').getAttribute('data-kind'), 'contradiction');
          await click({ type: 'clock-turn', delta: -1 });
        }
        if (part === 0 && i === submit) {
          await click({ type: 'submit', claim: 2 });
          assert.match((await frame.getByTestId('archive-feedback').textContent())!, /登船签收格空白/u);
          if (a.type === 'submit' && a.claim === 1) {
            await click({ type: 'submit', claim: 0 });
            assert.match((await frame.getByTestId('archive-feedback').textContent())!, /02:19.*02:16/u);
            assert.equal(await target.getAttribute('data-phase'), 'investigate');
          }
        }
        if (part === 5 && a.type === 'file-receipt') {
          assert.equal(await target.getAttribute('data-phase'), 'delivered');
          assert.equal(await frame.locator('body').getAttribute('data-clears'), '0');
          assert.match((await frame.getByTestId('archive-receipt').textContent())!, votes[2] === 1 ? /授权的署名证词/u : /住户与证词留白/u);
        }
        await click(a);
      }
      assert.equal(await target.getAttribute('data-phase'), 'cleared');
      assert.equal(await frame.locator('body').getAttribute('data-clears'), '1');
      assert.equal(await target.locator('[style]').count(), 0);
      assert.equal(await target.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      assert.equal(await target.evaluate(node => getComputedStyle(node).display), 'flex');
    };
    const spec = make();
    for (const [part, votes] of [[], [], [0], [0], [0, 0], [0, 0, 0]].entries()) await run(spec, part, votes as Vote[]);
    await page.locator('iframe').evaluate(el => { (el as HTMLIFrameElement).width = '338'; (el as HTMLIFrameElement).height = '416'; });
    const alternate = make(1, slow);
    for (const [part, votes] of [[], [], [1], [1], [1, 1], [1, 1, 1]].entries()) await run(alternate, part, votes as Vote[]);
    await frame.evaluate(() => (window as unknown as Controls).closeCase());
    assert.equal(await target.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
