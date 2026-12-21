/* ==========================================================================
   Разумные виды живого мира: генерируются процедурно из условий планеты.

   Используем модификаторы RACE_ENVS / RACE_SIZES из galaxy/data.js,
   чтобы расовые бонусы и ограничения были родными для «Галактики 14400».
   Биология ускорена под темп свода v1.3: поколение 5–8 игр. лет,
   продолжительность жизни 8–12 игр. лет, совершеннолетие 3–4 игр. года.
   ========================================================================== */
'use strict';

const DATA = require('../../js/data.js');
const names = require('./names.js');

const ENV_BY_PLANET = {
  ocean: [['water', 0.62], ['land', 0.22], ['flying', 0.10], ['hybrid', 0.06]],
  continental: [['land', 0.56], ['water', 0.20], ['flying', 0.12], ['hybrid', 0.12]],
  desert: [['land', 0.66], ['flying', 0.20], ['water', 0.08], ['hybrid', 0.06]]
};
const SIZES = [['small', 0.30], ['medium', 0.48], ['large', 0.22]];
const COLORS = ['#e8b06a', '#7fd3ff', '#a6e07a', '#f08a8a', '#c79bff', '#ffd86b',
  '#7be0c3', '#ff9d6c', '#d0a0ff', '#8fbfbf', '#e0a0d0', '#b8d07a'];

const ENV_DEFS = {};
for (let i = 0; i < DATA.RACE_ENVS.length; i++) ENV_DEFS[DATA.RACE_ENVS[i].key] = DATA.RACE_ENVS[i];
const SIZE_DEFS = {};
for (let i = 0; i < DATA.RACE_SIZES.length; i++) SIZE_DEFS[DATA.RACE_SIZES[i].key] = DATA.RACE_SIZES[i];

function pickWeighted(rng, pairs) {
  let r = rng.next();
  for (let i = 0; i < pairs.length; i++) {
    r -= pairs[i][1];
    if (r <= 0) return pairs[i][0];
  }
  return pairs[pairs.length - 1][0];
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

/**
 * @param {Rng} rng
 * @param {{planetId:number, starIdx:number, name:string, typeKey:string, hab:number}} cradle
 * @param {number} id
 * @param {Object} usedNames
 */
function createSpecies(rng, cradle, id, usedNames) {
  const envKey = pickWeighted(rng, ENV_BY_PLANET[cradle.typeKey] || ENV_BY_PLANET.continental);
  const sizeKey = pickWeighted(rng, SIZES);
  const env = ENV_DEFS[envKey] || DATA.RACE_ENVS[0];
  const size = SIZE_DEFS[sizeKey] || DATA.RACE_SIZES[0];
  const em = env.mods || {};
  const sm = size.mods || {};
  const mods = {
    production: round2((em.production || 1) * (sm.production || 1)),
    science: round2((em.science || 1) * (sm.science || 1)),
    growth: round2((em.growth || 1) * (sm.growth || 1)),
    build: round2((em.build || 1) * (sm.build || 1)),
    army: round2((em.army || 1) * (sm.army || 1))
  };
  const ethos = {
    martial: round2(rng.next() * 2 - 1),
    mercantile: round2(rng.next() * 2 - 1),
    scholarly: round2(rng.next() * 2 - 1),
    traditional: round2(rng.next() * 2 - 1),
    spiritual: round2(rng.next() * 2 - 1),
    xenophile: round2(rng.next() * 2 - 1)
  };
  return {
    id,
    name: names.speciesName(rng, usedNames),
    env: envKey,
    size: sizeKey,
    color: COLORS[(id - 1) % COLORS.length],
    mods,
    ethos,
    // Биология мира (v1.3): короткие поколения, чтобы 2–3 игр. года на троне были нормой.
    generationYears: round2(5 + rng.next() * 3),
    lifespanYears: round2(8 + rng.next() * 4),
    adulthoodYears: round2(3 + rng.next()),
    homePlanetId: cradle.planetId,
    homeStarIdx: cradle.starIdx,
    homePlanetName: cradle.name,
    homeTypeKey: cradle.typeKey
  };
}

module.exports = { createSpecies, ENV_BY_PLANET, SIZES };
