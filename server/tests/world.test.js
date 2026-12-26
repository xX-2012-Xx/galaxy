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
    assert.ok(Array.isArray(p.techMask) && p.techMask.length > 0 && p.techMods && Number.isFinite(p.techMods.production));
    assert.ok(p.research && p.research.targetIdx >= 0, 'цель исследования выбрана');
  }
  const desc = a.describe();
  assert.strictEqual(desc.counts.polities, 8);
  assert.strictEqual(desc.topPolities.length, 6);
  assert.strictEqual(desc.day, 0);
});

test('tech: дерево 84 узла, многословная маска (3 слова) и предпосылки', () => {
  const tech = require('../world/tech.js');
  assert.ok(tech.NODES.length >= 80 && tech.NODES.length <= 120, 'узлов 80–120: ' + tech.NODES.length);
  assert.strictEqual(tech.WORDS, Math.ceil(tech.NODES.length / 32), 'число слов маски');
  assert.ok(tech.WORDS >= 3, 'маска многословная');
  let m = tech.zeroMask();
  assert.strictEqual(tech.knownCount(m), 0);
  assert.strictEqual(tech.available(m).length, tech.NODES.filter((n) => n.reqKeys.length === 0).length);
  // учим все узлы по порядку (предпосылки всегда из более ранних)
  for (let i = 0; i < tech.NODES.length; i++) {
    assert.strictEqual(tech.prereqMet(m, i), true, 'предпосылки узла ' + tech.NODES[i].key);
    assert.strictEqual(tech.has(m, i), false);
    m = tech.learn(m, i);
    assert.strictEqual(tech.has(m, i), true);
  }
  assert.strictEqual(tech.knownCount(m), tech.NODES.length);
  assert.strictEqual(tech.eraOf(m), 5);
  // узлы за пределами первого 32-битного слова
  assert.ok(tech.NODES.length > 64);
  const lateIdx = tech.NODES.length - 1;
  const onlyLate = tech.learn(tech.zeroMask(), lateIdx);
  assert.strictEqual(tech.has(onlyLate, lateIdx), true, 'бит в третьем слове');
  assert.strictEqual(tech.has(onlyLate, 0), false);
  // старая числовая маска (uint32) по-прежнему понимается функциями
  assert.strictEqual(tech.knows(1, 'farming'), true);
  assert.strictEqual(tech.knows(1, 'gravgen'), false);
  assert.ok(Array.isArray(tech.fromNumber(1)) && tech.fromNumber(1)[0] === 1);
  assert.strictEqual(tech.knownCount(tech.maskUpToEra(4)), tech.NODES.filter((n) => n.era <= 4).length);
  // исходное ядро (30 узлов) отмечено флагом core как метаданные
  assert.strictEqual(tech.NODES.filter((n) => n.core).length, 30);
  assert.ok(tech.NODES.every((n) => n.era >= 0 && n.era <= 5 && n.cost > 0 && n.name && n.branch));
});

test('view: несколько провинций в одном гексе и имя системы; без географии — пустая строка', () => {
  const view = require('../world/view.js');
  const e = Engine.create({ seed: 'view-unit-1', polities: 4 });
  const w = e.world;
  const p0 = w.polities[0], p1 = w.polities[1];
  const other = p1.provinces[0];
  // В одном гексе может быть несколько планет-провинций (та же или другая звезда).
  p0.provinces.push(Object.assign({}, other, {
    id: w.nextProvinceId++, name: other.name + ' (тест)', planetId: other.planetId + 900000, pop: 1000
  }));
  // Войны, руины, волны и легенды тоже попадают в модель карты.
  w.wars.push({ id: 1, a: p0.id, b: p1.id, scoreA: 12, startDay: 0, battles: 3, reason: 'спор' });
  w.ruins.push({ hex: 10, name: 'Старые руины', polity: 'Древние', people: 'Народ', era: 3, planetId: 77, starIdx: 0 });
  w.history = { waves: [{ index: 1, year: 150, type: 'смута', duration: 25, lostColonies: 2, splinters: 1, collapses: 1 }] };
  w.legends = [{ year: 150, title: 'Легенда о смуте' }];
  const v = view.buildView(w, e.ctx);
  const sameHex = v.provinces.filter((x) => x.hex === other.hex);
  assert.strictEqual(sameHex.length, 2, 'обе провинции одного гекса попали в модель');
  assert.ok(sameHex.every((x) => x.star === sameHex[0].star && x.star.length > 0), 'имя системы заполнено');
  if (v.frontier.length) assert.ok(typeof v.frontier[0].star === 'string', 'у свободного мира есть поле системы');
  assert.strictEqual(v.wars.length, 1, 'война в модели карты');
  assert.strictEqual(v.wars[0].a, p0.name);
  assert.strictEqual(v.ruins.length, 1, 'руины в модели карты');
  assert.strictEqual(v.waves.length, 1, 'волны истории в модели карты');
  assert.strictEqual(v.legends.length, 1, 'легенды в модели карты');
  // Нет географии — имена систем пустые, модель всё равно строится.
  const noGeo = view.buildView(w, { speciesById: e.ctx.speciesById, byId: e.ctx.byId });
  assert.strictEqual(noGeo.provinces[0].star, '');
  // Сломанный/отсутствующий starIdx не роняет view.
  delete p0.provinces[0].starIdx;
  assert.strictEqual(view.buildView(w, e.ctx).provinces[0].star, '');
  const broken = { galaxy: { getStar() { throw new Error('нет звезды'); } } };
  const b = view.buildView(w, { speciesById: e.ctx.speciesById, byId: e.ctx.byId, geo: broken });
  assert.strictEqual(b.provinces.find((x) => x.hex === other.hex && x.pid === p0.id).star, '');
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
