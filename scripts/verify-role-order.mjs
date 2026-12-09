import assert from 'node:assert/strict';

const tuple = ({stage, role, outcome}) => [stage, role, outcome];
const originalSuccess = [ ['plan','system','queued'], ['plan','planner','started'], ['plan','planner','ok'],
  ['build','builder','started'], ['build','builder','ok'], ['validate','reviewer','started'], ['validate','reviewer','ok'],
  ['store','worker','started'], ['store','worker','ok'], ['done','worker','ok'] ];

// Assert both the actual independent art direction pair and its exact handoff position.
export function assertArtHandoff(events) {
  const order = events.map(tuple);
  const pair = [['plan','artdirector','started'], ['plan','artdirector','ok']];
  assert.deepEqual(order.filter(([, role]) => role === 'artdirector'), pair);
  const at = events.findIndex(e => e.stage === 'plan' && e.role === 'planner' && e.outcome === 'ok');
  assert.ok(at >= 0);
  assert.deepEqual(order.slice(at, at + 4), [['plan','planner','ok'], ...pair, ['build','builder','started']]);
  const kit = events[at + 2].outputSummary?.kitLabel;
  assert.ok(typeof kit === 'string' && kit.trim(), 'The art director must deliver the selected kit');
  assert.equal(events[at + 3].inputSummary?.kitLabel, kit, 'The builder must receive that same kit');
  return order;
}

export function assertUnrepairedFlow(events) {
  const order = assertArtHandoff(events);
  assert.deepEqual(order.filter(([, role]) => role !== 'artdirector'), originalSuccess);
  // Full campaign/rogue builders receive the whole original plan plus the actual art handoff.
  const plan = events.find(e => e.role === 'planner' && e.outcome === 'ok').outputSummary;
  const kitLabel = events.find(e => e.role === 'artdirector' && e.outcome === 'ok').outputSummary.kitLabel;
  assert.deepEqual(events.find(e => e.role === 'builder' && e.outcome === 'started').inputSummary, { ...plan, kitLabel });
  return order; // Receipts include the new node, not just the legacy projection.
}
