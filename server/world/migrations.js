/* ==========================================================================
   Миграции схем снапшотов мира.

   MIGRATIONS[from](world) переводит мир со схемы `from` на `from + 1`.
   При восстановлении старый снапшот доигрывает цепочку до текущей схемы
   (CONST.SCHEMA). Каждый шаг обязан быть детерминированным и не зависеть
   от внешнего состояния; golden-снапшоты старых схем лежат в
   server/tests/fixtures и проверяются тестами.
   ========================================================================== */
'use strict';

const CONST = require('./const.js');
const tech = require('./tech.js');

const MIGRATIONS = {
  // v1 → v2: журнал команд, commandSeq и архив Хроники.
  1(world) {
    if (!Array.isArray(world.journal)) world.journal = [];
    if (!Number.isFinite(world.commandSeq)) world.commandSeq = 0;
    if (!world.archive || typeof world.archive !== 'object') world.archive = { events: 0, byType: {} };
    if (!world.archive.byType || typeof world.archive.byType !== 'object') world.archive.byType = {};
    if (!Number.isFinite(world.archive.events)) world.archive.events = 0;
    return world;
  },
  // v2 → v3: маска технологий uint32 → массив 32-битных слов (84 узла).
  2(world) {
    const polities = Array.isArray(world.polities) ? world.polities : [];
    for (let i = 0; i < polities.length; i++) {
      const p = polities[i];
      if (p && !Array.isArray(p.techMask)) p.techMask = tech.fromNumber(p.techMask);
    }
    return world;
  },
  // v3 → v4: в архиве Хроники появились сохранённые важные события.
  3(world) {
    if (!world.archive || typeof world.archive !== 'object') world.archive = { events: 0, byType: {} };
    if (!world.archive.byType || typeof world.archive.byType !== 'object') world.archive.byType = {};
    if (!Array.isArray(world.archive.important)) world.archive.important = [];
    if (!Number.isFinite(world.archive.importantTotal)) world.archive.importantTotal = 0;
    return world;
  }
};

function migrateWorld(world) {
  let w = world;
  let guard = 0;
  while (w.schema < CONST.SCHEMA) {
    const from = w.schema;
    const step = MIGRATIONS[from];
    if (!step) throw new Error('Снапшот повреждён: нет миграции схемы ' + from);
    w = step(w);
    w.schema = from + 1;
    if (++guard > 100) throw new Error('Снапшот повреждён: слишком много миграций');
  }
  return w;
}

module.exports = { MIGRATIONS, migrateWorld };
