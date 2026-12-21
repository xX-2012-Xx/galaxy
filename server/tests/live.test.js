'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');
const { checkInvariants } = require('./invariants.js');

test('live: 100 игровых дней без игроков — инварианты и стабильность', () => {
  const t0 = Date.now();
  const e = Engine.create({ seed: 'live-1', polities: 12 });
  e.advanceDays(100);
  const w = e.world;
  assert.strictEqual(w.t, 100 * 24);
  assert.strictEqual(w.tickSeq, 10);
  assert.strictEqual(e.metrics.macroTicks, 10);
  assert.ok(w.chronicle.length >= 13, 'есть события основания');
  checkInvariants(e);
  assert.deepStrictEqual(Engine.restore(e.snapshotText()).describe().stats, e.describe().stats);
  assert.ok(Date.now() - t0 < 8000, '100 дней считаются быстро');
});

test('live: 30 дней и 200 дней — тоже без нарушений инвариантов', () => {
  const e = Engine.create({ seed: 'live-2', polities: 10 });
  e.advanceDays(30);
  checkInvariants(e);
  e.advanceDays(170);
  checkInvariants(e);
  assert.strictEqual(e.world.tickSeq, 20);
});
