/* ==========================================================================
   Войны (этап 1): кампании агрегатов.

   Война — объект {id, a, b, startDay, scoreA (-100..100), battles, ...}.
   На каждом макро-тике:
   - счёт меняется от соотношения сил + шум (детерминированный поток war);
   - обе стороны несут потери населением;
   - с заметным перевесом или по истечении времени подписывается мир:
     колония побеждённого переходит победителю, иначе — контрибуция.
   ========================================================================== */
'use strict';

const events = require('./events.js');
const diplomacy = require('./diplomacy.js');
const contextMod = require('./context.js');
const { rngFor } = require('../engine/rng.js');

const clamp = diplomacy.clamp;
const REASONS = ['спор о границах', 'старая обида', 'торговый конфликт', 'амбиции правителя',
  'поиск новых земель', 'борьба за влияние'];

function declareWar(ctx, world, attacker, defender, reason) {
  const day = events.dayOf(world);
  const war = {
    id: world.nextWarId++,
    a: attacker.id,
    b: defender.id,
    startDay: day,
    scoreA: 0,
    battles: 0,
    lastBattleScore: 0,
    reason: reason || REASONS[0]
  };
  world.wars.push(war);
  diplomacy.invalidateWarState(ctx);
  diplomacy.changeRel(world, attacker.id, defender.id, -30);
  world.stats.warsDeclared = (world.stats.warsDeclared || 0) + 1;
  const capB = defender.provinces[0] ? defender.provinces[0].name : null;
  events.emit(world, 'war_declared', {
    sig: 4,
    actors: [attacker.id, defender.id],
    place: capB,
    text: attacker.name + ' объявляет войну: ' + defender.name + ' (причина: ' + war.reason + ').',
    extra: { warId: war.id, attackerId: attacker.id, defenderId: defender.id }
  });
  return war;
}

function applyCasualties(p, share) {
  const s = share > 0 ? share : 0;
  for (let i = 0; i < p.provinces.length; i++) {
    const prov = p.provinces[i];
    const next = prov.pop * (1 - s);
    if (next > 50) prov.pop = next;
  }
}

function pickPlace(p, rng) {
  const provs = p.provinces;
  if (!provs.length) return '';
  return provs[rng.int(provs.length)].name;
}

function makePeace(ctx, world, war) {
  const A = ctx.byId.get(war.a);
  const B = ctx.byId.get(war.b);
  if (!A || !B) return;
  const day = events.dayOf(world);
  const score = war.scoreA;
  const decisive = Math.abs(score) >= 20;
  let winner = null;
  let loser = null;
  if (decisive) {
    if (score > 0) { winner = A; loser = B; } else { winner = B; loser = A; }
  }
  let outcome = 'белый мир';
  if (winner && loser) {
    let ceded = null;
    for (let i = loser.provinces.length - 1; i >= 0; i--) {
      if (loser.provinces[i].kind !== 'capital') {
        ceded = loser.provinces.splice(i, 1)[0];
        break;
      }
    }
    if (ceded) {
      winner.provinces.push(ceded);
      contextMod.setFrontierOwner(world, ceded.planetId, winner.id);
      loser.stability = clamp(loser.stability - 0.08, 0, 1);
      loser.legitimacy = clamp(loser.legitimacy - 0.07, 0, 1);
      winner.stability = clamp(winner.stability + 0.04, 0, 1);
      winner.legitimacy = clamp(winner.legitimacy + 0.04, 0, 1);
      winner.stats.warsWon = (winner.stats.warsWon || 0) + 1;
      loser.stats.warsLost = (loser.stats.warsLost || 0) + 1;
      diplomacy.setRel(world, A.id, B.id, -25);
      outcome = 'победа ' + winner.name;
      events.emit(world, 'province_ceded', {
        sig: 4,
        actors: [winner.id, loser.id],
        place: ceded.name,
        text: winner.name + ' получает ' + ceded.name + ' по мирному договору с ' + loser.name + '.',
        extra: { winnerId: winner.id, loserId: loser.id, warId: war.id }
      });
    } else {
      const reparations = Math.round(Math.max(0, loser.treasury) * 0.25);
      if (reparations > 0) {
        loser.treasury -= reparations;
        winner.treasury += reparations;
      }
      loser.stability = clamp(loser.stability - 0.05, 0, 1);
      loser.legitimacy = clamp(loser.legitimacy - 0.05, 0, 1);
      winner.stability = clamp(winner.stability + 0.03, 0, 1);
      winner.legitimacy = clamp(winner.legitimacy + 0.03, 0, 1);
      winner.stats.warsWon = (winner.stats.warsWon || 0) + 1;
      loser.stats.warsLost = (loser.stats.warsLost || 0) + 1;
      diplomacy.setRel(world, A.id, B.id, -15);
      // Побеждённый без колоний платит дань победителю 3 года (реальный минус к доходу).
      diplomacy.signTreaty(world, loser.id, winner.id, 'tribute', day, 3);
      outcome = 'победа ' + winner.name + (reparations > 0 ? ', контрибуция ' + reparations : '') + ', дань на 3 года';
      events.emit(world, 'reparations', {
        sig: 3,
        actors: [winner.id, loser.id],
        text: 'Контрибуция: ' + loser.name + ' → ' + winner.name + ' (' + reparations + ' кредитов).',
        extra: { winnerId: winner.id, loserId: loser.id, warId: war.id, reparations }
      });
    }
  } else {
    diplomacy.changeRel(world, A.id, B.id, 5);
  }
  diplomacy.signTreaty(world, A.id, B.id, 'peace', day, 1);
  world.stats.peaces = (world.stats.peaces || 0) + 1;
  events.emit(world, 'war_ended', {
    sig: 4,
    actors: [A.id, B.id],
    text: 'Мир: ' + A.name + ' и ' + B.name + ' — ' + (decisive ? outcome : 'белый мир') + '.',
    extra: { warId: war.id, score: Math.round(score), decisive }
  });
}

function tick(ctx, world, dtDays, dtYears) {
  if (!world.wars.length) return;
  const day = events.dayOf(world);
  const sqrtDt = Math.sqrt(dtYears);
  for (let wi = world.wars.length - 1; wi >= 0; wi--) {
    const war = world.wars[wi];
    const A = ctx.byId.get(war.a);
    const B = ctx.byId.get(war.b);
    if (!A || !B) {
      world.wars.splice(wi, 1);
      diplomacy.invalidateWarState(ctx);
      continue;
    }
    const rng = rngFor(world.seed, 'war', war.id, world.tickSeq);
    const Sa = (A.summary && A.summary.military) || 0;
    const Sb = (B.summary && B.summary.military) || 0;
    const ratio = (Sa - Sb) / (Sa + Sb + 1);
    const drift = ratio * 600 * dtYears + rng.gauss() * 8 * sqrtDt;
    war.scoreA = clamp(war.scoreA + drift, -100, 100);

    const weakerIsA = ratio < 0;
    applyCasualties(A, dtYears * (0.003 + (weakerIsA ? 0.009 : 0)));
    applyCasualties(B, dtYears * (0.003 + (!weakerIsA ? 0.009 : 0)));

    if (Math.abs(war.scoreA - war.lastBattleScore) >= 10 || (day - war.startDay > 0 && rng.chance(0.22))) {
      war.lastBattleScore = war.scoreA;
      war.battles++;
      world.stats.battles = (world.stats.battles || 0) + 1;
      const lead = ratio >= 0 ? A : B;
      const lagger = ratio >= 0 ? B : A;
      const where = pickPlace(lagger, rng);
      events.emit(world, 'battle', {
        sig: 3,
        actors: [war.a, war.b],
        place: where,
        text: 'Сражение у ' + where + ': ' + lead.name + ' теснит ' + lagger.name + '.',
        extra: { warId: war.id, score: Math.round(war.scoreA) }
      });
    }

    const duration = day - war.startDay;
    if (Math.abs(war.scoreA) >= 45 || duration >= 120 || (duration >= 60 && rng.chance(0.25))) {
      makePeace(ctx, world, war);
      world.wars.splice(wi, 1);
      diplomacy.invalidateWarState(ctx);
    }
  }
}

/** Принудительно завершить войну по id (команда «peace», реплей). */
function endWar(ctx, world, warId) {
  for (let i = world.wars.length - 1; i >= 0; i--) {
    const war = world.wars[i];
    if (war.id !== warId) continue;
    makePeace(ctx, world, war);
    world.wars.splice(i, 1);
    diplomacy.invalidateWarState(ctx);
    return { ok: true, warId };
  }
  return { ok: false, why: 'война не найдена: ' + warId };
}

/** Простейшая оценка силы для проверки/тестов. */
function strengthOf(p) {
  return (p.summary && p.summary.military) || 0;
}

module.exports = { tick, declareWar, makePeace, endWar, applyCasualties, strengthOf, REASONS };
