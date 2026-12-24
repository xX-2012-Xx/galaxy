/* ==========================================================================
   ИИ-державы: бюджет, налоги, военная доля, наука, дипломатия, войны,
   колонизация.

   Решения объяснимы и детерминированы: каждая держава получает свой поток
   rngFor(seed, 'ai', polityId, tickSeq). На макро-тике (10 игровых дней в
   живом мире, год в предыстории) выполняется один проход решений.
   ========================================================================== */
'use strict';

const events = require('./events.js');
const diplomacy = require('./diplomacy.js');
const expansion = require('./expansion.js');
const research = require('./research.js');
const wars = require('./wars.js');
const { rngFor } = require('../engine/rng.js');
const { speciesOf } = require('./context.js');

const clamp = diplomacy.clamp;
const REASONS = wars.REASONS;

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

/** Минимальное расстояние между провинциями двух держав (в гексах). */
function minProvinceDistance(ctx, p, q) {
  const geo = ctx.geo;
  let best = 9999;
  const ap = p.provinces;
  const aq = q.provinces;
  for (let i = 0; i < ap.length; i++) {
    const h = ap[i].hex;
    for (let j = 0; j < aq.length; j++) {
      const d = geo.hexDist(h, aq[j].hex);
      if (d < best) best = d;
    }
  }
  return best;
}

function neighborsOf(ctx, world, p) {
  const out = [];
  const range = world.settings.diplomacyRange;
  const polities = world.polities;
  for (let i = 0; i < polities.length; i++) {
    const q = polities[i];
    if (q.id === p.id) continue;
    const d = minProvinceDistance(ctx, p, q);
    if (d > range) continue;
    out.push({ q, d, rel: diplomacy.getRel(world, p.id, q.id) });
  }
  return out;
}

/**
 * @param {Array} [nearPolities] заранее найденные соседи в радиусе (из ai.tick,
 *   чтобы не считать попарные расстояния дважды). Отношения всё равно берутся
 *   на момент решения — они могли измениться за этот же тик.
 */
function decide(ctx, world, p, nearPolities) {
  const s = p.summary;
  if (!s) return;
  const rng = rngFor(world.seed, 'ai', p.id, world.tickSeq);
  const day = events.dayOf(world);
  const sp = speciesOf(ctx, p);
  const traits = p.ruler.traits;

  // --- 1. Налоговая ставка под текущую ситуацию ---
  if (p.treasury < 0 || s.balanceYear < 0) p.taxRate = clamp(p.taxRate + 0.02, 0.08, 0.42);
  else if (p.stability < 0.55 && p.taxRate > 0.1) p.taxRate = clamp(p.taxRate - 0.02, 0.08, 0.42);
  else if (p.taxRate > 0.12 && p.treasury > s.expensesYear * 2) p.taxRate = clamp(p.taxRate - 0.01, 0.08, 0.42);
  else if (p.taxRate < 0.16 && p.treasury > s.expensesYear) p.taxRate = clamp(p.taxRate + 0.01, 0.08, 0.42);
  p.taxRate = round3(p.taxRate);

  // --- 2. Соседи в дипломатическом радиусе ---
  const neighbors = [];
  if (nearPolities) {
    for (let i = 0; i < nearPolities.length; i++) {
      const q = nearPolities[i];
      neighbors.push({ q, rel: diplomacy.getRel(world, p.id, q.id) });
    }
  } else {
    const list = neighborsOf(ctx, world, p);
    for (let i = 0; i < list.length; i++) neighbors.push(list[i]);
  }

  // --- 3. Доля военного бюджета: угроза/война повышают, мир и дефицит снижают ---
  let threatened = s.atWar;
  for (let i = 0; i < neighbors.length; i++) {
    if (neighbors[i].rel <= -25) {
      threatened = true;
      break;
    }
  }
  if (threatened) p.militaryShare = clamp(p.militaryShare + 0.03, 0.15, 0.7);
  else if (s.balanceYear < 0 || p.stability < 0.4) p.militaryShare = clamp(p.militaryShare - 0.02, 0.15, 0.7);
  else if (p.militaryShare > 0.32) p.militaryShare = clamp(p.militaryShare - 0.01, 0.15, 0.7);
  p.militaryShare = round3(p.militaryShare);

  // --- 4. Цель исследований ---
  if (!p.research) p.research = { targetIdx: -1, points: 0 };
  if (p.research.targetIdx == null || p.research.targetIdx < 0) {
    p.research.targetIdx = research.chooseTarget(ctx, p, rng);
  }

  // --- 5. Дипломатия: подарки и торговые договоры с дружественным соседом ---
  if (neighbors.length) {
    let best = null;
    for (let i = 0; i < neighbors.length; i++) {
      const n = neighbors[i];
      if (diplomacy.hasWarCtx(ctx, world, p.id, n.q.id)) continue;
      if (!best || n.rel > best.rel) best = n;
    }
    if (best && best.rel > 42 && !diplomacy.hasTreatyCtx(ctx, world, p.id, best.q.id, 'trade', day) && rng.chance(0.25)) {
      diplomacy.signTreaty(world, p.id, best.q.id, 'trade', day, 2);
      diplomacy.changeRel(world, p.id, best.q.id, 4);
      world.stats.tradeTreaties = (world.stats.tradeTreaties || 0) + 1;
      events.emit(world, 'treaty_signed', {
        sig: 3,
        actors: [p.id, best.q.id],
        text: p.name + ' и ' + best.q.name + ' заключают торговый договор.',
        extra: { polityId: p.id, partnerId: best.q.id, treaty: 'trade' }
      });
    } else if (best && best.rel > 60 && diplomacy.hasTreatyCtx(ctx, world, p.id, best.q.id, 'trade', day) &&
               !diplomacy.hasTreatyCtx(ctx, world, p.id, best.q.id, 'alliance', day) && rng.chance(0.12)) {
      diplomacy.signTreaty(world, p.id, best.q.id, 'alliance', day, 8);
      diplomacy.changeRel(world, p.id, best.q.id, 6);
      world.stats.alliancesSigned = (world.stats.alliancesSigned || 0) + 1;
      events.emit(world, 'alliance_signed', {
        sig: 4,
        actors: [p.id, best.q.id],
        text: p.name + ' и ' + best.q.name + ' заключают военный союз.',
        extra: { polityId: p.id, partnerId: best.q.id }
      });
    } else if (best && best.rel > -10 && best.rel < 35 && p.treasury > s.expensesYear * 3 && rng.chance(0.12)) {
      const gift = Math.min(1500, Math.round(p.treasury * 0.05));
      if (gift > 0) {
        p.treasury -= gift;
        diplomacy.changeRel(world, p.id, best.q.id, 3 + rng.int(4));
      }
    }
  }

  // --- 6. Мирное время: колонизация или подготовка войны ---
  const atWarNow = diplomacy.isAtWarCtx(ctx, world, p.id);
  if (atWarNow) return;

  const lastColony = p.lastColonyDay == null ? -60 : p.lastColonyDay;
  if (day >= lastColony + 60 && rng.chance(0.3)) {
    expansion.tryColonize(ctx, world, p);
  }

  if (day < (p.diplomacyCooldownUntilDay || 0)) return;
  if (p.stability <= 0.42 || s.balanceYear <= 0) return;
  if ((p.warWeariness || 0) > 0.3) return;

  let target = null;
  let bestScore = 0;
  const relThreshold = -5 - traits.aggression * 25 + traits.caution * 10;
  for (let i = 0; i < neighbors.length; i++) {
    const n = neighbors[i];
    const q = n.q;
    if (diplomacy.hasWarCtx(ctx, world, p.id, q.id)) continue;
    if (n.rel > relThreshold) continue;
    if (diplomacy.hasTreatyCtx(ctx, world, p.id, q.id, 'peace', day)) continue;
    if (diplomacy.hasTreatyCtx(ctx, world, p.id, q.id, 'alliance', day)) continue;
    const qs = q.summary || { military: 0, atWar: false };
    const qMil = qs.military || 0;
    const required = 1.15 + traits.caution * 0.35 - traits.aggression * 0.15;
    if (!qs.atWar && s.military < qMil * required) continue;
    if (qs.atWar && s.military < qMil * required * 0.8) continue;
    const score = (1 / (qMil + 1)) * (1 + (-n.rel) / 50) * (qs.atWar ? 1.3 : 1);
    if (score > bestScore) {
      bestScore = score;
      target = q;
    }
  }
  if (!target) return;
  const chance = 0.12 * (0.45 + traits.aggression * 1.4) * (1 + sp.ethos.martial * 0.3);
  if (!rng.chance(clamp(chance, 0.02, 0.6))) return;
  const reason = rng.pick(REASONS);
  wars.declareWar(ctx, world, p, target, reason);
  p.diplomacyCooldownUntilDay = day + 180;
}

/** Подпись состава провинций державы: меняется при основании/потере/передаче. */
function provinceSig(p) {
  const pr = p.provinces;
  let sum = 0;
  for (let i = 0; i < pr.length; i++) sum += pr[i].id * (i + 1);
  return pr.length + ':' + sum + ':' + (pr.length ? pr[pr.length - 1].id : 0);
}

function tick(ctx, world, dtDays, dtYears) {
  const ps = world.polities;
  const n = ps.length;
  const range = world.settings.diplomacyRange;
  // Попарные расстояния считаем один раз на тик и кэшируем между тиками:
  // расстояние между державами меняется только вместе с составом провинций.
  // Кэш живёт в runtime-контексте (не сериализуется) и пересоздаётся при restore.
  const cache = ctx.distCache || (ctx.distCache = new Map());
  const sigs = new Array(n);
  for (let i = 0; i < n; i++) sigs[i] = provinceSig(ps[i]);
  const near = new Array(n);
  for (let i = 0; i < n; i++) near[i] = [];
  for (let i = 0; i < n; i++) {
    const a = ps[i];
    for (let j = i + 1; j < n; j++) {
      const b = ps[j];
      const key = a.id < b.id ? a.id + ':' + b.id : b.id + ':' + a.id;
      const sa = a.id < b.id ? sigs[i] : sigs[j];
      const sb = a.id < b.id ? sigs[j] : sigs[i];
      let d;
      const ent = cache.get(key);
      if (ent && ent.sa === sa && ent.sb === sb) {
        d = ent.d;
      } else {
        d = minProvinceDistance(ctx, a, b);
        cache.set(key, { sa, sb, d });
      }
      if (d > range) continue;
      near[i].push(b);
      near[j].push(a);
    }
  }
  for (let i = 0; i < n; i++) decide(ctx, world, ps[i], near[i]);
}

module.exports = { tick, decide, minProvinceDistance };
