'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');
const serialize = require('../engine/serialize.js');
const { rngFor } = require('../engine/rng.js');
const { checkInvariants } = require('./invariants.js');

test('fuzz: случайные команды и время — инварианты, restore и реплей совпадают', () => {
  const tech = require('../world/tech.js');
  const base = Engine.create({ seed: 'fuzz-1', polities: 10 });
  const p0 = base.world.polities[0];
  p0.techMask = tech.maskUpToEra(4);
  p0.techMods = tech.modsFor(p0.techMask);
  p0.treasury = 50000;
  p0.lastColonyDay = -100;
  const baseText = base.snapshotText();

  const e = Engine.restore(baseText);
  const rng = rngFor('fuzz-commands', 1);
  const daysPool = [1, 5, 10, 17, 30, 60];
  for (let step = 0; step < 40; step++) {
    if (rng.chance(0.7)) e.advanceDays(rng.pick(daysPool));
    const ids = e.world.polities.map((p) => p.id);
    const a = rng.pick(ids);
    const b = rng.pick(ids);
    const kind = rng.pick(['tax', 'grant', 'war', 'peace', 'colonize', 'bogus', 'tax_bad']);
    let res;
    if (kind === 'tax') res = e.applyCommand('tax', { polityId: a, rate: rng.range(8, 42) / 100 });
    else if (kind === 'grant') res = e.applyCommand('grant', { polityId: a, amount: rng.range(-2000, 5000) });
    else if (kind === 'war') res = e.applyCommand('war', { attackerId: a, defenderId: b, reason: 'фаззинг' });
    else if (kind === 'peace') res = e.applyCommand('peace', { warId: e.world.wars.length ? rng.pick(e.world.wars).id : 999999 });
    else if (kind === 'colonize') res = e.applyCommand('colonize', { polityId: a });
    else if (kind === 'bogus') res = e.applyCommand('nope', { x: 1 });
    else res = e.applyCommand('tax', { polityId: a, rate: 'abc' });
    assert.strictEqual(typeof res.ok, 'boolean');
    if (kind === 'bogus' || kind === 'tax_bad') assert.strictEqual(res.ok, false, 'мусорная команда отклонена');
    if (step % 5 === 0) {
      checkInvariants(e);
      const back = Engine.restore(e.snapshotText());
      checkInvariants(back);
      assert.strictEqual(back.snapshotHash(), e.snapshotHash(), 'restore на шаге ' + step);
    }
  }
  checkInvariants(e);
  const replayed = Engine.replay(baseText, e.world.journal, e.world.t);
  checkInvariants(replayed);
  assert.strictEqual(replayed.snapshotHash(), e.snapshotHash(), 'реплей случайных команд');
  assert.deepStrictEqual(replayed.world.journal, e.world.journal);
});

test('fuzz: повреждённые варианты снапшота дают понятную ошибку «Снапшот повреждён»', () => {
  const e = Engine.create({ seed: 'fuzz-snap', polities: 8 });
  e.advanceDays(20);
  e.applyCommand('tax', { polityId: 1, rate: 0.2 });
  const base = e.snapshot();
  const mutations = [
    (w) => { w.t = -5; },
    (w) => { w.polities[0].treasury = 'много'; },
    (w) => { w.polities[0].provinces = []; },
    (w) => { w.polities[0].provinces[0].hex = 99999; },
    (w) => { w.polities[0].provinces[0].pop = -1; },
    (w) => { w.polities[0].provinces[0].cap = 0; },
    (w) => { w.polities[0].techMask = 'mask'; },
    (w) => { w.polities[0].techMask[0] = 1.5; },
    (w) => { w.polities[0].ruler = null; },
    (w) => { w.polities[0].id = w.polities[1].id; },
    (w) => { w.polities[0].speciesId = 999999; },
    (w) => { delete w.polities[0].provinces[0].kind; },
    (w) => { w.polities[0].provinces[1] = { id: w.polities[0].provinces[0].id, kind: 'colony', hex: 0, pop: 1, cap: 100, planetId: 7 }; },
    (w) => { w.rel[1][2] = 500; },
    (w) => { w.rel[1][999999] = 10; },
    (w) => { w.frontier[0].hex = -1; },
    (w) => { w.frontier[0].ownerId = 999999; },
    (w) => { w.frontier.push(serialize.clone(w.frontier[0])); },
    (w) => { w.wars.push({ id: 999, a: 1, b: 999999, scoreA: 0 }); },
    (w) => { w.treaties.push({ id: 999, a: 1, b: 999999, type: 'peace' }); },
    (w) => { w.chronicle[1].id = w.chronicle[0].id; },
    (w) => { w.journal.push({ seq: 1, t: 0, day: 0, type: 123 }); },
    (w) => { w.archive = null; },
    (w) => { w.stats = null; },
    (w) => { w.polities[0].summary = null; },
    (w) => { w.polities[0].research = null; },
    (w) => { w.species = []; },
    (w) => { w.settings.macroIntervalDays = 0; },
    (w) => { w.tickSeq = 'много'; }
  ];
  for (let i = 0; i < mutations.length; i++) {
    const w = serialize.clone(base);
    mutations[i](w);
    assert.throws(() => Engine.restore(w), /Снапшот повреждён/, 'мутация #' + i);
  }
  // случайные точечные правки: либо грузится, либо только понятная ошибка
  const rng = rngFor('fuzz-mut', 7);
  const fields = ['polities', 'frontier', 'ruins', 'wars', 'treaties', 'chronicle', 'journal', 'rel', 'settings', 'stats', 'species'];
  let rejected = 0;
  for (let i = 0; i < 60; i++) {
    const w = serialize.clone(base);
    const target = w[rng.pick(fields)];
    if (Array.isArray(target) && target.length) {
      target[rng.int(target.length)] = rng.pick([null, 42, 'x', [], { bad: true }, true]);
    } else if (target && typeof target === 'object') {
      const keys = Object.keys(target);
      if (keys.length) target[rng.pick(keys)] = rng.pick([null, 'x', -999999, [], {}]);
    }
    try {
      Engine.restore(w);
    } catch (err) {
      assert.ok(/^Снапшот повреждён|^Снапшот новее движка/.test(err.message), 'неожиданная ошибка: ' + err.message);
      rejected++;
    }
  }
  assert.ok(rejected > 0, 'фаззинг должен ловить повреждения');
});
