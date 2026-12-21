/* ==========================================================================
   Команды мира (задел под сеть/игрока): каждая команда проверяется, меняет
   состояние мира и записывается в world.journal (журнал команд). По журналу
   и исходному снапшоту мир воспроизводится детерминированно (реплей).

   Команды этапа 1 (административные/политические):
     tax   { polityId, rate }   — задать ставку налога (0.08..0.42)
     grant { polityId, amount } — начислить/списать казну (событие, награда)
   ========================================================================== */
'use strict';

const diplomacy = require('./diplomacy.js');
const events = require('./events.js');

const clamp = diplomacy.clamp;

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
