'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');

test('snapshot: снапшот → restore → идентичное состояние и продолжение', () => {
  const a = Engine.create({ seed: 'snap-1', polities: 8 });
  a.advanceDays(30);
  const text = a.snapshotText();

  const b = Engine.restore(text);
  assert.strictEqual(b.snapshotHash(), a.snapshotHash());
  assert.deepStrictEqual(b.describe(), a.describe());

  a.advanceDays(30);
  b.advanceDays(30);
  assert.strictEqual(a.snapshotHash(), b.snapshotHash());
  assert.strictEqual(b.world.t, 60 * 24);
  assert.strictEqual(b.world.tickSeq, 6);
});

test('snapshot: восстановление из объекта не разделяет ссылки с оригиналом', () => {
  const a = Engine.create({ seed: 'snap-2', polities: 8 });
  const snap = a.snapshot();
  const b = Engine.restore(snap);
  a.advanceDays(10);
  assert.notStrictEqual(a.snapshotHash(), b.snapshotHash());
  assert.strictEqual(b.world.t, 0);
});

test('snapshot: повреждённый снапшот даёт понятную ошибку, а не падение движка', () => {
  assert.throws(() => Engine.restore('{oops'), /Снапшот повреждён: некорректный JSON/);
  assert.throws(() => Engine.restore('{}'), /Снапшот повреждён/);
  assert.throws(() => Engine.restore('null'), /Снапшот повреждён/);
  const a = Engine.create({ seed: 'snap-3', polities: 8 });
  const snap = a.snapshot();
  snap.schema = 999;
  assert.throws(() => Engine.restore(snap), /Снапшот новее движка/);
  const broken = a.snapshot();
  delete broken.polities;
  assert.throws(() => Engine.restore(broken), /нет массива polities/);
  const badTime = a.snapshot();
  badTime.t = null;
  assert.throws(() => Engine.restore(badTime), /некорректное время t/);
});
