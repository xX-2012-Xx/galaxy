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

test('snapshot: конверт с контрольной суммой, подмена ловится, старый формат принимается', () => {
  const serialize = require('../engine/serialize.js');
  const a = Engine.create({ seed: 'snap-env-1', polities: 8 });
  a.advanceDays(10);
  const text = a.snapshotText();
  const env = JSON.parse(text);
  assert.strictEqual(env.format, serialize.SNAP_FORMAT);
  assert.strictEqual(typeof env.sha1, 'string');
  const b = Engine.restore(text);
  assert.strictEqual(b.snapshotHash(), a.snapshotHash());

  // подмена данных в теле ломает контрольную сумму
  const badEnv = JSON.parse(text);
  badEnv.world.t += 1;
  assert.throws(() => Engine.restore(JSON.stringify(badEnv)), /Снапшот повреждён: контрольная сумма/);
  // битый конверт
  assert.throws(() => Engine.restore('{"format":"hex-galaxy-snapshot","sha1":"x","world":{}}'), /контрольная сумма/);
  // старый формат (просто мир без конверта) по-прежнему принимается
  const legacy = serialize.stringify(a.world);
  const c = Engine.restore(legacy);
  assert.strictEqual(c.snapshotHash(), a.snapshotHash());
  // pack/unpack туда-обратно
  const raw = serialize.unpack(serialize.pack(a.world));
  assert.strictEqual(serialize.sha1(serialize.stringify(raw)), serialize.sha1(serialize.stringify(a.world)));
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
