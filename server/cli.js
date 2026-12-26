#!/usr/bin/env node
/* ==========================================================================
   CLI живого мира (этап 1): new / prehistory / run / show / chronicle /
   metrics / bench.

   Примеры:
     node server/cli.js new --seed=proto-1 --polities=16
     node server/cli.js prehistory --seed=history-1 --preset=balanced
     node server/cli.js prehistory --seed=history-2 --preset=trade --seeds=10
     node server/cli.js run --file=server/out/prehistory-history-1.json --days=100
     node server/cli.js show --file=server/out/proto-1.json
     node server/cli.js chronicle --file=server/out/proto-1.json --limit=30
     node server/cli.js metrics --file=server/out/proto-1.json
     node server/cli.js bench --polities=16 --days=100 --seeds=3
   ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Engine } = require('./engine/engine.js');
const { formatWorld } = require('./world/describe.js');
const serialize = require('./engine/serialize.js');
const perf = require('./engine/perf.js');
const CONST = require('./world/const.js');
const tech = require('./world/tech.js');

const OUT_DIR = path.join(__dirname, 'out');

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) args[a.slice(2, eq)] = a.slice(eq + 1);
      else args[a.slice(2)] = true;
    } else {
      args._.push(a);
    }
  }
  return args;
}

function num(v, def) {
  if (v == null || v === true || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function safeName(seed) {
  return String(seed).replace(/[^a-zA-Z0-9_.-]+/g, '_');
}

function defaultFile(seed) {
  return path.join(OUT_DIR, safeName(seed) + '.json');
}

function saveEngine(engine, file) {
  return saveText(engine.snapshotText(), file);
}

function saveText(text, file) {
  const abs = path.resolve(file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  // Атомарная запись: сначала во временный файл, затем rename — при сбое
  // старый снапшот не повреждается.
  const tmp = abs + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, abs);
  return abs;
}

function loadEngine(file, strict) {
  if (!file || file === true) throw new Error('Укажите файл мира: --file=server/out/<сид>.json');
  const text = fs.readFileSync(file, 'utf8');
  return Engine.restore(text, { strict: !!strict });
}

function cmdNew(args) {
  const seed = args.seed && args.seed !== true ? String(args.seed) : 'proto-1';
  const polities = Math.round(num(args.polities, 16));
  const macroDays = num(args['macro-days'], CONST.MACRO_INTERVAL_DAYS);
  const outFile = args.out && args.out !== true ? String(args.out) : defaultFile(seed);

  const t0 = perf.nowMs();
  const engine = Engine.create({ seed, polities, macroIntervalDays: macroDays });
  const createMs = perf.nowMs() - t0;
  const abs = saveEngine(engine, outFile);
  const sizeKB = Math.round(fs.statSync(abs).size / 1024);

  console.log(formatWorld(engine.describe()));
  console.log('Мир создан за ' + perf.fmtMs(createMs) + ' · снапшот: ' + abs + ' (' + sizeKB + ' КБ)');
}

function fmtInt(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function cmdPrehistory(args) {
  const pre = require('./world/prehistory.js');
  const serialize = require('./engine/serialize.js');
  const preset = args.preset && args.preset !== true ? String(args.preset) : 'balanced';
  if (!pre.PRESETS[preset]) {
    throw new Error('Неизвестный пресет предыстории: ' + preset + ' (доступны: ' + pre.PRESET_KEYS.join(', ') + ')');
  }
  const sandbox = !!args.sandbox;
  const years = Math.max(50, Math.round(num(args.years, pre.TUNE.years)));
  const seed = args.seed && args.seed !== true ? String(args.seed) : (sandbox ? 'sb-1' : 'history-1');
  const seedCount = args.seeds != null ? Math.max(1, Math.round(num(args.seeds, 10))) : 0;

  // Пакетный прогон по сидам: метрики и проверка целевых диапазонов.
  if (seedCount > 0) {
    const prefix = args['seed-prefix'] && args['seed-prefix'] !== true ? String(args['seed-prefix']) : (sandbox ? 'sb' : 'history');
    const rows = [];
    let totalMs = 0;
    let maxMs = 0;
    let violations = 0;
    for (let i = 1; i <= seedCount; i++) {
      const s = prefix + '-' + i;
      const t0 = perf.nowMs();
      const world = pre.generatePrehistory({ seed: s, preset, years, sandbox });
      const ms = perf.nowMs() - t0;
      totalMs += ms;
      if (ms > maxMs) maxMs = ms;
      const m = pre.prehistoryMetrics(world);
      const v = pre.metricViolations(m, world);
      if (v.length) violations++;
      rows.push({ seed: s, ms: perf.round1(ms), metrics: m, violations: v });
      if (!args.json) {
        console.log(s.padEnd(14) + ' ' + String(Math.round(ms)).padStart(4) + ' мс · держав ' + m.polities +
          ' (крупных ' + m.major + ', малых ' + m.minor + ') · видов ' + m.species + ' (косм. ' + m.cosmicSpecies + ')' +
          ' · эпоха 5: ' + m.era5Count + ' · руин ' + m.ruins + ', реликвий ' + m.relics +
          ' · волн ' + m.waves + ', коллапс ' + m.lastCollapseAgo + ' л. назад' +
          (v.length ? ' · НАРУШЕНИЯ: ' + v.join('; ') : ' · OK'));
      }
    }
    if (args.json) {
      console.log(JSON.stringify({
        preset, years, seeds: seedCount, sandbox,
        summary: { avgMs: perf.round1(totalMs / seedCount), maxMs: perf.round1(maxMs), budgetMs: 15000, seedsWithViolations: violations },
        rows
      }, null, 2));
    } else {
      console.log('Итого: ' + seedCount + ' сид(ов) · пресет ' + preset + ' · ' + years + ' лет' +
        (sandbox ? ' · мини-песочница' : '') + ' · среднее ' +
        perf.fmtMs(totalMs / seedCount) + ' · максимум ' + perf.fmtMs(maxMs) + ' (бюджет 15 с/сид)' +
        ' · нарушений целей: ' + violations + (violations ? '' : ' · OK'));
    }
    if (violations > 0) process.exitCode = 2;
    return;
  }

  const t0 = perf.nowMs();
  const world = pre.generatePrehistory({ seed, preset, years, timeline: !!args.timeline, sandbox });
  const text = serialize.pack(world);
  const ms = perf.nowMs() - t0;
  const m = pre.prehistoryMetrics(world);
  const violations = pre.metricViolations(m, world);

  let saved = '';
  if (!args['no-save']) {
    const outFile = args.out && args.out !== true ? String(args.out)
      : (args.save && args.save !== true ? String(args.save)
        : defaultFile((sandbox ? 'sandbox-' : 'prehistory-') + seed + (preset !== 'balanced' ? '-' + preset : '')));
    saved = saveText(text, outFile);
  }
  if (args.json) {
    console.log(JSON.stringify({
      seed, preset, years, sandbox, t: world.t, ms: perf.round1(ms), saved: saved || null,
      violations, metrics: m, waves: world.history.waves, history: world.history
    }, null, 2));
    return;
  }

  const engine = Engine.restore(text);
  console.log(formatWorld(engine.describe()));
  console.log((sandbox ? 'Мини-песочница' : 'Предыстория') + ': ' + years + ' лет · пресет «' + pre.PRESETS[preset].title + '» (' + preset + ')' +
    ' · волн: ' + world.history.waves.length +
    ' · последний коллапс: год ' + world.history.lastCollapseYear + ' (' + world.history.lastCollapseAgo + ' лет назад)');
  for (let i = 0; i < world.history.waves.length; i++) {
    const wv = world.history.waves[i];
    console.log('  Волна ' + wv.index + ' · год ' + wv.year + ' · ' + wv.type + ' (' + wv.duration + ' лет): ' +
      'колоний потеряно ' + wv.lostColonies + ', осколков ' + wv.splinters + ', распадов ' + wv.collapses);
  }
  const top = world.polities.slice().sort((a, b) => (b.provinces.length - a.provinces.length) ||
    ((b.summary.pop || 0) - (a.summary.pop || 0)) || (a.id - b.id)).slice(0, 6);
  console.log('Крупнейшие державы:');
  for (let i = 0; i < top.length; i++) {
    const p = top[i];
    const sp = world.species.find((s) => s.id === p.speciesId);
    console.log('  ' + p.name + ' (' + (sp ? sp.name : '?') + ', ' + CONST.GOV_LABELS[p.government] + ')' +
      ' · провинций: ' + p.provinces.length + ' · эпоха ' + tech.eraOf(p.techMask) +
      ' · население: ' + fmtInt(p.summary.pop || 0) + ' · столица: ' + p.provinces[0].name);
  }
  console.log('Метрики: держав ' + m.polities + ' (крупных ' + m.major + ', малых ' + m.minor + ') · видов ' + m.species +
    ' (космических ' + m.cosmicSpecies + ', космических в космосе ' + m.spacefaringSpecies + ')' +
    ' · эпохи ' + [0, 1, 2, 3, 4, 5].map((e) => e + ':' + (m.byEra[e] || 0)).join(' ') +
    ' · руин ' + m.ruins + ', реликвий ' + m.relics + ', фронтир ' + m.frontierFree +
    ' · древних врагов ' + m.ancientEnemies + ' · событий ' + m.chronicle);
  console.log((sandbox ? 'Цели песочницы: ' : 'Цели этапа 1: ') + (violations.length ? 'НАРУШЕНИЯ — ' + violations.join('; ') : 'OK'));
  console.log((sandbox ? 'Расчёт песочницы' : 'Расчёт предыстории') + ': ' + perf.fmtMs(ms) + ' (бюджет 15 с/сид)' +
    (saved ? ' · снапшот: ' + saved + ' (' + Math.round(fs.statSync(saved).size / 1024) + ' КБ)' : ' · снапшот не сохранён'));
}

function cmdRun(args) {
  const engine = loadEngine(args.file, args.strict);
  const days = Math.max(0, num(args.days, 100));
  const t0 = perf.nowMs();
  engine.advanceDays(days);
  const ms = perf.nowMs() - t0;
  let saved = '';
  if (args.save && args.save !== true) saved = saveEngine(engine, String(args.save));
  if (!args.quiet) {
    console.log(formatWorld(engine.describe()));
  }
  console.log('Прогон ' + days + ' игр. дней за ' + perf.fmtMs(ms) +
    ' · макро-тиков: ' + engine.metrics.macroTicks +
    ' · макро-слой: ' + perf.fmtMs(engine.metrics.macroMs) +
    ' · макс. шаг: ' + perf.fmtMs(engine.metrics.maxMacroMs) +
    ' · событий: ' + engine.metrics.events +
    (saved ? ' · сохранено: ' + saved : ''));
}

function cmdView(args) {
  if (!args.file || args.file === true) throw new Error('Укажите снапшот мира: --file=server/out/prehistory-history-1.json');
  const engine = loadEngine(args.file, args.strict);
  const view = require('./world/view.js');
  const outFile = args.out && args.out !== true ? String(args.out) : 'js/living-data.js';
  const t0 = perf.nowMs();
  const text = '/* Данные для living.html: перегенерировать командой node server/cli.js view --file=<снапшот> */\n' +
    'window.LIVING_WORLD = ' + JSON.stringify(view.buildView(engine.world, engine.ctx)) + ';\n';
  const abs = saveText(text, outFile);
  console.log('Живой мир для браузера: ' + abs + ' (' + Math.round(fs.statSync(abs).size / 1024) + ' КБ, ' +
    perf.fmtMs(perf.nowMs() - t0) + ', держав ' + engine.world.polities.length + ')');
  console.log('Открыть: living.html (отдельная страница, без кнопки в меню игры)');
}

function cmdReplay(args) {
  if (!args.file || args.file === true) throw new Error('Укажите исходный снапшот: --file=server/out/base.json');
  if (!args.journal || args.journal === true) throw new Error('Укажите файл журнала команд: --journal=journal.json');
  const baseText = fs.readFileSync(String(args.file), 'utf8');
  const journal = JSON.parse(fs.readFileSync(String(args.journal), 'utf8'));
  if (!Array.isArray(journal)) throw new Error('Журнал команд должен быть JSON-массивом');
  if (args.strict) Engine.restore(baseText, { strict: true }); // проверка конверта и суммы до реплея
  let to = args.to != null && args.to !== true ? num(args.to, null) : null;
  if (to == null) {
    to = 0;
    for (let i = 0; i < journal.length; i++) if (Number.isFinite(journal[i].t) && journal[i].t > to) to = journal[i].t;
  }
  const t0 = perf.nowMs();
  const engine = Engine.replay(baseText, journal, to);
  const ms = perf.nowMs() - t0;
  let saved = '';
  if (args.save && args.save !== true) saved = saveEngine(engine, String(args.save));
  if (args.json) {
    console.log(JSON.stringify({
      commands: journal.length, to, ms: perf.round1(ms),
      journal: engine.world.journal.length, hash: engine.snapshotHash(), saved: saved || null
    }, null, 2));
    return;
  }
  console.log('Реплей: команд ' + journal.length + ' → применено ' + engine.world.journal.length +
    ' · время ' + to + ' ч (день ' + Math.floor(to / CONST.HOURS_PER_DAY) + ')' +
    ' · за ' + perf.fmtMs(ms) + (saved ? ' · сохранено: ' + saved : ''));
}

function cmdJournal(args) {
  const engine = loadEngine(args.file, args.strict);
  const list = engine.world.journal || [];
  const limit = Math.max(1, Math.round(num(args.limit, 40)));
  const slice = list.slice(-limit);
  if (args.json) {
    console.log(JSON.stringify(slice, null, 2));
    return;
  }
  console.log('Журнал команд: показано ' + slice.length + ' из ' + list.length);
  for (let i = 0; i < slice.length; i++) {
    const c = slice[i];
    const params = [];
    for (const k in c) if (k !== 'seq' && k !== 't' && k !== 'day' && k !== 'type') params.push(k + '=' + c[k]);
    console.log('  #' + c.seq + ' [день ' + c.day + '] ' + c.type + (params.length ? ' (' + params.join(', ') + ')' : ''));
  }
}

function cmdShow(args) {
  const engine = loadEngine(args.file, args.strict);
  const desc = engine.describe();
  if (args.json) console.log(JSON.stringify(desc, null, 2));
  else console.log(formatWorld(desc));
}

function cmdChronicle(args) {
  const engine = loadEngine(args.file, args.strict);
  const world = engine.world;
  const limit = Math.max(1, Math.round(num(args.limit, 40)));
  const type = args.type && args.type !== true ? String(args.type) : null;
  const archived = !!args.archived;
  const source = archived ? ((world.archive && Array.isArray(world.archive.important)) ? world.archive.important : []) : world.chronicle;
  const list = [];
  for (let i = 0; i < source.length; i++) {
    const e = source[i];
    if (type && e.type !== type) continue;
    list.push(e);
  }
  const slice = list.slice(-limit);
  if (args.json) {
    console.log(JSON.stringify(slice, null, 2));
    return;
  }
  console.log((archived ? 'Архив Хроники (важные события)' : 'Хроника') + ': показано ' + slice.length + ' из ' + list.length +
    (type ? ' (тип ' + type + ')' : '') + ' событий');
  for (let i = 0; i < slice.length; i++) {
    const e = slice[i];
    console.log('  [год ' + e.year + ', день ' + e.day + '] (' + e.type + ', важность ' + e.sig + ') ' + e.text);
  }
}

function cmdMetrics(args) {
  const engine = loadEngine(args.file, args.strict);
  const world = engine.world;
  const ctx = engine.ctx;
  const desc = engine.describe();
  const polities = world.polities.map((p) => {
    const s = p.summary || {};
    const sp = ctx.speciesById.get(p.speciesId);
    return {
      id: p.id, name: p.name, government: p.government, species: sp ? sp.name : '?',
      provinces: p.provinces.length, pop: Math.round(s.pop || 0), treasury: Math.round(p.treasury),
      military: Math.round(s.military || 0), stability: perf.round2(p.stability), legitimacy: perf.round2(p.legitimacy),
      taxRate: p.taxRate, militaryShare: p.militaryShare, era: tech.eraOf(p.techMask),
      techs: tech.knownCount(p.techMask),
      rulerAge: p.ruler ? perf.round2(p.ruler.age) : null,
      atWar: !!s.atWar
    };
  });
  const out = {
    name: world.name, seed: world.seed, day: desc.day, year: desc.year, t: world.t, tickSeq: world.tickSeq,
    counts: desc.counts, stats: desc.stats, polities, wars: desc.wars, metrics: engine.metrics
  };
  console.log(JSON.stringify(out, null, 2));
}

function cmdBench(args) {
  const bench = require('./bench/bench.js');
  const report = bench.collectReport({
    polities: Math.round(num(args.polities, 16)),
    days: num(args.days, 100),
    seeds: Math.round(num(args.seeds, 3))
  });
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else bench.printReport(report);
}

function help() {
  console.log([
    'Живой мир «Галактика 14400» — CLI этапа 1 (серверный симулятор без сети)',
    '',
    'Команды:',
    '  new [--seed=proto-1] [--polities=16] [--macro-days=10] [--out=файл]',
    '      создать мир из сида, вывести сводку и сохранить снапшот',
    '  prehistory [--seed=history-1] [--preset=balanced] [--years=3000] [--save=файл] [--out=файл]',
    '             [--json] [--timeline] [--no-save] [--seeds=10] [--seed-prefix=history] [--sandbox]',
    '      сгенерировать предысторию ~3000 лет и мир, готовый для run;',
    '      пресеты: ' + ['balanced', 'trade', 'faith', 'dynasties', 'machines', 'frontiers'].join(', ') + ';',
    '      с --seeds=N — пакетная проверка метрик на N сидах с проверкой целевых диапазонов;',
    '      с --sandbox — мини-песочница 12×12 (3–6 держав, 1–2 космических вида) для быстрой отладки механик',
    '  run --file=файл [--days=100] [--save=файл] [--quiet] [--strict]',
    '      прогнать N игровых дней без игроков и показать итог;',
    '      --strict — принимать только снапшот-конверт с контрольной суммой',
    '  show --file=файл [--json]',
    '      показать состояние мира (державы, войны, события)',
    '  chronicle --file=файл [--limit=40] [--type=war_declared] [--archived] [--json]',
    '      показать события Хроники; --archived — сохранённые важные события из архива',
    '  journal --file=файл [--limit=40] [--json]',
    '      показать журнал команд мира (tax, grant, war, peace, colonize; см. world/commands.js)',
    '  replay --file=базовый_снапшот.json --journal=журнал.json [--to=часы] [--save=файл] [--json]',
    '      воспроизвести мир из снапшота и журнала команд (проверка детерминизма)',
    '  view --file=снапшот.json [--out=js/living-data.js] [--strict]',
    '      экспортировать данные для браузерной read-only страницы «Живой мир» (living.html)',
    '  metrics --file=файл',
    '      метрики и сводка по державам в JSON',
    '  bench [--polities=16] [--days=100] [--seeds=3] [--json]',
    '      замеры производительности (RNG, галактика, создание мира, прогон)',
    '',
    'Пример: node server/cli.js new --seed=proto-1 --polities=16 && node server/cli.js run --file=server/out/proto-1.json --days=100',
    'Песочница: node server/cli.js prehistory --sandbox --seed=sb-1 && node server/cli.js run --file=server/out/sandbox-sb-1.json --days=1000'
  ].join('\n'));
}

function main(argv) {
  const args = parseArgs(argv || []);
  const cmd = args._[0] || 'help';
  try {
    if (cmd === 'new') cmdNew(args);
    else if (cmd === 'prehistory') cmdPrehistory(args);
    else if (cmd === 'run') cmdRun(args);
    else if (cmd === 'show') cmdShow(args);
    else if (cmd === 'chronicle') cmdChronicle(args);
    else if (cmd === 'journal') cmdJournal(args);
    else if (cmd === 'replay') cmdReplay(args);
    else if (cmd === 'view') cmdView(args);
    else if (cmd === 'metrics') cmdMetrics(args);
    else if (cmd === 'bench') cmdBench(args);
    else if (cmd === 'help' || cmd === '--help' || cmd === '-h') help();
    else {
      console.error('Неизвестная команда: ' + cmd + '\n');
      help();
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('Ошибка: ' + (err && err.message ? err.message : err));
    if (process.env.DEBUG) console.error(err && err.stack);
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { main, parseArgs };
