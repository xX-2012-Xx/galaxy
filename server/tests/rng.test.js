'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { rngFor, hashString, hashParts } = require('../engine/rng.js');
const serialize = require('../engine/serialize.js');

test('RNG: одинаковые аргументы → одинаковая последовательность', () => {
  const a = rngFor('s', 'ai', 1, 2);
  const b = rngFor('s', 'ai', 1, 2);
  for (let i = 0; i < 200; i++) assert.strictEqual(a.next(), b.next());
});

test('RNG: разные аргументы → разные последовательности', () => {
  assert.notStrictEqual(rngFor('s', 'ai', 1, 2).next(), rngFor('s', 'ai', 1, 3).next());
  assert.notStrictEqual(rngFor('s1').next(), rngFor('s2').next());
  assert.notStrictEqual(hashString('abc'), hashString('abd'));
  assert.notStrictEqual(hashParts(['a', 1]), hashParts(['a', 2]));
});

test('RNG: диапазоны, weighted, shuffle, gauss конечны', () => {
  const r = rngFor('range-test');
  for (let i = 0; i < 2000; i++) {
    const v = r.int(7);
    assert.ok(Number.isInteger(v) && v >= 0 && v < 7);
    const w = r.range(3, 8);
    assert.ok(w >= 3 && w <= 8);
    const g = r.gauss();
    assert.ok(Number.isFinite(g));
  }
  const pick = r.weighted([['a', 0], ['b', 5], ['c', 0]], (it) => it[1]);
  assert.strictEqual(pick[0], 'b');
  const arr = [1, 2, 3, 4, 5];
  r.shuffle(arr);
  assert.deepStrictEqual(arr.slice().sort(), [1, 2, 3, 4, 5]);
});

test('RNG: дробные и булевы аргументы, child и запасной путь weighted', () => {
  const a = rngFor('float-args', 1.25);
  const b = rngFor('float-args', 1.25);
  assert.strictEqual(a.next(), b.next());
  assert.notStrictEqual(rngFor('float-args', 1).next(), rngFor('float-args', 1.25).next());
  assert.notStrictEqual(hashParts(['a', true]), hashParts(['a', false]));
  const child = rngFor('child-test').child();
  const v = child.next();
  assert.ok(v >= 0 && v < 1);
  const r = rngFor('weighted-fallback');
  r.next = () => 1; // r == total: цикл не вернул раньше — берём последний элемент
  assert.strictEqual(r.weighted([['a', 1], ['b', 2]], (it) => it[1])[0], 'b');
  assert.strictEqual(rngFor('weighted-zero').weighted([['a', 0]], () => 0), null);
});

test('RNG: pick и shuffle не выходят за границы массива', () => {
  const r = rngFor('pick-test');
  const arr = ['x', 'y', 'z'];
  for (let i = 0; i < 50; i++) assert.ok(arr.indexOf(r.pick(arr)) >= 0);
  const empty = r.weighted([], () => 1);
  assert.strictEqual(empty, null);
});

test('Ticker: две задачи с одинаковым сроком идут в порядке регистрации', () => {
  const { Ticker } = require('../engine/ticker.js');
  const tk = new Ticker(0);
  const order = [];
  tk.addTask('a', 10, () => order.push('a'));
  tk.addTask('b', 10, () => order.push('b'));
  tk.advanceTo(10);
  assert.deepStrictEqual(order, ['a', 'b']);
  tk.advanceTo(25);
  assert.deepStrictEqual(order, ['a', 'b', 'a', 'b']);
});

test('perf: форматирование времени, чисел и процентов (без зависимости от нагрузки)', () => {
  const perf = require('../engine/perf.js');
  assert.strictEqual(perf.fmtMs(1500), '1.5 с');
  assert.strictEqual(perf.fmtMs(12.34), '12.3 мс');
  assert.strictEqual(perf.fmtMs(1.234), '1.23 мс');
  assert.strictEqual(perf.fmtInt(1234567), '1 234 567');
  assert.strictEqual(perf.fmtInt(-1200), '−1 200');
  assert.strictEqual(perf.fmtPct(0.456), '45.6%');
  assert.strictEqual(perf.fmtPct(0.456, 0), '46%');
  assert.strictEqual(perf.round1(1.26), 1.3);
  assert.strictEqual(perf.round2(1.236), 1.24);
  const sw = new perf.Stopwatch();
  assert.ok(sw.ms() >= 0);
  assert.strictEqual(sw.reset(), sw);
  assert.ok(sw.ms() >= 0);
});

test('serialize: Map/Set/клон/хэш', () => {
  const o = { a: 1, m: new Map([['k', 2]]), s: new Set([1, 2, 3]) };
  const c = serialize.clone(o);
  assert.ok(c.m instanceof Map);
  assert.strictEqual(c.m.get('k'), 2);
  assert.ok(c.s instanceof Set);
  assert.strictEqual(c.s.size, 3);
  assert.strictEqual(serialize.sha1(serialize.stringify(o)), serialize.sha1(serialize.stringify(c)));
  assert.throws(() => serialize.unpack('{"format":"hex-galaxy-snapshot","sha1":"x"}'), /конверт снапшота неполный/);
});
