/* ==========================================================================
   Описание мира для CLI/тестов (без изменения состояния).
   ========================================================================== */
'use strict';

const events = require('./events.js');
const tech = require('./tech.js');
const CONST = require('./const.js');
const perf = require('../engine/perf.js');

function describeWorld(world, ctx) {
  const cal = events.calendar(world);
  const top = world.polities.slice().sort((a, b) => ((b.summary && b.summary.pop) || 0) - ((a.summary && a.summary.pop) || 0)).slice(0, 6);
  const topPolities = top.map((p) => {
    const s = p.summary || {};
    const sp = ctx.speciesById.get(p.speciesId);
    return {
      id: p.id,
      name: p.name,
      government: p.government,
      governmentLabel: CONST.GOV_LABELS[p.government] || p.government,
      species: sp ? sp.name : '?',
      provinces: p.provinces.length,
      pop: Math.round(s.pop || 0),
      treasury: Math.round(p.treasury),
      military: Math.round(s.military || 0),
      stability: perf.round2(p.stability),
      legitimacy: perf.round2(p.legitimacy),
      taxRate: p.taxRate,
      era: tech.eraOf(p.techMask),
      targetTech: p.research && p.research.targetIdx >= 0 ? tech.NODES[p.research.targetIdx].name : null,
      ruler: p.ruler.name,
      dynasty: p.ruler.dynasty,
      atWar: !!s.atWar
    };
  });
  const wars = world.wars.map((w) => {
    const a = ctx.byId.get(w.a);
    const b = ctx.byId.get(w.b);
    return {
      id: w.id,
      a: a ? a.name : '?',
      b: b ? b.name : '?',
      scoreA: Math.round(w.scoreA),
      startDay: w.startDay,
      battles: w.battles,
      reason: w.reason
    };
  });
  let frontierFree = 0;
  for (let i = 0; i < world.frontier.length; i++) if (!world.frontier[i].ownerId) frontierFree++;
  const recent = world.lastEvents.slice(-8).map((e) => ({
    id: e.id, day: e.day, year: e.year, type: e.type, sig: e.sig, text: e.text
  }));
  return {
    name: world.name,
    seed: world.seed,
    mode: world.mode,
    day: cal.day,
    year: cal.year,
    dayOfYear: cal.dayOfYear,
    season: cal.season,
    t: world.t,
    tickSeq: world.tickSeq,
    counts: {
      polities: world.polities.length,
      species: world.species.length,
      wars: world.wars.length,
      treaties: world.treaties.length,
      frontierFree,
      frontierClaimed: world.frontier.length - frontierFree,
      ruins: world.ruins.length,
      chronicle: world.chronicle.length,
      archivedEvents: (world.archive && world.archive.events) || 0,
      archivedImportant: (world.archive && Array.isArray(world.archive.important) ? world.archive.important.length : 0),
      archivedImportantTotal: (world.archive && world.archive.importantTotal) || 0,
      journal: (world.journal && world.journal.length) || 0
    },
    stats: Object.assign({}, world.stats),
    topPolities,
    wars,
    recentEvents: recent
  };
}

function formatWorld(desc) {
  const lines = [];
  const c = desc.counts;
  const st = desc.stats;
  lines.push('═'.repeat(72));
  lines.push(desc.name + ' · сид ' + desc.seed + ' · режим ' + desc.mode);
  lines.push('Год ' + desc.year + ', день ' + (desc.day + 1) + ' (' + desc.season + '), тик #' + desc.tickSeq + ', игровых часов: ' + Math.round(desc.t));
  lines.push('Держав: ' + c.polities + ' · видов: ' + c.species + ' · войн: ' + c.wars + ' · договоров: ' + c.treaties +
    ' · фронтир: ' + c.frontierFree + ' свободных / ' + c.frontierClaimed + ' занято · руин: ' + c.ruins +
    ' · событий в Хронике: ' + c.chronicle + (c.archivedEvents ? ' (+' + c.archivedEvents + ' в архиве)' : ''));
  lines.push('Счётчики: макро-тиков ' + (st.macroTicks || 0) + ', войн объявлено ' + (st.warsDeclared || 0) + ', битв ' + (st.battles || 0) +
    ', миров ' + (st.peaces || 0) + ', колоний ' + (st.coloniesFounded || 0) + ', технологий ' + (st.techsLearned || 0) +
    ', выборов ' + (st.elections || 0) + ', распадов ' + (st.collapses || 0) + ', отделений ' + (st.splinters || 0) + '.');
  lines.push('');
  lines.push('Крупнейшие державы:');
  for (let i = 0; i < desc.topPolities.length; i++) {
    const p = desc.topPolities[i];
    lines.push('  ' + (i + 1) + '. ' + p.name + ' [' + p.governmentLabel + ', ' + p.species + ', эпоха ' + p.era + (p.atWar ? ', ВОЙНА' : '') + ']');
    lines.push('     правитель: ' + p.ruler + ' (дом ' + p.dynasty + ') · провинций: ' + p.provinces + ' · население: ' + perf.fmtInt(p.pop) +
      ' · казна: ' + perf.fmtInt(p.treasury) + ' · армия: ' + perf.fmtInt(p.military));
    lines.push('     стабильность ' + p.stability + ' · легитимность ' + p.legitimacy + ' · налог ' + perf.fmtPct(p.taxRate, 0) +
      ' · исследует: ' + (p.targetTech || '—'));
  }
  if (desc.wars.length) {
    lines.push('');
    lines.push('Активные войны:');
    for (let i = 0; i < desc.wars.length; i++) {
      const w = desc.wars[i];
      lines.push('  • ' + w.a + ' ⚔ ' + w.b + ' (счёт ' + w.scoreA + ', битв ' + w.battles + ', причина: ' + w.reason + ')');
    }
  }
  if (desc.recentEvents.length) {
    lines.push('');
    lines.push('Последние события:');
    for (let i = 0; i < desc.recentEvents.length; i++) {
      const e = desc.recentEvents[i];
      lines.push('  [день ' + e.day + '] ' + e.text);
    }
  }
  lines.push('═'.repeat(72));
  return lines.join('\n');
}

module.exports = { describeWorld, formatWorld };
