/* ==========================================================================
   Макро-экономика держав (агрегаты этапа 1).

   Всё считается по провинциям одним проходом без создания временных
   массивов/строк. Числа — стартовые для баланса; интерфейс полей summary
   сохраняется при углублении экономики (рынки, цепочки, биржа — позже).
   ========================================================================== */
'use strict';

const CONST = require('./const.js');
const diplomacy = require('./diplomacy.js');
const events = require('./events.js');

const clamp = diplomacy.clamp;

const RES_KEYS = ['food', 'materials', 'energy', 'goods'];
const BUILDING_KEYS = ['farm', 'mine', 'plant', 'works'];

function defaultBuildings(kind) {
  return kind === 'capital'
    ? { farm: 1, mine: 1, plant: 1, works: 1 }
    : { farm: 1, mine: 0, plant: 1, works: 0 };
}

// Стартовые склады — примерно 30 дней базовых потребностей населения.
function initialStock(pop) {
  return {
    food: Math.round(pop * 0.03), materials: Math.round(pop * 0.006),
    energy: Math.round(pop * 0.003), goods: Math.round(pop * 0.0018)
  };
}

/** Провинция державы по итогам предыстории: столица/колония, недра, здания. */
function makeProvince(world, site, pr) {
  return {
    id: world.nextProvinceId++,
    name: site.name,
    planetId: site.planetId,
    starIdx: site.starIdx,
    hex: site.hex,
    kind: pr.kind === 'capital' ? 'capital' : 'colony',
    pop: Math.max(50, Math.round(pr.pop)),
    cap: site.cap,
    foodBase: site.foodBase,
    rich: site.richness || 1,
    buildings: defaultBuildings(pr.kind),
    foundedDay: Math.round((pr.foundedYear || 0) * CONST.DAYS_PER_YEAR)
  };
}

function ensureProvinceFields(prov) {
  if (!Number.isFinite(prov.rich) || prov.rich <= 0) prov.rich = 1;
  if (!prov.buildings || typeof prov.buildings !== 'object') {
    prov.buildings = defaultBuildings(prov.kind);
  }
  for (let i = 0; i < BUILDING_KEYS.length; i++) {
    const k = BUILDING_KEYS[i];
    if (!Number.isFinite(prov.buildings[k]) || prov.buildings[k] < 0) prov.buildings[k] = 0;
  }
}

function ensureStock(p, pop) {
  if (!p.stock || typeof p.stock !== 'object') p.stock = initialStock(pop);
  for (let i = 0; i < RES_KEYS.length; i++) {
    const k = RES_KEYS[i];
    if (!Number.isFinite(p.stock[k]) || p.stock[k] < 0) p.stock[k] = 0;
  }
}

/**
 * Потоки ресурсов: еда, материалы, энергия, товары (всё в единицах в игровой день).
 * Производство привязано к населению, зданиям и богатству недр; расход — к
 * населению и переработке. Ничего не берётся из воздуха: при нехватке склады
 * обнуляются, а дефицит (shortage 0..1) бьёт по росту и стабильности.
 */
function computeResources(p, m, provs, pop, dtDays) {
  let foodProd = 0, foodNeed = 0;
  let matProd = 0, matNeed = 0;
  let enProd = 0, enNeed = 0;
  let goodsWant = 0, goodsNeed = 0;
  const prodTech = 1 + (m.production || 0);
  const foodTech = 1 + (m.food || 0);
  for (let i = 0; i < provs.length; i++) {
    const prov = provs[i];
    ensureProvinceFields(prov);
    const b = prov.buildings;
    const pp = prov.pop;
    foodNeed += pp * 0.001;
    foodProd += pp * 0.001 * prov.foodBase * foodTech * (0.5 + 0.25 * b.farm);
    matProd += pp * 0.0002 * (0.6 + 0.4 * prov.rich) * (1 + 0.4 * b.mine) * (1 + 0.3 * (m.production || 0));
    matNeed += pp * 0.0002;
    enProd += pp * 0.00018 * (0.3 + 0.7 * b.plant) * prodTech;
    enNeed += pp * 0.0001 + (b.mine + b.works) * 1.2;
    goodsWant += b.works * pp * 0.00004 * (1 + 0.4 * (m.production || 0));
    goodsNeed += pp * 0.00001;
  }
  ensureStock(p, pop);
  const s = p.stock;
  // Мастерские ограничены доступными материалами и энергией (потоки + склады).
  let goodsProd = goodsWant;
  if (dtDays > 0) {
    const matDemand = (matNeed + goodsWant) * dtDays;
    const enDemand = (enNeed + goodsWant * 0.25) * dtDays;
    let factor = 1;
    if (matDemand > 0) factor = Math.min(factor, (s.materials + matProd * dtDays) / matDemand);
    if (enDemand > 0) factor = Math.min(factor, (s.energy + enProd * dtDays) / enDemand);
    goodsProd = goodsWant * clamp(factor, 0, 1);
  }
  const flows = {
    food: { prod: foodProd, cons: foodNeed },
    materials: { prod: matProd, cons: matNeed + goodsProd },
    energy: { prod: enProd, cons: enNeed + goodsProd * 0.25 },
    goods: { prod: goodsProd, cons: goodsNeed }
  };
  const net = {};
  const shortage = {};
  const cap = Math.max(1000, pop * 0.03);
  for (let i = 0; i < RES_KEYS.length; i++) {
    const k = RES_KEYS[i];
    const f = flows[k];
    net[k] = f.prod - f.cons;
    if (dtDays > 0) {
      const supply = s[k] + f.prod * dtDays;
      const demand = f.cons * dtDays;
      if (supply >= demand) {
        shortage[k] = 0;
        s[k] = Math.min(cap, supply - demand);
      } else {
        shortage[k] = demand > 1e-9 ? clamp((demand - supply) / demand, 0, 1) : 0;
        s[k] = 0;
      }
    } else {
      shortage[k] = 0;
      s[k] = Math.min(cap, s[k]);
    }
  }
  return { net, shortage };
}

/**
 * Пересчитывает агрегаты державы, применяет рост населения и движение казны.
 * @param {Object} ctx
 * @param {Object} world
 * @param {Object} p держава
 * @param {number} dtDays прошедшие игровые дни
 * @param {number} dtYears прошедшие игровые годы
 */
function computePolity(ctx, world, p, dtDays, dtYears) {
  const sp = ctx.speciesById.get(p.speciesId);
  const m = p.techMods;
  const stab = p.stability;
  const atWar = diplomacy.isAtWarCtx(ctx, world, p.id);

  let pop = 0;
  const provs = p.provinces;
  for (let i = 0; i < provs.length; i++) pop += provs[i].pop;
  const res = computeResources(p, m, provs, pop, dtDays);
  const foodStress = res.shortage.food;

  const prodMult = (1 + m.production) * sp.mods.production;
  const outputYear = pop * prodMult;
  const taxEff = 0.65 + 0.35 * stab;
  const day = events.dayOf(world);
  // Торговые договоры дают реальный бонус к доходу: +4% за партнёра, максимум +12%.
  const tradePartners = diplomacy.tradePartners(ctx, world, p.id, day);
  const tradeBonus = Math.min(0.12, tradePartners * 0.04);
  // Дань по мирному договору: ±5% дохода за договор (не больше двух в каждую сторону).
  const tribute = diplomacy.tributeBalance(ctx, world, p.id, day);
  const tributeMod = 1 + Math.min(0.10, tribute.in * 0.05) - Math.min(0.10, tribute.out * 0.05);
  const incomeYear = outputYear * p.taxRate * taxEff * (1 + m.income) * (1 + tradeBonus) * tributeMod * (atWar ? 0.9 : 1);

  const adminCap = Math.max(1, 2 + m.admin + Math.floor(pop / 400000));
  const adminLoad = provs.length / adminCap;
  const adminCostYear = pop * 0.08 * (1 + Math.max(0, adminLoad - 1) * 0.5) + provs.length * 600;

  const potential = pop * 0.01 * (1 + m.army) * sp.mods.army * (0.6 + 0.4 * stab);
  const military = potential * (p.militaryShare * 100 / CONST.DIPLOMACY_BASE);
  const milCostYear = military * 2.5 + 150;
  const warCostYear = atWar ? pop * 0.02 : 0;
  const expensesYear = adminCostYear + milCostYear + warCostYear;
  const balanceYear = incomeYear - expensesYear;

  const scienceYear = pop * 0.006 * (0.6 + 0.4 * stab) * (1 + m.science) * sp.mods.science
    * (1 + p.ruler.traits.competence * 0.15);

  // Рост населения: логистический, с поправкой на еду, нехватку ресурсов и стабильность.
  const growthBase = 0.012 * sp.mods.growth * (1 + m.growth) * (0.5 + 0.5 * stab);
  const comfort = res.shortage.materials * 0.1 + res.shortage.energy * 0.15 + res.shortage.goods * 0.1;
  const foodFactor = Math.max(0.15, 1 - foodStress * 1.6) * Math.max(0.5, 1 - comfort);
  for (let i = 0; i < provs.length; i++) {
    const prov = provs[i];
    let g = growthBase * foodFactor * (1 - prov.pop / prov.cap);
    if (g > 0.08) g = 0.08;
    else if (g < -0.06) g = -0.06;
    const next = prov.pop * (1 + g * dtYears);
    prov.pop = next > 0 ? next : 0;
  }

  // Казна (может уходить в долг — это триггер кризиса, а не запрет).
  const treasury = p.treasury + balanceYear * dtYears;
  p.treasury = isFinite(treasury) ? treasury : 0;

  p.summary = {
    pop,
    outputYear,
    incomeYear,
    expensesYear,
    balanceYear,
    incomeDay: incomeYear / CONST.DAYS_PER_YEAR,
    expensesDay: expensesYear / CONST.DAYS_PER_YEAR,
    scienceYear,
    scienceDay: scienceYear / CONST.DAYS_PER_YEAR,
    military,
    militaryPotential: potential,
    adminCap,
    adminLoad,
    foodStress,
    resources: res.net,
    resourceShortage: res.shortage,
    atWar,
    tradePartners,
    tradeBonus,
    tributeIn: tribute.in,
    tributeOut: tribute.out
  };
}

function tick(ctx, world, dtDays, dtYears) {
  for (let i = 0; i < world.polities.length; i++) {
    computePolity(ctx, world, world.polities[i], dtDays, dtYears);
  }
}

function emptySummary() {
  return {
    pop: 0, outputYear: 0, incomeYear: 0, expensesYear: 0, balanceYear: 0,
    incomeDay: 0, expensesDay: 0, scienceYear: 0, scienceDay: 0,
    military: 0, militaryPotential: 0, adminCap: 1, adminLoad: 0,
    foodStress: 0, resources: { food: 0, materials: 0, energy: 0, goods: 0 },
    resourceShortage: { food: 0, materials: 0, energy: 0, goods: 0 },
    atWar: false, tradePartners: 0, tradeBonus: 0, tributeIn: 0, tributeOut: 0
  };
}

module.exports = { tick, computePolity, emptySummary, defaultBuildings, initialStock, makeProvince };
