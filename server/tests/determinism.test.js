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

test('determinism: разбиение времени на куски не меняет мир (макро-шаг от сетки)', () => {
  const a = Engine.create({ seed: 'det-chunk', polities: 10 });
  a.advanceDays(100);
  const b = Engine.create({ seed: 'det-chunk', polities: 10 });
  for (const d of [1, 3, 7, 9, 20, 60]) b.advanceDays(d);
  assert.strictEqual(b.world.t, 100 * 24);
  assert.strictEqual(b.snapshotHash(), a.snapshotHash(), 'куски по целым дням');
  assert.strictEqual(b.world.tickSeq, 10, 'макро-тиков ровно 10');

  // остановка внутри интервала (0.5 дня) не должна сдвигать шаг следующего тика
  const c = Engine.create({ seed: 'det-chunk', polities: 10 });
  c.advanceDays(0.5);
  c.advanceDays(99.5);
  assert.strictEqual(c.snapshotHash(), a.snapshotHash(), 'дробный кусок не меняет мир');

  // реплей с командами не зависит от разбиения времени
  const base = Engine.create({ seed: 'det-chunk-cmd', polities: 8 });
  const baseText = base.snapshotText();
  const e = Engine.restore(baseText);
  e.advanceDays(7);
  e.applyCommand('grant', { polityId: 1, amount: 500 });
  e.advanceDays(13);
  e.applyCommand('tax', { polityId: 1, rate: 0.22 });
  e.advanceDays(11);
  const r = Engine.replay(baseText, e.world.journal, e.world.t);
  assert.strictEqual(r.snapshotHash(), e.snapshotHash(), 'реплей сходится при неровных кусках');
});
