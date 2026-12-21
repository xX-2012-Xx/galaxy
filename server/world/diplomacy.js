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

// --- Кэш войн на тик (не сериализуется: хранится как невидимое свойство мира) ---
// Перестраивается при смене массива world.wars (например, w.wars = filter(...))
// и сбрасывается явно при изменении массива на месте.
function buildWarIndex(world) {
  const byA = new Map();
  const ids = new Set();
  const wars = world.wars || [];
  function addPair(a, b) {
    let row = byA.get(a);
    if (!row) { row = new Set(); byA.set(a, row); }
    row.add(b);
  }
  for (let i = 0; i < wars.length; i++) {
    const w = wars[i];
    addPair(w.a, w.b);
    addPair(w.b, w.a);
    ids.add(w.a);
    ids.add(w.b);
  }
  const idx = { byA, ids, ref: wars };
  try {
    Object.defineProperty(world, '_warIndex', { value: idx, configurable: true, writable: true, enumerable: false });
  } catch (err) {
    world._warIndex = idx;
  }
  return idx;
}

function warIndex(world) {
  const idx = world._warIndex;
  if (idx && idx.ref === world.wars) return idx;
  return buildWarIndex(world);
}

function invalidateWarIndex(world) {
  if (world && world._warIndex) {
    try { delete world._warIndex; } catch (err) { world._warIndex = null; }
  }
  return world;
}

function hasWar(world, a, b) {
  const row = warIndex(world).byA.get(a);
  return !!(row && row.has(b));
}

function isAtWar(world, id) {
  return warIndex(world).ids.has(id);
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

module.exports = {
  clamp, getRel, setRel, changeRel, hasWar, isAtWar, hasTreaty, signTreaty, pruneTreaties,
  warIndex, invalidateWarIndex
};
