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
  let foodProd = 0;
  let foodNeed = 0;
  const provs = p.provinces;
  const foodBonus = 1.0 + m.food;
  for (let i = 0; i < provs.length; i++) {
    const prov = provs[i];
    const pp = prov.pop;
    pop += pp;
    foodProd += pp * foodBonus * prov.foodBase;
    foodNeed += pp;
  }
  const foodStress = foodNeed > 320 ? clamp((foodNeed - foodProd) / foodNeed, 0, 1) : 0;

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

  // Рост населения: логистический, с поправкой на еду и стабильность.
  const growthBase = 0.012 * sp.mods.growth * (1 + m.growth) * (0.5 + 0.5 * stab);
  const foodFactor = Math.max(0.15, 1 - foodStress * 1.6);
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
    foodStress: 0, atWar: false, tradePartners: 0, tradeBonus: 0, tributeIn: 0, tributeOut: 0
  };
}

module.exports = { tick, computePolity, emptySummary };
