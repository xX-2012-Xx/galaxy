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

test('chronicle: при переполнении важные события сохраняются в архиве, остальные считаются', () => {
  const events = require('../world/events.js');
  const e = Engine.create({ seed: 'arch-1', polities: 8 });
  const w = e.world;
  const before = w.chronicle.length;
  for (let i = 0; i < 9000; i++) {
    events.emit(w, i % 100 === 0 ? 'major_event' : 'test_event', { sig: i % 100 === 0 ? 5 : 2, text: 'x' + i });
  }
  assert.ok(w.chronicle.length <= events.CHRONICLE_MAX + 500, 'Хроника ограничена');
  assert.strictEqual(w.archive.events + w.chronicle.length, before + 9000, 'все события учтены');
  let byTypeSum = 0;
  for (const k in w.archive.byType) byTypeSum += w.archive.byType[k];
  assert.strictEqual(byTypeSum, w.archive.events, 'сумма счётчиков по типам = число свёрнутых событий');
  assert.ok(w.archive.byType.test_event > 0 && w.archive.byType.major_event > 0, 'архив считает по типам');
  assert.ok(Array.isArray(w.archive.important) && w.archive.important.length > 0, 'важные события сохранены текстом');
  assert.ok(w.archive.important.every((ev) => ev.sig >= 4 && typeof ev.text === 'string'), 'в архиве только важные (sig >= 4)');
  assert.ok(w.archive.importantTotal >= w.archive.important.length, 'importantTotal учитывает все важные');
  assert.ok(w.archive.important.length <= events.CHRONICLE_IMPORTANT_MAX, 'архив важных ограничен');
  assert.ok(w.archive.important.some((ev) => ev.type === 'major_event'), 'есть сохранённые важные события');
  const back = Engine.restore(e.snapshotText());
  assert.strictEqual(back.world.archive.events, w.archive.events);
  assert.strictEqual(back.world.archive.byType.test_event, w.archive.byType.test_event);
  assert.strictEqual(back.world.archive.important.length, w.archive.important.length);
  assert.strictEqual(back.world.archive.importantTotal, w.archive.importantTotal);
});

test('snapshot: глубокая проверка вложенных данных и строгий режим (только конверт)', () => {
  const serialize = require('../engine/serialize.js');
  const a = Engine.create({ seed: 'snap-deep-1', polities: 8 });
  const base = a.snapshot();
  const deep = [
    [(w) => { w.polities[0].provinces[0].pop = 'много'; }, /население провинции/],
    [(w) => { w.polities[0].provinces[0].hex = 99999; }, /гекс провинции вне карты/],
    [(w) => { w.polities[0].techMask = [1, 2]; }, /маска технологий/],
    [(w) => { w.rel[1][2] = 300; }, /значение вне -100/],
    [(w) => { w.rel[1][999] = 5; }, /ссылка на несуществующую державу 999/],
    [(w) => { w.frontier[0].ownerId = 999; }, /владелец 999 не существует/],
    [(w) => { w.frontier[0].hex = 20000; }, /фронтир: гекс вне карты/],
    [(w) => { w.wars.push({ id: 1, a: 1, b: 999, scoreA: 0 }); }, /с несуществующей державой/],
    [(w) => { w.polities[0].provinces[0].kind = 'castle'; }, /неизвестный тип провинции/],
    [(w) => { delete w.polities[0].stock; }, /нет склада ресурсов/],
    [(w) => { w.polities[0].stock.food = -5; }, /запас food некорректен/],
    [(w) => { w.polities[0].provinces[0].rich = 0; }, /богатство недр провинции/],
    [(w) => { delete w.polities[0].provinces[0].buildings; }, /нет зданий провинции/],
    [(w) => { w.polities[0].provinces[0].buildings.mine = -1; }, /здание mine провинции/],
    [(w) => { w.frontier.push({ planetId: 123, hex: 1, ownerId: 0, name: 'дубль' }); w.frontier.push({ planetId: 123, hex: 2, ownerId: 0, name: 'дубль2' }); }, /дубль планеты/],
    [(w) => { const prov = w.polities[0].provinces[0]; w.ruins.push({ id: 1, name: 'Руина', planetId: prov.planetId, hex: prov.hex }); }, /руина на планете живой провинции/]
  ];
  for (const [mutate, re] of deep) {
    const w = serialize.clone(base);
    mutate(w);
    assert.throws(() => Engine.restore(w), re);
  }
  const legacy = serialize.stringify(a.world);
  assert.throws(() => Engine.restore(legacy, { strict: true }), /Снапшот повреждён: старый формат снапшота без конверта/);
  assert.throws(() => Engine.restore(base, { strict: true }), /Снапшот повреждён: старый формат/);
  // строгий режим принимает конверт и проверяет сумму
  const strictOk = Engine.restore(a.snapshotText(), { strict: true });
  assert.strictEqual(strictOk.snapshotHash(), a.snapshotHash());
  // лимит размера срабатывает до разбора JSON
  assert.throws(() => Engine.restore(' '.repeat(serialize.MAX_SNAPSHOT_CHARS + 1)), /слишком большой/);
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
