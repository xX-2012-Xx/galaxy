'use strict';

/* Стражи архитектуры: границы модулей, отсутствие циклов require и храповик
   размеров больших файлов. Только чтение файлов, без запуска кода. */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('./_harness.js');

const ROOT = path.resolve(__dirname, '..', '..');

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === 'out') continue;
      walk(p, out);
    } else if (e.name.endsWith('.js')) {
      out.push(p);
    }
  }
  return out;
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/');
}

function requiresOf(file) {
  const src = fs.readFileSync(file, 'utf8');
  const out = [];
  const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(src))) out.push(m[1]);
  return out;
}

function productionFiles() {
  const files = [];
  walk(path.join(ROOT, 'js'), files);
  walk(path.join(ROOT, 'server'), files);
  return files.filter((f) => {
    const r = rel(f);
    return !r.startsWith('server/tests/') && !r.startsWith('server/bench/');
  });
}

function allFiles() {
  const files = [];
  walk(path.join(ROOT, 'js'), files);
  walk(path.join(ROOT, 'server'), files);
  return files;
}

test('architecture: клиент не тянет сервер и node-модули, сервер не тянет клиентский UI', () => {
  const prod = productionFiles();
  for (const f of prod) {
    const r = rel(f);
    for (const req of requiresOf(f)) {
      const isRelative = req.startsWith('.');
      if (r.startsWith('js/')) {
        assert.ok(isRelative, r + ': клиентский модуль требует не относительный путь: ' + req);
        const target = rel(path.resolve(path.dirname(f), req));
        assert.ok(target.startsWith('js/'), r + ': клиентский модуль тянет вне js/: ' + req);
      } else if (r.startsWith('server/world/')) {
        if (req.startsWith('.')) {
          const target = rel(path.resolve(path.dirname(f), req));
          assert.ok(!target.startsWith('server/bench/') && !target.startsWith('server/tests/') && target !== 'server/cli.js',
            r + ': world не должен зависеть от bench/tests/cli: ' + req);
        }
      } else if (r.startsWith('server/engine/')) {
        if (req.startsWith('.')) {
          const target = rel(path.resolve(path.dirname(f), req));
          assert.ok(!target.startsWith('server/bench/') && !target.startsWith('server/tests/') && target !== 'server/cli.js',
            r + ': engine не должен зависеть от bench/tests/cli: ' + req);
          assert.ok(target !== 'js/game.js' && target !== 'js/ui.js', r + ': движок не должен тянуть клиентскую игру: ' + req);
        }
      }
    }
  }
});

test('architecture: нет циклических require среди js/ и server/', () => {
  const files = allFiles();
  const graph = new Map();
  for (const f of files) {
    const deps = [];
    for (const req of requiresOf(f)) {
      if (!req.startsWith('.')) continue;
      let t = path.resolve(path.dirname(f), req);
      if (!t.endsWith('.js')) t += '.js';
      if (fs.existsSync(t)) deps.push(rel(t));
    }
    graph.set(rel(f), deps);
  }
  const state = new Map();
  const cycles = [];
  function dfs(node, stack) {
    state.set(node, 1);
    stack.push(node);
    for (const dep of graph.get(node) || []) {
      if (!graph.has(dep)) continue;
      if (state.get(dep) === 1) cycles.push(stack.slice(stack.indexOf(dep)).concat(dep).join(' -> '));
      else if (!state.get(dep)) dfs(dep, stack);
    }
    stack.pop();
    state.set(node, 2);
  }
  for (const node of graph.keys()) if (!state.get(node)) dfs(node, []);
  assert.deepStrictEqual(cycles, [], 'найдены циклы require: ' + cycles.join(' | '));
});

test('architecture: размеры больших файлов не растут (храповик)', () => {
  // Файлы больше 1000 строк разрешены только из этого списка и не должны расти.
  // Стало меньше — хорошо (лимит можно опустить вручную); стало больше — выносите код в модуль.
  const LIMITS = {
    'js/ui.js': 4075,
    'js/tribe.js': 1849,
    'js/tribe-ui.js': 1397,
    'server/world/prehistory.js': 1649,
    'js/game.js': 1082
  };
  const MAX_NEW_FILE = 1000;
  const grew = [];
  for (const f of productionFiles()) {
    const r = rel(f);
    const lines = fs.readFileSync(f, 'utf8').split('\n').length;
    const limit = LIMITS[r] || MAX_NEW_FILE;
    if (lines > limit) grew.push(r + ': ' + lines + ' строк > лимита ' + limit);
  }
  assert.deepStrictEqual(grew, [], 'файлы выросли (выносите код в модули): ' + grew.join(' | '));
});
