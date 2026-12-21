/* ==========================================================================
   Бенчмарки этапа 1: реальные замеры (RNG, галактика, регион, создание мира,
   прогон 100 дней, снапшот/восстановление) + проверка бюджетов.

   Запуск: node server/bench/bench.js [--polities=16] [--days=100] [--seeds=3] [--json]

   Код выхода 2, если превышен хотя бы один бюджет.
   ========================================================================== */
'use strict';

const os = require('node:os');
const { Engine } = require('../engine/engine.js');
const { rngFor } = require('../engine/rng.js');
const { createGeo, clearGeoCache } = require('../world/geo.js');
const perf = require('../engine/perf.js');

function num(v, def) {
  if (v == null || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function collectReport(opts) {
  const o = opts || {};
  const polities = Math.max(4, Math.round(num(o.polities, 16)));
  const days = num(o.days, 100);
  const seeds = Math.max(1, Math.round(num(o.seeds, 3)));

  const rep = {
    when: new Date().toISOString(),
    node: process.version,
    cpu: os.cpus()[0] ? os.cpus()[0].model : 'unknown',
    polities,
    days,
    seeds,
    budgets: { macroTickMs: 50, run100Ms: 10000, worldCreateMs: 1500, snapshotMs: 50 }
  };

  // --- RNG: 1 млн вызовов ---
  let t0 = perf.nowMs();
  const r = rngFor('bench', 'rng');
  let acc = 0;
  for (let i = 0; i < 1000000; i++) acc += r.next();
  const rngMs = perf.nowMs() - t0;
  rep.rng = { calls: 1000000, ms: perf.round1(rngMs), nsPerCall: perf.round1(rngMs * 1e6 / 1000000), acc: Math.round(acc * 1e3) / 1e3 };

  // --- Галактика и регион ---
  const seed0 = 'bench-seed-1';
  t0 = perf.nowMs();
  const geo = createGeo(seed0);
  rep.galaxyMs = perf.round1(perf.nowMs() - t0);
  t0 = perf.nowMs();
  const candidates = geo.habitableRegion(undefined, 2500);
  rep.geoScanMs = perf.round1(perf.nowMs() - t0);
  rep.candidatesInRegion = candidates.length;
  t0 = perf.nowMs();
  let hs = 0;
  for (let i = 0; i < 32000; i++) hs += geo.starHex(i);
  rep.starHexBuildMs = perf.round1(perf.nowMs() - t0);
  rep.starHexChecksum = hs;
  // Сбрасываем кэш географии, чтобы создание мира ниже измерялось «с нуля».
  clearGeoCache();

  // --- Миры и прогоны ---
  const runs = [];
  let sumCreate = 0;
  let sumRun = 0;
  let sumSnap = 0;
  let sumRestore = 0;
  let sumTicks = 0;
  let sumEvents = 0;
  for (let i = 0; i < seeds; i++) {
    const seed = 'bench-seed-' + (i + 1);
    t0 = perf.nowMs();
    const engine = Engine.create({ seed, polities });
    const createMs = perf.nowMs() - t0;
    sumCreate += createMs;

    t0 = perf.nowMs();
    engine.advanceDays(days);
    const runMs = perf.nowMs() - t0;
    sumRun += runMs;

    t0 = perf.nowMs();
    const text = engine.snapshotText();
    sumSnap += perf.nowMs() - t0;

    t0 = perf.nowMs();
    const restored = Engine.restore(text);
    sumRestore += perf.nowMs() - t0;

    sumTicks += engine.metrics.macroTicks;
    sumEvents += engine.world.stats.eventsTotal;
    const same = restored.snapshotHash() === engine.snapshotHash();
    runs.push({
      seed,
      createMs: perf.round1(createMs),
      runMs: perf.round1(runMs),
      snapshotKB: Math.round(Buffer.byteLength(text) / 1024),
      macroTicks: engine.metrics.macroTicks,
      macroMs: perf.round1(engine.metrics.macroMs),
      maxMacroMs: perf.round1(engine.metrics.maxMacroMs),
      restoreEquals: same,
      events: engine.world.stats.eventsTotal,
      warsDeclared: engine.world.stats.warsDeclared || 0,
      coloniesFounded: engine.world.stats.coloniesFounded || 0,
      collapses: engine.world.stats.collapses || 0,
      politiesFinal: engine.world.polities.length,
      ruins: engine.world.ruins.length
    });
  }
  rep.worldCreateMs = perf.round1(sumCreate / seeds);
  rep.snapshotMs = perf.round1(sumSnap / seeds);
  rep.restoreMs = perf.round1(sumRestore / seeds);
  rep.run = {
    avgMs: perf.round1(sumRun / seeds),
    msPerDay: perf.round2(sumRun / seeds / days),
    macroTicksAvg: sumTicks / seeds,
    msPerMacroTick: perf.round2(sumRun / Math.max(1, sumTicks)),
    eventsAvg: Math.round(sumEvents / seeds),
    runs
  };
  // --- Реальная оптимизация: батчинг решений (макро-тик раз в 10 дней vs ежедневно) ---
  {
    const t1 = perf.nowMs();
    const e10 = Engine.create({ seed: 'batch-seed-1', polities, macroIntervalDays: 10 });
    const c10 = perf.nowMs() - t1;
    const t2 = perf.nowMs();
    e10.advanceDays(days);
    const r10 = perf.nowMs() - t2;

    const t3 = perf.nowMs();
    const e1 = Engine.create({ seed: 'batch-seed-1', polities, macroIntervalDays: 1 });
    const c1 = perf.nowMs() - t3;
    const t4 = perf.nowMs();
    e1.advanceDays(days);
    const r1 = perf.nowMs() - t4;

    rep.batching = {
      macroDays: 10,
      perTenDays: { createMs: perf.round1(c10), runMs: perf.round2(r10), ticks: e10.metrics.macroTicks, events: e10.world.stats.eventsTotal },
      perDay: { createMs: perf.round1(c1), runMs: perf.round2(r1), ticks: e1.metrics.macroTicks, events: e1.world.stats.eventsTotal },
      runSpeedupVsDaily: perf.round2(r1 / Math.max(0.01, r10)),
      createSpeedupVsDaily: perf.round2(c1 / Math.max(0.01, c10))
    };
  }

  const mem = process.memoryUsage();
  rep.memoryMB = { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576) };
  rep.checks = {
    macroTickUnder50ms: rep.run.msPerMacroTick <= rep.budgets.macroTickMs,
    run100Under10s: (rep.run.avgMs * (100 / days)) <= rep.budgets.run100Ms,
    createUnder1500ms: rep.worldCreateMs <= rep.budgets.worldCreateMs,
    snapshotUnder50ms: rep.snapshotMs <= rep.budgets.snapshotMs,
    determinismAfterRestore: runs.every((x) => x.restoreEquals)
  };
  return rep;
}

function printReport(rep) {
  const lines = [];
  lines.push('Бенчмарк живого мира (этап 1): Node ' + rep.node + ', ' + rep.cpu);
  lines.push('  RNG: ' + rep.rng.calls + ' вызовов за ' + perf.round1(rep.rng.ms) + ' мс (' + rep.rng.nsPerCall + ' нс/вызов)');
  lines.push('  Галактика (gen.generate): ' + perf.round1(rep.galaxyMs) + ' мс; скан региона 30×30: ' + perf.round1(rep.geoScanMs) + ' мс (' + rep.candidatesInRegion + ' пригодных миров); starHex: ' + perf.round1(rep.starHexBuildMs) + ' мс');
  lines.push('  Создание мира (' + rep.polities + ' держав): ' + perf.round1(rep.worldCreateMs) + ' мс; снапшот: ' + perf.round1(rep.snapshotMs) + ' мс; restore: ' + perf.round1(rep.restoreMs) + ' мс');
  lines.push('  Прогон ' + rep.days + ' игр. дней: ' + perf.round1(rep.run.avgMs) + ' мс (' + rep.run.msPerDay + ' мс/день, ' + rep.run.msPerMacroTick + ' мс/макро-тик)');
  if (rep.batching) {
    const b = rep.batching;
    lines.push('  Батчинг решений (макро-тик раз в 10 дней vs каждый день): прогон ' + b.perTenDays.runMs + ' мс vs ' + b.perDay.runMs +
      ' мс (тиков ' + b.perTenDays.ticks + ' vs ' + b.perDay.ticks + ', ускорение ×' + b.runSpeedupVsDaily + '); создание мира ' + b.perTenDays.createMs + ' мс vs ' + b.perDay.createMs + ' мс');
  }
  lines.push('  Память: RSS ' + rep.memoryMB.rss + ' МБ, heapUsed ' + rep.memoryMB.heapUsed + ' МБ');
  lines.push('  Бюджеты: ' + Object.keys(rep.checks).map((k) => k + '=' + (rep.checks[k] ? 'OK' : 'FAIL')).join(', '));
  for (let i = 0; i < rep.run.runs.length; i++) {
    const r = rep.run.runs[i];
    lines.push('  • ' + r.seed + ': create ' + r.createMs + ' мс, run ' + r.runMs + ' мс, снапшот ' + r.snapshotKB + ' КБ, тиков ' + r.macroTicks +
      ', макс. шаг ' + r.maxMacroMs + ' мс, событий ' + r.events + ', войн ' + r.warsDeclared + ', колоний ' + r.coloniesFounded +
      ', распадов ' + r.collapses + ', держав в конце ' + r.politiesFinal + ', руин ' + r.ruins);
  }
  console.log(lines.join('\n'));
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

function main(argv) {
  const args = parse(argv || process.argv.slice(2));
  const report = collectReport({
    polities: num(args.polities, 16),
    days: num(args.days, 100),
    seeds: Math.round(num(args.seeds, 3))
  });
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else printReport(report);
  const failed = Object.keys(report.checks).filter((k) => !report.checks[k]);
  if (failed.length) process.exitCode = 2;
}

if (require.main === module) main();

module.exports = { collectReport, printReport, main };
