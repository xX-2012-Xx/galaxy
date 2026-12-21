/* ==========================================================================
   Создание мира (этап 1, прототип): вид → колыбели → виды → державы.

   Мир создаётся детерминированно из сида. География (galaxy) в снапшот
   не входит и восстанавливается из сида; состояние мира — чистый JSON.
   ========================================================================== */
'use strict';

const CONST = require('./const.js');
const geoMod = require('./geo.js');
const names = require('./names.js');
const speciesMod = require('./species.js');
const tech = require('./tech.js');
const events = require('./events.js');
const diplomacy = require('./diplomacy.js');
const rulers = require('./rulers.js');
const economy = require('./economy.js');
const research = require('./research.js');
const planetMath = require('./planetmath.js');
const { rngFor } = require('../engine/rng.js');

function round2(v) {
  return Math.round(v * 100) / 100;
}

function chooseGovernment(rng, species) {
  const e = species.ethos;
  const weights = [
    ['monarchy', 1 + Math.max(0, e.traditional) * 2 + Math.max(0, e.spiritual) * 0.6],
    ['republic', 1 + Math.max(0, e.mercantile) * 1.4 + Math.max(0, e.scholarly) * 1.6 + Math.max(0, e.xenophile) * 0.5],
    ['theocracy', 0.8 + Math.max(0, e.spiritual) * 2.2 + Math.max(0, e.traditional) * 0.6],
    ['junta', 0.7 + Math.max(0, e.martial) * 2.2],
    ['tribe', 0.8 + Math.max(0, e.traditional) * 1.5 - Math.max(0, e.scholarly) * 0.5],
    ['corporate', 0.7 + Math.max(0, e.mercantile) * 2.2],
    ['freecity', 0.7 + Math.max(0, e.mercantile) * 1.0 + Math.max(0, e.xenophile) * 1.2]
  ];
  return rng.weighted(weights, (w) => w[1])[0];
}

/** Выбор «колыбелей»: перемешиваем и стараемся разнести по региону (мин. 2 гекса). */
function pickCradles(candidates, count, rng, geo) {
  const order = [];
  for (let i = 0; i < candidates.length; i++) order.push(i);
  rng.shuffle(order);
  const chosen = [];
  const chosenIds = {};
  for (let pass = 0; pass < 2 && chosen.length < count; pass++) {
    for (let oi = 0; oi < order.length && chosen.length < count; oi++) {
      const c = candidates[order[oi]];
      if (chosenIds[c.planetId]) continue;
      if (pass === 0) {
        let ok = true;
        for (let k = 0; k < chosen.length; k++) {
          if (geo.hexDist(chosen[k].hex, c.hex) < 2) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      chosen.push(c);
      chosenIds[c.planetId] = true;
    }
  }
  return chosen;
}

/**
 * @param {Object} [opts]
 * @param {string} [opts.seed='proto-1']
 * @param {number} [opts.polities=16]
 * @param {Object} [opts.region] прямоугольник гексов
 * @param {number} [opts.macroIntervalDays=10]
 * @param {number} [opts.frontier=140]
 * @param {number} [opts.startingTier] 1..4 (для тестов/пресетов)
 * @param {Object} [geoOverride] уже созданная география (чтобы не генерировать галактику дважды)
 */
function createWorld(opts, geoOverride) {
  const o = opts || {};
  const seed = String(o.seed == null ? 'proto-1' : o.seed);
  // Числовые опции приводим к конечным числам: NaN/мусор не должны давать мир без держав.
  const rawPol = o.polities == null || o.polities === '' ? 16 : Number(o.polities);
  const politiesCount = Math.max(4, Math.min(40, Number.isFinite(rawPol) ? Math.floor(rawPol) : 16));
  const rawFrontier = o.frontier == null || o.frontier === '' ? 140 : Number(o.frontier);
  const maxFrontier = Number.isFinite(rawFrontier) ? Math.max(0, Math.floor(rawFrontier)) : 140;
  const rawTier = o.startingTier == null || o.startingTier === '' ? null : Number(o.startingTier);
  const fixedTier = rawTier != null && Number.isFinite(rawTier) ? Math.max(1, Math.min(4, Math.floor(rawTier))) : null;
  const rawPop = o.startingPop == null || o.startingPop === '' ? null : Number(o.startingPop);
  const fixedPop = rawPop != null && Number.isFinite(rawPop) && rawPop > 0 ? rawPop : null;
  const geo = geoOverride || geoMod.createGeo(seed);
  let region;
  if (o.region) region = { col: o.region.col, row: o.region.row, cols: o.region.cols, rows: o.region.rows };
  else region = { col: geoMod.DEFAULT_REGION.col, row: geoMod.DEFAULT_REGION.row, cols: geoMod.DEFAULT_REGION.cols, rows: geoMod.DEFAULT_REGION.rows };
  let candidates = geo.habitableRegion(region, 2500);
  if (candidates.length < politiesCount + 8) {
    region = { col: 0, row: 0, cols: geo.galaxy.cols, rows: geo.galaxy.rows };
    candidates = geo.habitableRegion(region, 4000);
  }
  if (candidates.length < politiesCount) throw new Error('createWorld: в регионе недостаточно пригодных миров (' + candidates.length + ')');
  const macroIntervalDays = o.macroIntervalDays > 0 ? o.macroIntervalDays : CONST.MACRO_INTERVAL_DAYS;

  const cradles = pickCradles(candidates, politiesCount, rngFor(seed, 'cradles'), geo);
  if (cradles.length < politiesCount) throw new Error('createWorld: не удалось выбрать колыбели');
  const chosenIds = {};
  for (let i = 0; i < cradles.length; i++) chosenIds[cradles[i].planetId] = true;

  const world = {
    schema: CONST.SCHEMA,
    name: o.name || CONST.WORLD_NAME,
    seed,
    mode: o.mode || 'prototype',
    t: 0,
    tickSeq: 0,
    nextPolityId: 1,
    nextProvinceId: 1,
    nextEventId: 1,
    nextWarId: 1,
    nextTreatyId: 1,
    nextRuinId: 1,
    nextSpeciesId: 1,
    commandSeq: 0,
    journal: [],              // журнал применённых команд (для сети/реплеев)
    archive: { events: 0, byType: {} }, // свёрнутые старые события Хроники
    settings: {
      polities: politiesCount,
      region,
      macroIntervalDays,
      diplomacyRange: o.diplomacyRange || CONST.DIPLOMACY_RANGE,
      frontierRange: o.frontierRange || CONST.FRONTIER_RANGE,
      preset: o.preset || null
    },
    species: [],
    polities: [],
    rel: {},
    wars: [],
    treaties: [],
    frontier: [],
    ruins: [],
    chronicle: [],
    lastEvents: [],
    stats: {
      eventsTotal: 0, macroTicks: 0, warsDeclared: 0, battles: 0, peaces: 0,
      coloniesFounded: 0, techsLearned: 0, collapses: 0, splinters: 0,
      elections: 0, rulerDeaths: 0, famines: 0, unrests: 0
    }
  };

  // --- Виды ---
  let speciesCount = Math.round(politiesCount * 0.7);
  if (speciesCount < 6) speciesCount = 6;
  if (speciesCount > 12) speciesCount = 12;
  if (speciesCount > politiesCount) speciesCount = politiesCount;
  const usedNames = {};
  for (let k = 0; k < speciesCount; k++) {
    const sp = speciesMod.createSpecies(rngFor(seed, 'species', k + 1), cradles[k], world.nextSpeciesId++, usedNames);
    world.species.push(sp);
  }

  // --- Стартовые эпохи (тиры) ---
  const tiers = [];
  for (let i = 0; i < politiesCount; i++) {
    if (fixedTier != null) {
      tiers.push(fixedTier);
    } else {
      const r = rngFor(seed, 'tier', i + 1).next();
      tiers.push(r < 0.2 ? 1 : r < 0.55 ? 2 : r < 0.85 ? 3 : 4);
    }
  }
  if (fixedTier == null && politiesCount >= 8) {
    let hasTop = false;
    for (let i = 0; i < tiers.length; i++) if (tiers[i] >= 4) { hasTop = true; break; }
    if (!hasTop) tiers[0] = 4;
  }

  // --- Державы ---
  for (let i = 0; i < politiesCount; i++) {
    const id = i + 1;
    const species = world.species[i % speciesCount];
    const cradle = cradles[i];
    const rng = rngFor(seed, 'polity', id);
    const government = chooseGovernment(rng, species);
    const name = names.polityName(rng, government, species.name, null);
    const ruler = rulers.createRuler(rng, species, government, 0);
    const tier = tiers[i];
    const techMask = tech.maskUpToEra(tier);
    const techMods = tech.modsFor(techMask);
    const basePop = fixedPop != null ? fixedPop : (32000 + tier * 9000 + rng.range(0, 16000));
    const pop = Math.max(5000, Math.round(basePop / 100) * 100);
    const prov = {
      id: world.nextProvinceId++,
      name: cradle.name,
      planetId: cradle.planetId,
      starIdx: cradle.starIdx,
      hex: cradle.hex,
      kind: 'capital',
      pop,
      cap: planetMath.capFor(cradle.hab),
      foodBase: planetMath.foodBaseFor(cradle.typeKey),
      foundedDay: 0
    };
    const p = {
      id,
      name,
      color: species.color,
      speciesId: species.id,
      government,
      ruler,
      provinces: [prov],
      treasury: Math.round(pop * 0.12 + rng.range(500, 2500)),
      taxRate: Math.round((0.17 + rng.next() * 0.07) * 1000) / 1000,
      militaryShare: Math.round((0.30 + rng.next() * 0.12) * 1000) / 1000,
      stability: round2(0.55 + rng.next() * 0.15),
      legitimacy: round2(0.55 + rng.next() * 0.15),
      techMask,
      techMods,
      research: { targetIdx: -1, points: Math.round(rng.next() * 60) },
      summary: economy.emptySummary(),
      diplomacyCooldownUntilDay: 0,
      crisisCooldownUntilDay: 0,
      warWeariness: 0,
      lastColonyDay: -60,
      stats: { warsWon: 0, warsLost: 0, coloniesFounded: 0 },
      foundedDay: 0
    };
    world.polities.push(p);
    world.rel[id] = {};
  }
  world.nextPolityId = politiesCount + 1;

  // --- Начальные отношения ---
  const rrng = rngFor(seed, 'relations');
  for (let i = 0; i < world.polities.length; i++) {
    const a = world.polities[i];
    for (let j = i + 1; j < world.polities.length; j++) {
      const b = world.polities[j];
      const affinity = (a.speciesId === b.speciesId ? 8 : 0) + (a.government === b.government ? 4 : 0);
      const v = diplomacy.clamp(Math.round(rrng.gauss() * 15 + affinity), -55, 55);
      diplomacy.setRel(world, a.id, b.id, v);
    }
  }

  // --- Фронтир: свободные пригодные миры для колоний ---
  for (let i = 0; i < candidates.length && world.frontier.length < maxFrontier; i++) {
    const c = candidates[i];
    if (chosenIds[c.planetId]) continue;
    world.frontier.push({
      planetId: c.planetId, starIdx: c.starIdx, hex: c.hex, name: c.name,
      typeKey: c.typeKey, hab: c.hab, rich: c.richness, ownerId: 0
    });
  }

  // --- Стартовые агрегаты (dt=0: только расчёт, население не растёт) ---
  const speciesById = new Map();
  for (let i = 0; i < world.species.length; i++) speciesById.set(world.species[i].id, world.species[i]);
  const ctx0 = { geo, speciesById };
  for (let i = 0; i < world.polities.length; i++) {
    const p = world.polities[i];
    economy.computePolity(ctx0, world, p, 0, 0);
    if (p.research.targetIdx == null || p.research.targetIdx < 0) {
      p.research.targetIdx = research.chooseTarget(ctx0, p, rngFor(seed, 'start-research', p.id));
    }
  }

  // --- События основания ---
  events.emit(world, 'world_founded', {
    sig: 5,
    text: 'Мир «' + world.name + '» (сид ' + seed + ') начинает историю: ' + world.polities.length + ' держав, ' + world.species.length + ' разумных видов.',
    extra: { seed, polities: world.polities.length, species: world.species.length }
  });
  for (let i = 0; i < world.polities.length; i++) {
    const p = world.polities[i];
    const sp = speciesById.get(p.speciesId);
    const capName = p.provinces[0] ? p.provinces[0].name : '?';
    events.emit(world, 'polity_founded', {
      sig: 3,
      actors: [p.id],
      place: capName,
      text: 'Держава основана: ' + p.name + ' — народ: ' + sp.name + ', строй: ' + CONST.GOV_LABELS[p.government] + ', столица: ' + capName + ', правитель: ' + p.ruler.name + '.',
      extra: { polityId: p.id, speciesId: sp.id, tier: tiers[i] }
    });
  }
  return world;
}

/**
 * Миграции схем снапшотов: MIGRATIONS[from](world) → world (следующая версия).
 * Старые снапшоты доигрывают до текущей схемы при восстановлении.
 */
const MIGRATIONS = {
  1(world) {
    if (!Array.isArray(world.journal)) world.journal = [];
    if (!Number.isFinite(world.commandSeq)) world.commandSeq = 0;
    if (!world.archive || typeof world.archive !== 'object') world.archive = { events: 0, byType: {} };
    if (!world.archive.byType || typeof world.archive.byType !== 'object') world.archive.byType = {};
    return world;
  },
  2(world) {
    // Маска технологий: uint32 → массив 32-битных слов (дерево выросло до 84 узлов).
    const polities = Array.isArray(world.polities) ? world.polities : [];
    for (let i = 0; i < polities.length; i++) {
      const p = polities[i];
      if (!Array.isArray(p.techMask)) p.techMask = tech.fromNumber(p.techMask);
    }
    return world;
  }
};

function migrateWorld(world) {
  let w = world;
  let guard = 0;
  while (w.schema < CONST.SCHEMA) {
    const from = w.schema;
    const step = MIGRATIONS[from];
    if (!step) throw new Error('Снапшот повреждён: нет миграции схемы ' + from);
    w = step(w);
    w.schema = from + 1;
    if (++guard > 100) throw new Error('Снапшот повреждён: слишком много миграций');
  }
  return w;
}

/**
 * Проверка структуры снапшота до восстановления: лучше понятная ошибка
 * «снапшот повреждён», чем падение внутри движка на первом же тике.
 */
function validateWorld(world) {
  if (!world || typeof world !== 'object' || Array.isArray(world)) {
    throw new Error('Снапшот повреждён: это не объект мира');
  }
  if (typeof world.schema !== 'number') throw new Error('Снапшот повреждён: нет номера схемы');
  if (world.schema > CONST.SCHEMA) {
    throw new Error('Снапшот новее движка: схема ' + world.schema + ', поддерживается ' + CONST.SCHEMA);
  }
  if (world.schema < 1) throw new Error('Снапшот повреждён: неизвестная схема ' + world.schema);
  migrateWorld(world);
  const problems = [];
  const arrays = ['species', 'polities', 'wars', 'treaties', 'frontier', 'ruins', 'chronicle', 'lastEvents', 'journal'];
  for (let i = 0; i < arrays.length; i++) {
    if (!Array.isArray(world[arrays[i]])) problems.push('нет массива ' + arrays[i]);
  }
  if (!Number.isFinite(world.commandSeq)) problems.push('нет commandSeq');
  if (!world.rel || typeof world.rel !== 'object' || Array.isArray(world.rel)) problems.push('нет таблицы отношений rel');
  if (!world.settings || typeof world.settings !== 'object') problems.push('нет settings');
  else if (!(world.settings.macroIntervalDays > 0)) problems.push('некорректный settings.macroIntervalDays');
  if (!world.stats || typeof world.stats !== 'object') problems.push('нет stats');
  if (!Number.isFinite(world.t)) problems.push('некорректное время t');
  if (typeof world.seed !== 'string' || !world.seed) problems.push('нет seed');
  if (!Number.isFinite(world.tickSeq)) problems.push('нет tickSeq');
  if (problems.length) throw new Error('Снапшот повреждён: ' + problems.join('; '));
  return world;
}

module.exports = { createWorld, validateWorld, migrateWorld, MIGRATIONS };
