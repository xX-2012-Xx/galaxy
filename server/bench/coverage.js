/* ==========================================================================
   Покрытие кода тестами (без внешних зависимостей, на NODE_V8_COVERAGE).

   Запускает серверные и клиентские тесты, собирает V8-покрытие, считает
   построчное и функциональное покрытие production-файлов (тесты исключены)
   и сверяет с порогом и baseline из coverage-baseline.json.

   Запуск:
     node server/bench/coverage.js [--json] [--update-baseline]

   Порог: общий уровень строк ≥ 70%, и каждая группа (server/, js/) не ниже
   своего baseline минус 1 процентный пункт.
   Код выхода 2, если порог не выполнен; 1 — если упали сами тесты.
   ========================================================================== */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { spawnSync } = require('node:child_process');
const perf = require('../engine/perf.js');

// Критичные модули, где требуется полное покрытие строк (100%).
const CRITICAL_100 = [
  'server/engine/rng.js',
  'server/engine/serialize.js',
  'server/engine/ticker.js',
  'server/world/migrations.js',
  'server/world/commands.js'
];

const ROOT = path.resolve(__dirname, '..', '..');
const BASELINE_FILE = path.join(ROOT, 'coverage-baseline.json');

const SUITES = [
  {
    key: 'server',
    title: 'Сервер (server/)',
    sub: 'server',
    commands: ['server/tests/run.js']
  },
  {
    key: 'client',
    title: 'Клиент (js/)',
    sub: 'js',
    commands: [
      'test/check.js', 'test/checkids.js', 'test/uismoke.js',
      'test/anim-smoke.js', 'test/consistency.js', 'test/sim.js', 'test/tribe.js'
    ]
  }
];

function isTestFile(rel) {
  return /(^|\/)(tests?)\//.test(rel) || /\.test\.js$/.test(rel);
}

function walkJson(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJson(p, out);
    else if (e.name.endsWith('.json')) out.push(p);
  }
}

// Собирает V8-диапазоны по файлам проекта из каталога с JSON-отчётами.
function collectRanges(dir, sub) {
  const prefix = path.join(ROOT, sub) + path.sep;
  const files = [];
  walkJson(dir, files);
  const scripts = new Map();
  for (const f of files) {
    let data;
    try { data = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { continue; }
    for (const r of data.result || []) {
      if (!r.url) continue;
      let p;
      if (r.url.startsWith('file://')) {
        try { p = path.normalize(fileURLToPath(r.url)); } catch (err) { continue; }
      } else if (/^[A-Za-z]:[\\/]/.test(r.url) || r.url.startsWith('/')) {
        p = path.normalize(r.url);
      } else if (!r.url.startsWith('node:') && !r.url.startsWith('internal/') && !r.url.startsWith('evalmachine')) {
        // Скрипты, загруженные через vm.runInContext с относительным filename
        // (uismoke: js/ui.js, js/ui-art.js, js/ui-modals.js), тоже учитываем.
        p = path.normalize(path.resolve(ROOT, r.url));
      } else {
        continue;
      }
      if (!p.startsWith(prefix)) continue;
      if (p.includes(path.sep + 'node_modules' + path.sep)) continue;
      const rel = path.relative(ROOT, p).replace(/\\/g, '/');
      if (isTestFile(rel)) continue;
      const entry = scripts.get(p) || { bySpan: new Map(), funcs: [] };
      for (const fn of r.functions || []) {
        const first = fn.ranges && fn.ranges[0];
        if (first) entry.funcs.push({ s: first.startOffset, e: first.endOffset, c: first.count });
        for (const rg of fn.ranges || []) {
          if (rg.endOffset <= rg.startOffset) continue;
          // Один и тот же диапазон из разных процессов: берём максимум счётчика.
          const key = rg.startOffset + ':' + rg.endOffset;
          const prev = entry.bySpan.get(key);
          if (!prev || rg.count > prev.c) entry.bySpan.set(key, { s: rg.startOffset, e: rg.endOffset, c: rg.count });
        }
      }
      scripts.set(p, entry);
    }
  }
  return scripts;
}

// Покрытие позиции: самый внутренний диапазон V8, содержащий её.
function innermost(ranges, pos) {
  let best = null;
  for (const r of ranges) {
    if (r.s <= pos && pos < r.e) {
      if (!best || (r.e - r.s) < (best.e - best.s)) best = r;
    }
  }
  return best;
}

function measureFiles(scripts) {
  const rows = [];
  for (const [p, entry] of scripts) {
    if (!/\.(js|mjs|cjs)$/.test(p)) continue;
    let src;
    try { src = fs.readFileSync(p, 'utf8'); } catch (err) { continue; }
    const ranges = Array.from(entry.bySpan.values());
    const starts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
    let covered = 0;
    let total = 0;
    for (let i = 0; i < starts.length; i++) {
      const ls = starts[i];
      const le = i + 1 < starts.length ? starts[i + 1] : src.length;
      const line = src.slice(ls, le);
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
      total++;
      const pos = ls + line.search(/\S/);
      const r = innermost(ranges, pos);
      if (r && r.c > 0) covered++;
    }
    const funcs = entry.funcs.filter((f) => f.s < f.e);
    const fnCovered = funcs.filter((f) => f.c > 0).length;
    rows.push({
      file: path.relative(ROOT, p).replace(/\\/g, '/'),
      lines: total,
      covered,
      linesPct: total ? covered / total : 0,
      funcs: funcs.length,
      funcsCovered: fnCovered
    });
  }
  rows.sort((a, b) => a.linesPct - b.linesPct || b.lines - a.lines);
  return rows;
}

function summarize(rows) {
  let lines = 0;
  let covered = 0;
  let funcs = 0;
  let funcsCovered = 0;
  for (const r of rows) {
    lines += r.lines; covered += r.covered;
    funcs += r.funcs; funcsCovered += r.funcsCovered;
  }
  return {
    files: rows.length,
    lines,
    covered,
    linesPct: lines ? 100 * covered / lines : 0,
    funcs,
    funcsCovered,
    funcsPct: funcs ? 100 * funcsCovered / funcs : 0
  };
}

function runCommands(tmpDir, commands) {
  for (const cmd of commands) {
    const res = spawnSync(process.execPath, [cmd], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { NODE_V8_COVERAGE: tmpDir }),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    });
    if (res.status !== 0) {
      const out = (res.stdout || '') + (res.stderr || '');
      console.error('Тесты упали: ' + cmd + ' (код ' + res.status + ')');
      console.error(out.trim().split('\n').slice(-25).join('\n'));
      return false;
    }
  }
  return true;
}

function loadBaseline() {
  const defaults = { minTotalLinesPct: 70, maxDropPct: 0, baseline: {} };
  if (!fs.existsSync(BASELINE_FILE)) return defaults;
  try {
    const raw = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
    return {
      minTotalLinesPct: typeof raw.minTotalLinesPct === 'number' ? raw.minTotalLinesPct : defaults.minTotalLinesPct,
      maxDropPct: typeof raw.maxDropPct === 'number' ? raw.maxDropPct : defaults.maxDropPct,
      baseline: raw.baseline || {}
    };
  } catch (err) {
    return defaults;
  }
}

function collectCoverage() {
  const started = perf.nowMs();
  const tmpBase = path.join(os.tmpdir(), 'galaxy-coverage-' + process.pid);
  const groups = {};
  const allRows = [];
  let testsOk = true;
  try {
    for (const suite of SUITES) {
      const dir = path.join(tmpBase, suite.key);
      fs.mkdirSync(dir, { recursive: true });
      if (!runCommands(dir, suite.commands)) { testsOk = false; break; }
      const rows = measureFiles(collectRanges(dir, suite.sub));
      for (const r of rows) r.group = suite.key;
      groups[suite.key] = Object.assign({ title: suite.title }, summarize(rows));
      for (const r of rows) allRows.push(r);
    }
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
  return {
    when: new Date().toISOString(),
    node: process.version,
    testsOk,
    ms: perf.round1(perf.nowMs() - started),
    groups,
    total: summarize(allRows),
    files: allRows.sort((a, b) => a.file.localeCompare(b.file))
  };
}

function evaluate(rep, cfg) {
  const checks = [];
  checks.push({
    name: 'общий уровень строк ≥ ' + cfg.minTotalLinesPct + '%',
    value: perf.round1(rep.total.linesPct),
    ok: rep.total.linesPct + 1e-9 >= cfg.minTotalLinesPct
  });
  for (const suite of SUITES) {
    const g = rep.groups[suite.key];
    const base = cfg.baseline[suite.key];
    if (!g || !base || typeof base.linesPct !== 'number') continue;
    const need = base.linesPct - cfg.maxDropPct;
    checks.push({
      name: suite.key + (cfg.maxDropPct > 0
        ? ' не ниже baseline (' + base.linesPct + '%) − ' + cfg.maxDropPct + ' п.п. = ' + perf.round1(need) + '%'
        : ' не ниже baseline (' + base.linesPct + '%)'),
      value: perf.round1(g.linesPct),
      ok: g.linesPct + 1e-9 >= need
    });
  }
  for (const file of CRITICAL_100) {
    const row = rep.files.find((r) => r.file === file);
    if (!row) {
      checks.push({ name: '100% строк: ' + file + ' (нет в замере)', value: 0, ok: false });
      continue;
    }
    checks.push({
      name: '100% строк: ' + file + ' (' + row.covered + '/' + row.lines + ')',
      value: row.linesPct * 100,
      ok: row.covered === row.lines
    });
  }
  return checks;
}

function pct(v) { return (Math.round(v * 10) / 10).toFixed(1) + '%'; }

function printReport(rep, checks) {
  const lines = [];
  lines.push('Покрытие тестами (V8, строки и функции): Node ' + rep.node + ', время ' + perf.round1(rep.ms / 1000) + ' с');
  for (const suite of SUITES) {
    const g = rep.groups[suite.key];
    if (!g) continue;
    lines.push('');
    lines.push('== ' + g.title + ': строк ' + pct(g.linesPct) + ' (' + g.covered + '/' + g.lines + '), функций ' +
      pct(g.funcsPct) + ' (' + g.funcsCovered + '/' + g.funcs + '), файлов ' + g.files + ' ==');
    const rows = rep.files.filter((r) => r.group === suite.key).sort((a, b) => a.linesPct - b.linesPct || b.lines - a.lines);
    for (const r of rows) {
      lines.push('  ' + pct(r.linesPct * 100).padStart(6) + '  ' + String(r.covered).padStart(5) + '/' + String(r.lines).padEnd(5) +
        ' строк · функций ' + r.funcsCovered + '/' + r.funcs + '  ' + r.file);
    }
  }
  lines.push('');
  lines.push('ИТОГО: строк ' + pct(rep.total.linesPct) + ' (' + rep.total.covered + '/' + rep.total.lines + '), функций ' +
    pct(rep.total.funcsPct) + ' (' + rep.total.funcsCovered + '/' + rep.total.funcs + ') в ' + rep.total.files + ' файлах');
  for (const c of checks) lines.push((c.ok ? '  OK   ' : '  FAIL ') + c.name + ' — ' + pct(c.value));
  lines.push('Порог покрытия: ' + (checks.every((c) => c.ok) ? 'OK' : 'НАРУШЕНИЕ'));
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
  const rep = collectCoverage();
  if (!rep.testsOk) { process.exitCode = 1; return; }
  const cfg = loadBaseline();
  const checks = evaluate(rep, cfg);
  rep.checks = checks;

  if (args['update-baseline']) {
    const baseline = {
      note: 'Baseline покрытия строк по группам — храповик только вверх (обновлять: node server/bench/coverage.js --update-baseline). Порог: общий уровень ≥ minTotalLinesPct, группа не ниже своего baseline (maxDropPct = 0), критические модули — 100% строк.',
      minTotalLinesPct: cfg.minTotalLinesPct,
      maxDropPct: cfg.maxDropPct,
      updated: rep.when,
      baseline: {}
    };
    for (const suite of SUITES) {
      const g = rep.groups[suite.key];
      if (!g) continue;
      baseline.baseline[suite.key] = {
        linesPct: Math.floor(g.linesPct * 1000) / 1000,
        funcsPct: perf.round1(g.funcsPct),
        lines: g.lines,
        covered: g.covered
      };
    }
    baseline.baseline.total = {
      linesPct: Math.floor(rep.total.linesPct * 1000) / 1000,
      funcsPct: perf.round1(rep.total.funcsPct),
      lines: rep.total.lines,
      covered: rep.total.covered
    };
    fs.writeFileSync(BASELINE_FILE, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
    console.log('Baseline обновлён: ' + path.relative(ROOT, BASELINE_FILE));
  }

  if (args.json) {
    console.log(JSON.stringify({ when: rep.when, node: rep.node, ms: rep.ms, groups: rep.groups, total: rep.total, checks }, null, 2));
  } else {
    printReport(rep, checks);
  }
  if (!checks.every((c) => c.ok)) process.exitCode = 2;
}

if (require.main === module) main();

module.exports = { collectCoverage, evaluate, loadBaseline, SUITES };
