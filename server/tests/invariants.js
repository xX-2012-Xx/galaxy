'use strict';

/* Общие инварианты живого мира: используются тестами live и prehistory. */

const assert = require('node:assert');

function checkInvariants(engine) {
  const w = engine.world;
  const ids = new Set();
  for (const p of w.polities) ids.add(p.id);
  const provOwner = new Map();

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
      assert.ok(Number.isFinite(prov.rich) && prov.rich > 0, 'province rich positive');
      for (const b of ['farm', 'mine', 'plant', 'works']) {
        assert.ok(Number.isFinite(prov.buildings[b]) && prov.buildings[b] >= 0, 'building ' + b + ' valid');
      }
      assert.ok(prov.hex >= 0 && prov.hex < 14400);
      provOwner.set(prov.planetId, p.id);
    }
    assert.ok(hasCapital, 'every polity keeps its capital');
    for (const r of ['food', 'materials', 'energy', 'goods']) {
      assert.ok(Number.isFinite(p.stock[r]) && p.stock[r] >= 0, 'stock.' + r + ' valid');
    }
    const s = p.summary;
    for (const k of ['pop', 'incomeYear', 'expensesYear', 'balanceYear', 'scienceDay', 'military', 'adminLoad', 'foodStress']) {
      assert.ok(Number.isFinite(s[k]), 'summary.' + k + ' finite');
    }
    for (const r of ['food', 'materials', 'energy', 'goods']) {
      assert.ok(Number.isFinite(s.resources[r]), 'summary.resources.' + r + ' finite');
      assert.ok(s.resourceShortage[r] >= 0 && s.resourceShortage[r] <= 1, 'summary.resourceShortage.' + r + ' 0..1');
    }
    const row = w.rel[p.id] || {};
    for (const k in row) {
      const v = row[k];
      assert.ok(v >= -100 && v <= 100, 'relation range');
    }
  }
  for (const f of w.frontier) {
    if (!f.ownerId) continue;
    assert.ok(ids.has(f.ownerId), 'владелец мира фронтира существует');
    assert.strictEqual(provOwner.get(f.planetId), f.ownerId, 'владелец мира фронтира совпадает с провинцией');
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

module.exports = { checkInvariants };
