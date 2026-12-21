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

function createGeo(seed) {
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

  function hexDist(h1, h2) {
    const cols = galaxy.cols;
    return GEN.hexDistance(h1 % cols, (h1 / cols) | 0, h2 % cols, (h2 / cols) | 0);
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

  return {
    seed,
    galaxy,
    starHex,
    starOfPlanetId,
    hexOfPlanetId,
    hexDist,
    habitableRegion,
    getPlanet: (planetId) => galaxy.planetById(planetId),
    defaultRegion: DEFAULT_REGION
  };
}

module.exports = { createGeo, isHabitableWorld, DEFAULT_REGION };
