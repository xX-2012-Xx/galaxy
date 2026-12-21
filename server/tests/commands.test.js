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
