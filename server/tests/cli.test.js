'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Engine } = require('../engine/engine.js');
const { test } = require('./_harness.js');

const CLI = path.join(__dirname, '..', 'cli.js');

function runCli(args) {
  return spawnSync(process.execPath, [CLI].concat(args), { encoding: 'utf8', timeout: 60000 });
}

test('cli: new → run → metrics (сквозной сценарий)', () => {
  const file = path.join(os.tmpdir(), 'galaxy-cli-test-' + process.pid + '.json');
  try {
    const r1 = runCli(['new', '--seed=cli-1', '--polities=8', '--out=' + file]);
    assert.strictEqual(r1.status, 0, r1.stderr);
    assert.ok(r1.stdout.includes('Мир создан'));
    assert.ok(fs.existsSync(file));

    const r2 = runCli(['run', '--file=' + file, '--days=20', '--quiet', '--save=' + file]);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.ok(r2.stdout.includes('Прогон 20 игр. дней'));

    const r3 = runCli(['metrics', '--file=' + file]);
    assert.strictEqual(r3.status, 0, r3.stderr);
    const m = JSON.parse(r3.stdout);
    assert.strictEqual(m.day, 20);
    assert.strictEqual(m.stats.macroTicks, 2);
    assert.strictEqual(m.polities.length, 8);
    for (const p of m.polities) assert.ok(Number.isFinite(p.techs) && p.techs >= 1, 'число открытых технологий: ' + p.techs);

    const r4 = runCli(['show', '--file=' + file, '--json']);
    assert.strictEqual(r4.status, 0, r4.stderr);
    const d = JSON.parse(r4.stdout);
    assert.strictEqual(d.counts.polities, 8);
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

test('cli: строгий режим отклоняет старый формат без конверта, обычный — принимает', () => {
  const serialize = require('../engine/serialize.js');
  const file = path.join(os.tmpdir(), 'galaxy-legacy-test-' + process.pid + '.json');
  try {
    const e = Engine.create({ seed: 'cli-legacy', polities: 8 });
    fs.writeFileSync(file, serialize.stringify(e.world), 'utf8');
    const strict = runCli(['run', '--file=' + file, '--days=1', '--quiet', '--strict']);
    assert.notStrictEqual(strict.status, 0, 'строгий режим должен отказать старому формату');
    assert.ok(/старый формат снапшота без конверта/.test(strict.stderr), strict.stderr);
    const normal = runCli(['run', '--file=' + file, '--days=1', '--quiet']);
    assert.strictEqual(normal.status, 0, normal.stderr);
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

test('cli: view экспортирует данные для браузерной карты живого мира', () => {
  const file = path.join(os.tmpdir(), 'galaxy-view-world-' + process.pid + '.json');
  const outFile = path.join(os.tmpdir(), 'galaxy-view-data-' + process.pid + '.js');
  try {
    const r1 = runCli(['new', '--seed=view-1', '--polities=8', '--out=' + file]);
    assert.strictEqual(r1.status, 0, r1.stderr);
    const r2 = runCli(['view', '--file=' + file, '--out=' + outFile]);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.ok(r2.stdout.includes('Живой мир для браузера'), r2.stdout);
    const text = fs.readFileSync(outFile, 'utf8');
    assert.ok(text.includes('window.LIVING_WORLD = '), 'JS-файл с данными');
    const json = text.replace(/^[\s\S]*?window\.LIVING_WORLD = /, '').replace(/;\s*$/, '');
    const view = JSON.parse(json);
    assert.strictEqual(view.meta.seed, 'view-1');
    assert.strictEqual(view.polities.length, 8);
    assert.ok(view.provinces.length >= 8, 'провинции в данных');
    assert.ok(view.meta.region.cols > 0 && view.meta.region.rows > 0, 'регион карты');
    const vp = view.polities[0];
    for (const r of ['food', 'materials', 'energy', 'goods']) {
      assert.ok(vp.stock && Number.isFinite(vp.stock[r]), 'склад ' + r + ' в данных карты');
      assert.ok(vp.shortage && Number.isFinite(vp.shortage[r]), 'дефицит ' + r + ' в данных карты');
      assert.ok(vp.flow && Number.isFinite(vp.flow[r]), 'поток ' + r + ' в данных карты');
    }
    const vprov = view.provinces[0];
    assert.ok(typeof vprov.star === 'string' && vprov.star.length > 0, 'провинция: имя звёздной системы');
    assert.ok(vprov.rich > 0 && vprov.buildings && Number.isFinite(vprov.buildings.farm), 'провинция: недра и здания');
    assert.ok(typeof view.counts.frontierFree === 'number');
    assert.ok(Array.isArray(view.chronicle) && view.chronicle.length > 0);
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
  }
});

test('cli: помощь и ошибка на несуществующем файле', () => {
  const h = runCli(['help']);
  assert.strictEqual(h.status, 0);
  assert.ok(h.stdout.includes('Команды'));
  const bad = runCli(['show', '--file=' + path.join(os.tmpdir(), 'no-such-world-file.json')]);
  assert.notStrictEqual(bad.status, 0);
});
