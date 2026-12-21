/* ==========================================================================
   Профилирование горячих точек (CPU-профиль V8, без внешних зависимостей).

   Запуск:
     node server/bench/profile.js [--top=15] [--json] [--runs=2]

   Основной режим запускает дочерний процесс с --cpu-prof, выполняет типичную
   нагрузку (предыстория 3000 лет + restore + 3000 живых дней) и печатает
   топ функций по собственному (self) времени.
   ========================================================================== */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');

function num(v, def) {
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

/** Нагрузка для профиля: генерация мира из предыстории и живой прогон. */
function workload(runs) {
  const prehistory = require('../world/prehistory.js');
  const serialize = require('../engine/serialize.js');
  const { Engine } = require('../engine/engine.js');
  for (let i = 0; i < runs; i++) {
    const w = prehistory.generatePrehistory({ seed: 'profile-' + (i + 1), preset: 'balanced' });
    const e = Engine.restore(serialize.pack(w));
    e.advanceDays(3000);
    return; // один мир; runs выше — запас для будущих сценариев
  }
}

function summarize(profile) {
  const nodes = new Map();
  for (const n of profile.nodes || []) nodes.set(n.id, n);
  const byNode = new Map();
  const samples = profile.samples || [];
  const deltas = profile.timeDeltas || [];
  let totalUs = 0;
  for (let i = 0; i < samples.length; i++) {
    const dt = deltas[i] || 0;
    totalUs += dt;
    byNode.set(samples[i], (byNode.get(samples[i]) || 0) + dt);
  }
  const byFn = new Map();
  for (const [id, us] of byNode) {
    const n = nodes.get(id);
    if (!n) continue;
    const cf = n.callFrame || {};
    const url = (cf.url || '').replace(/^file:\/\//, '');
    let rel = url;
    try {
      if (url) rel = path.relative(ROOT, decodeURIComponent(url.replace(/^\/([A-Za-z]:)/, '$1'))).replace(/\\/g, '/');
    } catch (err) { rel = url; }
    if (!rel || rel.startsWith('node:') || rel.includes('node_modules')) continue;
    const key = cf.functionName + ' @ ' + rel + ':' + ((cf.lineNumber || 0) + 1);
    byFn.set(key, (byFn.get(key) || 0) + us);
  }
  const rows = Array.from(byFn.entries())
    .map(([fn, us]) => ({ fn, selfMs: Math.round(us / 100) / 10, pct: totalUs ? 100 * us / totalUs : 0 }))
    .sort((a, b) => b.selfMs - a.selfMs);
  return { totalMs: Math.round(totalUs / 100) / 10, rows };
}

function main(argv) {
  const args = parse(argv || process.argv.slice(2));
  if (args.worker) {
    workload(num(args.runs, 2));
    return;
  }
  const top = Math.max(1, Math.round(num(args.top, 15)));
  const runs = Math.max(1, Math.round(num(args.runs, 2)));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-prof-'));
  const file = path.join(tmp, 'profile.cpuprofile');
  let profile;
  try {
    const res = spawnSync(process.execPath, [
      '--cpu-prof', '--cpu-prof-dir=' + tmp, '--cpu-prof-name=profile.cpuprofile',
      __filename, '--worker', '--runs=' + runs
    ], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    if (res.status !== 0) {
      console.error('Профилирование не удалось: ' + (res.stderr || res.stdout || ('код ' + res.status)));
      process.exitCode = 1;
      return;
    }
    profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const rep = summarize(profile);
  if (args.json) {
    console.log(JSON.stringify(rep, null, 2));
    return;
  }
  console.log('CPU-профиль (self time): всего ' + rep.totalMs + ' мс, показано топ-' + top);
  for (let i = 0; i < rep.rows.length && i < top; i++) {
    const r = rep.rows[i];
    console.log('  ' + String(i + 1).padStart(2) + '. ' + r.selfMs.toFixed(1).padStart(7) + ' мс (' +
      r.pct.toFixed(1).padStart(4) + '%)  ' + r.fn);
  }
}

if (require.main === module) main();

module.exports = { summarize, workload };
