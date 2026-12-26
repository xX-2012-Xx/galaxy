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

  // Военная усталость: копится на войне и медленно спадает в мире.
  // Затяжные и чередующиеся войны подрывают порядок (см. ниже).
  let wear = p.warWeariness || 0;
  if (s.atWar) wear = Math.min(0.9, wear + dtYears * 1.1);
  else wear = Math.max(0, wear - dtYears * 0.6);
  p.warWeariness = wear;

  // Целевая стабильность: процветание, налоги, война, усталость,
  // перерасширение, долг, легитимность.
  let target = 0.5;
  target -= s.foodStress * 0.8;
  const sh = s.resourceShortage;
  if (sh) target -= sh.materials * 0.15 + sh.energy * 0.2 + sh.goods * 0.15;
  if (p.treasury >= 0) target += 0.03;
  else {
    const debtYears = (-p.treasury) / Math.max(1, s.incomeYear);
    target -= 0.14 + Math.min(0.24, debtYears * 0.12);
  }
  target -= Math.max(0, p.taxRate - 0.18) * 1.5;           // налог выше 18% давит на порядок
  target += p.taxRate < 0.12 ? 0.02 : 0;
  target -= Math.max(0, s.adminLoad - 1) * 0.30;           // перерасширение
  target += s.atWar ? -0.08 : 0;
  target -= wear * 0.26;                                    // усталость от войн
  target += Math.min(2, diplomacy.alliancePartners(ctx, world, p.id, day)) * 0.025; // союзы успокаивают
  target += (p.legitimacy - 0.5) * 0.4;
  target += (p.ruler.traits.competence - 0.5) * 0.08;
  target += (p.techMods.stability || 0) * 0.25;
  target = clamp(target, 0.05, 0.95);

  const k = 1 - Math.exp(-dtDays / 40);
  p.stability = clamp(p.stability + (target - p.stability) * k, 0, 1);
  // Легитимность сама возвращается к норме, но на войне и в долгах — медленнее.
  const legRate = (s.atWar || p.treasury < 0) ? 0.07 : 0.2;
  p.legitimacy = clamp(p.legitimacy + (0.55 - p.legitimacy) * k * legRate, 0, 1);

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

  // Внутренние смуты: при слабеющем порядке вспыхивают волнения, заговоры и
  // бунты — они ещё сильнее роняют стабильность и могут довести до отделения.
  if (p.stability < 0.42 && day >= (p.crisisCooldownUntilDay || 0)) {
    const rngU = rngFor(world.seed, 'unrest', p.id, world.tickSeq);
    const sev = clamp((0.42 - p.stability) / 0.42, 0, 1);
    if (rngU.chance(clamp(0.06 + sev * 0.6, 0, 0.42))) {
      const kind = rngU.pick(['unrest', 'riot', 'plot']);
      const drop = 0.04 + rngU.next() * 0.05 + sev * 0.04;
      p.stability = clamp(p.stability - drop, 0, 1);
      p.legitimacy = clamp(p.legitimacy - (0.03 + rngU.next() * 0.05), 0, 1);
      let text;
      if (kind === 'riot') {
        for (let i = 0; i < p.provinces.length; i++) p.provinces[i].pop *= 0.985;
        text = 'Бунты в ' + p.name + ': толпы на улицах, порядок трещит по швам.';
      } else if (kind === 'plot') {
        const loss = Math.min(Math.max(0, p.treasury) * 0.08, 4000);
        p.treasury -= loss;
        // Заговор при совсем расшатанном порядке может закончиться переворотом.
        if (p.stability < 0.25 && p.provinces.length > 0 && rngU.chance(0.35)) {
          const oldName = p.ruler ? p.ruler.name : 'прежний правитель';
          const sp = contextMod.speciesOf(ctx, p);
          const dayNow = events.dayOf(world);
          const nr = rulers.createRuler(rngU, sp, p.government, dayNow);
          p.ruler = nr;
          p.legitimacy = clamp(0.45 + rngU.next() * 0.15, 0, 1);
          p.stability = clamp(p.stability - 0.05, 0, 1);
          world.stats.coups = (world.stats.coups || 0) + 1;
          events.emit(world, 'coup', {
            sig: 5, actors: [p.id], place: p.provinces[0] ? p.provinces[0].name : null,
            text: 'Переворот в ' + p.name + ': ' + oldName + ' свергнут, к власти приходит ' + nr.name + '.',
            extra: { polityId: p.id }
          });
          text = 'Заговор в ' + p.name + ': приближённые плетут интриги — в стране переворот.';
        } else {
          text = 'Заговор в ' + p.name + ': приближённые плетут интриги, доверие к власти тает.';
        }
      } else {
        text = 'Смута в ' + p.name + ': недовольство выливается в волнения, порядок слабеет.';
      }
      p.crisisCooldownUntilDay = day + rngU.range(65, 120);
      world.stats.unrests = (world.stats.unrests || 0) + 1;
      events.emit(world, 'unrest', {
        sig: 4, actors: [p.id], place: p.provinces[0] ? p.provinces[0].name : null,
        text, extra: { polityId: p.id, kind }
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
  p.crisisCooldownUntilDay = day + 180;
  prov.kind = 'capital';

  const np = {
    id,
    name,
    color: p.color,
    speciesId: p.speciesId,
    government: gov,
    ruler,
    provinces: [prov],
    stock: economy.initialStock(prov.pop),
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
    crisisCooldownUntilDay: day + 120,
    warWeariness: 0,
    lastColonyDay: day,
    stats: { warsWon: 0, warsLost: 0, coloniesFounded: 0 },
    foundedDay: day
  };
  contextMod.addPolity(ctx, world, np);
  contextMod.setFrontierOwner(world, prov.planetId, np.id);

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
    const stab = p.stability;
    if (stab < 0.28 && p.provinces.length > 1) {
      const ch = Math.min(0.45, 0.12 + (0.28 - stab) * 1.2);
      if (rng.chance(ch)) {
        splinterPolity(ctx, world, p, rng);
        continue;
      }
    }
    if (stab < 0.15) {
      const ch = Math.min(0.4, 0.08 + (0.15 - stab) * 1.5);
      if (rng.chance(ch)) collapsePolity(ctx, world, p, rng);
    }
  }
}

module.exports = {
  tick, crisis, splinterPolity, collapsePolity,
  holdElection, succeedRuler, updatePolity
};
