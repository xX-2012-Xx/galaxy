/* ==========================================================================
   Команды мира (задел под сеть/игрока): каждая команда проверяется, меняет
   состояние мира и записывается в world.journal (журнал команд). По журналу
   и исходному снапшоту мир воспроизводится детерминированно (реплей).

   Команды этапа 1 (административные/политические):
     tax      { polityId, rate }                 — ставка налога (0.08..0.42)
     grant    { polityId, amount }               — начислить/списать казну
     war      { attackerId, defenderId, reason? } — объявить войну
     peace    { warId }                          — принудительный мир по войне
     colonize { polityId }                       — основать колонию (если можно)
     build    { polityId, provinceId, building } — построить здание провинции
              (building: farm | mine | plant | works; тратит казну и материалы)
   ========================================================================== */
'use strict';

const diplomacy = require('./diplomacy.js');
const events = require('./events.js');
const wars = require('./wars.js');
const expansion = require('./expansion.js');

const clamp = diplomacy.clamp;

const BUILDING_KEYS = ['farm', 'mine', 'plant', 'works'];
const BUILDING_COST = 1500;
const BUILDING_MAX = 6;

const HANDLERS = {
  tax(world, ctx, cmd) {
    const p = ctx.byId.get(cmd.polityId);
    if (!p) return { ok: false, why: 'держава не найдена: ' + cmd.polityId };
    const rate = Number(cmd.rate);
    if (!Number.isFinite(rate)) return { ok: false, why: 'некорректная ставка налога' };
    p.taxRate = Math.round(clamp(rate, 0.08, 0.42) * 1000) / 1000;
    return { ok: true };
  },
  grant(world, ctx, cmd) {
    const p = ctx.byId.get(cmd.polityId);
    if (!p) return { ok: false, why: 'держава не найдена: ' + cmd.polityId };
    const amount = Number(cmd.amount);
    if (!Number.isFinite(amount) || amount === 0) return { ok: false, why: 'некорректная сумма' };
    p.treasury += amount;
    if (!Number.isFinite(p.treasury)) p.treasury = 0;
    return { ok: true };
  },
  war(world, ctx, cmd) {
    const a = ctx.byId.get(cmd.attackerId);
    const b = ctx.byId.get(cmd.defenderId);
    if (!a || !b) return { ok: false, why: 'держава не найдена' };
    if (a.id === b.id) return { ok: false, why: 'нельзя объявить войну самому себе' };
    if (diplomacy.hasWarCtx(ctx, world, a.id, b.id)) return { ok: false, why: 'уже воюют' };
    const reason = typeof cmd.reason === 'string' && cmd.reason ? cmd.reason : wars.REASONS[0];
    const war = wars.declareWar(ctx, world, a, b, reason);
    return { ok: true, warId: war.id };
  },
  peace(world, ctx, cmd) {
    const res = wars.endWar(ctx, world, cmd.warId);
    if (!res.ok) return res;
    return { ok: true };
  },
  colonize(world, ctx, cmd) {
    const p = ctx.byId.get(cmd.polityId);
    if (!p) return { ok: false, why: 'держава не найдена: ' + cmd.polityId };
    return expansion.tryColonize(ctx, world, p) ? { ok: true } : { ok: false, why: 'колонизация невозможна' };
  },
  build(world, ctx, cmd) {
    const p = ctx.byId.get(cmd.polityId);
    if (!p) return { ok: false, why: 'держава не найдена: ' + cmd.polityId };
    const name = String(cmd.building || '');
    if (BUILDING_KEYS.indexOf(name) < 0) return { ok: false, why: 'неизвестное здание: ' + name };
    let prov = null;
    for (let i = 0; i < p.provinces.length; i++) {
      if (p.provinces[i].id === cmd.provinceId) { prov = p.provinces[i]; break; }
    }
    if (!prov) return { ok: false, why: 'провинция не найдена: ' + cmd.provinceId };
    if (!prov.buildings) prov.buildings = { farm: 1, mine: 0, plant: 0, works: 0 };
    const level = prov.buildings[name] || 0;
    if (level >= BUILDING_MAX) return { ok: false, why: 'здание уже максимального уровня' };
    const cost = BUILDING_COST * (level + 1);
    const matCost = Math.round(cost * 0.5);
    if (p.treasury < cost) return { ok: false, why: 'не хватает казны: нужно ' + cost };
    if (!p.stock) p.stock = { food: 0, materials: 0, energy: 0, goods: 0 };
    if (p.stock.materials < matCost) return { ok: false, why: 'не хватает материалов: нужно ' + matCost };
    p.treasury -= cost;
    p.stock.materials -= matCost;
    prov.buildings[name] = level + 1;
    world.stats.buildingsBuilt = (world.stats.buildingsBuilt || 0) + 1;
    return { ok: true, provinceId: prov.id, building: name, level: level + 1, cost };
  }
};

/**
 * Применить команду: type — имя обработчика, payload — параметры.
 * Успешная команда получает seq и пишется в world.journal; неуспешная
 * (неизвестная команда/плохие параметры) не меняет мир и не пишется.
 */
function apply(ctx, world, type, payload) {
  const handler = HANDLERS[type];
  if (!handler) return { ok: false, why: 'неизвестная команда: ' + type };
  const cmd = {};
  if (payload && typeof payload === 'object') {
    for (const k in payload) cmd[k] = payload[k];
  }
  const res = handler(world, ctx, cmd);
  if (!res.ok) return res;
  world.commandSeq = (world.commandSeq || 0) + 1;
  if (!Array.isArray(world.journal)) world.journal = [];
  const entry = { seq: world.commandSeq, t: world.t, day: events.dayOf(world), type };
  for (const k in cmd) {
    if (k === 'seq' || k === 't' || k === 'day' || k === 'type') continue;
    entry[k] = cmd[k];
  }
  world.journal.push(entry);
  return { ok: true, seq: world.commandSeq, command: entry };
}

module.exports = { apply, HANDLERS };
