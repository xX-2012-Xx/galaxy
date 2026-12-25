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
  // Проверяем агрегат по нескольким сидам, чтобы тест не зависел от одного мира.
  const seeds = ['live-1', 'live-2', 'live-3', 'live-4'];
  const total = { wars: 0, unrests: 0, splinters: 0, collapses: 0, colonies: 0 };
  let ruinsGrew = false;
  for (const seed of seeds) {
    const w = prehistory.generatePrehistory({ seed, preset: 'balanced' });
    const e = Engine.restore(serialize.stringify(w));
    const s0 = JSON.parse(JSON.stringify(e.world.stats));
    for (let i = 0; i < 10; i++) {
      e.advanceDays(100);
      checkInvariants(e);
    }
    const st = e.world.stats;
    total.wars += st.warsDeclared - s0.warsDeclared;
    total.unrests += st.unrests - s0.unrests;
    total.splinters += st.splinters - s0.splinters;
    total.collapses += st.collapses - s0.collapses;
    total.colonies += st.coloniesFounded - s0.coloniesFounded;
    if (e.world.ruins.length > w.ruins.length) ruinsGrew = true;
  }
  assert.ok(total.wars > 0, 'в мире идут войны');
  assert.ok(total.unrests > 0, 'случаются внутренние смуты');
  assert.ok(total.splinters + total.collapses >= 1, 'кризисы меняют карту (отделения/распады)');
  assert.ok(total.collapses >= 1, 'слабые державы распадаются');
  assert.ok(total.colonies > 0, 'основываются колонии');
  assert.ok(ruinsGrew, 'распад оставляет руины');
});

test('prehistory: активные войны на открытии не закрываются в первый тик, сводки знают о войне', () => {
  const w = prehistory.generatePrehistory({ seed: 'history-5', preset: 'balanced' });
  assert.ok(w.wars.length > 0, 'на открытии мира есть активные войны');
  const parties = new Set();
  for (const war of w.wars) {
    assert.strictEqual(war.startDay, w.t / 24, 'война стартует с открытия мира');
    parties.add(war.a);
    parties.add(war.b);
  }
  for (const p of w.polities) {
    if (parties.has(p.id)) assert.strictEqual(p.summary.atWar, true, 'сводка воюющей державы: atWar=true');
  }
  const e = Engine.restore(serialize.stringify(w));
  const peaces0 = e.world.stats.peaces;
  e.advanceDays(10);
  for (const id of w.wars.map((x) => x.id)) {
    assert.ok(e.world.wars.some((x) => x.id === id), 'война #' + id + ' пережила первый тик');
  }
  assert.strictEqual(e.world.stats.peaces, peaces0, 'мир по лимиту длительности не заключён на первом тике');
});

test('prehistory: короткая предыстория (50 и 200 лет) — волны и легенды в положительных годах', () => {
  for (const years of [50, 200]) {
    const w = prehistory.generatePrehistory({ seed: 'short-' + years, years });
    assert.ok(w.history.waves.length >= 3, 'волны есть');
    for (const sh of w.history.waves) {
      assert.ok(sh.year > 0 && sh.year < years, years + ': год волны ' + sh.year + ' вне (0, ' + years + ')');
    }
    for (const lg of w.legends) assert.ok(lg.year > 0 && lg.year < years, 'легенда в положительном году');
  }
});

test('sandbox: мини-песочница — детерминизм, цели, структура и набор участков', () => {
  const w1 = prehistory.generateSandbox({ seed: 'sb-1', preset: 'balanced' });
  const w2 = prehistory.generateSandbox({ seed: 'sb-1', preset: 'balanced' });
  assert.strictEqual(serialize.sha1(serialize.stringify(w1)), serialize.sha1(serialize.stringify(w2)), 'детерминизм по сиду');
  assert.strictEqual(w1.history.sandbox, true, 'флаг песочницы в истории');
  assert.strictEqual(w1.settings.sandbox, true, 'флаг песочницы в настройках');
  assert.deepStrictEqual(w1.settings.region, prehistory.SANDBOX.region, 'регион 12×12');

  const cases = [
    ['sb-1', 'balanced'],
    ['sb-2', 'trade'],
    ['sb-3', 'machines'],
    ['sb-4', 'frontiers']
  ];
  for (const [seed, preset] of cases) {
    const w = prehistory.generateSandbox({ seed, preset });
    const m = prehistory.prehistoryMetrics(w);
    const v = prehistory.metricViolations(m, w);
    assert.strictEqual(v.length, 0, seed + '/' + preset + ': ' + v.join('; '));
    assert.ok(m.species >= 3 && m.species <= 6, 'видов 3–6');
    assert.ok(m.cosmicSpecies >= 1 && m.cosmicSpecies <= 2, 'космических видов 1–2');
    assert.strictEqual(m.spacefaringSpecies, m.cosmicSpecies, 'все космические виды вышли в космос');
    assert.ok(m.polities >= 3 && m.polities <= 6, 'держав 3–6');
    assert.strictEqual(m.waves, prehistory.SANDBOX.waves, 'волн смут — 3');
    assert.ok(m.ruins >= 2 && m.legends >= 1 && m.frontierFree >= 10, 'есть руины, легенды и фронтир');
    for (const p of w.polities) {
      assert.ok(!tech.knows(p.techMask, 'gravgen'), 'gravgen ни у кого нет');
    }
  }

  const set = prehistory.generateSandboxSet({ count: 3, preset: 'balanced', seedPrefix: 'sb-set' });
  assert.strictEqual(set.length, 3, 'набор из трёх участков');
  assert.deepStrictEqual(set.map((w) => w.seed), ['sb-set-1', 'sb-set-2', 'sb-set-3'], 'сиды участков');
  for (const w of set) assert.strictEqual(w.history.sandbox, true, 'каждый участок — песочница');
  assert.strictEqual(prehistory.generateSandboxSet({ count: 0 }).length, 1, 'count: 0 — один участок');
  assert.strictEqual(prehistory.generateSandboxSet().length, 4, 'по умолчанию четыре участка');
});

test('sandbox: живой мир песочницы совместим с Engine (restore, 1000 дней, целостность)', () => {
  // Агрегат по нескольким песочницам: не зависим от одного сида.
  const seeds = ['sb-live-1', 'sb-live-2', 'sb-live-3'];
  let totalWars = 0;
  let totalColonies = 0;
  for (const seed of seeds) {
    const w = prehistory.generateSandbox({ seed, preset: 'balanced' });
    const e = Engine.restore(serialize.stringify(w));
    checkInvariants(e);
    assert.strictEqual(e.world.t, w.t);
    const before = e.describe().stats;
    for (let i = 0; i < 10; i++) {
      e.advanceDays(100);
      checkInvariants(e);
    }
    const after = e.describe().stats;
    totalWars += after.warsDeclared - before.warsDeclared;
    totalColonies += after.coloniesFounded - before.coloniesFounded;
    assert.ok(e.metrics.maxMacroMs < 50, 'макро-шаг укладывается в бюджет');
    const back = Engine.restore(e.snapshotText());
    checkInvariants(back);
    assert.deepStrictEqual(back.describe().stats, after);
  }
  assert.ok(totalWars > 0, 'в песочнице идут войны');
  assert.ok(totalColonies > 0, 'основываются колонии');
});

test('sandbox: CLI (одиночный прогон, пакетный режим, JSON)', () => {
  const file = path.join(os.tmpdir(), 'galaxy-sandbox-test-' + process.pid + '.json');
  try {
    const r1 = runCli(['prehistory', '--sandbox', '--seed=cli-sb-1', '--preset=balanced', '--out=' + file]);
    assert.strictEqual(r1.status, 0, r1.stderr);
    assert.ok(fs.existsSync(file), 'снапшот песочницы сохранён');
    assert.ok(r1.stdout.includes('Мини-песочница:'), 'есть сводка песочницы');
    assert.ok(r1.stdout.includes('Цели песочницы: OK'), 'цели песочницы выполнены');

    const r2 = runCli(['prehistory', '--sandbox', '--seeds=3', '--no-save']);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.ok(r2.stdout.includes('Итого: 3 сид'), 'пакетный режим песочницы');
    assert.ok(r2.stdout.includes('мини-песочница'), 'пометка песочницы');

    const r3 = runCli(['prehistory', '--sandbox', '--seed=cli-sb-2', '--json', '--no-save']);
    assert.strictEqual(r3.status, 0, r3.stderr);
    const parsed = JSON.parse(r3.stdout);
    assert.strictEqual(parsed.sandbox, true, 'JSON помечает песочницу');
    assert.strictEqual(parsed.metrics.polities >= 3, true);
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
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
