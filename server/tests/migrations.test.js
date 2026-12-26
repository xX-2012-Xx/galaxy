'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');
const serialize = require('../engine/serialize.js');
const migrations = require('../world/migrations.js');
const CONST = require('../world/const.js');
const tech = require('../world/tech.js');
const { checkInvariants } = require('./invariants.js');

const FIXTURE = path.join(__dirname, 'fixtures', 'world-v1.json');

test('migrations: цепочка v1→v2→v3, идемпотентность и golden-снапшот', () => {
  const raw = fs.readFileSync(FIXTURE, 'utf8');
  const v1 = serialize.parse(raw);
  assert.strictEqual(v1.schema, 1);
  assert.strictEqual(typeof v1.polities[0].techMask, 'number', 'в v1 маска — число');
  assert.strictEqual(v1.journal, undefined);

  const m = migrations.migrateWorld(serialize.clone(v1));
  assert.strictEqual(m.schema, CONST.SCHEMA, 'дошли до текущей схемы');
  assert.ok(Array.isArray(m.journal) && m.journal.length === 0);
  assert.strictEqual(m.commandSeq, 0);
  assert.ok(m.archive && m.archive.events === 0 && typeof m.archive.byType === 'object');
  assert.ok(Array.isArray(m.archive.important) && m.archive.important.length === 0);
  assert.strictEqual(m.archive.importantTotal, 0);
  assert.ok(Array.isArray(m.polities[0].techMask) && m.polities[0].techMask.length === tech.WORDS);
  // исходная числовая маска сохранена в первом слове
  const oldMask = v1.polities[0].techMask >>> 0;
  assert.strictEqual(m.polities[0].techMask[0], oldMask);

  // повторная миграция уже v3 ничего не меняет
  const again = migrations.migrateWorld(serialize.clone(m));
  assert.strictEqual(serialize.sha1(serialize.stringify(again)), serialize.sha1(serialize.stringify(m)));
  // миграция детерминирована
  const m2 = migrations.migrateWorld(serialize.clone(v1));
  assert.strictEqual(serialize.sha1(serialize.stringify(m2)), serialize.sha1(serialize.stringify(m)));

  // v2 (журнал/архив уже есть, маска ещё число) → v3
  const v2 = serialize.clone(v1);
  v2.schema = 2;
  v2.journal = [];
  v2.commandSeq = 0;
  v2.archive = { events: 0, byType: {} };
  const m3 = migrations.migrateWorld(v2);
  assert.strictEqual(m3.schema, CONST.SCHEMA);
  assert.ok(Array.isArray(m3.polities[0].techMask));

  // v3 (архив без сохранённых важных событий) → v4
  const v3 = serialize.clone(m);
  v3.schema = 3;
  v3.archive = { events: 5, byType: { war_declared: 5 } };
  const m4 = migrations.migrateWorld(v3);
  assert.strictEqual(m4.schema, CONST.SCHEMA);
  assert.ok(Array.isArray(m4.archive.important) && m4.archive.important.length === 0);
  assert.strictEqual(m4.archive.importantTotal, 0);
  assert.strictEqual(m4.archive.events, 5);

  // v4 (без богатства недр, зданий и складов) → v5: поля появились у провинций и держав
  const v4 = serialize.clone(m);
  v4.schema = 4;
  for (const p of v4.polities) {
    delete p.stock;
    delete p.summary.resources;
    delete p.summary.resourceShortage;
    for (const prov of p.provinces) { delete prov.rich; delete prov.buildings; }
  }
  // В старом мире может быть и колония — ей миграция ставит фермы и электростанцию, без шахт и мастерских.
  v4.polities[0].provinces.push({
    id: 900001, name: 'Старая колония', planetId: 99999999, starIdx: 0, hex: 100,
    kind: 'colony', pop: 5000, cap: 100000, foodBase: 1, foundedDay: 10
  });
  const m5 = migrations.migrateWorld(v4);
  assert.strictEqual(m5.schema, CONST.SCHEMA);
  const first = m5.polities[0];
  const cap = first.provinces.find((x) => x.kind === 'capital');
  assert.strictEqual(cap.rich, 1, 'богатство недр по умолчанию');
  assert.deepStrictEqual(cap.buildings, { farm: 1, mine: 1, plant: 1, works: 1 }, 'здания столицы');
  const colony = first.provinces.find((x) => x.kind === 'colony');
  assert.ok(colony, 'колония на месте');
  assert.deepStrictEqual(colony.buildings, { farm: 1, mine: 0, plant: 1, works: 0 }, 'здания колонии');
  assert.strictEqual(colony.rich, 1, 'недра колонии по умолчанию');
  let popSum = 0;
  for (const prov of first.provinces) popSum += prov.pop;
  assert.strictEqual(first.stock.food, Math.round(popSum * 0.03), 'стартовый запас еды');
  assert.ok(first.stock.materials > 0 && first.stock.energy > 0 && first.stock.goods > 0);
  assert.deepStrictEqual(first.summary.resources, { food: 0, materials: 0, energy: 0, goods: 0 }, 'сводка получила потоки ресурсов');
  assert.deepStrictEqual(first.summary.resourceShortage, { food: 0, materials: 0, energy: 0, goods: 0 }, 'сводка получила дефициты');
  // уже заполненные поля миграция не трогает
  first.provinces[0].rich = 2.5;
  const m5again = migrations.migrateWorld(serialize.clone(m5));
  assert.strictEqual(serialize.sha1(serialize.stringify(m5again)), serialize.sha1(serialize.stringify(m5)));

  // golden через движок: мигрирует, живёт и восстанавливается
  const e1 = Engine.restore(raw);
  const e2 = Engine.restore(raw);
  assert.strictEqual(e1.world.schema, CONST.SCHEMA);
  assert.strictEqual(e1.snapshotHash(), e2.snapshotHash(), 'миграция детерминирована в движке');
  checkInvariants(e1);
  e1.advanceDays(50);
  checkInvariants(e1);
  const back = Engine.restore(e1.snapshotText());
  checkInvariants(back);
  assert.strictEqual(back.snapshotHash(), e1.snapshotHash());
});

test('migrations: нет миграции для неизвестной старой схемы — понятная ошибка', () => {
  const raw = serialize.parse(fs.readFileSync(FIXTURE, 'utf8'));
  raw.schema = 0;
  assert.throws(() => Engine.restore(raw), /неизвестная схема/);
});
