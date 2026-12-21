/* ==========================================================================
   Детерминированный ГПСЧ живого мира.

   Ключевая идея: нет общего изменяемого состояния генератора.
   Каждый поток случайности выводится из (seed мира, имя потока, id, тик).
   Это даёт:
   - независимость от порядка обхода и от оптимизаций (кэши/перестановки
     циклов не меняют случайные числа);
   - снапшот не обязан хранить состояние ГПСЧ;
   - дешёвое создание локального потока там, где он нужен.
   ========================================================================== */
'use strict';

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function hashString(str) {
  let h = FNV_OFFSET;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, FNV_PRIME) >>> 0;
  }
  return h >>> 0;
}

function hashPart(p) {
  if (typeof p === 'number') {
    if (Number.isInteger(p)) return (p | 0) >>> 0;
    const lo = Math.floor(p) | 0;
    const hi = Math.floor((p - Math.floor(p)) * 0x7fffffff) | 0;
    return (Math.imul(lo ^ 0x9e3779b9, 0x85ebca6b) ^ hi) >>> 0;
  }
  if (typeof p === 'boolean') return p ? 0x27d4eb2f : 0x165667b1;
  return hashString(String(p));
}

function mix(h, x) {
  h ^= x >>> 0;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function hashParts(parts) {
  let h = 0x9e3779b9;
  for (let i = 0; i < parts.length; i++) h = mix(h, hashPart(parts[i]));
  return h >>> 0;
}

class Rng {
  constructor(seed) {
    this.s = (seed >>> 0) || 0x9e3779b9;
  }

  next() {
    let t = (this.s = (this.s + 0x6D2B79F5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(n) {
    return Math.floor(this.next() * n);
  }

  range(a, b) {
    return a + Math.floor(this.next() * (b - a + 1));
  }

  chance(p) {
    return this.next() < p;
  }

  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }

  /** Взвешенный выбор: items — массив, weightFn(item, i) -> неотрицательное число. */
  weighted(items, weightFn) {
    let total = 0;
    const ws = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const w = weightFn(items[i], i);
      ws[i] = w > 0 ? w : 0;
      total += ws[i];
    }
    if (total <= 0) return null;
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= ws[i];
      if (r < 0) return items[i];
    }
    return items[items.length - 1];
  }

  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }

  /** Приблизительно нормальное N(0, 1): сумма трёх равномерных (дёшево). */
  gauss() {
    return (this.next() + this.next() + this.next() - 1.5) * 2;
  }

  /** Дочерний поток (uint32). */
  child() {
    return new Rng((this.next() * 4294967296) >>> 0);
  }
}

/** rngFor('seed', 'ai', polityId, tickSeq) -> новый независимый поток. */
function rngFor() {
  return new Rng(hashParts(arguments));
}

module.exports = { Rng, rngFor, hashString, hashParts, hashPart, mix };
