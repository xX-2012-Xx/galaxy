/* ==========================================================================
   Слоистый планировщик игрового времени.

   Задачи регистрируются с интервалом в игровых часах. Время двигается
   скачками до ближайшего срока, задачи выполняются в хронологическом
   порядке; одинаковые сроки — в порядке регистрации (детерминизм).
   Пропуски догоняются (catch-up), пока не достигнута целевая точка.

   На этапе 1 реально работает макро-слой (экономика/ИИ/войны); мезо- и
   микро-слои зарегистрированы как точки расширения (активные зоны, бои).
   ========================================================================== */
'use strict';

class Ticker {
  constructor(startHours) {
    this.t = startHours || 0;
    this.tasks = [];
  }

  /**
   * @param {string} name
   * @param {number} intervalHours интервал в игровых часах
   * @param {(dtHours:number, tDue:number, name:string)=>void} fn
   * @param {number} [phaseHours] смещение фазы
   */
  addTask(name, intervalHours, fn, phaseHours) {
    if (!(intervalHours > 0)) throw new Error('Ticker: intervalHours must be > 0');
    const phase = phaseHours || 0;
    const due = Math.ceil((this.t - phase + 1e-9) / intervalHours) * intervalHours + phase;
    const firstDue = due <= this.t + 1e-9 ? due + intervalHours : due;
    this.tasks.push({ name, intervalHours, nextDue: firstDue, lastDue: firstDue - intervalHours, fn, order: this.tasks.length });
    return this;
  }

  /** Продвинуть время до абсолютной отметки targetHours (игровые часы). */
  advanceTo(targetHours) {
    if (!(targetHours > this.t)) return;
    let guard = 0;
    for (;;) {
      let best = null;
      for (let i = 0; i < this.tasks.length; i++) {
        const tk = this.tasks[i];
        if (tk.nextDue > targetHours + 1e-9) continue;
        if (!best || tk.nextDue < best.nextDue - 1e-9 ||
            (Math.abs(tk.nextDue - best.nextDue) <= 1e-9 && tk.order < best.order)) {
          best = tk;
        }
      }
      if (!best) break;
      if (++guard > 10000000) throw new Error('Ticker: guard overflow');
      const tDue = best.nextDue;
      // Дельта считается от предыдущего срока задачи, а не от последней
      // остановки advanceTo: разбиение прогона на куски не должно менять шаг.
      const dtHours = tDue - best.lastDue;
      this.t = tDue;
      best.lastDue = tDue;
      best.nextDue = tDue + best.intervalHours;
      best.fn(dtHours, tDue, best.name);
    }
    this.t = targetHours;
  }
}

module.exports = { Ticker };
