#!/usr/bin/env node
/* ==========================================================================
   CLI живого мира (этап 1): new / run / show / chronicle / metrics / bench.

   Примеры:
     node server/cli.js new --seed=proto-1 --polities=16
     node server/cli.js run --file=server/out/proto-1.json --days=100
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
  const abs = path.resolve(file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, engine.snapshotText(), 'utf8');
  return abs;
}

function loadEngine(file) {
  if (!file || file === true) throw new Error('Укажите файл мира: --file=server/out/<сид>.json');
  const text = fs.readFileSync(file, 'utf8');
  return Engine.restore(text);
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

function cmdRun(args) {
  const engine = loadEngine(args.file);
  const days = num(args.days, 100);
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

function cmdShow(args) {
  const engine = loadEngine(args.file);
  const desc = engine.describe();
  if (args.json) console.log(JSON.stringify(desc, null, 2));
  else console.log(formatWorld(desc));
}

function cmdChronicle(args) {
  const engine = loadEngine(args.file);
  const world = engine.world;
  const limit = Math.max(1, Math.round(num(args.limit, 40)));
  const type = args.type && args.type !== true ? String(args.type) : null;
  const list = [];
  for (let i = 0; i < world.chronicle.length; i++) {
    const e = world.chronicle[i];
    if (type && e.type !== type) continue;
    list.push(e);
  }
  const slice = list.slice(-limit);
  if (args.json) {
    console.log(JSON.stringify(slice, null, 2));
    return;
  }
  console.log('Хроника: показано ' + slice.length + ' из ' + list.length + (type ? ' (тип ' + type + ')' : '') + ' событий');
  for (let i = 0; i < slice.length; i++) {
    const e = slice[i];
    console.log('  [год ' + e.year + ', день ' + e.day + '] (' + e.type + ', важность ' + e.sig + ') ' + e.text);
  }
}

function cmdMetrics(args) {
  const engine = loadEngine(args.file);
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
      techs: tech.available(p.techMask).length === 0 ? tech.NODES.length : undefined,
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
    '  run --file=файл [--days=100] [--save=файл] [--quiet]',
    '      прогнать N игровых дней без игроков и показать итог',
    '  show --file=файл [--json]',
    '      показать состояние мира (державы, войны, события)',
    '  chronicle --file=файл [--limit=40] [--type=war_declared] [--json]',
    '      показать события Хроники',
    '  metrics --file=файл',
    '      метрики и сводка по державам в JSON',
    '  bench [--polities=16] [--days=100] [--seeds=3] [--json]',
    '      замеры производительности (RNG, галактика, создание мира, прогон)',
    '',
    'Пример: node server/cli.js new --seed=proto-1 --polities=16 && node server/cli.js run --file=server/out/proto-1.json --days=100'
  ].join('\n'));
}

function main(argv) {
  const args = parseArgs(argv || []);
  const cmd = args._[0] || 'help';
  try {
    if (cmd === 'new') cmdNew(args);
    else if (cmd === 'run') cmdRun(args);
    else if (cmd === 'show') cmdShow(args);
    else if (cmd === 'chronicle') cmdChronicle(args);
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
