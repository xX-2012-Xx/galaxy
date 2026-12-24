/* ==========================================================================
   Движок мира: часы, слоистый планировщик, макро-шаг, снапшоты.

   Скорость живого мира: 1 реальный час = 1 игровые сутки (24 игр. часа).
   Для batch-прогонов (тесты, предыстория, CLI) время двигается программно:
   engine.advanceDays(N) / advanceHours(H) — без привязки к реальным часам.
   ========================================================================== */
'use strict';

const CONST = require('../world/const.js');
const { createWorld, validateWorld } = require('../world/world.js');
const commands = require('../world/commands.js');
const { createContext } = require('../world/context.js');
const { simulateMacro } = require('../world/simulate.js');
const { describeWorld } = require('../world/describe.js');
const { Ticker } = require('./ticker.js');
const serialize = require('./serialize.js');
const perf = require('./perf.js');

class Engine {
  constructor(world, ctx, opts) {
    this.world = world;
    this.ctx = ctx;
    this.opts = opts || {};
    this.metrics = {
      macroTicks: 0,
      macroMs: 0,
      maxMacroMs: 0,
      events: 0,
      wallMs: 0
    };
    this.ticker = new Ticker(world.t);

    const macroHours = world.settings.macroIntervalDays * CONST.HOURS_PER_DAY;
    this.ticker.addTask('macro', macroHours, (dtHours, tDue) => {
      this.world.t = tDue;
      this.runMacro(dtHours);
    });

    // Точки расширения для будущих этапов: мезо-слой (активные провинции/флоты)
    // и микро-слой (бои/стройка у игроков). Пока не включены — нулевая цена.
    this.layers = { meso: null, micro: null };
  }

  /** Создать новый мир из сида (галактика генерируется один раз). */
  static create(opts) {
    const o = opts || {};
    const seed = String(o.seed == null ? 'proto-1' : o.seed);
    const geo = require('../world/geo.js').createGeo(seed);
    const world = createWorld(o, geo);
    const ctx = createContext(world, geo);
    return new Engine(world, ctx, o);
  }

  /**
   * Восстановить движок из снапшота (JSON-строка/конверт или объект мира).
   * opts.strict === true — принимать только конверт с контрольной суммой.
   */
  static restore(snapshot, opts) {
    const o = opts || {};
    let world;
    try {
      if (typeof snapshot === 'string') {
        if (snapshot.length > serialize.MAX_SNAPSHOT_CHARS) {
          throw new Error('конверт снапшота слишком большой (' + snapshot.length + ' символов)');
        }
        world = serialize.unpack(snapshot, { requireEnvelope: !!o.strict });
      } else {
        if (o.strict) throw new Error('старый формат снапшота без конверта (передан объект)');
        world = serialize.clone(snapshot);
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (/контрольная сумма|конверт|старый формат/.test(msg)) throw new Error('Снапшот повреждён: ' + msg);
      throw new Error('Снапшот повреждён: некорректный JSON (' + msg + ')');
    }
    validateWorld(world);
    const ctx = createContext(world);
    return new Engine(world, ctx, o);
  }

  runMacro(dtHours) {
    const t0 = perf.nowMs();
    const before = this.world.stats.eventsTotal;
    this.world.tickSeq += 1;
    simulateMacro(this.ctx, this.world, dtHours / CONST.HOURS_PER_DAY);
    const ms = perf.nowMs() - t0;
    this.metrics.macroTicks++;
    this.metrics.macroMs += ms;
    if (ms > this.metrics.maxMacroMs) this.metrics.maxMacroMs = ms;
    this.metrics.events += this.world.stats.eventsTotal - before;
  }

  /** Продвинуть игровое время на hours часов (макро-тики срабатывают по расписанию). */
  advanceHours(hours) {
    if (!(hours > 0)) return this;
    const t0 = perf.nowMs();
    const target = this.world.t + hours;
    this.ticker.advanceTo(target);
    this.world.t = target;
    this.metrics.wallMs += perf.nowMs() - t0;
    return this;
  }

  advanceDays(days) {
    return this.advanceHours(days * CONST.HOURS_PER_DAY);
  }

  /**
   * Применить команду мира (см. world/commands.js) и записать её в журнал.
   * Возвращает { ok, seq, command } либо { ok: false, why }.
   */
  applyCommand(type, payload) {
    return commands.apply(this.ctx, this.world, type, payload);
  }

  /**
   * Реплей мира из (исходный снапшот, журнал команд, конечное время в часах).
   * Команды применяются в порядке seq в те же моменты времени, что и в оригинале;
   * между ними время двигается через advanceHours (макро-тики — по расписанию).
   */
  static replay(baseSnapshot, journal, targetHours, opts) {
    const engine = Engine.restore(baseSnapshot, opts);
    const list = (journal || []).slice().sort((a, b) => (a.seq || 0) - (b.seq || 0));
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const t = Number.isFinite(c.t) ? c.t : engine.world.t;
      if (t < engine.world.t) {
        throw new Error('Реплей: команда #' + c.seq + ' идёт раньше текущего времени');
      }
      if (t > engine.world.t) engine.advanceHours(t - engine.world.t);
      const payload = {};
      for (const k in c) {
        if (k === 'seq' || k === 't' || k === 'day' || k === 'type') continue;
        payload[k] = c[k];
      }
      const res = engine.applyCommand(c.type, payload);
      if (!res.ok) {
        throw new Error('Реплей: команда #' + c.seq + ' (' + c.type + ') не применилась: ' + res.why);
      }
    }
    if (Number.isFinite(targetHours) && targetHours > engine.world.t) {
      engine.advanceHours(targetHours - engine.world.t);
    }
    return engine;
  }

  /** Снимок мира (глубокая копия чистого состояния, без runtime-кэшей). */
  snapshot() {
    return serialize.clone(this.world);
  }

  /** Снимок мира (конверт с sha1 и каноническим телом). */
  snapshotText() {
    return serialize.pack(this.world);
  }

  snapshotHash() {
    return serialize.sha1(this.snapshotText());
  }

  describe() {
    return describeWorld(this.world, this.ctx);
  }
}

module.exports = { Engine };
