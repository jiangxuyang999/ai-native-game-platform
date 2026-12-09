import './create-feed.cases.ts'; // Included in the existing create-side unit gate.
import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareCreateIntent, proposeGenre } from '../packages/runtime/src/stage/intent.ts';
import { createSeeds, rogueShowcase } from '../apps/server/src/showcase-inputs.ts';
import { buildRogue, planRogue } from '../apps/server/src/generation/rogue/production.ts';
import { reviewRogue } from '../apps/server/src/generation/rogue/workflow.ts';

const prompts = [
  ['巡过雾湾护送水文员，潮尺调三格。', 'adventure'],
  ['在砂原输电站布塔，优先保护上轨。', 'defense'],
  ['追查钟楼邮局的物证，分拣钟慢两分钟。', 'mystery'],
] as const;

test('interactive prompts default to campaigns without reinterpreting legacy API jobs',()=>{
  for(const [prompt,genre] of prompts){
    assert.equal(proposeGenre(prompt).length,undefined);
    const {decision,preferences}=prepareCreateIntent(prompt,{style:'moss'});
    assert.equal(decision.genre,genre);assert.equal(decision.length,'campaign');assert.equal(decision.error,undefined);
    assert.deepEqual(preferences,{style:'moss',length:'campaign'});
    assert.deepEqual(proposeGenre(prompt,preferences),decision);
    assert.equal(prepareCreateIntent(prompt,{length:'chapter'}).decision.length,'chapter');
    assert.equal(prepareCreateIntent(`${prompt}只做首章。`,{}).decision.length,'chapter');
    assert.equal(prepareCreateIntent(`${prompt}只做首章。`,{length:'campaign'}).decision.error,'conflict');
  }
  const rogue=prepareCreateIntent('做一个月背肉鸽，开局横扫。',{});
  assert.equal(rogue.decision.length,'campaign');assert.equal(rogue.decision.genre,'rogue');
  assert.equal(prepareCreateIntent('做一个月背肉鸽，只做首章。',{}).decision.error,'conflict');
  assert.equal(prepareCreateIntent('做一个 3D 多人赛车',{}).decision.error,'unsupported');
  const arcade=prepareCreateIntent('30 秒内收集 5 颗星，碰到碎片扣血。',{});
  assert.equal(arcade.decision.genre,'arcade');assert.deepEqual(arcade.preferences,{});
});

test('default complete showcase has stable keys and a genuinely finishable lunar rogue',()=>{
  const seeds=createSeeds();
  assert.deepEqual(seeds.map(s=>s.genre),['adventure','defense','mystery','rogue']);
  const legacy=createSeeds('legacy');
  assert.deepEqual(legacy.map(s=>s.genre),['arcade','adventure','defense','mystery']);
  const all=createSeeds('all');
  assert.deepEqual(all,[...legacy,...seeds]);
  assert.equal(new Set(all.map(s=>s.key)).size,all.length);
  const plan=planRogue(rogueShowcase.input.prompt,{},false), spec=buildRogue(plan);
  assert.equal(spec.field,'lunar');assert.equal(spec.waves.length,12);
  const result=reviewRogue(spec,plan);
  assert.ok('spec' in result,JSON.stringify(result));
});
