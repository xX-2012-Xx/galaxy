/* ==========================================================================
   Замеры производительности и форматирование (только runtime, не состояние).
   ========================================================================== */
'use strict';

function nowMs() {
  return Number(process.hrtime.bigint()) / 1e6;
}

class Stopwatch {
  constructor() {
    this.t0 = nowMs();
  }
  reset() {
    this.t0 = nowMs();
    return this;
  }
  ms() {
    return nowMs() - this.t0;
  }
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

function fmtMs(v) {
  if (v >= 1000) return round1(v / 1000) + ' с';
  if (v >= 10) return round1(v) + ' мс';
  return round2(v) + ' мс';
}

function fmtInt(v) {
  const n = Math.round(v);
  const s = String(Math.abs(n));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ' ';
    out += s[i];
  }
  return (n < 0 ? '−' : '') + out;
}

function fmtPct(v, digits) {
  return (v * 100).toFixed(digits == null ? 1 : digits) + '%';
}

module.exports = { nowMs, Stopwatch, fmtMs, fmtInt, fmtPct, round1, round2 };
