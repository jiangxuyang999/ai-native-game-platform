import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildRogue, planRogue } from '../apps/server/src/generation/rogue/production.ts';
import { repairRogue, reviewRogue } from '../apps/server/src/generation/rogue/workflow.ts';
import { rogueFields, roguePressures, rogueWeapons, rogueWaveRange } from '../packages/runtime/src/rogue/spec.ts';
import { difficulties } from '@starport/contracts';

const fields = { yard: '废料场', glass: '封存温室', lunar: '月背打捞场' };
const threats = { mixed: '混合来袭', rush: '突进潮', crossfire: '远程弹雨' };
const starters = { sweep: '横扫', repeater: '连射', arc: '链弧', mortar: '爆破' };
const result = { method: 'bounded reviewer matrix, no browser or human input', firstPass: 0, repaired: [], rejected: [], cases: 0 };
for (const field of rogueFields) for (const pressure of roguePressures) for (const start of rogueWeapons)
  for (const difficulty of difficulties) for (const repairs of [true, false])
    for (let length = rogueWaveRange.min; length <= rogueWaveRange.max; length++) {
      const prompt = `做个${fields[field]}肉鸽，开局${starters[start]}，${length}波，${threats[pressure]}，${repairs?'允许':'禁止'}维修。`;
      const plan = planRogue(prompt, { difficulty }, false);
      assert.deepEqual([plan.field, plan.pressure, plan.start, plan.count, plan.repairs], [field, pressure, start, length, repairs]);
      const spec = buildRogue(plan), first = reviewRogue(spec, plan);
      result.cases++;
      if ('spec' in first) { result.firstPass++; continue; }
      const patched = repairRogue(spec, first.issue);
      const second = patched ? reviewRogue(patched, plan) : null;
      const data = { field, pressure, start, difficulty, repairs, length, first: first.issue };
      if (second && 'spec' in second) result.repaired.push(data);
      else result.rejected.push({ ...data, second: second?.issue ?? null });
    }
assert.equal(result.cases, 3 * 3 * 4 * 3 * 2 * 9);
assert.equal(result.firstPass + result.repaired.length + result.rejected.length, result.cases);
const output = new URL('../.local/rogue-matrix/', import.meta.url);
await mkdir(output, { recursive: true });
const receipt = new URL('coverage.json', output);
await writeFile(receipt, JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({ cases: result.cases, firstPass: result.firstPass, repaired: result.repaired.length, rejected: result.rejected.length,
  firstRejected: result.rejected[0], receipt: fileURLToPath(receipt) },null,2));
