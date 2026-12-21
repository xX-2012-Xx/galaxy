/* ==========================================================================
   Живой прогон миров из предыстории: генерация → restore → N игровых дней
   без игроков. Собирает метрики (державы, провинции, войны, колонии, распады,
   выборы, эпохи, события), проверяет целостность и бюджеты скорости.

   Запуск:
     node server/bench/live.js [--seeds=5] [--preset=balanced] [--days=1000]
                               [--sandbox] [--seed-prefix=live] [--json]

   Код выхода 2, если нарушена целостность или бюджет.
   ========================================================================== */
'use strict';

const prehistory = require('../world/prehistory.js');
const tech = require('../world/tech.js');
const { Engine } = require('../engine/engine.js');
const serialize = require('../engine/serialize.js');
const perf = require('../engine/perf.js');

function num(v, def) {
  if (v == null || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function parse(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) args[a.slice(2, eq)] = a.slice(eq + 1);
      else args[a.slice(2)] = true;
    }
  }
  return args;
}

/** Быстрая проверка целостности мира; возвращает список проблем (обычно пуст). */
function integrityProblems(w) {
  const out = [];
  const ids = new Set();
  for (const p of w.polities) ids.add(p.id);
  const provOwner = new Map();
  if (!w.polities.length) out.push('нет держав');
  for (const p of w.polities) {
    if (!Number.isFinite(p.treasury)) out.push('казна не число: ' + p.name);
    if (!(p.stability >= 0 && p.stability <= 1)) out.push('стабильность вне 0..1: ' + p.name);
    if (!(p.legitimacy >= 0 && p.legitimacy <= 1)) out.push('легитимность вне 0..1: ' + p.name);
    if (!p.provinces.length) out.push('нет провинций: ' + p.name);
    for (const prov of p.provinces) {
      if (!(Number.isFinite(prov.pop) && prov.pop >= 0)) out.push('население провинции: ' + prov.name);
      if (!(prov.hex >= 0 && prov.hex < 14400)) out.push('гекс провинции: ' + prov.name);
      provOwner.set(prov.planetId, p.id);
    }
    if (!p.summary || !Number.isFinite(p.summary.pop) || !Number.isFinite(p.summary.balanceYear)) {
      out.push('сводка державы не посчитана: ' + p.name);
    }
  }
  for (const war of w.wars) {
    if (!ids.has(war.a) || !ids.has(war.b) || war.a === war.b) out.push('битая война #' + war.id);
  }
  for (const f of w.frontier) {
    if (!f.ownerId) continue;
    if (!ids.has(f.ownerId) || provOwner.get(f.planetId) !== f.ownerId) out.push('фронтир рассинхронизирован: ' + f.name);
  }
  if (out.length > 12) out.length = 12;
  return out;
}

function medians(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  if (!a.length) return 0;
  return a[Math.floor(a.length / 2)];
}

function runSeed(seed, preset, days, sandbox) {
  const t0 = perf.nowMs();
  const world = prehistory.generatePrehistory({ seed, preset, sandbox });
  const genMs = perf.nowMs() - t0;
  const text = serialize.stringify(world);
  const t1 = perf.nowMs();
  const engine = Engine.restore(text);
  const restoreMs = perf.nowMs() - t1;

  const w = engine.world;
  const s0 = JSON.parse(JSON.stringify(w.stats));
  const pol0 = w.polities.length;
  const prov0 = w.polities.reduce((a, p) => a + p.provinces.length, 0);
  const free0 = w.frontier.filter((f) => !f.ownerId).length;
  const ruins0 = w.ruins.length;

  let integrity = [];
  const chunk = Math.min(100, Math.max(10, Math.round(days / 4)));
  let done = 0;
  const t2 = perf.nowMs();
  while (done < days) {
    const step = Math.min(chunk, days - done);
    engine.advanceDays(step);
    done += step;
    const probs = integrityProblems(w);
    if (probs.length) { integrity = probs; break; }
  }
  const runMs = perf.nowMs() - t2;

  const s = w.stats;
  const eras = [0, 0, 0, 0, 0, 0];
  const pops = [];
  const treas = [];
  let minStab = 1;
  for (const p of w.polities) {
    const e = tech.eraOf(p.techMask);
    eras[e] = (eras[e] || 0) + 1;
    pops.push(p.summary.pop || 0);
    treas.push(p.treasury);
    if (p.stability < minStab) minStab = p.stability;
  }
  const freeEnd = w.frontier.filter((f) => !f.ownerId).length;
  const provEnd = w.polities.reduce((a, p) => a + p.provinces.length, 0);

  return {
    seed,
    genMs: perf.round1(genMs),
    snapshotKB: Math.round(text.length / 1024),
    restoreMs: perf.round1(restoreMs),
    runMs: perf.round1(runMs),
    msPerDay: perf.round2(runMs / Math.max(1, days)),
    ms100: perf.round1(runMs * 100 / Math.max(1, days)),
    macroTicks: engine.metrics.macroTicks,
    maxMacroMs: perf.round1(engine.metrics.maxMacroMs),
    integrity,
    polities: { start: pol0, end: w.polities.length, collapses: s.collapses - s0.collapses, splinters: s.splinters - s0.splinters },
    provinces: { start: prov0, end: provEnd, colonies: s.coloniesFounded - s0.coloniesFounded },
    frontier: { start: free0, end: freeEnd },
    ruins: { start: ruins0, end: w.ruins.length },
    wars: { declared: s.warsDeclared - s0.warsDeclared, active: w.wars.length, battles: s.battles - s0.battles, peaces: s.peaces - s0.peaces },
    unrests: s.unrests - s0.unrests,
    elections: s.elections - s0.elections,
    techs: s.techsLearned - s0.techsLearned,
    events: s.eventsTotal - s0.eventsTotal,
    chronicle: w.chronicle.length,
    eras,
    medianPop: Math.round(medians(pops)),
    medianTreasury: Math.round(medians(treas)),
    minStability: perf.round2(minStab)
  };
}

function collectReport(opts) {
  const o = opts || {};
  const seeds = Math.max(1, Math.round(num(o.seeds, 5)));
  const days = Math.max(10, Math.round(num(o.days, 1000)));
  const preset = o.preset && o.preset !== true ? String(o.preset) : 'balanced';
  if (!prehistory.PRESETS[preset]) throw new Error('Неизвестный пресет: ' + preset);
  const sandbox = !!o.sandbox;
  const prefix = o.seedPrefix ? String(o.seedPrefix) : (sandbox ? 'sb-live' : 'live');

  const started = perf.nowMs();
  const rows = [];
  for (let i = 1; i <= seeds; i++) rows.push(runSeed(prefix + '-' + i, preset, days, sandbox));
  const totalSec = perf.round1((perf.nowMs() - started) / 1000);

  const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
  const max = (f) => rows.reduce((a, r) => Math.max(a, f(r)), 0);
  const avg = (f) => perf.round1(sum(f) / rows.length);
  const integrityBad = rows.filter((r) => r.integrity.length).length;

  return {
    when: new Date().toISOString(),
    node: process.version,
    preset, days, seeds, sandbox,
    totalSec,
    timing: {
      genMs: avg((r) => r.genMs),
      restoreMs: avg((r) => r.restoreMs),
      runMs: avg((r) => r.runMs),
      msPerDay: avg((r) => r.msPerDay),
      ms100: avg((r) => r.ms100),
      maxMacroMs: perf.round1(max((r) => r.maxMacroMs))
    },
    totals: {
      warsDeclared: Math.round(avg((r) => r.wars.declared)),
      warsActiveEnd: Math.round(avg((r) => r.wars.active)),
      battles: Math.round(avg((r) => r.wars.battles)),
      peaces: Math.round(avg((r) => r.wars.peaces)),
      colonies: Math.round(avg((r) => r.provinces.colonies)),
      collapses: Math.round(avg((r) => r.polities.collapses)),
      splinters: Math.round(avg((r) => r.polities.splinters)),
      unrests: Math.round(avg((r) => r.unrests)),
      elections: Math.round(avg((r) => r.elections)),
      techs: Math.round(avg((r) => r.techs)),
      events: Math.round(avg((r) => r.events)),
      chronicleEnd: Math.round(avg((r) => r.chronicle)),
      freeFrontierEnd: Math.round(avg((r) => r.frontier.end)),
      politiesEnd: Math.round(avg((r) => r.polities.end)),
      provincesEnd: Math.round(avg((r) => r.provinces.end)),
      medianPop: Math.round(avg((r) => r.medianPop)),
      medianTreasury: Math.round(avg((r) => r.medianTreasury)),
      minStability: Math.min.apply(null, rows.map((r) => r.minStability))
    },
    budgets: { run100Ms: 10000, macroTickMs: 50 },
    checks: {
      integrityOk: integrityBad === 0,
      run100Under10s: max((r) => r.ms100) <= 10000,
      macroTickUnder50ms: max((r) => r.maxMacroMs) <= 50
    },
    rows
  };
}

function printReport(rep) {
  const t = rep.totals;
  const lines = [];
  lines.push((rep.sandbox ? 'Живой прогон мини-песочниц: ' : 'Живой прогон миров из предыстории: ') +
    'Node ' + rep.node + ', пресет ' + rep.preset +
    ', сидов ' + rep.seeds + ', дней ' + rep.days + ', всего ' + rep.totalSec + ' с');
  lines.push('  время на сид: предыстория ' + perf.fmtMs(rep.timing.genMs) + ', restore ' + perf.fmtMs(rep.timing.restoreMs) +
    ', прогон ' + perf.fmtMs(rep.timing.runMs) + ' (' + rep.timing.msPerDay + ' мс/день; 100 дней ≈ ' +
    perf.fmtMs(rep.timing.ms100) + '); макс. макро-шаг ' + perf.fmtMs(rep.timing.maxMacroMs));
  lines.push('  державы: ' + t.politiesEnd + ' к концу (распадов ' + t.collapses + ', осколков ' + t.splinters +
    ', смут ' + t.unrests + '); провинций ' + t.provincesEnd + ' (колоний основано ' + t.colonies + '); свободный фронтир ' + t.freeFrontierEnd);
  lines.push('  войны: объявлено ' + t.warsDeclared + ', в конце активно ' + t.warsActiveEnd + ', битв ' + t.battles +
    ', миров ' + t.peaces + '; выборов ' + t.elections + '; технологий открыто ' + t.techs);
  lines.push('  события: +' + t.events + ' (записей в Хронике к концу ~' + t.chronicleEnd + '); медианное население ' +
    t.medianPop + ', медианная казна ' + t.medianTreasury + ', мин. стабильность ' + t.minStability);
  lines.push('  Бюджеты: ' + Object.keys(rep.checks).map((k) => k + '=' + (rep.checks[k] ? 'OK' : 'FAIL')).join(', '));
  for (const r of rep.rows) {
    lines.push('  • ' + r.seed + ': держав ' + r.polities.end + ', провинций ' + r.provinces.start + '→' + r.provinces.end +
      ', фронтир ' + r.frontier.start + '→' + r.frontier.end + ', руин ' + r.ruins.start + '→' + r.ruins.end +
      ', войн ' + r.wars.declared + ' (битв ' + r.wars.battles + ', миров ' + r.wars.peaces + '), колоний ' + r.provinces.colonies +
      ', выборов ' + r.elections + ', смут ' + r.unrests + ', событий ' + r.events + ', эпохи [' + r.eras.join(',') + ']' +
      ', макс. шаг ' + r.maxMacroMs + ' мс, 100 дней ≈ ' + r.ms100 + ' мс' +
      (r.integrity.length ? ', ПРОБЛЕМЫ: ' + r.integrity.join('; ') : ''));
  }
  console.log(lines.join('\n'));
}

function main(argv) {
  const args = parse(argv || process.argv.slice(2));
  const report = collectReport({
    seeds: num(args.seeds, 5),
    preset: args.preset || 'balanced',
    days: num(args.days, 1000),
    seedPrefix: args['seed-prefix'] || (args.sandbox ? 'sb-live' : 'live'),
    sandbox: !!args.sandbox
  });
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else printReport(report);
  if (!report.checks.integrityOk || !report.checks.run100Under10s || !report.checks.macroTickUnder50ms) process.exitCode = 2;
}

if (require.main === module) main();

module.exports = { collectReport, printReport, integrityProblems, main };
