/* ==========================================================================
   Компактная модель мира для браузерной read-only страницы «Живой мир».
   Строится из снапшота (world) и runtime-контекста (ctx) и сериализуется в
   js/living-data.js командой `node server/cli.js view --file=...`.
   ========================================================================== */
'use strict';

const DATA = require('../../js/data.js');
const CONST = require('./const.js');
const events = require('./events.js');
const tech = require('./tech.js');

function buildView(world, ctx) {
  const speciesById = (ctx && ctx.speciesById) || new Map();
  // Имена звёзд по starIdx: в одном гексе может быть несколько систем,
  // а в каждой системе — несколько планет с провинциями.
  const galaxy = ctx && ctx.geo && ctx.geo.galaxy;
  function starOf(idx) {
    if (!galaxy || !Number.isFinite(idx)) return '';
    try { return galaxy.getStar(idx).name || ''; } catch (err) { return ''; }
  }
  const day = events.dayOf(world);
  const cal = events.calendar(world);
  const region = world.settings && world.settings.region
    ? { col: world.settings.region.col, row: world.settings.region.row, cols: world.settings.region.cols, rows: world.settings.region.rows }
    : { col: 0, row: 0, cols: DATA.CONFIG.HEX_W, rows: DATA.CONFIG.HEX_H };

  const warPolities = new Set();
  for (const w of world.wars) { warPolities.add(w.a); warPolities.add(w.b); }

  const polities = [];
  const provinces = [];
  for (const p of world.polities) {
    const sp = speciesById.get(p.speciesId);
    const sum = p.summary || {};
    const sh = sum.resourceShortage || {};
    const nf = sum.resources || null;
    let pop = 0;
    const hexes = [];
    for (const prov of p.provinces) {
      pop += prov.pop || 0;
      hexes.push(prov.hex);
      const b = prov.buildings || {};
      provinces.push({
        hex: prov.hex, pid: p.id, name: prov.name, kind: prov.kind, star: starOf(prov.starIdx),
        pop: Math.round(prov.pop || 0), capital: prov.kind === 'capital',
        rich: Math.round((prov.rich || 1) * 100) / 100,
        foodBase: Math.round((prov.foodBase || 1) * 100) / 100,
        buildings: { farm: b.farm || 0, mine: b.mine || 0, plant: b.plant || 0, works: b.works || 0 }
      });
    }
    polities.push({
      id: p.id,
      name: p.name,
      color: p.color,
      species: sp ? sp.name : '?',
      government: p.government,
      governmentLabel: CONST.GOV_LABELS[p.government] || p.government,
      ruler: p.ruler ? p.ruler.name : '—',
      dynasty: p.ruler ? p.ruler.dynasty : '',
      era: tech.eraOf(p.techMask),
      techs: tech.knownCount(p.techMask),
      provinces: p.provinces.length,
      hexes,
      pop: Math.round(pop),
      treasury: Math.round(p.treasury),
      military: Math.round((p.summary && p.summary.military) || 0),
      stability: Math.round((p.stability || 0) * 100),
      legitimacy: Math.round((p.legitimacy || 0) * 100),
      taxRate: Math.round((p.taxRate || 0) * 100),
      stock: {
        food: Math.round((p.stock && p.stock.food) || 0),
        materials: Math.round((p.stock && p.stock.materials) || 0),
        energy: Math.round((p.stock && p.stock.energy) || 0),
        goods: Math.round((p.stock && p.stock.goods) || 0)
      },
      shortage: {
        food: Math.round((sh.food || 0) * 100),
        materials: Math.round((sh.materials || 0) * 100),
        energy: Math.round((sh.energy || 0) * 100),
        goods: Math.round((sh.goods || 0) * 100)
      },
      flow: nf ? {
        food: Math.round(nf.food * 10) / 10,
        materials: Math.round(nf.materials * 10) / 10,
        energy: Math.round(nf.energy * 10) / 10,
        goods: Math.round(nf.goods * 10) / 10
      } : null,
      atWar: warPolities.has(p.id)
    });
  }
  polities.sort((a, b) => (b.provinces - a.provinces) || (b.pop - a.pop) || (a.id - b.id));

  const ruins = [];
  for (const r of world.ruins) {
    if (Number.isFinite(r.hex)) {
      ruins.push({
        hex: r.hex, name: r.name || '', polity: r.polity || '', people: r.people || '',
        era: r.era || 0, star: starOf(r.starIdx)
      });
    }
  }
  const frontier = [];
  for (const f of world.frontier) {
    if (!f.ownerId && Number.isFinite(f.hex)) {
      frontier.push({ hex: f.hex, name: f.name || '', hab: Math.round((f.hab || 0) * 100), star: starOf(f.starIdx) });
    }
  }

  const wars = world.wars.map((w) => {
    const A = ctx && ctx.byId ? ctx.byId.get(w.a) : null;
    const B = ctx && ctx.byId ? ctx.byId.get(w.b) : null;
    return {
      id: w.id,
      a: A ? A.name : '?',
      b: B ? B.name : '?',
      score: Math.round(w.scoreA || 0),
      startDay: w.startDay || 0,
      battles: w.battles || 0,
      reason: w.reason || ''
    };
  });

  const treatyCounts = { trade: 0, alliance: 0, tribute: 0, peace: 0 };
  for (const tr of world.treaties) {
    if (tr.untilDay != null && tr.untilDay <= day) continue;
    if (Object.prototype.hasOwnProperty.call(treatyCounts, tr.type)) treatyCounts[tr.type]++;
  }

  const recent = world.chronicle.slice(-40).reverse().map((e) => ({
    day: e.day, year: e.year, type: e.type, sig: e.sig || 2, text: e.text || ''
  }));
  const archived = (world.archive && Array.isArray(world.archive.important))
    ? world.archive.important.slice(-20).reverse().map((e) => ({
      day: e.day, year: e.year, type: e.type, sig: e.sig || 4, text: e.text || '', archived: true
    }))
    : [];

  const waves = (world.history && Array.isArray(world.history.waves)) ? world.history.waves.map((sh) => ({
    index: sh.index, year: sh.year, type: sh.type, duration: sh.duration,
    lostColonies: sh.lostColonies || 0, splinters: sh.splinters || 0, collapses: sh.collapses || 0
  })) : [];
  const legends = Array.isArray(world.legends) ? world.legends.map((lg) => ({ year: lg.year, title: lg.title })) : [];

  return {
    meta: {
      name: world.name || 'Живой мир',
      seed: world.seed,
      day: day,
      year: cal.year,
      dayOfYear: cal.dayOfYear,
      season: cal.season,
      sandbox: !!(world.history && world.history.sandbox),
      preset: world.settings ? world.settings.preset : null,
      region,
      gridCols: DATA.CONFIG.HEX_W,
      gridRows: DATA.CONFIG.HEX_H
    },
    counts: {
      polities: world.polities.length,
      species: world.species.length,
      wars: world.wars.length,
      frontierFree: frontier.length,
      ruins: world.ruins.length,
      relics: Array.isArray(world.relics) ? world.relics.length : 0,
      chronicle: world.chronicle.length,
      archivedEvents: (world.archive && world.archive.events) || 0
    },
    stats: Object.assign({}, world.stats),
    polities,
    provinces,
    ruins,
    frontier,
    wars,
    treaties: treatyCounts,
    chronicle: recent,
    archived,
    waves,
    legends
  };
}

module.exports = { buildView };
