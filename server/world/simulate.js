/* ==========================================================================
   Макро-шаг мира: порядок подсистем на одном тике.

   Важно: порядок фиксирован и не зависит от оптимизаций — это часть
   детерминизма. Случайность берётся из производных потоков по tickSeq.
   ========================================================================== */
'use strict';

const economy = require('./economy.js');
const research = require('./research.js');
const politics = require('./politics.js');
const ai = require('./ai.js');
const wars = require('./wars.js');
const diplomacy = require('./diplomacy.js');
const events = require('./events.js');
const CONST = require('./const.js');

function simulateMacro(ctx, world, dtDays) {
  const dtYears = dtDays / CONST.DAYS_PER_YEAR;
  // 0. Чистка истёкших договоров и свежий кэш войн на тик.
  diplomacy.pruneTreaties(world, events.dayOf(world));
  diplomacy.invalidateWarState(ctx);

  // 1. Агрегаты, рост населения, казна, бюджетные показатели.
  economy.tick(ctx, world, dtDays, dtYears);
  // 2. Наука: очки, открытия, диффузия.
  research.tick(ctx, world, dtDays, dtYears);
  // 3. Политика: стабильность, легитимность, правители/выборы, голод.
  politics.tick(ctx, world, dtDays, dtYears);
  // 4. Решения ИИ: налоги, армия, дипломатия, войны, колонизация.
  ai.tick(ctx, world, dtDays, dtYears);
  // 5. Войны: кампании, потери, мирные договоры.
  wars.tick(ctx, world, dtDays, dtYears);
  // 6. Кризисы: отделения и распад (используют уже обновлённые шкалы).
  politics.crisis(ctx, world, dtDays, dtYears);

  world.stats.macroTicks = (world.stats.macroTicks || 0) + 1;
}

module.exports = { simulateMacro };
