/* ==========================================================================
   Наука: очки исследований, выбор цели (ИИ), открытия и диффузия.

   Все случайные числа — из производных потоков rngFor(seed, stream, id, tick),
   поэтому порядок обхода держав не влияет на результат.
   ========================================================================== */
'use strict';

const tech = require('./tech.js');
const events = require('./events.js');
const diplomacy = require('./diplomacy.js');
const { rngFor } = require('../engine/rng.js');
const contextMod = require('./context.js');

/** Веса выбора цели исследования с учётом характера, нужды и войны. */
function chooseTarget(ctx, polity, rng) {
  const avail = tech.available(polity.techMask);
  if (!avail.length) return -1;
  const sp = contextMod.speciesOf(ctx, polity);
  const ethos = sp.ethos;
  const s = polity.summary || {};
  const traits = polity.ruler.traits;
  const atWar = !!s.atWar;
  const w = { econ: 1, soc: 1, sci: 1, mil: 1, space: 1, bio: 1 };
  w.mil += Math.max(0, ethos.martial) * 1.6 + traits.aggression * 0.9;
  w.econ += Math.max(0, ethos.mercantile) * 1.6;
  w.sci += Math.max(0, ethos.scholarly) * 1.9;
  w.soc += Math.max(0, ethos.traditional) * 0.6 + Math.max(0, ethos.spiritual) * 0.8;
  w.bio += Math.max(0, ethos.spiritual) * 0.4 + ((s.foodStress || 0) > 0.02 ? 1 : 0);
  if (atWar) w.mil += 1.6;
  if ((s.foodStress || 0) > 0.03) w.econ += 1.2;
  if ((polity.stability || 0) < 0.45) w.soc += 1.2;
  if (ethos.traditional > 0.3) w.sci *= 0.7;
  return rng.weighted(avail, (idx) => {
    const node = tech.NODES[idx];
    let v = w[node.branch] || 1;
    v *= 1.1 + 0.15 * (1 - Math.min(1, node.cost / 1000));
    if ((s.foodStress || 0) > 0.03 && (node.mods.food || 0) > 0) v *= 3;
    if (atWar && (node.mods.army || 0) > 0) v *= 2;
    return v;
  });
}

function learnTech(world, polity, idx) {
  polity.techMask = tech.learn(polity.techMask, idx) >>> 0;
  polity.techMods = tech.modsFor(polity.techMask);
  if (polity.research && polity.research.targetIdx === idx) polity.research.targetIdx = -1;
  world.stats.techsLearned++;
  return tech.NODES[idx];
}

/**
 * Диффузия технологий: держава с хорошими отношениями иногда перенимает
 * доступную технологию соседа. Вероятность масштабируется от dtYears.
 */
function diffusion(ctx, world, dtYears) {
  const ps = world.polities;
  if (ps.length < 2) return;
  const chance = dtYears >= 1 ? Math.min(0.35, 0.12 * dtYears) : Math.min(0.2, 0.9 * dtYears);
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    const rng = rngFor(world.seed, 'diffuse', p.id, world.tickSeq);
    if (!rng.chance(chance)) continue;
    let best = null;
    let bestRel = 15;
    for (let j = 0; j < ps.length; j++) {
      const q = ps[j];
      if (q.id === p.id) continue;
      const rel = diplomacy.getRel(world, p.id, q.id);
      if (rel > bestRel) {
        bestRel = rel;
        best = q;
      }
    }
    if (!best) continue;
    const cand = [];
    for (let t = 0; t < tech.NODES.length; t++) {
      const bit = (1 << t);
      if ((best.techMask & bit) && !(p.techMask & bit) && tech.prereqMet(p.techMask, t)) cand.push(t);
    }
    if (!cand.length) continue;
    const idx = rng.pick(cand);
    const node = learnTech(world, p, idx);
    events.emit(world, 'tech_diffused', {
      sig: 2,
      actors: [p.id, best.id],
      place: p.provinces[0] ? p.provinces[0].name : null,
      text: p.name + ' перенимает технологию «' + node.name + '» (источник: ' + best.name + ').',
      extra: { polityId: p.id, fromId: best.id, tech: node.key }
    });
  }
}

function tick(ctx, world, dtDays, dtYears) {
  for (let i = 0; i < world.polities.length; i++) {
    const p = world.polities[i];
    const rng = rngFor(world.seed, 'research', p.id, world.tickSeq);
    const s = p.summary || {};
    if (!p.research) p.research = { targetIdx: -1, points: 0 };
    if (p.research.targetIdx == null || p.research.targetIdx < 0) {
      p.research.targetIdx = chooseTarget(ctx, p, rng);
    }
    p.research.points += (s.scienceDay || 0) * dtDays;
    let guard = 0;
    while (guard++ < 16) {
      const idx = p.research.targetIdx;
      if (idx == null || idx < 0) {
        p.research.targetIdx = chooseTarget(ctx, p, rng);
        if (p.research.targetIdx < 0) break;
        continue;
      }
      const node = tech.NODES[idx];
      if (!node || tech.has(p.techMask, idx)) {
        p.research.targetIdx = chooseTarget(ctx, p, rng);
        continue;
      }
      if (p.research.points < node.cost) break;
      p.research.points -= node.cost;
      const learned = learnTech(world, p, idx);
      p.research.targetIdx = chooseTarget(ctx, p, rng);
      events.emit(world, 'tech_discovered', {
        sig: 2,
        actors: [p.id],
        place: p.provinces[0] ? p.provinces[0].name : null,
        text: p.name + ' открывает «' + learned.name + '» (' + tech.ERAS[learned.era] + ').',
        extra: { polityId: p.id, tech: learned.key, era: learned.era }
      });
    }
  }
  diffusion(ctx, world, dtYears);
}

module.exports = { tick, diffusion, chooseTarget, learnTech };
