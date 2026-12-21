/* Проверка генерации, экономики и сейва без браузера.
   Все проверки — через assert: при поломке скрипт завершается с кодом 1. */
const assert = require('node:assert/strict');
const D = require('../js/data.js');
const GEN = require('../js/gen.js');
const GM = require('../js/game.js');

const CFG = D.CONFIG;
const seed = process.argv[2] || 'test-seed';

function fnv(arr) {
  let h = 0x811c9dc5;
  for (let i = 0; i < arr.length; i++) {
    h ^= arr[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function sum(arr) {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s;
}

// ---------- 1. Генерация мира ----------
const t0 = Date.now();
const g = GEN.generate(seed);
console.log('генерация:', Date.now() - t0, 'мс');

assert.equal(g.nHex, CFG.HEX_W * CFG.HEX_H, 'площадь карты не совпадает с HEX_W × HEX_H');
assert.equal(g.totalStars, CFG.STARS, 'число звёзд не равно CONFIG.STARS');
assert.equal(sum(g.planetsPerStar), CFG.PLANETS, 'число планет не равно CONFIG.PLANETS');
assert.equal(sum(g.dwarfsPerStar), CFG.DWARFS, 'число карликов не равно CONFIG.DWARFS');

let stars = 0;
let planets = 0;
for (let i = 0; i < g.nHex; i++) {
  if (g.kind[i] === D.KIND.STAR) stars++;
}
for (let i = 0; i < g.totalStars; i++) planets += g.planetsPerStar[i];

let cores = 0;
for (let i = 0; i < g.nHex; i++) {
  if (g.kind[i] === D.KIND.BLACKHOLE && g.bhRing[i] === 0) cores++;
}
console.log('гексов:', g.nHex, '| звёздных:', stars, '| звёзд:', g.totalStars);
console.log('планет:', planets, '| карликов:', sum(g.dwarfsPerStar));
console.log('чёрных дыр:', cores);

assert.equal(cores, CFG.BH_COUNT, 'число чёрных дыр не равно CONFIG.BH_COUNT');
assert.ok(g.starHexes > 0 && g.starHexes < g.nHex, 'число звёздных гексов вне диапазона');

// ---------- 2. Детерминизм: один сид — один мир ----------
const g2 = GEN.generate(seed);
assert.equal(fnv(g.kind), fnv(g2.kind), 'типы гексов зависят от запуска, а не от сида');
assert.equal(fnv(g.planetsPerStar), fnv(g2.planetsPerStar), 'планеты зависят от запуска');
assert.equal(fnv(g.starClass), fnv(g2.starClass), 'классы звёзд зависят от запуска');
assert.equal(fnv(g.bhIndex), fnv(g2.bhIndex), 'чёрные дыры зависят от запуска');
console.log('детерминизм генерации: OK');

const g3 = GEN.generate(seed + '-other');
assert.notEqual(fnv(g3.kind), fnv(g.kind), 'другой сид даёт тот же мир');
console.log('разные сиды дают разные миры: OK');

// ---------- 3. Игровая экономика ----------
const state = GM.createGame(seed);
GM.startGame(state, { bots: 100 });
assert.equal(state.colonies.size, 101, 'на старте должно быть 100 ботов + игрок');
console.log('колоний на старте:', state.colonies.size);

for (let d = 0; d < 4; d++) {
  GM.advance(state, 24);
  const st = GM.playerStats(state);
  const res = state.player.res;
  for (const [key, val] of Object.entries(res)) {
    assert.ok(Number.isFinite(val), `ресурс ${key} стал нечислом за день ${d + 1}`);
    assert.ok(val >= 0, `ресурс ${key} ушёл в минус за день ${d + 1}: ${val}`);
  }
  assert.ok(Number.isFinite(st.pop) && st.pop > 0, `население сломалось за день ${d + 1}`);
  assert.ok(Number.isFinite(st.score) && st.score >= 0, `очки сломались за день ${d + 1}`);
  console.log('день', state.day,
    '| очки', st.score,
    '| колоний', st.cols,
    '| население', Math.round(st.pop),
    '| еда', Math.round(res.food),
    '| вода', Math.round(res.water),
    '| энергия', Math.round(res.electricity),
    '| сталь', Math.round(res.steel),
    '| деньги', Math.round(res.money));
}

const st = GM.playerStats(state);
console.log('итог: колоний', st.cols, 'население', Math.round(st.pop), 'очки', st.score);

// ---------- 4. Сейв: сохранение и загрузка возвращают то же состояние ----------
const save = JSON.parse(JSON.stringify(GM.serialize(state)));
const loaded = GM.deserialize(save);
assert.ok(loaded, 'сейв не загрузился');
assert.equal(loaded.day, state.day, 'после загрузки сейва другой день');
assert.equal(loaded.t, state.t, 'после загрузки сейва другое время');
assert.equal(loaded.colonies.size, state.colonies.size, 'после загрузки сейва другое число колоний');
assert.deepEqual(loaded.player.res, state.player.res, 'после загрузки сейва другие ресурсы');
assert.deepEqual(loaded.player.techs, state.player.techs, 'после загрузки сейва другие технологии');
console.log('сейв v' + save.v + ': сохранение и загрузка совпадают');

// ---------- 4b. Детерминизм игры и защита от битых сейвов ----------
const d1 = GM.createGame(seed + '-det');
GM.startGame(d1, { bots: 20 });
GM.advance(d1, 48);
const d2 = GM.createGame(seed + '-det');
GM.startGame(d2, { bots: 20 });
GM.advance(d2, 48);
assert.equal(JSON.stringify(GM.serialize(d1)), JSON.stringify(GM.serialize(d2)),
  'один сид и одинаковые действия дают одинаковое состояние (без Math.random)');
const d3 = GM.createGame(seed + '-det-other');
GM.startGame(d3, { bots: 20 });
GM.advance(d3, 48);
assert.notEqual(JSON.stringify(GM.serialize(d1)), JSON.stringify(GM.serialize(d3)), 'другой сид — другой мир');
assert.equal(GM.deserialize(null), null, 'null-сейв отклоняется');
assert.equal(GM.deserialize({ v: 4 }), null, 'неполный сейв отклоняется');
assert.equal(GM.deserialize({ v: 99, seed: seed }), null, 'неизвестная версия сейва отклоняется');
const corrupt = JSON.parse(JSON.stringify(GM.serialize(state)));
corrupt.colonies = 'bad';
assert.equal(GM.deserialize(corrupt), null, 'сейв с битыми колониями отклоняется');
const legacy = JSON.parse(JSON.stringify(GM.serialize(state)));
legacy.v = 3;
delete legacy.rngState;
const legacyLoaded = GM.deserialize(legacy);
assert.ok(legacyLoaded && Number.isFinite(legacyLoaded.rngState), 'старый сейв v3 загружается с детерминированным ГПСЧ');
console.log('детерминизм игры и проверка сейвов: OK');

console.log('советы:', state.advice.length, 'записей');
state.advice.slice(0, 3).forEach(a => console.log('  -', a.text));

console.log('\nOK: все проверки генерации и экономики пройдены');
