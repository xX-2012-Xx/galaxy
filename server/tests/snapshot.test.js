'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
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

test('snapshot: golden-снапшот схемы v1 мигрирует до текущей и продолжает жить', () => {
  const CONST = require('../world/const.js');
  const { checkInvariants } = require('./invariants.js');
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'world-v1.json'), 'utf8');
  const e1 = Engine.restore(text);
  assert.strictEqual(e1.world.schema, CONST.SCHEMA, 'схема поднята до текущей');
  assert.ok(Array.isArray(e1.world.journal), 'миграция добавила журнал команд');
  assert.strictEqual(e1.world.commandSeq, 0);
  assert.ok(e1.world.archive && e1.world.archive.events === 0, 'миграция добавила архив Хроники');
  assert.ok(Array.isArray(e1.world.polities[0].techMask), 'миграция v2→v3 перевела маску технологий в массив слов');
  checkInvariants(e1);
  const e2 = Engine.restore(text);
  assert.strictEqual(e1.snapshotHash(), e2.snapshotHash(), 'миграция детерминирована');
  e1.advanceDays(50);
  checkInvariants(e1);
  const back = Engine.restore(e1.snapshotText());
  checkInvariants(back);
  assert.strictEqual(back.snapshotHash(), e1.snapshotHash());
});

test('chronicle: при переполнении старые события сворачиваются в архив, а не теряются', () => {
  const events = require('../world/events.js');
  const e = Engine.create({ seed: 'arch-1', polities: 8 });
  const w = e.world;
  const before = w.chronicle.length;
  for (let i = 0; i < 6000; i++) events.emit(w, 'test_event', { text: 'x' + i });
  assert.ok(w.chronicle.length <= events.CHRONICLE_MAX + 500, 'Хроника ограничена');
  assert.strictEqual(w.archive.events + w.chronicle.length, before + 6000, 'все события учтены');
  assert.ok(w.archive.byType.test_event > 0, 'архив считает по типам');
  const back = Engine.restore(e.snapshotText());
  assert.strictEqual(back.world.archive.events, w.archive.events);
  assert.strictEqual(back.world.archive.byType.test_event, w.archive.byType.test_event);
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
