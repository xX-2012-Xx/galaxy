/* ==========================================================================
   Колонизация (этап 1, упрощённо): ближайший свободный мир из «фронтира».
   Требует технологию «Колонизация» (colony), казну, население и запас
   административной ёмкости. Оптимизация: поиск по массиву фронтира без
   обращения к галактике (планеты уже отобраны при создании мира).
   ========================================================================== */
'use strict';

const CONST = require('./const.js');
const tech = require('./tech.js');
const events = require('./events.js');
const planetMath = require('./planetmath.js');
const economy = require('./economy.js');

const COLONY_COST = 4000;
const COLONISTS = 3000;

function tryColonize(ctx, world, p) {
  if (!tech.knows(p.techMask, 'colony')) return false;
  const s = p.summary;
  if (!s || s.atWar) return false;
  if (s.adminLoad > 1.25) return false;
  if (s.pop < 35000) return false;
  if (p.treasury < COLONY_COST * 2) return false;
  const day = events.dayOf(world);
  if (day < (p.lastColonyDay || 0) + 60) return false;

  const frontier = world.frontier;
  const provs = p.provinces;
  let best = -1;
  let bestDist = CONST.FRONTIER_RANGE + 1;
  const geo = ctx.geo;
  for (let i = 0; i < frontier.length; i++) {
    const t = frontier[i];
    if (t.ownerId) continue;
    // расстояние до ближайшей своей провинции
    let dmin = Infinity;
    for (let k = 0; k < provs.length; k++) {
      const d = geo.hexDist(provs[k].hex, t.hex);
      if (d < dmin) dmin = d;
    }
    if (dmin < bestDist) {
      bestDist = dmin;
      best = i;
    }
  }
  if (best < 0) return false;
  const target = frontier[best];
  target.ownerId = p.id;

  p.treasury -= COLONY_COST;

  // Переселенцы: берём из самой населённой провинции.
  let donor = provs[0];
  for (let i = 1; i < provs.length; i++) if (provs[i].pop > donor.pop) donor = provs[i];
  const take = Math.min(COLONISTS, Math.max(0, donor.pop - 5000));
  donor.pop -= take;

  const colPop = Math.max(800, take + 1200);
  const prov = {
    id: world.nextProvinceId++,
    name: target.name,
    planetId: target.planetId,
    starIdx: target.starIdx,
    hex: target.hex,
    kind: 'colony',
    pop: colPop,
    cap: planetMath.capFor(target.hab),
    foodBase: planetMath.foodBaseFor(target.typeKey),
    rich: target.rich || 1,
    buildings: economy.defaultBuildings('colony'),
    foundedDay: day
  };
  const colonyIdx = p.provinces.length;
  provs.push(prov);
  p.lastColonyDay = day;
  p.stats.coloniesFounded = (p.stats.coloniesFounded || 0) + 1;
  world.stats.coloniesFounded++;

  events.emit(world, 'colony_founded', {
    sig: 3,
    actors: [p.id],
    place: prov.name,
    text: p.name + ' основывает колонию ' + prov.name + ' (переселенцев: ' + Math.round(colPop) + ').',
    extra: { polityId: p.id, planetId: prov.planetId, provinceIndex: colonyIdx }
  });
  return true;
}

module.exports = { tryColonize, COLONY_COST, COLONISTS };
