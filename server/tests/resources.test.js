'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');
const economy = require('../world/economy.js');
const { checkInvariants } = require('./invariants.js');

const RES = ['food', 'materials', 'energy', 'goods'];

function daily(seed, polities) {
  return Engine.create({ seed, polities, macroIntervalDays: 1 });
}

test('resources: потоки и склады считаются, запасы не отрицательны и ограничены', () => {
  const e = daily('res-flow-1', 8);
  e.advanceDays(30);
  checkInvariants(e);
  for (const p of e.world.polities) {
    const s = p.summary;
    const cap = Math.max(1000, s.pop * 0.03);
    for (const r of RES) {
      assert.ok(Number.isFinite(s.resources[r]), 'поток ' + r);
      assert.ok(s.resourceShortage[r] >= 0 && s.resourceShortage[r] <= 1, 'дефицит ' + r);
      assert.ok(p.stock[r] >= 0 && p.stock[r] <= cap + 1e-6, 'склад ' + r + ' в пределах ёмкости');
    }
  }
  // Шахты дают материалы на склад, если он пуст.
  const fresh = daily('res-flow-1', 8);
  const pf = fresh.world.polities[0];
  pf.stock.materials = 0;
  pf.provinces[0].buildings.mine = 4;
  fresh.advanceDays(5);
  assert.ok(pf.stock.materials > 0, 'шахты наполняют склад материалов');
  checkInvariants(fresh);
});

test('resources: фермы, шахты, электростанции и мастерские поднимают свой поток', () => {
  const boost = { farm: 'food', mine: 'materials', plant: 'energy', works: 'goods' };
  for (const building of Object.keys(boost)) {
    const res = boost[building];
    const a = daily('res-boost-1', 4);
    const b = daily('res-boost-1', 4);
    for (const prov of b.world.polities[0].provinces) prov.buildings[building] = 5;
    for (const eng of [a, b]) {
      for (const p of eng.world.polities) { p.stock.materials = 1e6; p.stock.energy = 1e6; p.stock.food = 1e6; }
      eng.advanceDays(1);
    }
    const fa = a.world.polities[0].summary.resources[res];
    const fb = b.world.polities[0].summary.resources[res];
    assert.ok(fb > fa, building + ' должен увеличить поток ' + res + ' (' + fb + ' > ' + fa + ')');
  }
});

test('resources: нехватка еды снижает рост и стабильность, голод виден в сводке', () => {
  const base = daily('res-hungry-1', 4);
  const full = Engine.restore(base.snapshotText());
  const hungry = Engine.restore(base.snapshotText());
  for (const eng of [full, hungry]) {
    for (const p of eng.world.polities) {
      for (const prov of p.provinces) { prov.buildings.farm = 0; prov.pop = Math.round(prov.cap * 0.8); }
    }
  }
  for (const p of full.world.polities) p.stock.food = 1e6;
  for (const p of hungry.world.polities) p.stock.food = 0;
  full.advanceDays(1);
  hungry.advanceDays(1);
  for (const p of hungry.world.polities) assert.ok(p.summary.foodStress > 0, 'дефицит еды виден в сводке');
  full.advanceDays(25);
  hungry.advanceDays(25);
  checkInvariants(full);
  checkInvariants(hungry);
  const pf = full.world.polities[0], ph = hungry.world.polities[0];
  assert.ok(ph.summary.pop < pf.summary.pop, 'при голоде население растёт медленнее');
  assert.ok(ph.stability < pf.stability, 'голод давит на стабильность');
});

test('resources: мастерские ограничены материалами и энергией, дефицит бьёт по росту', () => {
  const limited = daily('res-works-1', 4);
  const stocked = daily('res-works-1', 4);
  for (const eng of [limited, stocked]) {
    const p = eng.world.polities[0];
    const prov = p.provinces[0];
    prov.pop = 50000;
    prov.buildings.works = 4;
    prov.buildings.mine = 0;
    prov.buildings.plant = 0;
    for (const r of RES) p.stock[r] = 0;
  }
  const stockedPolity = stocked.world.polities[0];
  stockedPolity.stock.materials = 1e6;
  stockedPolity.stock.energy = 1e6;
  limited.advanceDays(1);
  stocked.advanceDays(1);
  const p = limited.world.polities[0];
  const s = p.summary;
  assert.ok(s.resourceShortage.energy > 0, 'нехватка энергии для мастерских');
  assert.strictEqual(p.stock.energy, 0, 'склад энергии обнулился, а не ушёл в минус');
  assert.strictEqual(p.stock.materials, 0, 'склад материалов обнулился');
  assert.ok(s.resources.goods < stockedPolity.summary.resources.goods,
    'без сырья мастерские выпускают меньше товаров: ' + s.resources.goods + ' < ' + stockedPolity.summary.resources.goods);
  checkInvariants(limited);
});

test('resources: старые миры без складов и зданий восстанавливаются при первом пересчёте', () => {
  const e = Engine.create({ seed: 'res-legacy-1', polities: 4 });
  const p = e.world.polities[0];
  const prov = p.provinces[0];
  const pop = prov.pop;
  p.stock = undefined;
  prov.buildings = undefined;
  prov.rich = 0;
  economy.computePolity(e.ctx, e.world, p, 0, 0);
  assert.deepStrictEqual(prov.buildings, { farm: 1, mine: 1, plant: 1, works: 1 }, 'столица получает базовые здания');
  assert.strictEqual(prov.rich, 1);
  assert.strictEqual(p.stock.food, Math.round(pop * 0.03), 'склад еды пополнен по умолчанию');
  assert.ok(p.stock.materials > 0 && p.stock.energy > 0 && p.stock.goods > 0);

  // Частично повреждённый склад: отрицательные/нечисловые значения обнуляются.
  p.stock = { food: -10, materials: NaN, energy: 5 };
  economy.computePolity(e.ctx, e.world, p, 0, 0);
  assert.strictEqual(p.stock.food, 0, 'отрицательный запас обнуляется');
  assert.strictEqual(p.stock.materials, 0, 'нечисловой запас обнуляется');
  assert.strictEqual(p.stock.goods, 0, 'отсутствующий ресурс становится нулём');
  assert.strictEqual(p.stock.energy, 5, 'корректный запас сохраняется');
  economy.computePolity(e.ctx, e.world, p, 1, 1 / 360);
  assert.ok(RES.every((r) => Number.isFinite(p.stock[r]) && p.stock[r] >= 0), 'обычный шаг после починки склада не ломается');

  // Здание по умолчанию зависит от типа провинции; при dtDays = 0 дефицита нет.
  assert.deepStrictEqual(economy.defaultBuildings('colony'), { farm: 1, mine: 0, plant: 1, works: 0 });
  const colonyProv = { kind: 'colony', pop: 1000, cap: 5000, foodBase: 1, rich: 1 };
  p.provinces.push(colonyProv);
  economy.computePolity(e.ctx, e.world, p, 0, 0);
  assert.deepStrictEqual(colonyProv.buildings, { farm: 1, mine: 0, plant: 1, works: 0 }, 'колония получает фермы и электростанцию');
  assert.strictEqual(p.summary.resourceShortage.food, 0, 'при нулевом шаге дефицита нет');
});
