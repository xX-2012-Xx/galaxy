/* ==========================================================================
   Отношения, договоры и общие дипломатические помощники.

   Отношения хранятся в world.rel как разреженные вложенные объекты:
   world.rel[a][b] = число от -100 до +100 (симметрично).
   Идентификаторы держав — числа; ключи объектов в JSON становятся строками,
   доступ по числу работает за счёт приведения.
   ========================================================================== */
'use strict';

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function getRel(world, a, b) {
  const row = world.rel[a];
  if (!row) return 0;
  const v = row[b];
  return v === undefined ? 0 : v;
}

function setRel(world, a, b, value) {
  const v = Math.round(clamp(value, -100, 100));
  if (!world.rel[a]) world.rel[a] = {};
  if (!world.rel[b]) world.rel[b] = {};
  world.rel[a][b] = v;
  world.rel[b][a] = v;
  return v;
}

function changeRel(world, a, b, delta) {
  return setRel(world, a, b, getRel(world, a, b) + delta);
}

function hasWar(world, a, b) {
  for (let i = 0; i < world.wars.length; i++) {
    const w = world.wars[i];
    if ((w.a === a && w.b === b) || (w.a === b && w.b === a)) return true;
  }
  return false;
}

function isAtWar(world, id) {
  for (let i = 0; i < world.wars.length; i++) {
    const w = world.wars[i];
    if (w.a === id || w.b === id) return true;
  }
  return false;
}

/** Есть ли действующий договор типа type между a и b на день day. */
function hasTreaty(world, a, b, type, day) {
  for (let i = 0; i < world.treaties.length; i++) {
    const tr = world.treaties[i];
    if (tr.type !== type) continue;
    if (!((tr.a === a && tr.b === b) || (tr.a === b && tr.b === a))) continue;
    if (tr.untilDay == null || tr.untilDay > day) return true;
  }
  return false;
}

/** Подписать договор; years — срок в игровых годах (null — бессрочный). */
function signTreaty(world, a, b, type, day, years) {
  const tr = {
    id: world.nextTreatyId++,
    a,
    b,
    type,
    sinceDay: day,
    untilDay: years == null ? null : day + Math.round(years * 365)
  };
  world.treaties.push(tr);
  return tr;
}

/** Убирает истёкшие договоры (бессрочные не трогает). Возвращает число удалённых. */
function pruneTreaties(world, day) {
  const list = world.treaties;
  let removed = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const tr = list[i];
    if (tr.untilDay != null && tr.untilDay <= day) {
      list.splice(i, 1);
      removed++;
    }
  }
  return removed;
}

module.exports = { clamp, getRel, setRel, changeRel, hasWar, isAtWar, hasTreaty, signTreaty, pruneTreaties };
