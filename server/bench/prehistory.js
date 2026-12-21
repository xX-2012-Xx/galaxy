/* ==========================================================================
   Пакетные метрики предыстории: прогон на 50–100 сидах и проверка целевых
   диапазонов этапа 1. Замеряет реальное время расчёта на сид.

   Запуск:
     node server/bench/prehistory.js [--seeds=50] [--preset=balanced|all]
                                     [--years=3000] [--sandbox] [--json]
     node server/bench/prehistory.js --sandbox --seeds=20 --preset=all

   Код выхода 2, если хотя бы один сид нарушил целевые диапазоны.
   ========================================================================== */
'use strict';

const prehistory = require('../world/prehistory.js');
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

const METRIC_KEYS = [
  'species', 'cosmicSpecies', 'spacefaringSpecies', 'polities', 'major', 'minor',
  'maxProvinces', 'hegemonShare', 'era5Count', 'shareEra2to4', 'waves',
  'lastCollapseAgo', 'ruins', 'relics', 'legends', 'frontierFree', 'ancientEnemies',
  'warsActive', 'chronicle'
];

function summarize(rows) {
  const out = {};
  for (const k of METRIC_KEYS) {
    const vals = rows.map((r) => r.metrics[k]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (!vals.length) continue;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const v of vals) { sum += v; if (v < min) min = v; if (v > max) max = v; }
    out[k] = { min: perf.round2(min), avg: perf.round2(sum / vals.length), max: perf.round2(max) };
  }
  return out;
}

function collectReport(opts) {
  const o = opts || {};
  const seeds = Math.max(1, Math.round(num(o.seeds, 50)));
  const years = Math.max(50, Math.round(num(o.years, prehistory.TUNE.years)));
  const presetArg = o.preset && o.preset !== true ? String(o.preset) : 'balanced';
  const presets = presetArg === 'all' ? prehistory.PRESET_KEYS.slice() : [presetArg];
  for (const p of presets) {
    if (!prehistory.PRESETS[p]) throw new Error('Неизвестный пресет: ' + p);
  }
  const sandbox = !!o.sandbox;
  const prefix = o.seedPrefix ? String(o.seedPrefix) : (sandbox ? 'sb' : 'hist');

  const started = perf.nowMs();
  const byPreset = {};
  let totalViolations = 0;
  let totalSeeds = 0;
  let maxMs = 0;

  for (const preset of presets) {
    const rows = [];
    let sumMs = 0;
    let maxPresetMs = 0;
    let violations = 0;
    for (let i = 1; i <= seeds; i++) {
      const seed = prefix + '-' + i;
      const t0 = perf.nowMs();
      const world = prehistory.generatePrehistory({ seed, preset, years, sandbox });
      const ms = perf.nowMs() - t0;
      sumMs += ms;
      if (ms > maxPresetMs) maxPresetMs = ms;
      const m = prehistory.prehistoryMetrics(world);
      const v = prehistory.metricViolations(m, world);
      if (v.length) violations++;
      rows.push({ seed, ms: perf.round1(ms), metrics: m, violations: v });
    }
    if (maxPresetMs > maxMs) maxMs = maxPresetMs;
    totalViolations += violations;
    totalSeeds += seeds;
    byPreset[preset] = {
      title: prehistory.PRESETS[preset].title,
      seeds,
      timing: {
        avgMs: perf.round1(sumMs / seeds),
        maxMs: perf.round1(maxPresetMs),
        totalSec: perf.round1(sumMs / 1000)
      },
      violations,
      violationSeeds: rows.filter((r) => r.violations.length).map((r) => ({ seed: r.seed, violations: r.violations })),
      summary: summarize(rows),
      rows
    };
  }

  return {
    when: new Date().toISOString(),
    node: process.version,
    years,
    sandbox,
    presets,
    seedsPerPreset: seeds,
    totalSeeds,
    totalViolations,
    timing: { totalSec: perf.round1((perf.nowMs() - started) / 1000), maxMs: perf.round1(maxMs) },
    budgets: { seedMs: 15000, batchSec: 15 * totalSeeds / 1000 },
    checks: {
      underBudgetPerSeed: maxMs <= 15000,
      allTargetsMet: totalViolations === 0
    },
    byPreset
  };
}

function fmtRange(s) {
  if (!s) return '—';
  if (s.min === s.max) return String(s.min);
  return s.min + '–' + s.max + ' (ср. ' + s.avg + ')';
}

function printReport(rep) {
  const lines = [];
  lines.push((rep.sandbox ? 'Пакетные метрики мини-песочниц: ' : 'Пакетные метрики предыстории: ') +
    'Node ' + rep.node + ', лет ' + rep.years +
    ', сидов на пресет ' + rep.seedsPerPreset + ', всего ' + rep.totalSeeds +
    ', время ' + rep.timing.totalSec + ' с');
  const targetsName = rep.sandbox ? 'цели песочницы' : 'цели этапа 1';
  for (const preset of rep.presets) {
    const b = rep.byPreset[preset];
    const s = b.summary;
    lines.push('');
    lines.push('== ' + preset + ' — ' + b.title + ' ==');
    lines.push('  время: среднее ' + perf.fmtMs(b.timing.avgMs) + ', максимум ' + perf.fmtMs(b.timing.maxMs) +
      ' на сид (бюджет 15 с); всего ' + b.timing.totalSec + ' с');
    lines.push('  державы: всего ' + fmtRange(s.polities) + ' · крупных ' + fmtRange(s.major) +
      ' · малых ' + fmtRange(s.minor) + ' · макс. провинций ' + fmtRange(s.maxProvinces) +
      ' · доля гегемона ' + fmtRange(s.hegemonShare));
    lines.push('  виды: всего ' + fmtRange(s.species) + ' · космических ' + fmtRange(s.cosmicSpecies) +
      ' · вышли в космос ' + fmtRange(s.spacefaringSpecies));
    lines.push('  эпохи: эпоха 5 у ' + fmtRange(s.era5Count) + ' держав · доля эпох 2–4 ' + fmtRange(s.shareEra2to4));
    lines.push('  история: волн ' + fmtRange(s.waves) + ' · последний коллапс ' + fmtRange(s.lastCollapseAgo) +
      ' лет назад · руин ' + fmtRange(s.ruins) + ' · реликвий ' + fmtRange(s.relics) +
      ' · легенд ' + fmtRange(s.legends));
    lines.push('  прочее: фронтир ' + fmtRange(s.frontierFree) + ' миров · древних врагов ' + fmtRange(s.ancientEnemies) +
      ' · активных войн ' + fmtRange(s.warsActive) + ' · событий Хроники ' + fmtRange(s.chronicle));
    if (b.violations) {
      lines.push('  НАРУШЕНИЯ ЦЕЛЕЙ: ' + b.violations + ' сид(ов) из ' + b.seeds);
      for (const v of b.violationSeeds.slice(0, 10)) {
        lines.push('    • ' + v.seed + ': ' + v.violations.join('; '));
      }
      if (b.violationSeeds.length > 10) lines.push('    … ещё ' + (b.violationSeeds.length - 10));
    } else {
      lines.push('  ' + targetsName + ': OK (' + b.seeds + '/' + b.seeds + ')');
    }
  }
  lines.push('');
  lines.push('Итог: нарушений ' + rep.totalViolations + ' из ' + rep.totalSeeds + ' сидов; бюджет времени: ' +
    (rep.checks.underBudgetPerSeed ? 'OK' : 'FAIL') + ' (максимум ' + perf.fmtMs(rep.timing.maxMs) + ' на сид)');
  console.log(lines.join('\n'));
}

function main(argv) {
  const args = parse(argv || process.argv.slice(2));
  const report = collectReport({
    seeds: num(args.seeds, 50),
    preset: args.preset || 'balanced',
    years: num(args.years, prehistory.TUNE.years),
    seedPrefix: args['seed-prefix'] || (args.sandbox ? 'sb' : 'hist'),
    sandbox: !!args.sandbox
  });
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else printReport(report);
  if (!report.checks.allTargetsMet || !report.checks.underBudgetPerSeed) process.exitCode = 2;
}

if (require.main === module) main();

module.exports = { collectReport, printReport, summarize, main };
