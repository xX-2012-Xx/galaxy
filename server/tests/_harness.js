/* ==========================================================================
   Крошечный тестовый раннер (без внешних зависимостей).
   ========================================================================== */
'use strict';

const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function run() {
  let failed = 0;
  const t0 = Date.now();
  for (let i = 0; i < tests.length; i++) {
    const t = tests[i];
    try {
      t.fn();
      console.log('  ✓ ' + t.name);
    } catch (err) {
      failed++;
      console.error('  ✗ ' + t.name);
      console.error('    ' + (err && err.stack ? err.stack : String(err)).split('\n').join('\n    '));
    }
  }
  const ms = Date.now() - t0;
  console.log('\n' + (tests.length - failed) + '/' + tests.length + ' тестов прошло за ' + ms + ' мс');
  if (failed > 0) process.exit(1);
}

module.exports = { test, run };
