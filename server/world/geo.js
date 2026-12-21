/* ==========================================================================
   География живого мира: обёртка над gen.js с ленивой материализацией.

   Оптимизация: мы не материализуем 32 000 звёзд и 235 000 планет.
   - Обратная таблица «звезда → гекс» (Uint16Array, 64 КБ) строится один раз
     по starStart/hexStars за O(звёзд), доступ O(1).
   - Регион для прототипа/предыстории сканируется только в выбранном окне
     гексов; наружу отдаются компактные «паспорта» пригодных миров без
     тяжёлых объектов планет (луны, залежи и т.д. остаются ленивыми).
   ========================================================================== */
'use strict';

const GEN = require('../../js/gen.js');

const DEFAULT_REGION = { col: 45, row: 45, cols: 30, rows: 30 };
const TERRA_KEYS = { continental: true, ocean: true, desert: true };

function isHabitableWorld(p) {
  return !!p && !p.isDwarf && p.habitable && !!TERRA_KEYS[p.typeKey];
}

function buildGeo(seed) {
  const galaxy = GEN.generate(seed);

  let starHexArr = null;
  function ensureStarHex() {
    if (starHexArr) return starHexArr;
    const arr = new Uint16Array(galaxy.totalStars);
    for (let h = 0; h < galaxy.nHex; h++) {
      const start = galaxy.starStart[h];
      const cnt = galaxy.hexStars[h];
      for (let k = 0; k < cnt; k++) arr[start + k] = h;
    }
    starHexArr = arr;
    return arr;
  }

  function starHex(starIdx) {
    return ensureStarHex()[starIdx];
  }

  function starOfPlanetId(planetId) {
    return Math.floor(planetId / 20);
  }

  function hexOfPlanetId(planetId) {
    const starIdx = Math.floor(planetId / 20);
    const h = ensureStarHex()[starIdx];
    return h === undefined ? 0 : h;
  }

  // Кубические координаты гексов, умноженные на 2 (строятся лениво один раз).
  // Быстрый hexDist без создания объектов и без деления на каждом вызове.
  let cubeXArr = null;
  let cubeZArr = null;
  function ensureCube() {
    if (cubeXArr) return;
    const cols = galaxy.cols;
    const rows = galaxy.rows;
    const n = cols * rows;
    const cx = new Int16Array(n);
    const cz = new Int16Array(n);
    for (let r = 0; r < rows; r++) {
      const base = r * cols;
      const odd = r & 1;
      for (let c = 0; c < cols; c++) {
        cx[base + c] = 2 * c - r + odd;
        cz[base + c] = 2 * r;
      }
    }
    cubeXArr = cx;
    cubeZArr = cz;
  }

  function hexDist(h1, h2) {
    if (h1 === h2) return 0;
    ensureCube();
    const dx = cubeXArr[h1] - cubeXArr[h2];
    const dz = cubeZArr[h1] - cubeZArr[h2];
    const dy = -dx - dz;
    const ax = dx < 0 ? -dx : dx;
    const ay = dy < 0 ? -dy : dy;
    const az = dz < 0 ? -dz : dz;
    const m = ax > ay ? ax : ay;
    return (m > az ? m : az) / 2;
  }

  /**
   * Сканирует регион (прямоугольник гексов) и возвращает компактные паспорта
   * пригодных для жизни миров. Порядок обхода фиксирован → детерминизм.
   */
  function habitableRegion(region, cap) {
    const r = region || DEFAULT_REGION;
    const max = cap || 2000;
    const out = [];
    const cols = galaxy.cols;
    const rowEnd = Math.min(galaxy.rows, r.row + r.rows);
    const colEnd = Math.min(cols, r.col + r.cols);
    const meteor = galaxy.meteorDensity;
    for (let row = Math.max(0, r.row); row < rowEnd; row++) {
      for (let col = Math.max(0, r.col); col < colEnd; col++) {
        const h = row * cols + col;
        const start = galaxy.starStart[h];
        const cnt = galaxy.hexStars[h];
        for (let k = 0; k < cnt; k++) {
          const star = galaxy.getStar(start + k);
          const planets = star.planets;
          for (let pi = 0; pi < planets.length; pi++) {
            const p = planets[pi];
            if (!isHabitableWorld(p)) continue;
            out.push({
              planetId: p.id,
              starIdx: star.index,
              hex: h,
              name: p.name,
              typeKey: p.typeKey,
              temperature: p.temperature,
              hab: p.hab,
              richness: p.richnessFactor,
              meteor: meteor ? meteor[h] : 0
            });
            if (out.length >= max) return out;
          }
        }
      }
    }
    return out;
  }

  /**
   * Для предыстории: берёт случайные звёзды внутри региона (starBudget штук)
   * и возвращает все пригодные миры среди них (компактные паспорта,
   * отсортированы по planetId → детерминированный порядок).
   * Материализуются только выбранные звёзды, а не весь регион.
   */
  function sampleHabitableInRegion(rng, region, starBudget) {
    const r = region || { col: 30, row: 30, cols: 60, rows: 60 };
    const cols = galaxy.cols;
    const idx = [];
    const rowEnd = Math.min(galaxy.rows, r.row + r.rows);
    const colEnd = Math.min(cols, r.col + r.cols);
    for (let row = Math.max(0, r.row); row < rowEnd; row++) {
      for (let col = Math.max(0, r.col); col < colEnd; col++) {
        const h = row * cols + col;
        const start = galaxy.starStart[h];
        const cnt = galaxy.hexStars[h];
        for (let k = 0; k < cnt; k++) idx.push(start + k);
      }
    }
    rng.shuffle(idx);
    const n = Math.min(idx.length, starBudget || idx.length);
    const sh = ensureStarHex();
    const out = [];
    for (let i = 0; i < n; i++) {
      const starIdx = idx[i];
      const star = galaxy.getStar(starIdx);
      const planets = star.planets;
      const h = sh[starIdx];
      for (let pi = 0; pi < planets.length; pi++) {
        const p = planets[pi];
        if (!isHabitableWorld(p)) continue;
        out.push({
          planetId: p.id,
          starIdx,
          hex: h,
          name: p.name,
          typeKey: p.typeKey,
          temperature: p.temperature,
          hab: p.hab,
          richness: p.richnessFactor
        });
      }
    }
    out.sort((a, b) => a.planetId - b.planetId);
    return out;
  }

  return {
    seed,
    galaxy,
    starHex,
    starOfPlanetId,
    hexOfPlanetId,
    hexDist,
    habitableRegion,
    sampleHabitableInRegion,
    getPlanet: (planetId) => galaxy.planetById(planetId),
    defaultRegion: DEFAULT_REGION
  };
}

// Кэш географии по сиду: генерация галактики ~30 мс, а Engine.restore часто
// восстанавливает миры одного и того же сида (тесты, бенчи, повторный вход).
// Серверный код считает галактику read-only (ленивые getStar лишь догружают
// звёзды), поэтому объект geo можно безопасно переиспользовать.
const GEO_CACHE_MAX = 4;
const geoCache = new Map();

function createGeo(seed, opts) {
  const key = String(seed);
  const fresh = !!(opts && opts.fresh);
  if (!fresh && geoCache.has(key)) {
    const hit = geoCache.get(key);
    geoCache.delete(key);
    geoCache.set(key, hit);
    return hit;
  }
  const g = buildGeo(key);
  if (!fresh) {
    geoCache.set(key, g);
    if (geoCache.size > GEO_CACHE_MAX) geoCache.delete(geoCache.keys().next().value);
  }
  return g;
}

function clearGeoCache() {
  geoCache.clear();
}

module.exports = { createGeo, clearGeoCache, isHabitableWorld, DEFAULT_REGION };
