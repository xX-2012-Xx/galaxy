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

// --- Кэш войн на тик (живёт в runtime-контексте ctx, не сериализуется) ---
// Контекст пересоздаётся при restore, а simulateMacro сбрасывает кэш в начале
// каждого тика и мутирующие операции (война/мир/распад) сбрасывают его явно.
// Так нет скрытого состояния на world, которое можно забыть инвалидировать.
function buildWarState(world) {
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
  return { byA, ids };
}

function warState(ctx, world) {
  if (!ctx) return buildWarState(world);
  if (!ctx.warState) ctx.warState = buildWarState(world);
  return ctx.warState;
}

function invalidateWarState(ctx) {
  if (ctx) ctx.warState = null;
}

/** Линейный поиск по world.wars (без контекста; используется редко/в тестах). */
function hasWar(world, a, b) {
  const wars = world.wars || [];
  for (let i = 0; i < wars.length; i++) {
    const w = wars[i];
    if ((w.a === a && w.b === b) || (w.a === b && w.b === a)) return true;
  }
  return false;
}

function isAtWar(world, id) {
  const wars = world.wars || [];
  for (let i = 0; i < wars.length; i++) {
    if (wars[i].a === id || wars[i].b === id) return true;
  }
  return false;
}

/** Быстрые версии через кэш тика (ctx). */
function hasWarCtx(ctx, world, a, b) {
  const row = warState(ctx, world).byA.get(a);
  return !!(row && row.has(b));
}

function isAtWarCtx(ctx, world, id) {
  return warState(ctx, world).ids.has(id);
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

/** Кэшированная на текущий день/набор договоров проверка hasTreaty (ctx — runtime). */
function hasTreatyCtx(ctx, world, a, b, type, day) {
  if (!ctx) return hasTreaty(world, a, b, type, day);
  const stamp = day + '|' + world.treaties.length + '|' + (world.nextTreatyId || 0);
  if (!ctx.treatyState || ctx.treatyState.stamp !== stamp) ctx.treatyState = { stamp, map: new Map() };
  const key = (a < b ? a + ':' + b : b + ':' + a) + '|' + type;
  const map = ctx.treatyState.map;
  if (map.has(key)) return map.get(key);
  const res = hasTreaty(world, a, b, type, day);
  map.set(key, res);
  return res;
}

/** Число действующих договоров типа type у державы (кэш в ctx на день/набор договоров). */
function treatyPartners(ctx, world, type, id, day) {
  if (ctx) {
    const stamp = type + '|' + day + '|' + world.treaties.length + '|' + (world.nextTreatyId || 0);
    if (!ctx.partnerState || ctx.partnerState.stamp !== stamp) {
      const byId = new Map();
      const seen = new Set();
      const list = world.treaties;
      for (let i = 0; i < list.length; i++) {
        const tr = list[i];
        if (tr.type !== type) continue;
        if (tr.untilDay != null && tr.untilDay <= day) continue;
        const pk = tr.a < tr.b ? tr.a * 100000 + tr.b : tr.b * 100000 + tr.a;
        if (seen.has(pk)) continue;
        seen.add(pk);
        byId.set(tr.a, (byId.get(tr.a) || 0) + 1);
        byId.set(tr.b, (byId.get(tr.b) || 0) + 1);
      }
      ctx.partnerState = { stamp, byId };
    }
    return ctx.partnerState.byId.get(id) || 0;
  }
  let n = 0;
  const seen = new Set();
  const list = world.treaties;
  for (let i = 0; i < list.length; i++) {
    const tr = list[i];
    if (tr.type !== type) continue;
    if (tr.untilDay != null && tr.untilDay <= day) continue;
    if (tr.a !== id && tr.b !== id) continue;
    const pk = tr.a < tr.b ? tr.a * 100000 + tr.b : tr.b * 100000 + tr.a;
    if (seen.has(pk)) continue;
    seen.add(pk);
    n++;
  }
  return n;
}

/** Число действующих торговых договоров державы (для бонуса к доходу). */
function tradePartners(ctx, world, id, day) {
  return treatyPartners(ctx, world, 'trade', id, day);
}

/** Число союзников державы (для бонуса к стабильности). */
function alliancePartners(ctx, world, id, day) {
  return treatyPartners(ctx, world, 'alliance', id, day);
}

/** Сколько даней держава платит (out) и получает (in) на день day. */
function tributeBalance(ctx, world, id, day) {
  if (ctx) {
    const stamp = day + '|' + world.treaties.length + '|' + (world.nextTreatyId || 0);
    if (!ctx.tributeState || ctx.tributeState.stamp !== stamp) {
      const out = new Map();
      const inc = new Map();
      const list = world.treaties;
      for (let i = 0; i < list.length; i++) {
        const tr = list[i];
        if (tr.type !== 'tribute') continue;
        if (tr.untilDay != null && tr.untilDay <= day) continue;
        out.set(tr.a, (out.get(tr.a) || 0) + 1);
        inc.set(tr.b, (inc.get(tr.b) || 0) + 1);
      }
      ctx.tributeState = { stamp, out, inc };
    }
    return { out: ctx.tributeState.out.get(id) || 0, in: ctx.tributeState.inc.get(id) || 0 };
  }
  let out = 0;
  let inc = 0;
  const list = world.treaties;
  for (let i = 0; i < list.length; i++) {
    const tr = list[i];
    if (tr.type !== 'tribute') continue;
    if (tr.untilDay != null && tr.untilDay <= day) continue;
    if (tr.a === id) out++;
    if (tr.b === id) inc++;
  }
  return { out, in: inc };
}

module.exports = {
  clamp, getRel, setRel, changeRel, hasWar, isAtWar, hasWarCtx, isAtWarCtx,
  invalidateWarState, hasTreaty, hasTreatyCtx, treatyPartners, tradePartners, alliancePartners,
  tributeBalance, signTreaty, pruneTreaties
};
