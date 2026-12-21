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

test('serialize: Map/Set/клон/хэш', () => {
  const o = { a: 1, m: new Map([['k', 2]]), s: new Set([1, 2, 3]) };
  const c = serialize.clone(o);
  assert.ok(c.m instanceof Map);
  assert.strictEqual(c.m.get('k'), 2);
  assert.ok(c.s instanceof Set);
  assert.strictEqual(c.s.size, 3);
  assert.strictEqual(serialize.sha1(serialize.stringify(o)), serialize.sha1(serialize.stringify(c)));
});
