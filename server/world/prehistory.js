/* ==========================================================================
   Генератор предыстории мира (~3000 игровых лет, batch).

   Идея (свод v1.3, п. 26):
   - берём регион 60×60 гексов, выборочно материализуем ~2000 звёзд и их
     пригодные миры (сайты) — весь регион не сканируем;
   - 6–12 разумных видов, 2–4 «космических» (высокий drive) и остальные
     медленные (племена/средневековье);
   - 3000 лет по годам: рост, наука (то же дерево tech.js, но фоновый темп
     медленнее, чем у активного игрока), колонии, границы/трения, войны,
     великие смуты (3–4 волны) → распад колоний на руины и осколки-державы;
   - на выходе — мир, совместимый с Engine (polities/provinces/rel/ruins/
     relics/chronicle/legends/frontier), готовый к живому прогону.

   Все случайности — из производных rngFor(seed, ...), поэтому один сид даёт
   один и тот же мир и одну и ту же Хронику.
   ========================================================================== */
'use strict';

const CONST = require('./const.js');
const geoMod = require('./geo.js');
const names = require('./names.js');
const speciesMod = require('./species.js');
const tech = require('./tech.js');
const diplomacy = require('./diplomacy.js');
const rulers = require('./rulers.js');
const economy = require('./economy.js');
const research = require('./research.js');
const planetMath = require('./planetmath.js');
const { rngFor } = require('../engine/rng.js');

const DAYS = CONST.DAYS_PER_YEAR;
const HOURS = CONST.HOURS_PER_DAY;
const clamp = diplomacy.clamp;

const DEFAULT_REGION = { col: 30, row: 30, cols: 60, rows: 60 };
const PRESET_KEYS = ['balanced', 'trade', 'faith', 'dynasties', 'machines', 'frontiers'];

// Мини-песочницы: маленький участок карты (12×12 гексов), 3–5 видов и 1–2
// космических. Нужны, чтобы быстро прорабатывать механики (войны, кризисы,
// экономику, колонизацию), не гоняя весь мир на 45 держав. Большой мир
// позже собирается из таких участков.
const SANDBOX = {
  region: { col: 30, row: 30, cols: 12, rows: 12 },
  sampleStars: 600,
  speciesMin: 3, speciesMax: 5,
  cosmicMin: 1, cosmicMax: 2,
  waves: 3,                  // 3 волны смут — как в большой предыстории
  era5Slots: 1,              // один прорыв в эпоху 5 на песочницу
  leaderSlots: 1,            // «передовая» держава года — одна
  cradleMinDist: 3,          // колыбели ближе, чем в большом мире (там 5)
  maxPolities: 6,            // мягкий потолок числа держав
  // Расстояния сжаты под регион 12×12 (максимум ~13 гексов).
  colonyRange: 6,
  contactRange: 3,
  frictionRange: 3,
  warRange: 10
};

function sandboxTune() {
  return Object.assign({}, TUNE, {
    sampleStars: SANDBOX.sampleStars,
    maxPolities: SANDBOX.maxPolities,
    colonyRange: SANDBOX.colonyRange,
    contactRange: SANDBOX.contactRange,
    frictionRange: SANDBOX.frictionRange,
    warRange: SANDBOX.warRange
  });
}

// Стартовые параметры исторического прогона (калибруются метриками/тестами).
const TUNE = {
  sampleStars: 2000,
  years: 3000,
  speciesMin: 8, speciesMax: 11,
  historicalScale: 0.007,  // множитель фоновой науки (активный игрок быстрее)
  firstEraCost: 12,        // первый прорыв в эпоху 5 — «гонка» (дешевле)
  finalEraCost: 24,        // последующие технологии эпохи 5 в предыстории — редкость (дороже)
  colonyRange: 10,
  colonyChance: 0.24,
  colonyCost: 4000,
  colonyMinPop: 35000,
  colonyMinWealth: 8000,
  colonyCooldown: 8,
  contactRange: 4,
  tensionPerContact: 20,
  tensionDecay: 0.97,
  frictionRange: 4,
  frictionChance: 0.06,
  frictionPerHex: 2,
  warChanceBase: 0.055,
  warMinTension: 26,
  warTruceYears: 22,
  warRange: 16,
  splinterChance: 0.18,
  splinterCooldown: 9,
  collapseChance: 0.15,
  shockDuration: 5,
  shockColonyRisk: 2.2,
  shockSplinterShare: 0.64,
  relicChance: 0.28,
  maxPolities: 45,           // мягкий потолок числа держав (лишние колонии — руины)
  rivalKeepWeight: 35,       // «древний враг» остаётся, только если обида сильна (разгром/раскол)
  maxRivals: 2,              // не больше двух древних врагов на державу
  treasuryYears: 1.0,        // запас казны к открытию мира — не больше года доходов
  treasuryMax: 250000        // и не больше абсолютного потолка
};

// Тематические пресеты предыстории (свод: «век лиг», «эра веры» и т.д.).
const PRESETS = {
  balanced: {
    key: 'balanced', title: 'Сбалансированная история', govBonus: {},
    science: 1, war: 1, stability: 0
  },
  trade: {
    key: 'trade', title: 'Век торговых лиг',
    govBonus: { republic: 2.2, corporate: 2.5, freecity: 2.2 },
    science: 1.03, war: 0.8, stability: 0.01
  },
  faith: {
    key: 'faith', title: 'Эра веры',
    govBonus: { theocracy: 3.0, monarchy: 1.4 },
    science: 0.95, war: 1.15, stability: 0.02
  },
  dynasties: {
    key: 'dynasties', title: 'Железные династии',
    govBonus: { monarchy: 3.0, junta: 1.8, tribe: 1.2 },
    science: 1, war: 1.05, stability: 0.02
  },
  machines: {
    key: 'machines', title: 'Век машин',
    govBonus: { republic: 1.4, corporate: 1.6, junta: 1.2 },
    science: 1.12, war: 0.95, stability: 0
  },
  frontiers: {
    key: 'frontiers', title: 'Дикие окраины',
    govBonus: { tribe: 2.2, freecity: 1.8, junta: 1.5 },
    science: 0.98, war: 1.2, stability: -0.02
  }
};

const WAR_REASONS = ['спор о границах', 'старая обида', 'торговый конфликт', 'амбиции правителя',
  'поиск новых земель', 'борьба за влияние'];

function round2(v) {
  return Math.round(v * 100) / 100;
}

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function capWord(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------------------------------------------------------------------------
// События (формат Engine: id, t, day, year, type, sig, actors, place, text, extra)
// ---------------------------------------------------------------------------
function emitHist(sim, type, yearF, data) {
  const w = sim.world;
  const d = data || {};
  const tHours = yearF * DAYS * HOURS;
  const day = Math.floor(tHours / HOURS);
  const ev = {
    id: w.nextEventId++,
    t: tHours,
    day,
    year: Math.floor(day / DAYS) + 1,
    type,
    sig: d.sig || 2,
    actors: d.actors || null,
    place: d.place || null,
    text: d.text || '',
    extra: d.extra || null
  };
  w.chronicle.push(ev);
  w.lastEvents.push(ev);
  if (w.lastEvents.length > 64) w.lastEvents.shift();
  w.stats.eventsTotal++;
  return ev;
}

// ---------------------------------------------------------------------------
// Правительство, колыбели, расписание смут
// ---------------------------------------------------------------------------
function choosePrehistGov(rng, species, preset, drive) {
  const e = species.ethos;
  let pairs = [
    ['monarchy', 1 + Math.max(0, e.traditional) * 2 + Math.max(0, e.spiritual) * 0.6],
    ['republic', 1 + Math.max(0, e.mercantile) * 1.4 + Math.max(0, e.scholarly) * 1.6 + Math.max(0, e.xenophile) * 0.5],
    ['theocracy', 0.8 + Math.max(0, e.spiritual) * 2.2 + Math.max(0, e.traditional) * 0.6],
    ['junta', 0.7 + Math.max(0, e.martial) * 2.2],
    ['tribe', 0.8 + Math.max(0, e.traditional) * 1.5 - Math.max(0, e.scholarly) * 0.5],
    ['corporate', 0.7 + Math.max(0, e.mercantile) * 2.2],
    ['freecity', 0.7 + Math.max(0, e.mercantile) * 1.0 + Math.max(0, e.xenophile) * 1.2]
  ];
  pairs = pairs.map((p) => [p[0], p[1] * (1 + (preset.govBonus[p[0]] || 0))]);
  if (drive < 0.45) {
    const low = { tribe: 2.4, monarchy: 1.3, theocracy: 1.3, junta: 0.8, republic: 0.3, corporate: 0.25, freecity: 0.45 };
    pairs = pairs.map((p) => [p[0], p[1] * (low[p[0]] || 1)]);
  }
  return rng.weighted(pairs, (p) => p[1])[0];
}

function pickCradleSites(sites, count, rng, geo, minStart) {
  const order = [];
  for (let i = 0; i < sites.length; i++) order.push(i);
  rng.shuffle(order);
  const chosen = [];
  const taken = {};
  const baseDist = minStart > 0 ? minStart : 5;
  for (let pass = 0; pass < 3 && chosen.length < count; pass++) {
    const minDist = pass === 0 ? baseDist : pass === 1 ? Math.min(3, baseDist) : 0;
    for (let oi = 0; oi < order.length && chosen.length < count; oi++) {
      const idx = order[oi];
      if (taken[idx]) continue;
      const c = sites[idx];
      if (minDist > 0) {
        let ok = true;
        for (let k = 0; k < chosen.length; k++) {
          if (geo.hexDist(sites[chosen[k]].hex, c.hex) < minDist) { ok = false; break; }
        }
        if (!ok) continue;
      }
      chosen.push(idx);
      taken[idx] = true;
    }
  }
  return chosen;
}

function makeShockSchedule(rng, years, wavesOverride) {
  const waves = wavesOverride || (3 + rng.int(2)); // 3 или 4 волны
  if (years < 420) {
    // Короткая предыстория: волны равномерно внутри 12–85% срока, без отрицательных лет.
    const first = Math.max(2, Math.round(years * 0.12));
    const last = Math.max(first + 2 * waves, Math.round(years * 0.85));
    const span = Math.max(1, last - first);
    const list = [];
    for (let i = 0; i < waves; i++) list.push(Math.round(first + span * i / Math.max(1, waves - 1)));
    const types = ['пандемия', 'климатический кризис', 'великая смута', 'нашествие', 'тёмные века'];
    rng.shuffle(types);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      out.push({
        index: i + 1,
        year: list[i],
        duration: 4 + rng.int(3),
        severity: round3(0.30 + rng.next() * 0.14),
        type: types[i % types.length],
        lostColonies: 0,
        splinters: 0,
        collapses: 0
      });
    }
    return out;
  }
  const lastAgo = 120 + rng.int(280);              // 120–399 лет назад
  const last = years - lastAgo;
  // Опорные доли от последней волны: ранние волны бьют по молодым колониям,
  // последняя — «недавний коллапс», память о котором ещё жива.
  const fracs = waves === 3 ? [0.34, 0.66] : [0.27, 0.49, 0.73];
  const list = [];
  for (let i = 0; i < fracs.length; i++) {
    const y = Math.round(last * (fracs[i] + (rng.next() - 0.5) * 0.06));
    list.push(clamp(y, Math.min(40, last), last - 30));
  }
  list.push(last);
  for (let i = 1; i < list.length; i++) {
    const minGap = Math.max(12, Math.min(120, Math.floor(years / (waves + 1) * 0.5)));
    if (list[i] - list[i - 1] < minGap) list[i] = list[i - 1] + minGap;
  }
  if (list[list.length - 1] > years - 120) list[list.length - 1] = years - 120;
  const types = ['пандемия', 'климатический кризис', 'великая смута', 'нашествие', 'тёмные века'];
  rng.shuffle(types);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    out.push({
      index: i + 1,
      year: list[i],
      duration: 4 + rng.int(3),
      severity: round3(0.30 + rng.next() * 0.14),
      type: types[i % types.length],
      lostColonies: 0,
      splinters: 0,
      collapses: 0
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Агрегаты державы за год (упрощённые формулы свода)
// ---------------------------------------------------------------------------
function computeAggregates(sim, civ) {
  const sp = sim.speciesById.get(civ.speciesId);
  const m = civ.techMods;
  let pop = 0;
  let foodProd = 0;
  let foodNeed = 0;
  const provs = civ.provinces;
  const foodBonus = 1.0 + m.food;
  for (let i = 0; i < provs.length; i++) {
    const pr = provs[i];
    const site = sim.sites[pr.siteId];
    const pp = pr.pop;
    pop += pp;
    foodProd += pp * foodBonus * site.foodBase;
    foodNeed += pp;
  }
  const foodStress = foodNeed > 320 ? clamp((foodNeed - foodProd) / foodNeed, 0, 1) : 0;
  const atWar = simCivAtWar(sim, civ.id);
  const output = pop * (1 + m.production) * sp.mods.production;
  const income = output * civ.taxRate * (0.65 + 0.35 * civ.stability) * (1 + m.income) * (atWar ? 0.9 : 1);
  // В предыстории ёмкость управления растёт медленно (иначе империи разрастаются
  // до полусотни провинций): технологии + пороги населения, максимум ~7–9.
  const popTier = pop >= 2000000 ? 2 : pop >= 800000 ? 1 : 0;
  const adminCap = Math.max(1, 1 + Math.floor(m.admin * 0.5) + popTier + (civ.spacefaring ? 1 : 0));
  const adminLoad = provs.length / adminCap;
  const adminCost = pop * 0.08 * (1 + Math.max(0, adminLoad - 1) * 0.5) + provs.length * 600;
  const potential = pop * 0.01 * (1 + m.army) * sp.mods.army * (0.6 + 0.4 * civ.stability);
  const military = potential * (civ.militaryShare * 100 / CONST.DIPLOMACY_BASE);
  const milCost = military * 2.5 + 150;
  const warCost = atWar ? pop * 0.02 : 0;
  const expenses = adminCost + milCost + warCost;
  return {
    sp, pop, foodStress, atWar, income, expenses, balance: income - expenses,
    adminCap, adminLoad, military
  };
}

function simCivAtWar(sim, id) {
  for (let i = 0; i < sim.wars.length; i++) {
    const w = sim.wars[i];
    if (w.a === id || w.b === id) return true;
  }
  return false;
}

function simPairAtWar(sim, a, b) {
  for (let i = 0; i < sim.wars.length; i++) {
    const w = sim.wars[i];
    if ((w.a === a && w.b === b) || (w.a === b && w.b === a)) return true;
  }
  return false;
}

function civDistance(sim, A, B) {
  let best = 9999;
  const pa = A.provinces;
  const pb = B.provinces;
  for (let i = 0; i < pa.length; i++) {
    const ha = sim.sites[pa[i].siteId];
    for (let j = 0; j < pb.length; j++) {
      const hb = sim.sites[pb[j].siteId];
      // кубические координаты, умноженные на 2 (заполняются при создании сайтов)
      const dx = ha.cx - hb.cx, dz = ha.cz - hb.cz, dy = -dx - dz;
      const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy, az = dz < 0 ? -dz : dz;
      const m = ax > ay ? ax : ay;
      const d = (m > az ? m : az) / 2;
      if (d < best) best = d;
    }
  }
  return best;
}

function shockActiveAt(sim, year) {
  const sh = sim.currentShock;
  return !!(sh && year >= sh.year && year < sh.year + sh.duration);
}

// ---------------------------------------------------------------------------
// Наука (то же дерево tech.js; выбор цели — research.chooseTarget)
// ---------------------------------------------------------------------------
function learnCivTech(sim, civ, idx, year) {
  const beforeEra = tech.eraOf(civ.techMask);
  const node = tech.NODES[idx];
  civ.techMask = tech.learn(civ.techMask, idx);
  civ.techMods = tech.modsFor(civ.techMask);
  if (civ.research.targetIdx === idx) civ.research.targetIdx = -1;
  sim.world.stats.techsLearned++;
  if (node.era >= 5) sim.era5Discovered = (sim.era5Discovered || 0) + 1;
  const afterEra = tech.eraOf(civ.techMask);
  if (afterEra > beforeEra) {
    emitHist(sim, 'tech_era', year, {
      sig: 3, actors: [civ.id], place: sim.sites[civ.capitalSiteId].name,
      text: civ.name + ' вступает в новую эпоху: ' + tech.ERAS[afterEra] + '.',
      extra: { polityId: civ.id, era: afterEra, tech: node.key }
    });
  } else if (node.key === 'colony' || node.key === 'orbital' || node.key === 'fusion' || node.key === 'gravgen') {
    emitHist(sim, 'tech_discovered', year, {
      sig: 2, actors: [civ.id], place: sim.sites[civ.capitalSiteId].name,
      text: civ.name + ' открывает «' + node.name + '».',
      extra: { polityId: civ.id, tech: node.key, era: node.era }
    });
  }
}

/** Выбор цели исследований в предыстории: космические виды тянутся к звёздам. */
function chooseHistTarget(sim, civ, agg) {
  // gravgen в предыстории не открывает никто; технологии эпохи 5 — удел
  // лишь двух самых населённых держав («передовых»), остальные замирают на пороге.
  const availAll = tech.available(civ.techMask);
  const base = [];
  const late = [];
  for (let i = 0; i < availAll.length; i++) {
    const idx = availAll[i];
    const node = tech.NODES[idx];
    if (node.key === 'gravgen') continue;
    if (node.era >= 5) {
      if (sim.era5Leaders && sim.era5Leaders[civ.id]) late.push(idx);
    } else {
      base.push(idx);
    }
  }
  // Эпоха 5 — только когда всё остальное уже открыто, и лишь для «передовых».
  const avail = base.length ? base : late;
  if (!avail.length) return -1;
  const sp = sim.speciesById.get(civ.speciesId);
  const ethos = sp.ethos;
  const traits = civ.ruler.traits;
  const atWar = !!agg.atWar;
  const w = { econ: 1, soc: 1, sci: 1, mil: 1, space: 1, bio: 1 };
  w.mil += Math.max(0, ethos.martial) * 1.6 + traits.aggression * 0.9;
  w.econ += Math.max(0, ethos.mercantile) * 1.6;
  w.sci += Math.max(0, ethos.scholarly) * 1.9;
  w.soc += Math.max(0, ethos.traditional) * 0.6 + Math.max(0, ethos.spiritual) * 0.8;
  w.bio += Math.max(0, ethos.spiritual) * 0.4 + ((agg.foodStress || 0) > 0.02 ? 1 : 0);
  if (atWar) w.mil += 1.6;
  if ((agg.foodStress || 0) > 0.03) w.econ += 1.6;
  if (civ.stability < 0.45) w.soc += 1.2;
  if (ethos.traditional > 0.3) w.sci *= 0.8;
  const cosmic = !!civ.spacefaring;
  if (cosmic) w.space += 1.2 + civ.drive;
  else w.space *= 0.6;
  const chosen = civ.rng.weighted(avail, (idx) => {
    const node = tech.NODES[idx];
    let v = w[node.branch] || 1;
    v *= 1.1 + 0.15 * (1 - Math.min(1, node.cost / 1000));
    if ((agg.foodStress || 0) > 0.03 && (node.mods.food || 0) > 0) v *= 3;
    if (atWar && (node.mods.army || 0) > 0) v *= 2;
    if (cosmic && (node.key === 'colony' || node.key === 'orbital')) v *= 2.2;
    return v;
  });
  if (tech.NODES[chosen].era >= 5) {
    // Всего две державы за всю предысторию получают доступ к эпохе 5.
    if (sim.era5Slots <= 0) return -1;
    sim.era5Slots--;
  }
  return chosen;
}

function researchCiv(sim, civ, year, agg, preset) {
  const sp = sim.speciesById.get(civ.speciesId);
  const m = civ.techMods;
  const science = agg.pop * 0.006 * (0.6 + 0.4 * civ.stability) * (1 + m.science) * sp.mods.science
    * (1 + civ.ruler.traits.competence * 0.15) * sim.tune.historicalScale * preset.science * civ.drive;
  if (civ.research.targetIdx == null || civ.research.targetIdx < 0) {
    civ.research.targetIdx = chooseHistTarget(sim, civ, agg);
  }
  if (civ.research.targetIdx == null || civ.research.targetIdx < 0) return; // всё открыто (порог эпохи 5)
  civ.research.points += science;
  let guard = 0;
  while (guard++ < 8) {
    const idx = civ.research.targetIdx;
    if (idx == null || idx < 0) break;
    const node = tech.NODES[idx];
    if (!node || tech.has(civ.techMask, idx)) {
      civ.research.targetIdx = chooseHistTarget(sim, civ, agg);
      continue;
    }
    const lateCost = (sim.era5Discovered || 0) > 0 ? sim.tune.finalEraCost : sim.tune.firstEraCost;
    const cost = node.cost * (node.era >= 5 ? lateCost : 1);
    if (civ.research.points < cost) break;
    civ.research.points -= cost;
    learnCivTech(sim, civ, idx, year);
    civ.research.targetIdx = chooseHistTarget(sim, civ, agg);
  }
}

// ---------------------------------------------------------------------------
// Дипломатия: трения, войны, мир
// ---------------------------------------------------------------------------
// Ключ пары держав для напряжений: одно число (lo*100000+hi) вместо строки.
function pairKey(aId, bId) {
  return aId < bId ? aId * 100000 + bId : bId * 100000 + aId;
}

function addTension(sim, aId, bId, delta) {
  if (aId === bId) return;
  const lo = Math.min(aId, bId);
  const hi = Math.max(aId, bId);
  if (simPairAtWar(sim, lo, hi)) return;
  const key = lo * 100000 + hi;
  sim.tensions.set(key, clamp((sim.tensions.get(key) || 0) + delta, 0, 100));
}

function declareSimWar(sim, A, B, year, reason) {
  const war = { id: sim.nextWarId++, a: A.id, b: B.id, startYear: year, scoreA: 0, battles: 0, lastBattleScore: 0, reason };
  sim.wars.push(war);
  sim.world.stats.warsDeclared = (sim.world.stats.warsDeclared || 0) + 1;
  emitHist(sim, 'war_declared', year, {
    sig: 3, actors: [A.id, B.id], place: sim.sites[B.capitalSiteId].name,
    text: A.name + ' объявляет войну: ' + B.name + ' (причина: ' + reason + ').',
    extra: { warId: war.id, attackerId: A.id, defenderId: B.id }
  });
  return war;
}

function civPopLoss(civ, share) {
  const s = share > 0 ? share : 0;
  for (let i = 0; i < civ.provinces.length; i++) {
    const pr = civ.provinces[i];
    const next = pr.pop * (1 - s);
    if (next > 50) pr.pop = next;
  }
}

function makeSimPeace(sim, war, year, rng) {
  const A = sim.byId.get(war.a);
  const B = sim.byId.get(war.b);
  if (!A || !B) return;
  const score = war.scoreA;
  const decisive = Math.abs(score) >= 20;
  let winner = null;
  let loser = null;
  if (decisive) {
    if (score > 0) { winner = A; loser = B; } else { winner = B; loser = A; }
  }
  let outcome = 'белый мир';
  if (winner && loser) {
    let ceded = null;
    for (let i = loser.provinces.length - 1; i >= 1; i--) {
      if (loser.provinces[i].kind !== 'capital') { ceded = loser.provinces.splice(i, 1)[0]; break; }
    }
    if (ceded) {
      const site = sim.sites[ceded.siteId];
      site.ownerId = winner.id;
      site.ruin = false;
      winner.provinces.push(ceded);
      loser.stability = clamp(loser.stability - 0.08, 0, 1);
      loser.legitimacy = clamp(loser.legitimacy - 0.07, 0, 1);
      winner.stability = clamp(winner.stability + 0.04, 0, 1);
      winner.legitimacy = clamp(winner.legitimacy + 0.04, 0, 1);
      outcome = 'победа ' + winner.name + ' (' + site.name + ')';
    } else {
      const reparations = Math.round(Math.max(0, loser.wealth) * 0.25);
      if (reparations > 0) { loser.wealth -= reparations; winner.wealth += reparations; }
      loser.stability = clamp(loser.stability - 0.05, 0, 1);
      loser.legitimacy = clamp(loser.legitimacy - 0.05, 0, 1);
      winner.stability = clamp(winner.stability + 0.03, 0, 1);
      winner.legitimacy = clamp(winner.legitimacy + 0.03, 0, 1);
      outcome = 'победа ' + winner.name;
    }
    winner.stats.warsWon = (winner.stats.warsWon || 0) + 1;
    loser.stats.warsLost = (loser.stats.warsLost || 0) + 1;
    winner.rivals[loser.id] = Math.max(winner.rivals[loser.id] || 0, 25);
    loser.rivals[winner.id] = Math.max(loser.rivals[winner.id] || 0, 40);
  } else {
    A.rivals[B.id] = Math.max(A.rivals[B.id] || 0, 10);
    B.rivals[A.id] = Math.max(B.rivals[A.id] || 0, 10);
  }
  const cool = sim.tune.warTruceYears + A.rng.int(sim.tune.warTruceYears);
  A.noWarUntil = Math.max(A.noWarUntil || 0, year + cool);
  B.noWarUntil = Math.max(B.noWarUntil || 0, year + cool);
  sim.world.stats.peaces = (sim.world.stats.peaces || 0) + 1;
  emitHist(sim, 'war_ended', year, {
    sig: 3, actors: [A.id, B.id],
    text: 'Мир: ' + A.name + ' и ' + B.name + ' — ' + (decisive ? outcome : 'белый мир') + '.',
    extra: { warId: war.id, score: Math.round(score), decisive }
  });
  void rng;
}

/** Пограничные трения: близкие державы постепенно накапливают взаимные обиды. */
function applyFriction(sim, year, pairDist) {
  const civs = sim.civs;
  for (let i = 0; i < civs.length; i++) {
    const A = civs[i];
    if (!A.alive) continue;
    for (let j = i + 1; j < civs.length; j++) {
      const B = civs[j];
      if (!B.alive || B.id === A.id) continue;
      if (simPairAtWar(sim, A.id, B.id)) continue;
      const key = pairKey(A.id, B.id);
      const cur = sim.tensions.get(key) || 0;
      if (cur >= 80) continue;
      const d = pairDist ? pairDist(key, A, B) : civDistance(sim, A, B);
      if (d > sim.tune.frictionRange) continue;
      const chance = sim.tune.frictionChance * (1 + (A.speciesId !== B.speciesId ? 0.5 : 0) + A.ruler.traits.aggression * 0.8);
      if (!A.rng.chance(chance)) continue;
      const delta = (sim.tune.frictionRange + 1 - d) * sim.tune.frictionPerHex + A.rng.int(3);
      if (delta > 0) sim.tensions.set(key, clamp(cur + delta, 0, 100));
    }
  }
  void year;
}

/**
 * Расстояние между державами с кэшем на прогон: пересчитывается, только если
 * изменился состав провинций (подпись по siteId считается автоматически).
 */
function pairDistance(sim, key, A, B, sigs) {
  let X = A;
  let Y = B;
  if (X.id > Y.id) { const t = X; X = Y; Y = t; }
  const sa = sigs.get(X.id);
  const sb = sigs.get(Y.id);
  const cache = sim._pairDist || (sim._pairDist = new Map());
  const ent = cache.get(key);
  if (ent && ent.sa === sa && ent.sb === sb) return ent.d;
  const d = civDistance(sim, X, Y);
  cache.set(key, { sa, sb, d });
  return d;
}

function civProvinceSig(civ) {
  const pr = civ.provinces;
  let s = String(pr.length);
  for (let i = 0; i < pr.length; i++) s += ',' + pr[i].siteId;
  return s;
}

function tensionsAndWars(sim, year, preset) {
  // Подписи провинций и расстояния пар держав переиспользуются трением и
  // проверкой войны; державы между этими вызовами провинции не меняют.
  const sigs = new Map();
  for (let i = 0; i < sim.civs.length; i++) {
    const c = sim.civs[i];
    if (c.alive) sigs.set(c.id, civProvinceSig(c));
  }
  const pairDist = (key, A, B) => pairDistance(sim, key, A, B, sigs);
  applyFriction(sim, year, pairDist);
  const keys = Array.from(sim.tensions.keys());
  for (let ki = 0; ki < keys.length; ki++) {
    const key = keys[ki];
    let val = sim.tensions.get(key);
    if (val == null) continue;
    if (val < 16) {
      val *= sim.tune.tensionDecay;
      if (val < 1.5) sim.tensions.delete(key);
      else sim.tensions.set(key, val);
      continue;
    }
    const aId = Math.floor(key / 100000);
    const bId = key % 100000;
    const A = sim.byId.get(aId);
    const B = sim.byId.get(bId);
    if (!A || !B || !A.alive || !B.alive) { sim.tensions.delete(key); continue; }
    if (simPairAtWar(sim, aId, bId)) { sim.tensions.set(key, val * sim.tune.tensionDecay); continue; }
    if (simCivAtWar(sim, A.id)) { sim.tensions.set(key, val * 0.9); continue; }
    if (val < sim.tune.warMinTension) { sim.tensions.set(key, val * sim.tune.tensionDecay); continue; }
    if (year < (A.noWarUntil || 0) || year < (B.noWarUntil || 0)) { sim.tensions.set(key, val * 0.94); continue; }
    const chance = clamp(((val - sim.tune.warMinTension) / 100) * sim.tune.warChanceBase * (0.5 + A.ruler.traits.aggression * 1.0) * preset.war, 0, 0.12);
    if (!A.rng.chance(chance)) { sim.tensions.set(key, val * sim.tune.tensionDecay); continue; }
    if (pairDist(key, A, B) > sim.tune.warRange) { sim.tensions.set(key, val * sim.tune.tensionDecay); continue; }
    const aggA = A.agg || computeAggregates(sim, A);
    const aggB = B.agg || computeAggregates(sim, B);
    if (aggA.military < aggB.military * (0.65 - A.ruler.traits.aggression * 0.2)) {
      sim.tensions.set(key, val * 0.85);
      continue;
    }
    declareSimWar(sim, A, B, year, WAR_REASONS[A.rng.int(WAR_REASONS.length)]);
    sim.tensions.set(key, 0);
  }
}

function resolveWars(sim, year) {
  if (!sim.wars.length) return;
  for (let wi = sim.wars.length - 1; wi >= 0; wi--) {
    const war = sim.wars[wi];
    const A = sim.byId.get(war.a);
    const B = sim.byId.get(war.b);
    if (!A || !B || !A.alive || !B.alive) { sim.wars.splice(wi, 1); continue; }
    const rng = A.rng;
    const aggA = computeAggregates(sim, A);
    const aggB = computeAggregates(sim, B);
    const ratio = (aggA.military - aggB.military) / (aggA.military + aggB.military + 1);
    war.scoreA = clamp(war.scoreA + ratio * 42 + rng.gauss() * 8, -100, 100);
    civPopLoss(A, 0.002 + (ratio < 0 ? 0.006 : 0));
    civPopLoss(B, 0.002 + (ratio >= 0 ? 0.006 : 0));
    if (Math.abs(war.scoreA - war.lastBattleScore) >= 15 || rng.chance(0.18)) {
      war.lastBattleScore = war.scoreA;
      war.battles++;
      sim.world.stats.battles = (sim.world.stats.battles || 0) + 1;
      const lead = ratio >= 0 ? A : B;
      const lag = ratio >= 0 ? B : A;
      const place = sim.sites[lag.provinces[rng.int(lag.provinces.length)].siteId].name;
      emitHist(sim, 'battle', year, {
        sig: 2, actors: [A.id, B.id], place,
        text: 'Сражение у ' + place + ': ' + lead.name + ' теснит ' + lag.name + '.',
        extra: { warId: war.id }
      });
    }
    const dur = year - war.startYear;
    if (Math.abs(war.scoreA) >= 45 || dur >= 22 || (dur >= 8 && rng.chance(0.25))) {
      makeSimPeace(sim, war, year, rng);
      sim.wars.splice(wi, 1);
    }
  }
}

// ---------------------------------------------------------------------------
// Руины, реликвии, осколки, распад
// ---------------------------------------------------------------------------
function ruinSite(sim, site, civ, prov, year, rng, cause) {
  const w = sim.world;
  const era = tech.eraOf(civ.techMask);
  w.ruins.push({
    id: w.nextRuinId++,
    name: site.name,
    planetId: site.planetId,
    starIdx: site.starIdx,
    hex: site.hex,
    kind: prov.kind === 'capital' ? 'capital' : 'colony',
    people: sim.speciesById.get(civ.speciesId).name,
    polity: civ.name,
    era,
    day: Math.round(year * DAYS),
    pop: Math.round(prov.pop || 0),
    cause
  });
  if (era >= 3 && rng.chance(sim.tune.relicChance)) {
    const rel = {
      id: w.nextRelicId++,
      name: 'Реликвия «' + names.rootWord(rng) + '»',
      kind: rng.pick(['blueprint', 'artifact', 'archive']),
      siteId: site.id,
      planetId: site.planetId,
      starIdx: site.starIdx,
      hex: site.hex,
      era,
      civName: civ.name,
      year: Math.round(year)
    };
    w.relics.push(rel);
    w.stats.relics = (w.stats.relics || 0) + 1;
  }
}

function spawnSplinter(sim, parent, prov, year, rng, restore) {
  const id = ++sim.nextCivId;
  const sp = sim.speciesById.get(parent.speciesId);
  const site = sim.sites[prov.siteId];
  const govPairs = [
    ['republic', 1 + Math.max(0, sp.ethos.mercantile)],
    ['freecity', 1 + Math.max(0, sp.ethos.xenophile)],
    ['monarchy', 1 + Math.max(0, sp.ethos.traditional)],
    ['theocracy', 0.6 + Math.max(0, sp.ethos.spiritual)]
  ];
  const gov = rng.weighted(govPairs, (g) => g[1])[0];
  const name = names.splinterName(rng, site.name);
  const ruler = rulers.createRuler(rng, sp, gov, year * DAYS);
  // Обычный осколок теряет высшие архивы: знания откатываются на две эпохи
  // (тёмные века), поэтому остаётся малым государством. «Восстановившиеся»
  // осколки (restore) сохраняют атомную эру и звёздные верфи — они вырастают
  // в новые крупные державы (но термоядерную эру не наследуют).
  const parentEra = tech.eraOf(parent.techMask);
  const inherMask = restore
    ? tech.maskUpToEra(Math.min(4, parentEra))
    : tech.maskUpToEra(Math.max(0, parentEra - 2));
  const wealth = Math.max(250, Math.min(parent.wealth * 0.12, 6000));
  parent.wealth -= Math.min(Math.max(0, parent.wealth), wealth);
  prov.kind = 'capital';
  site.ownerId = id;
  site.ruin = false;
  const isRestorer = !!restore;
  const civ = {
    id, speciesId: sp.id, name, government: gov, color: sp.color,
    drive: parent.drive * (isRestorer ? 0.85 : 0.5),
    provinces: [prov], capitalSiteId: prov.siteId, techMask: inherMask,
    techMods: tech.modsFor(inherMask), research: { targetIdx: -1, points: 0 },
    ruler, dynasty: ruler.dynasty, wealth, taxRate: 0.19, militaryShare: 0.33,
    stability: 0.5, legitimacy: 0.52, rivals: {}, stats: { warsWon: 0, warsLost: 0, coloniesFounded: 0 },
    foundedYear: year, lastColonyYear: -999, alive: true, agg: null, summary: null,
    noWarUntil: year + sim.tune.warTruceYears + rng.int(sim.tune.warTruceYears),
    lastSplinterYear: -999, spacefaring: isRestorer,
    rng: rngFor(sim.seed, 'ph-civ', id)
  };
  parent.rivals[id] = Math.max(parent.rivals[id] || 0, 25);
  civ.rivals[parent.id] = Math.max(civ.rivals[parent.id] || 0, 35);
  sim.civs.push(civ);
  sim.byId.set(id, civ);
  sim.world.stats.splinters = (sim.world.stats.splinters || 0) + 1;
  if (shockActiveAt(sim, year)) sim.currentShock.splinters++;
  emitHist(sim, 'splinter', year, {
    sig: 3, actors: [parent.id, id], place: site.name,
    text: 'Провинция ' + site.name + ' отделяется от ' + parent.name + ': провозглашена ' + name + '.',
    extra: { parentId: parent.id, polityId: id }
  });
  return civ;
}

function splinterSim(sim, civ, year, rng) {
  if (sim.civs.length >= sim.tune.maxPolities) return null;
  const provs = civ.provinces;
  let idx = -1;
  for (let i = provs.length - 1; i >= 1; i--) {
    if (provs[i].kind !== 'capital') { idx = i; break; }
  }
  if (idx < 0) return null;
  const prov = provs.splice(idx, 1)[0];
  civ.stability = clamp(civ.stability - 0.05, 0, 1);
  civ.legitimacy = clamp(civ.legitimacy - 0.04, 0, 1);
  let restore = false;
  if (sim.restoreLeft > 0 && year < sim.lastShockYear - 10) { restore = true; sim.restoreLeft--; }
  return spawnSplinter(sim, civ, prov, year, rng, restore);
}

function collapseSim(sim, civ, year, rng) {
  if (!civ || !civ.alive) return false;
  const w = sim.world;
  const sp = sim.speciesById.get(civ.speciesId);
  const capitalProv = civ.provinces[0];
  const capitalSite = sim.sites[capitalProv.siteId];
  let others = false;
  for (let i = 0; i < sim.civs.length; i++) {
    const c = sim.civs[i];
    if (c.alive && c.id !== civ.id && c.speciesId === civ.speciesId) { others = true; break; }
  }
  const nProv = civ.provinces.length;
  for (let i = 0; i < civ.provinces.length; i++) {
    // Если вид лишился всех держав, столица уцелеет под новое племя — руину
    // на её месте не ставим (иначе получится руина на живой провинции).
    if (!others && i === 0) continue;
    const pr = civ.provinces[i];
    const site = sim.sites[pr.siteId];
    site.ownerId = 0;
    site.ruin = true;
    ruinSite(sim, site, civ, pr, year, rng, 'collapse');
  }
  civ.alive = false;
  sim.byId.delete(civ.id);
  const idx = sim.civs.indexOf(civ);
  if (idx >= 0) sim.civs.splice(idx, 1);
  for (let i = sim.wars.length - 1; i >= 0; i--) {
    if (sim.wars[i].a === civ.id || sim.wars[i].b === civ.id) sim.wars.splice(i, 1);
  }
  for (const key of Array.from(sim.tensions.keys())) {
    if (Math.floor(key / 100000) === civ.id || key % 100000 === civ.id) sim.tensions.delete(key);
  }
  for (let i = 0; i < sim.civs.length; i++) {
    const c = sim.civs[i];
    if (c.rivals && c.rivals[civ.id]) delete c.rivals[civ.id];
  }
  w.stats.collapses = (w.stats.collapses || 0) + 1;
  if (shockActiveAt(sim, year)) sim.currentShock.collapses++;
  emitHist(sim, 'collapse', year, {
    sig: 5, actors: [civ.id], place: capitalSite.name,
    text: civ.name + ' распадается: ' + nProv + ' провинций обращаются в руины.',
    extra: { polityId: civ.id, era: tech.eraOf(civ.techMask), provinces: nProv }
  });
  if (!others) {
    // Вид лишился всех держав — уцелевшее племя в старой столице (тёмные века).
    const id = ++sim.nextCivId;
    const rngCiv = rngFor(sim.seed, 'ph-civ', id);
    const gov = 'tribe';
    const name = names.polityName(rngCiv, gov, sp.name, null);
    const ruler = rulers.createRuler(rngCiv, sp, gov, year * DAYS);
    const prov = {
      siteId: capitalProv.siteId, kind: 'capital',
      pop: Math.max(700, Math.round(capitalProv.pop * 0.35)), foundedYear: year
    };
    capitalSite.ownerId = id;
    capitalSite.ruin = false;
    const nc = {
      id, speciesId: sp.id, name, government: gov, color: sp.color, drive: civ.drive * 0.4,
      provinces: [prov], capitalSiteId: prov.siteId, techMask: tech.zeroMask(), techMods: tech.zeroMods(),
      research: { targetIdx: -1, points: 0 }, ruler, dynasty: ruler.dynasty, wealth: 400,
      taxRate: 0.16, militaryShare: 0.3, stability: 0.55, legitimacy: 0.55, rivals: {},
      stats: { warsWon: 0, warsLost: 0, coloniesFounded: 0 },
      foundedYear: year, lastColonyYear: -999, alive: true, agg: null, summary: null,
      noWarUntil: year + sim.tune.warTruceYears * 2, lastSplinterYear: -999, spacefaring: false, rng: rngCiv
    };
    sim.civs.push(nc);
    sim.byId.set(id, nc);
    w.stats.civReborn = (w.stats.civReborn || 0) + 1;
    emitHist(sim, 'civ_reborn', year, {
      sig: 3, actors: [id], place: capitalSite.name,
      text: 'Уцелевшие потомки ' + civ.name + ' собираются в племя ' + name + '.',
      extra: { polityId: id, speciesId: sp.id }
    });
  }
  return true;
}

// ---------------------------------------------------------------------------
// Колонизация и контакты
// ---------------------------------------------------------------------------
function tryColonizeSim(sim, civ, year, agg, rng) {
  if (!civ.spacefaring || civ.drive < 0.5) return false; // колонизируют только «звёздные» державы
  if (!tech.knows(civ.techMask, 'colony')) return false;
  if (agg.atWar || agg.adminLoad > 1.25 || agg.pop < sim.tune.colonyMinPop || civ.wealth < sim.tune.colonyMinWealth) return false;
  if (year < civ.lastColonyYear + sim.tune.colonyCooldown) return false;
  if (!rng.chance(sim.tune.colonyChance)) return false;
  const sites = sim.sites;
  const owned = [];
  for (let i = 0; i < civ.provinces.length; i++) owned.push(sites[civ.provinces[i].siteId]);
  let best = -1;
  let bestD = sim.tune.colonyRange + 1;
  for (let pass = 0; pass < 2 && best < 0; pass++) {
    const range = pass === 0 ? sim.tune.colonyRange : sim.tune.colonyRange * 2 + 4;
    bestD = range + 1;
    for (let i = 0; i < sites.length; i++) {
      const s = sites[i];
      if (s.ownerId || s.ruin) continue;
      let dmin = 9999;
      for (let k = 0; k < owned.length; k++) {
        const d = sim.geo.hexDist(owned[k].hex, s.hex);
        if (d < dmin) dmin = d;
      }
      if (dmin < bestD) { bestD = dmin; best = i; }
    }
  }
  if (best < 0) return false;
  const site = sites[best];

  // Контакты с соседями → трения
  const near = [];
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    if (!s.ownerId || s.ownerId === civ.id) continue;
    if (sim.byId.has(s.ownerId) && sim.geo.hexDist(s.hex, site.hex) <= sim.tune.contactRange && near.indexOf(s.ownerId) < 0) near.push(s.ownerId);
  }
  for (let i = 0; i < near.length; i++) addTension(sim, civ.id, near[i], sim.tune.tensionPerContact + rng.int(10));

  site.ownerId = civ.id;
  civ.wealth -= sim.tune.colonyCost;
  let donor = civ.provinces[0];
  for (let i = 1; i < civ.provinces.length; i++) if (civ.provinces[i].pop > donor.pop) donor = civ.provinces[i];
  const take = Math.min(2500, Math.max(0, donor.pop - 5000));
  donor.pop -= take;
  const newPop = Math.max(900, take + 800);
  civ.provinces.push({ siteId: best, kind: 'colony', pop: newPop, foundedYear: year });
  civ.lastColonyYear = year;
  civ.stats.coloniesFounded = (civ.stats.coloniesFounded || 0) + 1;
  sim.world.stats.coloniesFounded = (sim.world.stats.coloniesFounded || 0) + 1;
  emitHist(sim, 'colony_founded', year, {
    sig: 2, actors: [civ.id], place: site.name,
    text: civ.name + ' основывает колонию ' + site.name + '.',
    extra: { polityId: civ.id, planetId: site.planetId }
  });
  return true;
}

// ---------------------------------------------------------------------------
// Год державы
// ---------------------------------------------------------------------------
function updateCiv(sim, civ, year, shock, preset) {
  let agg = computeAggregates(sim, civ);
  const rng = civ.rng;

  // 1. Великая смута: удар по населению и отрыв колоний (в первый год смуты)
  if (shock && year === shock.year) {
    const loss = 0.025 + shock.severity * 0.12;
    for (let i = 0; i < civ.provinces.length; i++) {
      const pr = civ.provinces[i];
      const next = pr.pop * (1 - loss);
      if (next > 50) pr.pop = next;
    }
    const risk = clamp(shock.severity * sim.tune.shockColonyRisk * (0.7 + Math.max(0, agg.adminLoad - 1) * 0.6), 0.05, 0.95);
    for (let i = civ.provinces.length - 1; i >= 1; i--) {
      if (!rng.chance(risk)) continue;
      const prov = civ.provinces.splice(i, 1)[0];
      shock.lostColonies++;
      civ.stability = clamp(civ.stability - 0.04, 0, 1);
      civ.legitimacy = clamp(civ.legitimacy - 0.03, 0, 1);
      const wantRestore = sim.restoreLeft > 0 && year < sim.lastShockYear - 10;
      if ((wantRestore || rng.chance(sim.tune.shockSplinterShare)) && sim.civs.length < sim.tune.maxPolities) {
        let restore = false;
        if (wantRestore) { restore = true; sim.restoreLeft--; }
        spawnSplinter(sim, civ, prov, year, rng, restore);
      } else {
        const site = sim.sites[prov.siteId];
        site.ownerId = 0;
        site.ruin = true;
        ruinSite(sim, site, civ, prov, year, rng, 'shock');
      }
    }
    agg = computeAggregates(sim, civ);
  }

  // 2. Рост населения
  const sp = sim.speciesById.get(civ.speciesId);
  const foodFactor = Math.max(0.15, 1 - agg.foodStress * 1.6);
  const growthBase = 0.012 * sp.mods.growth * (1 + civ.techMods.growth) * (0.5 + 0.5 * civ.stability);
  for (let i = 0; i < civ.provinces.length; i++) {
    const pr = civ.provinces[i];
    const site = sim.sites[pr.siteId];
    let g = growthBase * foodFactor * (1 - pr.pop / site.cap);
    if (g > 0.05) g = 0.05; else if (g < -0.06) g = -0.06;
    const next = pr.pop * (1 + g);
    pr.pop = next > 0 ? next : 0;
  }

  // 3. Наука
  researchCiv(sim, civ, year, agg, preset);

  // 4. Стабильность и легитимность
  let target = 0.52 - agg.foodStress * 0.8 + (civ.wealth >= 0 ? 0.04 : -0.22)
    - Math.max(0, civ.taxRate * 100 - 18) * 0.015
    - Math.max(0, agg.adminLoad - 1) * 0.25
    + (agg.atWar ? -0.05 : 0)
    + (civ.legitimacy - 0.5) * 0.4
    + (civ.ruler.traits.competence - 0.5) * 0.08
    + (civ.techMods.stability || 0) * 0.35
    + preset.stability;
  if (shock) target -= shock.severity * (0.7 + Math.max(0, agg.adminLoad - 1) * 0.5);
  target = clamp(target, 0.05, 0.95);
  civ.stability = clamp(civ.stability + (target - civ.stability) * 0.65, 0, 1);
  civ.legitimacy = clamp(civ.legitimacy + (0.55 - civ.legitimacy) * 0.08, 0, 1);

  // 5. Казна
  civ.wealth += agg.balance;
  if (civ.wealth > 5e6) civ.wealth = 5e6;
  if (civ.wealth < -1e6) civ.wealth = -1e6;

  // 6. Колонизация
  if (!agg.atWar && civ.stability > 0.4) tryColonizeSim(sim, civ, year, agg, rng);

  // 7. Кризисы вне смуты (в смуту дополнительно бьёт паника выше)
  if (civ.stability < 0.20 && civ.provinces.length > 1 && year >= civ.lastSplinterYear + sim.tune.splinterCooldown && rng.chance(sim.tune.splinterChance)) {
    if (splinterSim(sim, civ, year, rng)) civ.lastSplinterYear = year;
  }
  if (civ.alive && civ.stability < 0.08 && rng.chance(sim.tune.collapseChance)) {
    collapseSim(sim, civ, year, rng);
  }

  if (civ.alive) civ.agg = computeAggregates(sim, civ);
}

function updateYear(sim, year, shock, preset) {
  // «Передовые» державы года — две самые населённые; только они могут
  // исследовать технологии эпохи 5 (см. chooseHistTarget).
  const ranked = [];
  for (let i = 0; i < sim.civs.length; i++) {
    const c = sim.civs[i];
    if (!c.alive) continue;
    let pop = 0;
    for (let k = 0; k < c.provinces.length; k++) pop += c.provinces[k].pop;
    ranked.push([pop, c.id]);
  }
  ranked.sort((a, b) => (b[0] - a[0]) || (a[1] - b[1]));
  const leaders = {};
  const leaderSlots = sim.sandbox ? SANDBOX.leaderSlots : 2;
  for (let i = 0; i < ranked.length && i < leaderSlots; i++) leaders[ranked[i][1]] = true;
  sim.era5Leaders = leaders;

  const list = sim.civs.slice();
  for (let i = 0; i < list.length; i++) {
    const civ = list[i];
    if (!civ.alive || !sim.byId.has(civ.id)) continue;
    updateCiv(sim, civ, year, shock, preset);
  }
}

// ---------------------------------------------------------------------------
// Финализация: превращаем историю в мир, совместимый с Engine
// ---------------------------------------------------------------------------
function finalize(sim) {
  const w = sim.world;
  const seed = sim.seed;
  const years = sim.years;
  const dayOpen = years * DAYS;
  w.t = dayOpen * HOURS;
  w.tickSeq = 0;

  const alive = sim.civs.slice().sort((a, b) => a.id - b.id);
  const usedNames = {};
  const speciesById = sim.speciesById;
  const dynastic = (g) => g === 'monarchy' || g === 'theocracy' || g === 'tribe' || g === 'junta';

  for (let ci = 0; ci < alive.length; ci++) {
    const civ = alive[ci];
    const sp = speciesById.get(civ.speciesId);
    let name = civ.name;
    let suffix = 2;
    while (usedNames[name]) { name = civ.name + ' ' + suffix; suffix++; }
    usedNames[name] = true;
    civ.name = name;

    const provs = civ.provinces.slice().sort((a, b) => {
      if (a.kind === 'capital' && b.kind !== 'capital') return -1;
      if (b.kind === 'capital' && a.kind !== 'capital') return 1;
      return a.siteId - b.siteId;
    });
    const provinces = [];
    for (let i = 0; i < provs.length; i++) {
      const pr = provs[i];
      const site = sim.sites[pr.siteId];
      provinces.push({
        id: w.nextProvinceId++,
        name: site.name,
        planetId: site.planetId,
        starIdx: site.starIdx,
        hex: site.hex,
        kind: pr.kind === 'capital' ? 'capital' : 'colony',
        pop: Math.max(50, Math.round(pr.pop)),
        cap: site.cap,
        foodBase: site.foodBase,
        foundedDay: Math.round((pr.foundedYear || 0) * DAYS)
      });
    }

    const rngR = rngFor(seed, 'ph-ruler', civ.id);
    const ruler = rulers.createRuler(rngR, sp, civ.government, dayOpen, dynastic(civ.government) ? civ.ruler.dynasty : undefined);
    ruler.sinceDay = dayOpen - rngR.range(5, 200);
    ruler.termEndDay = rulers.isElected(civ.government) ? dayOpen + rngR.range(12, 95) : 0;

    // Древние враги: только сильные, давние обиды (проигранная война, раскол),
    // не больше двух на державу — иначе в живом мире почти каждый воюет со всеми.
    const rivalPairs = [];
    for (const key in civ.rivals) {
      const rid = +key;
      const weight = civ.rivals[key] || 0;
      if (rid !== civ.id && sim.byId.has(rid) && weight >= sim.tune.rivalKeepWeight) rivalPairs.push([rid, weight]);
    }
    rivalPairs.sort((a, b) => (b[1] - a[1]) || (a[0] - b[0]));
    const rivals = rivalPairs.slice(0, sim.tune.maxRivals).map((x) => x[0]).sort((a, b) => a - b);

    const mask = tech.cloneMask(civ.techMask);
    const polity = {
      id: civ.id,
      name,
      color: sp.color,
      speciesId: civ.speciesId,
      government: civ.government,
      ruler,
      provinces,
      treasury: Math.max(0, Math.round(civ.wealth)),
      taxRate: clamp(round3(civ.taxRate), 0.08, 0.42),
      militaryShare: clamp(round3(civ.militaryShare), 0.15, 0.7),
      stability: clamp(round2(civ.stability), 0.05, 0.98),
      legitimacy: clamp(round2(civ.legitimacy), 0.05, 0.98),
      techMask: mask,
      techMods: tech.modsFor(mask),
      research: {
        targetIdx: civ.research.targetIdx == null ? -1 : civ.research.targetIdx,
        points: Math.max(0, Math.round(civ.research.points || 0))
      },
      summary: economy.emptySummary(),
      diplomacyCooldownUntilDay: 0,
      crisisCooldownUntilDay: 0,
      warWeariness: 0,
      lastColonyDay: Math.max(-60, (civ.lastColonyYear || -1) > 0 ? Math.round(civ.lastColonyYear * DAYS) : -60),
      stats: {
        warsWon: civ.stats.warsWon || 0,
        warsLost: civ.stats.warsLost || 0,
        coloniesFounded: civ.stats.coloniesFounded || 0
      },
      rivals,
      foundedDay: Math.round((civ.foundedYear || 0) * DAYS)
    };
    w.polities.push(polity);
    if (!w.rel[polity.id]) w.rel[polity.id] = {};
  }
  w.nextPolityId = sim.nextCivId + 1;

  // Активные войны на момент открытия (до сводок, чтобы atWar/расходы были верными).
  for (let i = 0; i < sim.wars.length; i++) {
    const sw = sim.wars[i];
    if (!sim.byId.has(sw.a) || !sim.byId.has(sw.b) || sw.a === sw.b) continue;
    w.wars.push({
      id: sw.id, a: sw.a, b: sw.b,
      // Война продолжается с момента открытия мира, а не «висит» годами и не
      // закрывается на первом же тике по лимиту длительности.
      startDay: dayOpen,
      scoreA: Math.round(clamp(sw.scoreA, -100, 100)),
      battles: sw.battles || 0,
      lastBattleScore: Math.round(sw.lastBattleScore || 0),
      reason: sw.reason
    });
  }
  w.nextWarId = sim.nextWarId;

  // Сводки и цели исследований
  const ctx0 = { speciesById };
  for (let i = 0; i < w.polities.length; i++) {
    const p = w.polities[i];
    economy.computePolity(ctx0, w, p, 0, 0);
    // Казна к открытию мира — разумный запас, а не все накопления за 3000 лет:
    // иначе державы начинают живой прогон с миллионами и мгновенно всё скупают.
    const reserveCap = Math.min(sim.tune.treasuryMax, Math.max(2000, p.summary.incomeYear * sim.tune.treasuryYears));
    p.treasury = Math.max(0, Math.min(p.treasury, Math.round(reserveCap)));
    const idx = p.research.targetIdx;
    if (idx == null || idx < 0 || !tech.NODES[idx] || tech.has(p.techMask, idx)) {
      p.research.targetIdx = research.chooseTarget(ctx0, p, rngFor(seed, 'ph-restarget', p.id));
      p.research.points = 0;
    }
  }

  // Отношения
  const rrng = rngFor(seed, 'ph-relations', sim.presetKey);
  for (let i = 0; i < w.polities.length; i++) {
    const A = w.polities[i];
    for (let j = i + 1; j < w.polities.length; j++) {
      const B = w.polities[j];
      const affinity = (A.speciesId === B.speciesId ? 6 : 0) + (A.government === B.government ? 3 : 0);
      let v = rrng.gauss() * 13 + affinity;
      if (A.rivals.indexOf(B.id) >= 0) v -= 32;
      if (B.rivals.indexOf(A.id) >= 0) v -= 20;
      diplomacy.setRel(w, A.id, B.id, clamp(Math.round(v), -85, 55));
    }
  }

  // Фронтир
  for (let i = 0; i < sim.sites.length; i++) {
    const s = sim.sites[i];
    if (s.ownerId || s.ruin) continue;
    w.frontier.push({
      planetId: s.planetId, starIdx: s.starIdx, hex: s.hex, name: s.name,
      typeKey: s.typeKey, hab: s.hab, rich: s.richness, ownerId: 0
    });
  }

  // Легенды о волнах
  w.legends = sim.shocks.map((sh) => ({
    year: sh.year,
    title: 'Волна ' + sh.index + ': ' + capWord(sh.type),
    text: 'Около года ' + sh.year + ' (длилась ' + sh.duration + ' лет) мир пережил бедствие «' + sh.type + '»: колоний потеряно — ' + (sh.lostColonies || 0) + ', новых держав из осколков — ' + (sh.splinters || 0) + ', распавшихся держав — ' + (sh.collapses || 0) + '.'
  }));

  // Гарантия хотя бы одной реликвии: если жребий не дал ни одной, реликвией
  // становится самая старая руина развитой эпохи.
  if (!w.relics.length) {
    let oldest = null;
    for (let i = 0; i < w.ruins.length; i++) {
      const r = w.ruins[i];
      if (r.era >= 3 && (!oldest || r.day < oldest.day)) oldest = r;
    }
    if (oldest) {
      w.relics.push({
        id: w.nextRelicId++, name: 'Реликвия «' + oldest.name + '»', kind: 'archive',
        planetId: oldest.planetId, starIdx: oldest.starIdx, hex: oldest.hex,
        era: oldest.era, civName: oldest.polity, year: Math.round(oldest.day / DAYS)
      });
      w.stats.relics = w.relics.length;
    }
  }

  const lastShock = sim.shocks[sim.shocks.length - 1];
  w.history = {
    years,
    preset: sim.presetKey,
    presetTitle: sim.preset.title,
    waves: sim.shocks.map((sh) => ({
      index: sh.index, year: sh.year, duration: sh.duration, type: sh.type,
      severity: sh.severity, lostColonies: sh.lostColonies || 0,
      splinters: sh.splinters || 0, collapses: sh.collapses || 0
    })),
    lastCollapseYear: lastShock.year,
    lastCollapseAgo: years - lastShock.year,
    speciesTotal: sim.species.length,
    cosmicSpeciesIds: sim.cosmicSpeciesIds,
    cosmicCount: sim.cosmicCount,
    sandbox: !!sim.sandbox,
    historicalScale: sim.tune.historicalScale,
    tune: { colonyRange: sim.tune.colonyRange, shockDuration: sim.tune.shockDuration }
  };

  w.stats.eventsTotal = w.chronicle.length;
  w.stats.shocks = sim.shocks.length;
  w.stats.relics = w.relics.length;
  w.settings.polities = w.polities.length;
  w.species = sim.species;
  return w;
}

// ---------------------------------------------------------------------------
// Метрики стартового мира (для тестов/калибровки)
// ---------------------------------------------------------------------------
function prehistoryMetrics(world) {
  const polities = world.polities;
  const h = world.history || {};
  const eraCounts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let major = 0;
  let minor = 0;
  let maxProv = 0;
  let totalProv = 0;
  let era5 = 0;
  let maxEra = 0;
  const aliveIds = new Set();
  for (const p of polities) aliveIds.add(p.id);
  const cosmicIds = (h.cosmicSpeciesIds || []);
  const cosmicSet = new Set(cosmicIds);
  const cosmicAlive = new Set();
  const spacefaring = new Set();
  const enemies = new Set();
  for (const p of polities) {
    const prov = p.provinces.length;
    totalProv += prov;
    if (prov >= 3) major++; else minor++;
    if (prov > maxProv) maxProv = prov;
    const era = tech.eraOf(p.techMask);
    eraCounts[era] = (eraCounts[era] || 0) + 1;
    if (era > maxEra) maxEra = era;
    if (era >= 5) era5++;
    if (cosmicSet.has(p.speciesId)) {
      cosmicAlive.add(p.speciesId);
      if (tech.knows(p.techMask, 'colony') || prov > 1) spacefaring.add(p.speciesId);
    }
    if (p.rivals && p.rivals.some((id) => aliveIds.has(id) && id !== p.id)) enemies.add(p.id);
  }
  const cosmic = cosmicAlive.size;
  const spacefaringSpecies = spacefaring.size;
  let lowTechSpecies = 0;
  for (const sp of world.species) {
    if (cosmicSet.has(sp.id)) continue;
    let me = 0;
    for (const p of polities) if (p.speciesId === sp.id) { const e = tech.eraOf(p.techMask); if (e > me) me = e; }
    if (me <= 2) lowTechSpecies++;
  }
  const hegemonShare = totalProv > 0 ? round3(maxProv / totalProv) : 0;
  const n = Math.max(1, polities.length);
  return {
    sandbox: !!(world.history && world.history.sandbox),
    species: world.species.length,
    cosmicSpecies: cosmic,
    spacefaringSpecies,
    lowTechSpecies,
    polities: polities.length,
    major,
    minor,
    maxProvinces: maxProv,
    totalProvinces: totalProv,
    hegemonShare,
    byEra: eraCounts,
    maxEra,
    era5Count: era5,
    shareEra2to4: round3((eraCounts[2] + eraCounts[3] + eraCounts[4]) / n),
    shareEra1to4: round3((eraCounts[1] + eraCounts[2] + eraCounts[3] + eraCounts[4]) / n),
    waves: h.waves ? h.waves.length : 0,
    lastCollapseAgo: h.lastCollapseAgo,
    lastCollapseYear: h.lastCollapseYear,
    ruins: world.ruins.length,
    relics: world.relics ? world.relics.length : 0,
    legends: world.legends ? world.legends.length : 0,
    frontierFree: world.frontier.length,
    ancientEnemies: enemies.size,
    warsActive: world.wars.length,
    chronicle: world.chronicle.length,
    events: world.stats.eventsTotal,
    stats: world.stats,
    wavesDetail: h.waves || [],
    timeline: h.timeline || null
  };
}

// ---------------------------------------------------------------------------
// Целевые диапазоны стартового мира (свод/план этапа 1) и их проверка
// ---------------------------------------------------------------------------
const TARGETS = {
  speciesMin: 6, speciesMax: 12,
  cosmicMin: 2, cosmicMax: 4,
  majorMin: 5, majorMax: 10,
  minorMin: 20, minorMax: 40,
  politiesMin: 1, politiesMax: 50,
  era5Min: 1, era5Max: 2,
  shareEra2to4Min: 0.7,
  hegemonMax: 0.35,
  wavesMin: 3, wavesMax: 4,
  collapseAgoMin: 120, collapseAgoMax: 400,
  ruinsMin: 5, relicsMin: 1, enemiesMin: 3,
  legendsMin: 1, frontierMin: 1
};

// Цели мини-песочницы (12×12 гексов, 3–6 держав, 1–2 космических вида).
// Они не заменяют цели большой предыстории, а проверяют, что маленький
// участок получается полноценным: есть державы, руины, фронтир и кризисы.
const SANDBOX_TARGETS = {
  speciesMin: 3, speciesMax: 6,
  cosmicMin: 1, cosmicMax: 2,
  majorMin: 0, majorMax: 6,
  minorMin: 0, minorMax: 6,
  politiesMin: 3, politiesMax: 6,
  era5Min: 0, era5Max: 1,
  shareEra2to4Min: 0.2,
  hegemonMax: 0.8,
  wavesMin: 2, wavesMax: 4,
  collapseAgoMin: 120, collapseAgoMax: 400,
  ruinsMin: 2, relicsMin: 0, enemiesMin: 1,
  legendsMin: 1, frontierMin: 10
};

function metricViolations(m, world) {
  const out = [];
  const isSandbox = !!(m.sandbox || (world && world.history && world.history.sandbox));
  const T = isSandbox ? SANDBOX_TARGETS : TARGETS;
  if (m.species < T.speciesMin || m.species > T.speciesMax) out.push('видов ' + m.species + ' (нужно ' + T.speciesMin + '–' + T.speciesMax + ')');
  if (m.cosmicSpecies < T.cosmicMin || m.cosmicSpecies > T.cosmicMax) out.push('космических видов ' + m.cosmicSpecies + ' (нужно ' + T.cosmicMin + '–' + T.cosmicMax + ')');
  if (m.major < T.majorMin || m.major > T.majorMax) out.push('крупных держав ' + m.major + ' (нужно ' + T.majorMin + '–' + T.majorMax + ')');
  if (m.minor < T.minorMin || m.minor > T.minorMax) out.push('малых держав ' + m.minor + ' (нужно ' + T.minorMin + '–' + T.minorMax + ')');
  if (m.polities < T.politiesMin || m.polities > T.politiesMax) out.push('всего держав ' + m.polities + ' (нужно ' + T.politiesMin + '–' + T.politiesMax + ')');
  if (m.era5Count < T.era5Min || m.era5Count > T.era5Max) out.push('эпоха 5 у ' + m.era5Count + ' держав (нужно ' + T.era5Min + '–' + T.era5Max + ')');
  if (m.shareEra2to4 < T.shareEra2to4Min) out.push('доля эпох 2–4 ' + m.shareEra2to4 + ' (нужно ≥ ' + T.shareEra2to4Min + ')');
  if (m.hegemonShare > T.hegemonMax) out.push('доля гегемона ' + m.hegemonShare + ' (максимум ' + T.hegemonMax + ')');
  if (m.waves < T.wavesMin || m.waves > T.wavesMax) out.push('волн ' + m.waves + ' (нужно ' + T.wavesMin + '–' + T.wavesMax + ')');
  if (!(m.lastCollapseAgo >= T.collapseAgoMin && m.lastCollapseAgo <= T.collapseAgoMax)) out.push('последний коллапс ' + m.lastCollapseAgo + ' лет назад (нужно ' + T.collapseAgoMin + '–' + T.collapseAgoMax + ')');
  if (m.ruins < T.ruinsMin) out.push('руин ' + m.ruins + ' (нужно ≥ ' + T.ruinsMin + ')');
  if (m.relics < T.relicsMin) out.push('реликвий ' + m.relics + ' (нужно ≥ ' + T.relicsMin + ')');
  if (m.ancientEnemies < T.enemiesMin) out.push('держав с древними врагами ' + m.ancientEnemies + ' (нужно ≥ ' + T.enemiesMin + ')');
  if (m.legends < T.legendsMin) out.push('нет легенд');
  if (m.frontierFree < T.frontierMin) out.push('пустой фронтир');
  if (world) {
    for (const p of world.polities) {
      if (tech.knows(p.techMask, 'gravgen')) {
        out.push('у державы ' + p.name + ' открыт gravgen');
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Главная функция
// ---------------------------------------------------------------------------
function generatePrehistory(opts) {
  const o = opts || {};
  const seed = String(o.seed == null ? 'history-1' : o.seed);
  const sandbox = !!o.sandbox;
  const presetKey = PRESETS[o.preset] ? o.preset : 'balanced';
  const preset = PRESETS[presetKey];
  const tune = sandbox ? sandboxTune() : TUNE;
  const years = o.years > 0 ? Math.round(o.years) : TUNE.years;
  const geo = geoMod.createGeo(seed);
  const defaultRegion = sandbox ? SANDBOX.region : DEFAULT_REGION;
  const region = o.region
    ? { col: o.region.col, row: o.region.row, cols: o.region.cols, rows: o.region.rows }
    : { col: defaultRegion.col, row: defaultRegion.row, cols: defaultRegion.cols, rows: defaultRegion.rows };
  const baseRng = sandbox
    ? rngFor(seed, 'ph-sandbox', presetKey, years, region.cols, region.rows)
    : rngFor(seed, 'ph', presetKey, years, region.cols, region.rows);
  const starBudget = o.sampleStars || tune.sampleStars;

  const sites = geo.sampleHabitableInRegion(
    sandbox
      ? rngFor(seed, 'ph-sandbox-sites', region.cols, region.rows, starBudget)
      : rngFor(seed, 'ph-sites', region.cols, region.rows, starBudget),
    region, starBudget);
  const minSites = sandbox ? 40 : 120;
  if (sites.length < minSites) {
    throw new Error('prehistory: слишком мало пригодных миров (' + sites.length + ', нужно ≥ ' + minSites + ')');
  }
  const gcols = geo.galaxy.cols;
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    s.id = i; s.ownerId = 0; s.ruin = false; s.cradle = false;
    s.cap = planetMath.capFor(s.hab);
    s.foodBase = planetMath.foodBaseFor(s.typeKey);
    // кубические координаты гекса ×2 — для быстрых расстояний в предыстории
    const col = s.hex % gcols, row = (s.hex / gcols) | 0;
    s.cx = 2 * col - row + (row & 1);
    s.cz = 2 * row;
  }

  const spMin = sandbox ? SANDBOX.speciesMin : TUNE.speciesMin;
  const spMax = sandbox ? SANDBOX.speciesMax : TUNE.speciesMax;
  let speciesCount = Math.round(o.speciesCount || (spMin + baseRng.int(spMax - spMin + 1)));
  speciesCount = clamp(speciesCount, sandbox ? 3 : 6, Math.min(sandbox ? 6 : 12, sites.length - 10));
  const cosmicCount = sandbox
    ? clamp(1 + baseRng.int(2), SANDBOX.cosmicMin,
      Math.max(SANDBOX.cosmicMin, Math.min(SANDBOX.cosmicMax, speciesCount - 1)))
    : clamp(2 + baseRng.int(3), 2, Math.max(2, Math.min(4, speciesCount - 2)));
  const cradleIdx = pickCradleSites(sites, speciesCount, baseRng, geo, sandbox ? SANDBOX.cradleMinDist : 5);
  const usedNames = {};
  const speciesList = [];
  for (let k = 0; k < speciesCount; k++) {
    const site = sites[cradleIdx[k]];
    site.cradle = true;
    speciesList.push(speciesMod.createSpecies(rngFor(seed, 'species', k + 1), site, k + 1, usedNames));
  }

  const spOrder = [];
  for (let k = 0; k < speciesCount; k++) spOrder.push(k + 1);
  baseRng.shuffle(spOrder);
  const drive = {};
  const cosmicIds = [];
  for (let k = 0; k < spOrder.length; k++) {
    const id = spOrder[k];
    if (k < cosmicCount) { drive[id] = 0.80 + baseRng.next() * 0.20; cosmicIds.push(id); }
    else drive[id] = 0.012 + baseRng.next() * 0.018;
  }
  cosmicIds.sort((a, b) => a - b);

  const sim = {
    seed, years, preset, presetKey, geo, region, sites, species: speciesList,
    speciesById: new Map(), drive, cosmicSpeciesIds: cosmicIds, cosmicCount,
    ctx: null, civs: [], byId: new Map(), tensions: new Map(), wars: [], shocks: [],
    nextCivId: 0, nextWarId: 1, world: null, currentShock: null, timeline: [],
    sandbox, tune
  };
  for (const sp of speciesList) sim.speciesById.set(sp.id, sp);
  sim.ctx = { speciesById: sim.speciesById };

  const world = {
    schema: CONST.SCHEMA,
    name: o.name || (sandbox ? 'Галактика 14400: мини-песочница' : CONST.WORLD_NAME),
    seed,
    mode: 'live',
    t: 0,
    tickSeq: 0,
    nextPolityId: 1,
    nextProvinceId: 1,
    nextEventId: 1,
    nextWarId: 1,
    nextTreatyId: 1,
    nextRuinId: 1,
    nextRelicId: 1,
    nextSpeciesId: speciesCount + 1,
    commandSeq: 0,
    journal: [],
    archive: { events: 0, byType: {}, important: [], importantTotal: 0 },
    settings: {
      polities: 0, region, macroIntervalDays: CONST.MACRO_INTERVAL_DAYS,
      diplomacyRange: CONST.DIPLOMACY_RANGE, frontierRange: CONST.FRONTIER_RANGE,
      preset: presetKey, sandbox
    },
    species: speciesList,
    polities: [],
    rel: {},
    wars: [],
    treaties: [],
    frontier: [],
    ruins: [],
    relics: [],
    chronicle: [],
    lastEvents: [],
    legends: [],
    history: null,
    stats: {
      eventsTotal: 0, macroTicks: 0, warsDeclared: 0, battles: 0, peaces: 0,
      coloniesFounded: 0, techsLearned: 0, collapses: 0, splinters: 0, coups: 0,
      elections: 0, rulerDeaths: 0, famines: 0, shocks: 0, relics: 0, civReborn: 0, unrests: 0
    }
  };
  sim.world = world;
  sim.shocks = makeShockSchedule(baseRng, years, sandbox ? SANDBOX.waves : null);
  sim.lastShockYear = sim.shocks[sim.shocks.length - 1].year;
  sim.era5Slots = sandbox ? SANDBOX.era5Slots : 2;
  sim.era5Discovered = 0;
  // Сколько осколков ранних смут станет новыми крупными державами:
  // чем меньше космических видов, тем больше «восстановившихся» осколков.
  sim.restoreLeft = sandbox
    ? (cosmicCount <= 1 ? 2 : 1)
    : (cosmicCount <= 2 ? 4 : cosmicCount === 3 ? 3 : 2);

  // Первые народы
  for (let k = 0; k < speciesCount; k++) {
    const sp = speciesList[k];
    const siteIdx = cradleIdx[k];
    const site = sites[siteIdx];
    const id = ++sim.nextCivId;
    const rng = rngFor(seed, 'ph-civ', id);
    const gov = choosePrehistGov(rng, sp, preset, drive[sp.id]);
    const name = names.polityName(rng, gov, sp.name, null);
    const ruler = rulers.createRuler(rng, sp, gov, 0);
    const pop = (drive[sp.id] > 0.5 ? 6000 : 4500) + rng.range(0, 3500);
    site.ownerId = id;
    const civ = {
      id, speciesId: sp.id, name, government: gov, color: sp.color, drive: drive[sp.id],
      provinces: [{ siteId: siteIdx, kind: 'capital', pop, foundedYear: 0 }],
      capitalSiteId: siteIdx, techMask: tech.zeroMask(), techMods: tech.zeroMods(),
      research: { targetIdx: -1, points: 0 }, ruler, dynasty: ruler.dynasty,
      wealth: 1200 + rng.range(0, 900), taxRate: 0.18, militaryShare: 0.33,
      stability: 0.62, legitimacy: 0.6, rivals: {},
      stats: { warsWon: 0, warsLost: 0, coloniesFounded: 0 },
      foundedYear: 0, lastColonyYear: -999, alive: true, agg: null, summary: null,
      noWarUntil: 0, lastSplinterYear: -999, spacefaring: drive[sp.id] > 0.5, rng
    };
    sim.civs.push(civ);
    sim.byId.set(id, civ);
    emitHist(sim, 'civ_founded', k * 0.01, {
      sig: 3, actors: [id], place: site.name,
      text: 'Рождение народа: ' + name + ' — вид ' + sp.name + ', строй: ' + CONST.GOV_LABELS[gov] + ', столица: ' + site.name + '.',
      extra: { polityId: id, speciesId: sp.id }
    });
  }

  // Годы
  for (let year = 1; year <= years; year++) {
    let shock = null;
    for (let i = 0; i < sim.shocks.length; i++) {
      const sh = sim.shocks[i];
      if (year >= sh.year && year < sh.year + sh.duration) { shock = sh; break; }
    }
    sim.currentShock = shock;
    if (shock && shock.year === year) {
      world.stats.shocks = (world.stats.shocks || 0) + 1;
      emitHist(sim, 'shock', year, {
        sig: 5,
        text: 'Великая смута «' + shock.type + '», год ' + year + ': бедствие прокатывается по мирам, колонии отпадают, империи трещат.',
        extra: { shock: shock.index, type: shock.type, severity: shock.severity }
      });
    }
    updateYear(sim, year, shock, preset);
    tensionsAndWars(sim, year, preset);
    resolveWars(sim, year);
    if (year % 250 === 0) {
      let topEra = 0;
      let topProv = 0;
      let aliveN = 0;
      for (let i = 0; i < sim.civs.length; i++) {
        const c = sim.civs[i];
        if (!c.alive) continue;
        aliveN++;
        const e = tech.eraOf(c.techMask);
        if (e > topEra) topEra = e;
        if (c.provinces.length > topProv) topProv = c.provinces.length;
      }
      sim.timeline.push({ year, alive: aliveN, topEra, topProv });
    }
  }

  finalize(sim);
  if (o.timeline) world.history.timeline = sim.timeline;
  return world;
}

/** Мини-песочница: та же предыстория, но на маленьком участке 12×12. */
function generateSandbox(opts) {
  return generatePrehistory(Object.assign({}, opts || {}, { sandbox: true }));
}

/** Несколько независимых мини-песочниц (prefix-1 … prefix-N). */
function generateSandboxSet(opts) {
  const o = opts || {};
  const rawCount = o.count == null ? 4 : Number(o.count);
  const count = Math.max(1, Math.round(Number.isFinite(rawCount) ? rawCount : 4));
  const prefix = o.seedPrefix || 'sandbox';
  const out = [];
  for (let i = 1; i <= count; i++) {
    out.push(generateSandbox({
      seed: prefix + '-' + i,
      preset: o.preset,
      years: o.years,
      timeline: o.timeline
    }));
  }
  return out;
}

module.exports = {
  generatePrehistory, generateSandbox, generateSandboxSet,
  prehistoryMetrics, metricViolations, TARGETS, SANDBOX_TARGETS,
  PRESETS, PRESET_KEYS, TUNE, SANDBOX, DEFAULT_REGION
};
