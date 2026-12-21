/* ==========================================================================
   Внутренняя политика: стабильность, легитимность, правители и выборы,
   голод, кризисы (отделение провинций, распад державы, руины).

   Сроки (свод v1.3): выборы в республиках/вольных городах — каждые 96
   игровых дней; монархи/теократы/вожди/хунты сменяются по смерти или
   перевороту; поколение — 5–8 игр. лет.
   ========================================================================== */
'use strict';

const tech = require('./tech.js');
const events = require('./events.js');
const diplomacy = require('./diplomacy.js');
const rulers = require('./rulers.js');
const economy = require('./economy.js');
const names = require('./names.js');
const contextMod = require('./context.js');
const { rngFor } = require('../engine/rng.js');

const clamp = diplomacy.clamp;

function holdElection(ctx, world, p, rng) {
  const sp = contextMod.speciesOf(ctx, p);
  const day = events.dayOf(world);
  const old = p.ruler;
  p.ruler = rulers.createRuler(rng, sp, p.government, day);
  p.legitimacy = clamp(p.legitimacy * 0.8 + 0.18, 0, 1);
  p.stability = clamp(p.stability + 0.02, 0, 1);
  world.stats.elections = (world.stats.elections || 0) + 1;
  events.emit(world, 'election', {
    sig: 3,
    actors: [p.id],
    place: p.provinces[0] ? p.provinces[0].name : null,
    text: p.name + ': выборы — к власти приходит ' + p.ruler.name + ' (' + (p.ruler.party || 'новый курс') + '); прежний лидер ' + old.name + ' покидает пост.',
    extra: { polityId: p.id }
  });
}

function succeedRuler(ctx, world, p, rng) {
  const sp = contextMod.speciesOf(ctx, p);
  const day = events.dayOf(world);
  const old = p.ruler;
  const dynastic = p.government === 'monarchy' || p.government === 'theocracy' || p.government === 'tribe';
  const keepDyn = dynastic && rng.chance(0.65);
  const nr = rulers.createRuler(rng, sp, p.government, day, keepDyn ? old.dynasty : null);
  p.ruler = nr;
  p.legitimacy = clamp(p.legitimacy * 0.75 + (keepDyn ? 0.14 : 0.03), 0, 1);
  p.stability = clamp(p.stability - 0.03, 0, 1);
  world.stats.rulerDeaths = (world.stats.rulerDeaths || 0) + 1;
  const place = p.provinces[0] ? p.provinces[0].name : null;
  events.emit(world, 'ruler_death', {
    sig: 3, actors: [p.id], place,
    text: p.name + ': умирает ' + old.name + ' (дом ' + old.dynasty + ').',
    extra: { polityId: p.id }
  });
  events.emit(world, 'ruler_crowned', {
    sig: 3, actors: [p.id], place,
    text: keepDyn
      ? ('Наследник ' + nr.name + ' из дома ' + nr.dynasty + ' принимает власть.')
      : ('Новая династия: ' + nr.name + ' из дома ' + nr.dynasty + ' восходит на престол.'),
    extra: { polityId: p.id }
  });
}

function updatePolity(ctx, world, p, dtDays, dtYears) {
  const r = p.ruler;
  const day = events.dayOf(world);
  r.age += dtYears;

  if (rulers.isElected(p.government)) {
    if (day >= r.termEndDay || r.age >= r.lifespan) {
      holdElection(ctx, world, p, rngFor(world.seed, 'election', p.id, world.tickSeq));
    }
  } else if (r.age >= r.lifespan) {
    succeedRuler(ctx, world, p, rngFor(world.seed, 'succession', p.id, world.tickSeq));
  }

  const s = p.summary;
  if (!s) return;

  // Целевая стабильность: процветание, налоги, война, перерасширение, легитимность.
  let target = 0.52;
  target -= s.foodStress * 0.8;
  target += p.treasury >= 0 ? 0.04 : -0.22;
  target -= Math.max(0, p.taxRate - 18) * 0.015;          // налог выше 18% давит на порядок
  target += p.taxRate < 12 ? 0.02 : 0;
  target -= Math.max(0, s.adminLoad - 1) * 0.25;
  target += s.atWar ? -0.1 : 0;
  target += (p.legitimacy - 0.5) * 0.4;
  target += (p.ruler.traits.competence - 0.5) * 0.08;
  target += (p.techMods.stability || 0) * 0.5;
  target = clamp(target, 0.05, 0.95);

  const k = 1 - Math.exp(-dtDays / 40);
  p.stability = clamp(p.stability + (target - p.stability) * k, 0, 1);
  p.legitimacy = clamp(p.legitimacy + (0.55 - p.legitimacy) * k * 0.2, 0, 1);

  // Голод: вероятность растёт с нехваткой еды.
  if (s.foodStress > 0.12) {
    const rng = rngFor(world.seed, 'famine', p.id, world.tickSeq);
    if (rng.chance(0.12)) {
      for (let i = 0; i < p.provinces.length; i++) p.provinces[i].pop *= 0.97;
      p.stability = clamp(p.stability - 0.08, 0, 1);
      world.stats.famines = (world.stats.famines || 0) + 1;
      events.emit(world, 'famine', {
        sig: 4, actors: [p.id], place: p.provinces[0] ? p.provinces[0].name : null,
        text: 'Голод в ' + p.name + ': нехватка еды уносит людей и подрывает порядок.',
        extra: { polityId: p.id }
      });
    }
  }
}

function tick(ctx, world, dtDays, dtYears) {
  for (let i = 0; i < world.polities.length; i++) {
    updatePolity(ctx, world, world.polities[i], dtDays, dtYears);
  }
}

/** Провинция отделяется от державы и становится новой державой. */
function splinterPolity(ctx, world, p, rng) {
  const provs = p.provinces;
  let idx = -1;
  for (let i = provs.length - 1; i >= 0; i--) {
    if (provs[i].kind !== 'capital') {
      idx = i;
      break;
    }
  }
  if (idx < 0) return null;
  const prov = provs.splice(idx, 1)[0];
  const day = events.dayOf(world);
  const sp = contextMod.speciesOf(ctx, p);
  const id = world.nextPolityId++;
  const gov = rng.chance(0.55) ? 'republic' : 'freecity';
  const name = names.splinterName(rng, prov.name);
  const ruler = rulers.createRuler(rng, sp, gov, day);
  const treasury = Math.max(200, Math.min(p.treasury * 0.12, 5000));
  p.treasury -= treasury;
  prov.kind = 'capital';

  const np = {
    id,
    name,
    color: p.color,
    speciesId: p.speciesId,
    government: gov,
    ruler,
    provinces: [prov],
    treasury,
    taxRate: 0.2,
    militaryShare: 0.35,
    stability: 0.5,
    legitimacy: 0.5,
    techMask: p.techMask,
    techMods: tech.modsFor(p.techMask),
    research: { targetIdx: -1, points: 0 },
    summary: economy.emptySummary(),
    diplomacyCooldownUntilDay: day + 90,
    lastColonyDay: day,
    stats: { warsWon: 0, warsLost: 0, coloniesFounded: 0 },
    foundedDay: day
  };
  contextMod.addPolity(ctx, world, np);

  // Отношения: с бывшей метрополией — вражда, с остальными — половина её связей.
  for (let i = 0; i < world.polities.length; i++) {
    const q = world.polities[i];
    if (q.id === np.id) continue;
    let base;
    if (q.id === p.id) base = -45;
    else base = Math.round(diplomacy.getRel(world, p.id, q.id) * 0.5) + rng.range(-8, 8);
    diplomacy.setRel(world, np.id, q.id, base);
  }

  world.stats.splinters = (world.stats.splinters || 0) + 1;
  events.emit(world, 'splinter', {
    sig: 4,
    actors: [p.id, np.id],
    place: prov.name,
    text: 'Провинция ' + prov.name + ' отделяется от ' + p.name + ': провозглашена ' + np.name + '.',
    extra: { parentId: p.id, polityId: np.id }
  });
  return np;
}

/** Держава распадается: провинции становятся руинами, запись — в легенды. */
function collapsePolity(ctx, world, p, rng) {
  const day = events.dayOf(world);
  const sp = contextMod.speciesOf(ctx, p);
  const era = tech.eraOf(p.techMask);
  for (let i = 0; i < p.provinces.length; i++) {
    const prov = p.provinces[i];
    world.ruins.push({
      id: world.nextRuinId++,
      name: prov.name,
      planetId: prov.planetId,
      starIdx: prov.starIdx,
      hex: prov.hex,
      kind: prov.kind,
      people: sp.name,
      polity: p.name,
      era,
      day,
      pop: Math.round(prov.pop)
    });
  }
  const place = p.provinces[0] ? p.provinces[0].name : null;
  const provCount = p.provinces.length;
  world.stats.collapses = (world.stats.collapses || 0) + 1;
  events.emit(world, 'collapse', {
    sig: 5,
    actors: [p.id],
    place,
    text: p.name + ' распадается: города и колонии лежат в руинах, память о державе уходит в легенды.',
    extra: { polityId: p.id, era, provinces: provCount }
  });
  contextMod.removePolity(ctx, world, p.id);
  return true;
}

/** Кризисы: отделение колоний при низкой стабильности, распад при обвале. */
function crisis(ctx, world, dtDays, dtYears) {
  const list = world.polities.slice();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!ctx.byId.has(p.id)) continue;
    const rng = rngFor(world.seed, 'crisis', p.id, world.tickSeq);
    if (p.stability < 0.22 && p.provinces.length > 1 && rng.chance(0.35)) {
      splinterPolity(ctx, world, p, rng);
      continue;
    }
    if (p.stability < 0.1 && rng.chance(0.3)) collapsePolity(ctx, world, p, rng);
  }
}

module.exports = {
  tick, crisis, splinterPolity, collapsePolity,
  holdElection, succeedRuler, updatePolity
};
