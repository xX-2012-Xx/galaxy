'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');

function checkInvariants(engine) {
  const w = engine.world;
  const ids = new Set();
  for (const p of w.polities) ids.add(p.id);

  for (const p of w.polities) {
    assert.ok(Number.isFinite(p.treasury), 'treasury finite');
    assert.ok(p.treasury > -1e12, 'treasury not absurd');
    assert.ok(p.stability >= 0 && p.stability <= 1, 'stability 0..1');
    assert.ok(p.legitimacy >= 0 && p.legitimacy <= 1, 'legitimacy 0..1');
    assert.ok(p.taxRate >= 0.08 && p.taxRate <= 0.42, 'tax range');
    assert.ok(p.militaryShare >= 0.15 && p.militaryShare <= 0.7, 'militaryShare range');
    assert.ok(p.ruler && p.ruler.name && p.ruler.age > 0, 'ruler exists');
    assert.ok(p.research && Number.isFinite(p.research.points) && p.research.points >= 0, 'research');
    assert.ok(p.provinces.length >= 1, 'at least capital');
    let hasCapital = false;
    for (const prov of p.provinces) {
      assert.ok(prov.kind === 'capital' || prov.kind === 'colony');
      if (prov.kind === 'capital') hasCapital = true;
      assert.ok(Number.isFinite(prov.pop) && prov.pop > 0, 'pop positive');
      assert.ok(prov.pop <= prov.cap * 1.5, 'pop not beyond cap');
      assert.ok(Number.isFinite(prov.cap) && prov.cap > 0);
      assert.ok(prov.hex >= 0 && prov.hex < 14400);
    }
    assert.ok(hasCapital, 'every polity keeps its capital');
    const s = p.summary;
    for (const k of ['pop', 'incomeYear', 'expensesYear', 'balanceYear', 'scienceDay', 'military', 'adminLoad', 'foodStress']) {
      assert.ok(Number.isFinite(s[k]), 'summary.' + k + ' finite');
    }
    const row = w.rel[p.id] || {};
    for (const k in row) {
      const v = row[k];
      assert.ok(v >= -100 && v <= 100, 'relation range');
    }
  }
  for (const war of w.wars) {
    assert.ok(ids.has(war.a) && ids.has(war.b), 'war parties exist');
    assert.ok(war.a !== war.b, 'no self-war');
    assert.ok(Math.abs(war.scoreA) <= 100, 'war score range');
  }
  for (const tr of w.treaties) {
    assert.ok(ids.has(tr.a) && ids.has(tr.b), 'treaty parties exist');
  }
  for (const r of w.ruins) {
    assert.ok(r.name && Number.isFinite(r.planetId));
  }
  let lastId = -1;
  for (const ev of w.chronicle) {
    assert.ok(ev.id > lastId, 'chronicle ids increasing');
    lastId = ev.id;
    assert.ok(Number.isFinite(ev.t) && typeof ev.text === 'string');
  }
}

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
