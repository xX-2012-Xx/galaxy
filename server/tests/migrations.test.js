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
