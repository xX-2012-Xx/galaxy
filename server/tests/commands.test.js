'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');
const { checkInvariants } = require('./invariants.js');

const CLI = path.join(__dirname, '..', 'cli.js');

function runCli(args) {
  return spawnSync(process.execPath, [CLI].concat(args), { encoding: 'utf8', timeout: 60000 });
}

test('commands: tax и grant меняют мир, пишутся в журнал, реплей детерминирован', () => {
  const a = Engine.create({ seed: 'cmd-1', polities: 8 });
  const base = a.snapshotText();
  a.advanceDays(10);
  const tax = a.applyCommand('tax', { polityId: 1, rate: 0.25 });
  assert.strictEqual(tax.ok, true);
  assert.strictEqual(tax.seq, 1);
  const grant = a.applyCommand('grant', { polityId: 2, amount: 5000 });
  assert.strictEqual(grant.ok, true);
  assert.strictEqual(grant.seq, 2);
  assert.strictEqual(a.world.journal.length, 2);
  assert.strictEqual(a.world.journal[0].type, 'tax');
  assert.strictEqual(a.world.journal[0].day, 10);
  assert.strictEqual(a.world.commandSeq, 2);
  a.advanceDays(20);
  checkInvariants(a);

  // Неуспешные команды не меняют мир и не пишутся в журнал.
  const bad1 = a.applyCommand('nope', {});
  assert.strictEqual(bad1.ok, false);
  const bad2 = a.applyCommand('tax', { polityId: 999, rate: 0.2 });
  assert.strictEqual(bad2.ok, false);
  const bad3 = a.applyCommand('grant', { polityId: 1, amount: NaN });
  assert.strictEqual(bad3.ok, false);
  assert.strictEqual(a.world.journal.length, 2);

  // Тот же сценарий с исходного снапшота даёт то же состояние (реплей).
  const b = Engine.restore(base);
  b.advanceDays(10);
  b.applyCommand('tax', { polityId: 1, rate: 0.25 });
  b.applyCommand('grant', { polityId: 2, amount: 5000 });
  b.advanceDays(20);
  assert.strictEqual(b.snapshotHash(), a.snapshotHash(), 'журнал команд воспроизводит состояние');
  assert.deepStrictEqual(b.world.journal, a.world.journal);

  // Журнал сохраняется в снапшоте и переживает restore.
  const c = Engine.restore(a.snapshotText());
  assert.deepStrictEqual(c.world.journal, a.world.journal);
  assert.strictEqual(c.world.commandSeq, 2);
});

test('commands: war, peace, colonize и полный реплей (снапшот + журнал + часы)', () => {
  const tech = require('../world/tech.js');
  const base = Engine.create({ seed: 'cmd-2', polities: 8 });
  const p = base.world.polities[0];
  p.techMask = tech.maskUpToEra(4);
  p.techMods = tech.modsFor(p.techMask);
  p.treasury = 100000;
  p.lastColonyDay = -100;
  const prepared = base.snapshotText();

  const a = Engine.restore(prepared);
  // Колония — первой командой в день 0 (пока ИИ не успел сам колонизировать).
  const provBefore = a.world.polities.find((x) => x.id === 1).provinces.length;
  assert.strictEqual(a.applyCommand('colonize', { polityId: 1 }).ok, true);
  assert.strictEqual(a.world.polities.find((x) => x.id === 1).provinces.length, provBefore + 1, 'колония основана');
  a.advanceDays(10);
  const warRes = a.applyCommand('war', { attackerId: 1, defenderId: 2, reason: 'спор о границах' });
  assert.strictEqual(warRes.ok, true);
  const war = a.world.wars.find((w) => (w.a === 1 && w.b === 2) || (w.a === 2 && w.b === 1));
  assert.ok(war, 'война объявлена');
  assert.strictEqual(a.applyCommand('war', { attackerId: 1, defenderId: 2 }).ok, false, 'повторная война отклоняется');
  assert.strictEqual(a.world.journal.length, 2, 'неуспешная команда не пишется в журнал');
  a.advanceDays(10);
  assert.strictEqual(a.applyCommand('peace', { warId: war.id }).ok, true);
  assert.ok(!a.world.wars.some((w) => w.id === war.id), 'война завершена');
  assert.strictEqual(a.applyCommand('peace', { warId: war.id }).ok, false, 'повторный мир отклоняется');
  a.advanceDays(5);
  assert.strictEqual(a.applyCommand('tax', { polityId: 1, rate: 0.3 }).ok, true);
  assert.strictEqual(a.applyCommand('grant', { polityId: 1, amount: 1234 }).ok, true);
  a.advanceDays(20);
  assert.strictEqual(a.world.journal.length, 5);
  checkInvariants(a);

  // Реплей из исходного снапшота и журнала до того же времени — тот же мир.
  const replayed = Engine.replay(prepared, a.world.journal, a.world.t);
  checkInvariants(replayed);
  assert.strictEqual(replayed.snapshotHash(), a.snapshotHash(), 'реплей (snapshot + journal + часы) совпадает');
  assert.deepStrictEqual(replayed.world.journal, a.world.journal);
  assert.throws(() => Engine.replay(prepared, a.world.journal.slice().reverse().map((c, i) => Object.assign({}, c, { seq: i + 1 })), 0), /Реплей/);
});

test('commands: CLI journal показывает записанные команды (JSON)', () => {
  const file = path.join(os.tmpdir(), 'galaxy-journal-test-' + process.pid + '.json');
  try {
    const e = Engine.create({ seed: 'cmd-cli', polities: 8 });
    e.applyCommand('grant', { polityId: 1, amount: 777 });
    fs.writeFileSync(file, e.snapshotText(), 'utf8');
    const r = runCli(['journal', '--file=' + file, '--json']);
    assert.strictEqual(r.status, 0, r.stderr);
    const list = JSON.parse(r.stdout);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].type, 'grant');
    assert.strictEqual(list[0].amount, 777);
    const r2 = runCli(['journal', '--file=' + file]);
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.ok(r2.stdout.includes('Журнал команд: показано 1 из 1'));
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

test('commands: CLI replay воспроизводит мир из снапшота и журнала', () => {
  const baseFile = path.join(os.tmpdir(), 'galaxy-replay-base-' + process.pid + '.json');
  const journalFile = path.join(os.tmpdir(), 'galaxy-replay-journal-' + process.pid + '.json');
  try {
    const e = Engine.create({ seed: 'cmd-replay-cli', polities: 8 });
    fs.writeFileSync(baseFile, e.snapshotText(), 'utf8');
    e.advanceDays(10);
    e.applyCommand('tax', { polityId: 1, rate: 0.22 });
    e.advanceDays(15);
    e.applyCommand('grant', { polityId: 1, amount: 999 });
    e.advanceDays(5);
    fs.writeFileSync(journalFile, JSON.stringify(e.world.journal), 'utf8');
    const r = runCli(['replay', '--file=' + baseFile, '--journal=' + journalFile, '--to=' + e.world.t, '--json']);
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.hash, e.snapshotHash(), 'CLI replay даёт тот же снапшот');
    assert.strictEqual(out.commands, 2);
    const txt = runCli(['replay', '--file=' + baseFile, '--journal=' + journalFile]);
    assert.strictEqual(txt.status, 0, txt.stderr);
    assert.ok(txt.stdout.includes('Реплей: команд 2'));
  } finally {
    if (fs.existsSync(baseFile)) fs.unlinkSync(baseFile);
    if (fs.existsSync(journalFile)) fs.unlinkSync(journalFile);
  }
});
