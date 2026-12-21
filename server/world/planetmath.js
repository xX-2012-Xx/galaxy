/* ==========================================================================
   Простые формулы планеты (общие для создания мира, колоний и экономики).
   ========================================================================== */
'use strict';

const FOOD_BASE = {
  continental: 1.00,
  ocean: 1.02,
  desert: 0.92,
  frozen: 0.85,
  metal: 0.75,
  gasGiant: 0.50,
  solidGiant: 0.60
};

function foodBaseFor(typeKey) {
  const v = FOOD_BASE[typeKey];
  return v === undefined ? 1.0 : v;
}

/** Потолок населения провинции (логистический рост). */
function capFor(hab) {
  return Math.round(600000 * (0.6 + 0.6 * (hab || 0.5)));
}

module.exports = { FOOD_BASE, foodBaseFor, capFor };
