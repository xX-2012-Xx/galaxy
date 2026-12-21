'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');

test('world: создание из сида, состав держав, детерминизм', () => {
  const a = Engine.create({ seed: 'test-world-1', polities: 8 });
  const b = Engine.create({ seed: 'test-world-1', polities: 8 });
  const c = Engine.create({ seed: 'test-world-2', polities: 8 });

  assert.strictEqual(a.world.polities.length, 8);
  assert.ok(a.world.species.length >= 6 && a.world.species.length <= 8, 'видов: ' + a.world.species.length);
  assert.ok(a.world.frontier.length > 0, 'фронтир не пуст');
  assert.ok(a.world.chronicle.length >= 9, 'события основания');
  assert.strictEqual(a.snapshotHash(), b.snapshotHash(), 'один сид → один мир');
  assert.notStrictEqual(a.snapshotHash(), c.snapshotHash(), 'разные сиды → разные миры');

  for (const p of a.world.polities) {
    assert.strictEqual(p.provinces.length, 1);
    assert.strictEqual(p.provinces[0].kind, 'capital');
    assert.ok(p.provinces[0].pop > 0);
    assert.ok(Number.isFinite(p.treasury));
    assert.ok(p.ruler && p.ruler.name && p.ruler.traits);
    assert.ok(p.stability >= 0 && p.stability <= 1 && p.legitimacy >= 0 && p.legitimacy <= 1);
    assert.ok(p.summary && p.summary.pop > 0 && p.summary.military > 0);
    assert.ok(Number.isFinite(p.techMask) && p.techMods && Number.isFinite(p.techMods.production));
    assert.ok(p.research && p.research.targetIdx >= 0, 'цель исследования выбрана');
  }
  const desc = a.describe();
  assert.strictEqual(desc.counts.polities, 8);
  assert.strictEqual(desc.topPolities.length, 6);
  assert.strictEqual(desc.day, 0);
});

test('world: некорректные числовые опции не ломают мир (NaN → значения по умолчанию)', () => {
  const e = Engine.create({ seed: 'test-world-nan', polities: NaN, frontier: NaN, startingTier: NaN, startingPop: NaN });
  assert.strictEqual(e.world.polities.length, 16);
  assert.strictEqual(e.world.frontier.length, 140);
  for (const p of e.world.polities) {
    assert.ok(Number.isFinite(p.provinces[0].pop) && p.provinces[0].pop > 0);
    assert.ok(p.provinces[0].pop === p.provinces[0].pop);
  }
  const zero = Engine.create({ seed: 'test-world-0', polities: 8, frontier: 0 });
  assert.strictEqual(zero.world.frontier.length, 0);
});
