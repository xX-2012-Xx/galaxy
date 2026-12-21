'use strict';

/* Тесты предыстории: детерминизм, целевые метрики, структура мира,
   совместимость с живым движком и CLI. */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('./_harness.js');
const prehistory = require('../world/prehistory.js');
const tech = require('../world/tech.js');
const { Engine } = require('../engine/engine.js');
const serialize = require('../engine/serialize.js');
const { checkInvariants } = require('./invariants.js');

const CLI = path.join(__dirname, '..', 'cli.js');

function runCli(args) {
  return spawnSync(process.execPath, [CLI].concat(args), { encoding: 'utf8', timeout: 120000 });
}

test('prehistory: детерминизм по сиду, отличие пресетов, базовые поля мира', () => {
  const w1 = prehistory.generatePrehistory({ seed: 'history-1', preset: 'balanced' });
  const w2 = prehistory.generatePrehistory({ seed: 'history-1', preset: 'balanced' });
  const h1 = serialize.sha1(serialize.stringify(w1));
  const h2 = serialize.sha1(serialize.stringify(w2));
  assert.strictEqual(h1, h2, 'один сид → одинаковая предыстория');

  const w3 = prehistory.generatePrehistory({ seed: 'history-1', preset: 'trade' });
  const h3 = serialize.sha1(serialize.stringify(w3));
  assert.notStrictEqual(h1, h3, 'разные пресеты дают разную историю');

  assert.strictEqual(w1.history.preset, 'balanced');
  assert.strictEqual(w3.history.preset, 'trade');
  assert.strictEqual(w3.history.presetTitle, prehistory.PRESETS.trade.title);
  assert.strictEqual(w1.history.years, prehistory.TUNE.years);
  assert.strictEqual(w1.t, prehistory.TUNE.years * 365 * 24, 'мир открывается в конце предыстории');
  assert.strictEqual(w1.tickSeq, 0);
  assert.strictEqual(w1.mode, 'live');
});

test('prehistory: целевые метрики этапа 1 на выборке сидов и пресетов', () => {
  const cases = [
    ['history-1', 'balanced'],
    ['history-2', 'trade'],
    ['history-3', 'machines'],
    ['history-4', 'frontiers']
  ];
  for (const [seed, preset] of cases) {
    const w = prehistory.generatePrehistory({ seed, preset });
    const m = prehistory.prehistoryMetrics(w);
    const v = prehistory.metricViolations(m, w);
    assert.strictEqual(v.length, 0, seed + '/' + preset + ': ' + v.join('; '));
    assert.strictEqual(m.spacefaringSpecies, m.cosmicSpecies, 'все космические виды вышли в космос');
    assert.ok(m.legends >= 1, 'есть легенды');
    assert.ok(m.frontierFree >= 100, 'фронтир не пуст');
    for (const p of w.polities) {
      assert.ok(!tech.knows(p.techMask, 'gravgen'), 'gravgen ни у кого нет');
    }
  }
});

test('prehistory: структура мира (столицы, правители, руины, реликвии, фронтир)', () => {
  const w = prehistory.generatePrehistory({ seed: 'history-1', preset: 'balanced' });
  const dayOpen = w.t / 24;
  const polityIds = new Set();
  const polityNames = new Set();
  const speciesIds = new Set(w.species.map((s) => s.id));
  const usedSites = new Set();
  let era5 = 0;
  let enemies = 0;

  for (const p of w.polities) {
    assert.ok(!polityIds.has(p.id), 'id держав уникальны');
    polityIds.add(p.id);
    assert.ok(!polityNames.has(p.name), 'имена держав уникальны: ' + p.name);
    polityNames.add(p.name);
    assert.ok(speciesIds.has(p.speciesId), 'вид державы существует');

    assert.strictEqual(p.provinces[0].kind, 'capital', 'столица — первая провинция');
    let capitals = 0;
    for (const prov of p.provinces) {
      const key = prov.planetId + ':' + prov.starIdx;
      assert.ok(!usedSites.has(key), 'один мир — одна провинция');
      usedSites.add(key);
      if (prov.kind === 'capital') capitals++;
      assert.ok(prov.foundedDay >= 0 && prov.foundedDay <= dayOpen, 'провинция основана в прошлом');
    }
    assert.strictEqual(capitals, 1, 'ровно одна столица');

    assert.ok(typeof p.ruler.name === 'string' && p.ruler.name.length > 0, 'у правителя есть имя');
    assert.ok(typeof p.ruler.dynasty === 'string' && p.ruler.dynasty.length > 0, 'у правителя есть дом');
    assert.ok(p.ruler.sinceDay <= dayOpen, 'правитель уже у власти');
    if (p.government === 'republic' || p.government === 'freecity') {
      assert.ok(p.ruler.termEndDay > dayOpen && p.ruler.termEndDay <= dayOpen + 200, 'скоро выборы');
    } else {
      assert.strictEqual(p.ruler.termEndDay, 0, 'у невыборных правителей срока нет');
    }

    assert.ok(Array.isArray(p.rivals), 'rivals — массив');
    assert.ok(p.lastColonyDay <= dayOpen, 'lastColonyDay не в будущем');
    if (tech.eraOf(p.techMask) >= 5) era5++;
  }
  for (const p of w.polities) {
    if (p.rivals.some((id) => id !== p.id && polityIds.has(id))) enemies++;
  }
  assert.ok(era5 >= 1 && era5 <= 2, 'эпоха 5 у 1–2 держав');
  assert.ok(enemies >= 3, 'минимум 3 державы с древними врагами');

  assert.ok(w.ruins.length >= 5, 'руины есть');
  const ruinIds = new Set();
  for (const r of w.ruins) {
    assert.ok(!ruinIds.has(r.id), 'id руин уникальны');
    ruinIds.add(r.id);
    assert.ok(typeof r.name === 'string' && typeof r.polity === 'string', 'руина описана');
    assert.ok(r.era >= 0 && r.era <= 5, 'эпоха руины');
    assert.ok(r.day >= 0 && r.day <= dayOpen, 'руина в прошлом');
    assert.ok(r.cause === 'shock' || r.cause === 'collapse', 'причина руины');
    assert.ok(Number.isFinite(r.planetId) && Number.isFinite(r.starIdx));
  }

  assert.ok(w.relics.length >= 1, 'реликвии есть');
  assert.strictEqual(w.stats.relics, w.relics.length);
  for (const r of w.relics) {
    assert.ok(r.era >= 3, 'реликвия развитой эпохи');
    assert.ok(typeof r.civName === 'string' && r.year >= 0);
    assert.ok(r.kind === 'blueprint' || r.kind === 'artifact' || r.kind === 'archive');
  }

  assert.ok(w.legends.length >= 1, 'легенды есть');
  for (const l of w.legends) {
    assert.ok(typeof l.title === 'string' && typeof l.text === 'string');
    assert.ok(l.year > 0 && l.year <= dayOpen / 365);
  }

  assert.ok(w.frontier.length >= 100, 'фронтир не пуст');
  for (const f of w.frontier) {
    assert.strictEqual(f.ownerId, 0, 'фронтир свободен');
    assert.ok(f.hex >= 0 && f.hex < 14400, 'гекс фронтира');
    assert.ok(Number.isFinite(f.rich) && f.rich > 0, 'богатство мира');
    assert.ok(typeof f.typeKey === 'string' && f.typeKey.length > 0);
  }
});

test('prehistory: мир совместим с Engine (restore, 100 дней, снапшот)', () => {
  const w = prehistory.generatePrehistory({ seed: 'history-5', preset: 'balanced' });
  const text = serialize.stringify(w);
  assert.ok(text.length > 100000, 'снапшот не пустой');

  const e = Engine.restore(text);
  checkInvariants(e);
  assert.strictEqual(e.world.t, w.t);

  const before = e.describe().stats;
  e.advanceDays(100);
  checkInvariants(e);
  assert.strictEqual(e.world.t, w.t + 100 * 24);
  assert.ok(e.describe().stats.macroTicks >= 10, 'макро-тики идут');

  const back = Engine.restore(e.snapshotText());
  assert.deepStrictEqual(back.describe().stats, e.describe().stats);
  checkInvariants(back);
  assert.ok(e.describe().stats.warsDeclared >= before.warsDeclared, 'войны не откатываются');
});

test('prehistory: живой мир после предыстории — смуты и кризисы без нарушений', () => {
  const w = prehistory.generatePrehistory({ seed: 'live-1', preset: 'balanced' });
  const e = Engine.restore(serialize.stringify(w));
  const s0 = JSON.parse(JSON.stringify(e.world.stats));
  for (let i = 0; i < 10; i++) {
    e.advanceDays(100);
    checkInvariants(e);
  }
  const st = e.world.stats;
  assert.ok(st.warsDeclared - s0.warsDeclared > 0, 'в мире идут войны');
  assert.ok(st.unrests - s0.unrests > 0, 'случаются внутренние смуты');
  assert.ok(st.splinters - s0.splinters >= 1, 'провинции отделяются');
  assert.ok(st.collapses - s0.collapses >= 1, 'слабые державы распадаются');
  assert.ok(e.world.ruins.length > w.ruins.length, 'распад оставляет руины');
});

test('prehistory: CLI (одиночный прогон, пакетный режим, JSON)', () => {
  const file = path.join(os.tmpdir(), 'galaxy-prehistory-test-' + process.pid + '.json');
  try {
    const r1 = runCli(['prehistory', '--seed=cli-hist-1', '--preset=faith', '--out=' + file]);
    assert.strictEqual(r1.status, 0, r1.stderr);
    assert.ok(fs.existsSync(file), 'снапшот сохранён');
    assert.ok(r1.stdout.includes('Предыстория:'), 'есть сводка');
    assert.ok(r1.stdout.includes('Цели этапа 1: OK'), 'цели выполнены');

    const r2 = runCli(['prehistory', '--seed=cli-hist-1', '--seeds=2', '--seed-prefix=cli', '--no-save']);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.ok(r2.stdout.includes('Итого: 2 сид'), 'пакетный режим');

    const r3 = runCli(['prehistory', '--seed=cli-hist-2', '--json', '--no-save']);
    assert.strictEqual(r3.status, 0, r3.stderr);
    const parsed = JSON.parse(r3.stdout);
    assert.strictEqual(parsed.seed, 'cli-hist-2');
    assert.strictEqual(parsed.preset, 'balanced');
    assert.ok(Array.isArray(parsed.violations));
    assert.ok(parsed.metrics.polities > 0);

    const r4 = runCli(['prehistory', '--preset=nope']);
    assert.notStrictEqual(r4.status, 0, 'неизвестный пресет — ошибка');
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});
