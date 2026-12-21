'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');

test('determinism: два независимых прогона 100 дней совпадают', () => {
  const a = Engine.create({ seed: 'det-1', polities: 12 });
  const b = Engine.create({ seed: 'det-1', polities: 12 });
  a.advanceDays(100);
  b.advanceDays(100);
  assert.strictEqual(a.snapshotHash(), b.snapshotHash());
  assert.deepStrictEqual(a.describe(), b.describe());
  assert.deepStrictEqual(a.world.stats, b.world.stats);
});

test('determinism: другой сид — другая история', () => {
  const a = Engine.create({ seed: 'det-1', polities: 12 });
  const c = Engine.create({ seed: 'det-2', polities: 12 });
  a.advanceDays(100);
  c.advanceDays(100);
  assert.notStrictEqual(a.snapshotHash(), c.snapshotHash());
});
