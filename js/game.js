/* ==========================================================================
   Игровая логика: время, экономика, колонии, ИИ-фракции, очки, советы.
   Состояние хранится отдельно от галактики: в сейв попадает только то,
   что изменено игрой (колонии, владения, ресурсы), тела планет
   восстанавливаются из сида.
   ========================================================================== */
(function (root) {
  'use strict';

  const D = (typeof module === 'object' && module.exports) ? require('./data.js') : root.DATA;
  const GEN = (typeof module === 'object' && module.exports) ? require('./gen.js') : root.GEN;
  const TRAVEL = (typeof module === 'object' && module.exports) ? require('./travel.js') : root.TRAVEL;
  const BIO = (typeof module === 'object' && module.exports) ? require('./biosphere.js') : root.BIOSPHERE;
  const FAUNA = (typeof module === 'object' && module.exports) ? require('./fauna.js') : root.FAUNA;
  const SHIPS = (typeof module === 'object' && module.exports) ? require('./ships.js') : root.SHIPS;
  const CFG = D.CONFIG;

  const BOT_A = [
    'Клан', 'Дом', 'Синдикат', 'Союз', 'Республика', 'Корпорация', 'Федерация',
    'Династия', 'Совет', 'Альянс', 'Империя', 'Гильдия', 'Консорциум', 'Легион',
    'Пакт', 'Круг', 'Орден', 'Трест', 'Регентство', 'Колония'
  ];
  const BOT_B = [
    'Векс', 'Нор', 'Атлас', 'Керн', 'Тарн', 'Орион', 'Лиры', 'Гелиос', 'Ра', 'Плеяд',
    'Драко', 'Феникс', 'Меркурий', 'Вега', 'Цефей', 'Сириус', 'Кассиопеи', 'Персея', 'Гидра', 'Зенит'
  ];
  const BOT_COLORS = [
    '#ff7a7a', '#ffb066', '#ffe066', '#b6ff66', '#66ffb0', '#66e0ff',
    '#7aa7ff', '#b07aff', '#ff7ad9', '#9aa7b8'
  ];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // ---------- Детерминированный ГПСЧ (mulberry32) ----------
  // Всё случайное в игровом состоянии идёт через state.rngState: один сид +
  // одинаковые действия → одинаковый мир, сейв воспроизводится после загрузки.
  function rand(state) {
    const s = ((state.rngState >>> 0) + 0x6D2B79F5) >>> 0;
    state.rngState = s;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function randInt(state, n) {
    return Math.floor(rand(state) * n);
  }

  function fmt(n) {
    if (!isFinite(n)) return '0';
    if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + ' млрд';
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + ' млн';
    if (Math.abs(n) >= 1e5) return Math.round(n / 1e3) + ' тыс';
    if (Math.abs(n) >= 1000) return (n / 1000).toFixed(1) + ' тыс';
    if (Math.abs(n) >= 100) return String(Math.round(n));
    if (Math.abs(n) >= 10) return n.toFixed(1);
    return n.toFixed(2);
  }

  // ---------- Создание мира ----------
  function createGame(seed) {
    const galaxy = GEN.generate(seed);
    const state = {
      seed: String(seed),
      rngState: GEN.hashStr(String(seed)) >>> 0,
      t: 0,                       // игровые часы
      speed: 1,
      day: 1,
      galaxy,
      player: {
        id: 0, name: 'Игрок', rep: 50,
        race: { env: 'land', size: 'medium' },
        research: 0, techs: {},
        res: {},
        relations: {},            // botId -> -100..100
        wars: {}                  // botId -> true
      },
      bots: [],
      byOwner: new Map(),
      colonies: new Map(),        // planetId -> colony
      owners: new Map(),          // planetId -> factionId
      expeditions: [],
      fleets: [],                 // активные флоты (см. travel.js)
      wrecks: [],                 // обломки
      travelEvents: [],
      queueEvents: [],
      log: [],
      advice: [],
      scoreHistory: [],
      stats: {
        built: 0, colonized: 0, captured: 0,
        maxPop: 0, repLost: 0, decisions: 0
      },
      flags: { aiInheritOffered: true },
      hexMined: {},
      shipEvents: []
    };

    if (SHIPS) SHIPS.ensure(state);

    for (const r of D.RESOURCES) state.player.res[r.key] = 0;
    state.player.res.wood = 140;
    state.player.res.stone = 90;
    state.player.res.food = 220;
    state.player.res.water = 180;
    state.player.res.money = 0;
    state.player.res.steel = 0;

    // космическая фауна: 100 океанических миров и первые миграции
    if (FAUNA) FAUNA.seed(state);

    return state;
  }

  // ---------- Имена и боты ----------
  function botName(i) {
    return BOT_A[i % BOT_A.length] + ' ' + BOT_B[Math.floor(i / BOT_A.length) % BOT_B.length];
  }

  function makeBots(state, count) {
    const bots = [];
    for (let i = 0; i < count; i++) {
      bots.push({
        id: i + 1,
        name: botName(i),
        color: BOT_COLORS[i % BOT_COLORS.length],
        personality: ['trader', 'aggressor', 'isolate'][i % 3],
        credits: 500,
        nextExpand: 0
      });
    }
    state.bots = bots;
  }

  // Родной мир: только материковый или океанический.
  // Водные стартуют в океане, остальные — на материках.
  function homePlanetForRace(race, planet) {
    if (!planet || planet.isDwarf) return false;
    const env = (race && race.env) || 'land';
    if (planet.typeKey === 'ocean') return env === 'water';
    if (planet.typeKey === 'continental') return env !== 'water';
    return false;
  }

  // ---------- Поиск свободной планеты ----------
  function suitablePlanet(state, minHab, race, homeOnly) {
    const g = state.galaxy;
    for (let attempt = 0; attempt < 4000; attempt++) {
      const starIdx = randInt(state, g.totalStars);
      const star = g.getStar(starIdx);
      if (!star.planets.length) continue;
      const p = star.planets[randInt(state, star.planets.length)];
      if (p.hab < minHab) continue;
      if (state.owners.has(p.id)) continue;
      if (race && !habitableForRace(race, p)) continue;
      if (homeOnly && race && !homePlanetForRace(race, p)) continue;
      return p;
    }
    return null;
  }

  // ---------- Старт игры ----------
  function startGame(state, opts) {
    opts = opts || {};
    const bots = opts.bots == null ? 100 : opts.bots;
    makeBots(state, bots);
    seedOwners(state, { playerHome: opts.playerHome !== false });
    return state;
  }

  function makeColony(state, planet, owner, pop, buildings) {
    const col = {
      planetId: planet.id,
      owner,
      pop: pop || 400,
      happiness: 55,
      buildings: buildings || { habitat: 1 },
      queue: [],
      recipe: 'steel',
      founded: state.day,
      massLeft: planet.massLeft,
      lastFood: 0, lastWater: 0, lastPower: 0
    };
    state.colonies.set(planet.id, col);
    state.owners.set(planet.id, owner);
    if (!state.byOwner) state.byOwner = new Map();
    if (!state.byOwner.has(owner)) state.byOwner.set(owner, []);
    state.byOwner.get(owner).push(col);
    return col;
  }

  function reindex(state) {
    state.byOwner = new Map();
    state.colonies.forEach(c => {
      if (!state.byOwner.has(c.owner)) state.byOwner.set(c.owner, []);
      state.byOwner.get(c.owner).push(c);
    });
  }

  function seedOwners(state, opts) {
    opts = opts || {};
    // стартовая колония игрока — только материк или океан
    if (opts.playerHome !== false) {
      const home = suitablePlanet(state, 0.15, state.player.race, true);
      if (home) foundPlayerHome(state, home);
    }
    // колонии ботов
    for (const bot of state.bots) {
      const p = suitablePlanet(state, 0.15, { env: 'land', size: 'medium' });
      if (!p) continue;
      makeColony(state, p, bot.id, 3500, {
        habitat: 3, mine: 1, farm: 1, well: 1, power: 1
      });
      bot.nextExpand = 8 + rand(state) * 10;
    }
  }

  // Основать родную колонию на выбранной планете (после выбора игрока)
  function foundPlayerHome(state, planet) {
    if (!planet || state.owners.has(planet.id)) return null;
    if (!homePlanetForRace(state.player.race, planet)) return null;
    planet.hab = Math.max(planet.hab, 0.9);
    // гарантируем стартовые ресурсы в недрах
    const dep = { coal: 1.0, iron: 1.15, stone: 1.0, water: 1.15, wood: 0.9, copper: 0.8, oil: 0.7, aluminum: 0.7 };
    for (const k in planet.deposits) if (!(k in dep)) dep[k] = planet.deposits[k];
    planet.deposits = dep;
    const col = makeColony(state, planet, 0, 600, {
      habitat: 2, mine: 1, well: 1, farm: 1
    });
    state.player.homePlanet = planet.id;
    pushLog(state, 'Племя основало поселение на ' + planet.name + '. Сид: ' + state.seed, 'info');
    state.advice.push({
      day: 1,
      text: 'Племя только начинает: есть хижины, собиратели, колодец и поле. Постройте «Хижину знаний», чтобы пошли исследования.',
      impact: 'Без знаний нельзя дойти до металлургии и космоса.',
      type: 'advice'
    });
    return col;
  }

  // ---------- Доступ к данным ----------
  function planetOf(state, id) {
    return state.galaxy.planetById(id);
  }

  function colonyAt(state, planetId) {
    return state.colonies.get(planetId) || null;
  }

  function ownerOf(state, planetId) {
    const v = state.owners.get(planetId);
    return v === undefined ? null : v;
  }

  function factionName(state, id) {
    if (id === 0) return 'Вы';
    const b = state.bots[id - 1];
    return b ? b.name : 'Фракция ' + id;
  }

  function factionColor(state, id) {
    if (id === 0) return '#56d8ff';
    const b = state.bots[id - 1];
    return b ? b.color : '#888';
  }

  function playerColonies(state) {
    return state.byOwner.get(0) || [];
  }

  function hasTech(state, key) {
    return !!state.player.techs[key];
  }

  // ---------- Раса ----------
  function raceOf(state) {
    const r = state.player.race || { env: 'land', size: 'medium' };
    const env = D.RACE_ENVS.find(e => e.key === r.env) || D.RACE_ENVS[0];
    const size = D.RACE_SIZES.find(s => s.key === r.size) || D.RACE_SIZES[1];
    const m = {
      production: (env.mods.production || 1) * (size.mods.production || 1),
      science: (env.mods.science || 1) * (size.mods.science || 1),
      growth: (env.mods.growth || 1) * (size.mods.growth || 1),
      build: (env.mods.build || 1),
      scout: (env.mods.scout || 1),
      colonize: env.mods.colonize || {}
    };
    return { env, size, m };
  }

  function colonizeFactor(state, planet) {
    const { m } = raceOf(state);
    const v = m.colonize[planet.typeKey];
    return v || 1;
  }

  function planetHas(planet, key) {
    return !!(planet.deposits && planet.deposits[key]);
  }

  // ---------- Пригодность для жизни ----------
  const HAB_TEMP_MIN = 0;
  const HAB_TEMP_MAX = 100;

  function atmosphereOf(planet) {
    if (!planet || planet.atmo == null) return D.ATMOSPHERES[0];
    return D.ATMOSPHERES[planet.atmo] || D.ATMOSPHERES[0];
  }

  function habitableForRace(race, planet) {
    if (!planet) return false;
    if (planet.temperature < HAB_TEMP_MIN || planet.temperature > HAB_TEMP_MAX) return false;
    if (!atmosphereOf(planet).ok) return false;
    const env = (race && race.env) || 'land';
    const size = (race && race.size) || 'medium';
    if (planet.typeKey === 'continental') return env !== 'water';       // материки — всем, кроме водных
    if (planet.typeKey === 'ocean') return env === 'water' || env === 'hybrid'; // океаны — водным и гибридам
    if (planet.typeKey === 'desert') {                                  // пустыни — малым наземным и гибридам
      const ok = env === 'hybrid' || (env === 'land' && size === 'small');
      return ok && planetHas(planet, 'water');
    }
    return false;
  }

  function habitabilityWhy(race, planet) {
    if (planet.typeKey === 'frozen') return 'Ледяной мир: нужно терраформирование';
    if (planet.typeKey === 'metal') return 'Металлический мир: нужна колония под куполом';
    if (planet.typeKey === 'gasGiant' || planet.typeKey === 'solidGiant') return 'Газовые и твёрдые гиганты непригодны для колонии';
    if (planet.temperature < HAB_TEMP_MIN || planet.temperature > HAB_TEMP_MAX) {
      return 'Температура ' + planet.temperature + ' °C — нужна ' + HAB_TEMP_MIN + '…' + HAB_TEMP_MAX + ' °C';
    }
    const atmo = atmosphereOf(planet);
    if (!atmo.ok) return 'Нет пригодной атмосферы (' + atmo.name + ')';
    const env = (race && race.env) || 'land';
    const size = (race && race.size) || 'medium';
    if (planet.typeKey === 'desert') {
      if (!planetHas(planet, 'water')) return 'Пустыня без воды — жизнь невозможна';
      if (!(env === 'hybrid' || (env === 'land' && size === 'small'))) return 'Пустыни годятся малым наземным и гибридам';
    }
    if (planet.typeKey === 'ocean' && env !== 'water' && env !== 'hybrid') return 'Океаны годятся водным и гибридам';
    if (planet.typeKey === 'continental' && env === 'water') return 'Водным нужны океаны, а не материки';
    if (planet.typeKey !== 'continental') return 'Тип планеты не подходит для жизни';
    return 'Планета непригодна';
  }

  // ---------- Экономика ----------
  function incomeRates(state, col) {
    const planet = planetOf(state, col.planetId);
    const b = col.buildings;
    const rates = {};
    const r = k => (rates[k] = (rates[k] || 0));

    const jobs = totalJobs(col);
    const labor = col.pop * CFG.WORKER_SHARE;
    const laborFactor = jobs > 0 ? Math.min(1, labor / jobs) : 1;

    // энергия
    let demand = 0, genCapacity = 0;
    for (const key in b) {
      const def = D.BUILDINGS[key];
      if (!def) continue;
      demand += (def.power || 0) * b[key];
      if (def.gen) genCapacity += def.gen * b[key];
    }
    let supply = 0;
    if (genCapacity > 0) {
      const wantCoal = (genCapacity / 150) * 5;
      const have = state.player.res.coal || 0;
      const frac = wantCoal > 0 ? Math.min(1, have / wantCoal) : 1;
      supply = genCapacity * frac;
      if (wantCoal > 0) rates.coal = (rates.coal || 0) - wantCoal * frac;
    }
    const powerFactor = demand <= 0 ? 1 : clamp(supply / demand, 0.12, 1);
    rates.electricity = (rates.electricity || 0) + supply - demand;

    const happFactor = clamp(0.72 + col.happiness / 260, 0.5, 1);
    const eff = laborFactor * powerFactor * happFactor

    // шахта: добыча из недр
    const mine = b.mine || 0;
    if (mine > 0 && planet) {
      const keys = Object.keys(planet.deposits)
        .sort((a, b) => planet.deposits[b] - planet.deposits[a])
        .slice(0, 6);
      if (keys.length) {
        const miningBonus = hasTech(state, 'mining') ? 1.3 : 1;
        const total = mine * (D.BUILDINGS.mine.extract || 100) * miningBonus * eff;
        const per = total / keys.length;
        for (const key of keys) {
          const rich = planet.deposits[key];
          let amount = per * rich;
          if (col.massLeft <= 0) break;
          amount = Math.min(amount, col.massLeft);
          if (amount <= 0) break;
          col.massLeft -= amount;
          rates[key] = (rates[key] || 0) + amount;
        }
      }
    }

    // фиксированные добытчики
    for (const key in b) {
      const def = D.BUILDINGS[key];
      if (!def || !def.out) continue;
      const needDeposit = def.key === 'well' ? 'water' : def.key === 'drill' ? 'oil' : def.key === 'sawmill' ? 'wood' : null;
      if (needDeposit && planet && !planetHas(planet, needDeposit)) continue;
      const mult = b[key] * eff;
      for (const outKey in def.out) rates[outKey] = (rates[outKey] || 0) + def.out[outKey] * mult;
      if (def.in) for (const inKey in def.in) rates[inKey] = (rates[inKey] || 0) - def.in[inKey] * mult;
    }

    // заводы и нефтезаводы
    const factory = b.factory || 0;
    if (factory > 0) {
      const rec = D.RECIPES[col.recipe] || D.RECIPES.steel;
      const bonus = hasTech(state, 'industry') ? 1.25 : 1;
      const mult = factory * eff * bonus;
      for (const k in rec.out) rates[k] = (rates[k] || 0) + rec.out[k] * mult;
      for (const k in rec.in) rates[k] = (rates[k] || 0) - rec.in[k] * mult;
    }
    const refinery = b.refinery || 0;
    if (refinery > 0) {
      const rec = D.RECIPES.fuel;
      const mult = refinery * eff;
      for (const k in rec.out) rates[k] = (rates[k] || 0) + rec.out[k] * mult;
      for (const k in rec.in) rates[k] = (rates[k] || 0) - rec.in[k] * mult;
    }

    // налоги и потребление населения
    if (hasTech(state, 'trade')) {
      rates.money = (rates.money || 0) + col.pop * CFG.TAX_PER_POP_HOUR;
    }
    rates.food = (rates.food || 0) - col.pop * CFG.FOOD_PER_POP_HOUR;
    rates.water = (rates.water || 0) - col.pop * CFG.WATER_PER_POP_HOUR;

    // бонус расы к производству
    const prod = raceOf(state).m.production;
    for (const k in rates) if (rates[k] > 0) rates[k] *= prod;

    return { rates, eff, powerFactor, laborFactor, demand, supply, jobs, labor };
  }

  function totalJobs(col) {
    let jobs = 0;
    for (const key in col.buildings) {
      const def = D.BUILDINGS[key];
      if (def) jobs += (def.jobs || 0) * col.buildings[key];
    }
    return jobs;
  }

  function housingOf(col) {
    let h = 0;
    for (const key in col.buildings) {
      const def = D.BUILDINGS[key];
      if (def && def.housing) h += def.housing * col.buildings[key];
    }
    return h;
  }

  // ---------- Шаг времени ----------
  function advance(state, hours) {
    if (!isFinite(hours) || hours <= 0) return;
    let left = hours;
    let guard = 0;
    while (left > 1e-6 && guard++ < 50000) {
      const step = Math.min(1, left);      // считаем экономику по часовым шагам
      economyTick(state, step);
      checkDay(state);
      left -= step;
    }
    // фауна живёт медленнее экономики — обновляем раз за вызов
    if (FAUNA) FAUNA.tick(state, hours);
  }

  // ---------- События флотов ----------
  function processTravelEvents(state) {
    const evs = state.travelEvents;
    if (!evs || !evs.length) return;
    for (const e of evs) {
      const f = e.fleet;
      if (e.type === 'arrived' && f) {
        if (f.mission === 'colonize') {
          const planet = planetOf(state, f.toPlanetId);
          if (planet && !state.owners.has(planet.id)) {
            planet.hab = Math.max(planet.hab, 0.2);
            makeColony(state, planet, f.owner, f.owner === 0 ? 300 : 2500,
              f.owner === 0 ? { habitat: 1 } : { habitat: 2, mine: 1, farm: 1, power: 1 });
            if (f.owner === 0) {
              state.stats.colonized++;
              pushLog(state, '🏙 Колония основана: ' + planet.name + ' (' + planet.typeName + ')', 'colony');
            }
          }
        } else if (f.owner === 0) {
          const planet = planetOf(state, f.toPlanetId);
          pushLog(state, '🚀 Флот прибыл: ' + (planet ? planet.name : 'орбита'), 'expedition');
        }
      } else if (e.type === 'wreck' && f && f.owner === 0) {
        pushLog(state, '💥 Флот потерян: ' + (e.reason || 'авария'), 'expedition');
      } else if (e.type === 'stranded' && f && f.owner === 0) {
        pushLog(state, '⚠ Флот дрейфует без топлива', 'expedition');
      } else if (e.type === 'escaped' && f && f.owner === 0) {
        pushLog(state, '🌀 Флот вырвался из кольца чёрной дыры', 'expedition');
      }
    }
    evs.length = 0;
    state.fleets = state.fleets.filter(f => !(f.done || f.dead));
  }

  function economyTick(state, dt) {
    state.t += dt;

    const cols = state.byOwner.get(0) || [];

    // валовые потоки, чтобы вычислить дефицит
    const totals = {};
    const detail = [];
    for (const col of cols) {
      const info = incomeRates(state, col);
      detail.push({ col, info });
      for (const k in info.rates) totals[k] = (totals[k] || 0) + info.rates[k] * dt;
    }

    // применяем к общему складу (дефицит бьёт по счастью)
    for (const d of detail) {
      const col = d.col;
      for (const k in d.info.rates) {
        const delta = d.info.rates[k] * dt;
        if (delta >= 0) {
          state.player.res[k] = (state.player.res[k] || 0) + delta;
        } else {
          const need = -delta;
          const have = state.player.res[k] || 0;
          if (have >= need) state.player.res[k] = have - need;
          else state.player.res[k] = 0;
        }
      }
    }

    // счастье и население
    for (const d of detail) {
      const col = d.col;
      const foodNet = totals.food || 0;
      const waterNet = totals.water || 0;
      const powerNet = totals.electricity || 0;
      let target = 50;
      if (foodNet > 0) target += 12; else target -= 22;
      if (waterNet > 0) target += 12; else target -= 26;
      if (powerNet > 0 || d.info.demand === 0) target += 8; else target -= 15;
      const housing = housingOf(col);
      if (col.pop > housing) target -= 12;
      target += hasTech(state, 'colony') ? 4 : 0;

      col.happiness = clamp(col.happiness + (target - col.happiness) * 0.05 * dt, 0, 100);

      const hab = Math.max(0.05, (planetOf(state, col.planetId) || { hab: 1 }).hab);
      const room = housing * hab;
      if (col.happiness > 45 && foodNet > 0 && waterNet > 0) {
        col.pop *= 1 + 0.0025 * raceOf(state).m.growth * dt;
      } else if (foodNet < 0 || waterNet < 0) {
        col.pop *= 1 - 0.0009 * dt;
      }
      if (col.pop > room * 1.05) col.pop = Math.max(room * 0.99, col.pop * 0.999);
      col.pop = Math.max(0, col.pop);

      // строительство
      if (col.queue.length) {
        const job = col.queue[0];
        job.left -= dt;
        if (job.left <= 0) {
          col.buildings[job.key] = (col.buildings[job.key] || 0) + 1;
          col.queue.shift();
          state.stats.built++;
          pushLog(state, '🏗 Достроено: ' + (D.BUILDINGS[job.key] ? D.BUILDINGS[job.key].name : job.key) + ' на ' + planetOf(state, col.planetId).name, 'build');
        }
      }

      // исследования
      let lab = col.buildings.lab || 0;
      if (lab > 0) {
        state.player.research += lab * D.BUILDINGS.lab.research * d.info.eff * raceOf(state).m.science * dt;
      }
    }

    // ограничение склада
    const cap = storageCap(state);
    if (cap > 0) {
      for (const k in state.player.res) {
        if (k === 'money' || k === 'bonds' || k === 'stocks') continue;
        const limit = k === 'electricity' ? 2000 : cap;
        if (state.player.res[k] > limit) state.player.res[k] = limit;
      }
    }
    state.player.res.money = Math.max(-5000, state.player.res.money);
    for (const k in state.player.res) if (state.player.res[k] < 0) state.player.res[k] = 0;

    // экспедиции (старый механизм)
    for (let i = state.expeditions.length - 1; i >= 0; i--) {
      const e = state.expeditions[i];
      if (state.t >= e.arriveT) {
        state.expeditions.splice(i, 1);
        finishExpedition(state, e);
      }
    }

    // флоты: движение по трём масштабам
    if (TRAVEL) {
      TRAVEL.advance(state, dt);
      processTravelEvents(state);
    }

    // корабли игрока: миссии разведки
    if (SHIPS) {
      const shipEvs = SHIPS.tick(state);
      if (shipEvs && shipEvs.length) state.shipEvents = (state.shipEvents || []).concat(shipEvs);
    }

    // ИИ
    botTick(state, dt);

    // техника безопасности: не гоняем больше суток за один вызов
    if (state.t - state.lastBotCheck < 0) state.lastBotCheck = state.t;
  }

  function storageCap(state) {
    let cap = 20000;
    state.colonies.forEach(c => {
      if (c.owner !== 0) return;
      if (c.buildings.warehouse) cap += 4000 * c.buildings.warehouse;
    });
    return cap;
  }

  // ---------- Действия игрока ----------
  function canBuild(state, col, key) {
    const def = D.BUILDINGS[key];
    if (!def) return { ok: false, why: 'Нет такой постройки' };
    if (def.tech && !hasTech(state, def.tech)) return { ok: false, why: 'Нужна технология' };
    for (const k in def.cost) {
      if ((state.player.res[k] || 0) < def.cost[k]) {
        return { ok: false, why: 'Не хватает: ' + D.RES_BY_KEY[k].name };
      }
    }
    return { ok: true };
  }

  function build(state, col, key) {
    const check = canBuild(state, col, key);
    if (!check.ok) return check;
    const def = D.BUILDINGS[key];
    for (const k in def.cost) state.player.res[k] -= def.cost[k];
    col.queue.push({ key, left: def.time / raceOf(state).m.build, total: def.time / raceOf(state).m.build });
    pushLog(state, '🏗 Начато строительство: ' + def.name + ' на ' + planetOf(state, col.planetId).name, 'build');
    return { ok: true };
  }

  function buyTech(state, key) {
    const t = D.TECHS.find(x => x.key === key);
    if (!t) return { ok: false, why: 'Нет технологии' };
    if (state.player.techs[key]) return { ok: false, why: 'Уже изучено' };
    if (state.player.research < t.cost) return { ok: false, why: 'Мало очков исследований' };
    state.player.research -= t.cost;
    state.player.techs[key] = true;
    pushLog(state, '🔬 Изучена технология: ' + t.name, 'tech');
    return { ok: true };
  }

  function canColonize(state, planet) {
    if (!planet) return { ok: false, why: 'Планета не найдена' };
    if (planet.hab < 0.15) return { ok: false, why: 'Планета непригодна для колонии' };
    if (state.owners.has(planet.id)) return { ok: false, why: 'Планета уже занята' };
    if (state.expeditions.some(e => e.planetId === planet.id)) return { ok: false, why: 'Туда уже летит экспедиция' };
    if (!habitableForRace(state.player.race, planet)) {
      return { ok: false, why: habitabilityWhy(state.player.race, planet) };
    }
    if (!hasTech(state, 'colony')) return { ok: false, why: 'Нужна технология «Колонизация»' };
    const hasPort = playerColonies(state).some(c => (c.buildings.spaceport || 0) > 0);
    if (!hasPort) return { ok: false, why: 'Нужен космопорт' };
    const cf = colonizeFactor(state, planet);
    // мир с биосферой дешевле: есть вода, органика и кислород; стерильный — дороже
    const lifeK = BIO ? BIO.colonyFactor(BIO.forPlanet(planet, state.seed)) : 1;
    const cost = { money: Math.round(600 * lifeK / cf), steel: Math.round(120 * lifeK / cf), food: Math.round(200 * lifeK / cf) };
    for (const k in cost) if ((state.player.res[k] || 0) < cost[k]) {
      return { ok: false, why: 'Не хватает: ' + D.RES_BY_KEY[k].name + ' (' + cost[k] + ')' };
    }
    // логистика: один космопорт обеспечивает не больше 6 колоний
    const ports = playerColonies(state).reduce((s, c) => s + (c.buildings.spaceport || 0), 0);
    const colonies = playerColonies(state).length;
    if (colonies > 4 + ports * 6) {
      return { ok: false, why: 'Нужен ещё космопорт: он обеспечивает 6 колоний' };
    }
    return { ok: true, cost };
  }

  function colonize(state, planet) {
    const check = canColonize(state, planet);
    if (!check.ok) return check;
    for (const k in check.cost) state.player.res[k] -= check.cost[k];
    const home = nearestColony(state, planet);
    const dist = home ? hexDistancePlanets(state, home, planet) : 4;
    const hours = (2 + dist * 1.4) / colonizeFactor(state, planet);
    state.expeditions.push({ planetId: planet.id, arriveT: state.t + hours, owner: 0 });
    state.stats.decisions++;
    pushLog(state, '🚀 Экспедиция к ' + planet.name + ', прибытие через ' + hours.toFixed(1) + ' ч', 'expedition');
    return { ok: true, hours };
  }

  function nearestColony(state, planet) {
    let best = null, bestD = Infinity;
    state.colonies.forEach(c => {
      if (c.owner !== 0) return;
      const p = planetOf(state, c.planetId);
      if (!p) return;
      const d = hexDistBetween(state, p, planet);
      if (d < bestD) { bestD = d; best = c; }
    });
    return best;
  }

  function hexDistBetween(state, a, b) {
    const ga = state.galaxy;
    const ha = starHexIndex(ga, a.starIdx);
    const hb = starHexIndex(ga, b.starIdx);
    if (ha < 0 || hb < 0) return 6;
    return GEN.hexDistance(ha % ga.cols, (ha / ga.cols) | 0, hb % ga.cols, (hb / ga.cols) | 0);
  }

  function hexDistancePlanets(state, colony, planet) {
    const a = planetOf(state, colony.planetId);
    if (!a) return 4;
    return hexDistBetween(state, a, planet);
  }

  function starHexIndex(galaxy, starIdx) {
    // обратный поиск: звёздный гекс, в котором лежит звезда
    let lo = 0, hi = galaxy.nHex - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const start = galaxy.starStart[mid];
      const end = galaxy.starStart[mid + 1];
      if (starIdx < start) hi = mid - 1;
      else if (starIdx >= end) lo = mid + 1;
      else return mid;
    }
    return -1;
  }

  function finishExpedition(state, e) {
    const planet = planetOf(state, e.planetId);
    if (!planet || state.owners.has(planet.id)) return;
    planet.hab = Math.max(planet.hab, 0.2);
    makeColony(state, planet, e.owner, 300, { habitat: 1 });
    state.stats.colonized++;
    pushLog(state, '🏙 Колония основана: ' + planet.name + ' (' + planet.typeName + ')', 'colony');
  }

  // ---------- Флоты ----------
  function sendFleet(state, spec) {
    if (!TRAVEL) return { ok: false, why: 'Модуль полётов не загружен' };
    return TRAVEL.launch(state, spec);
  }

  // ---------- Дипломатия (упрощённо) ----------
  function relation(state, botId) {
    const v = state.player.relations[botId];
    return v === undefined ? 0 : v;
  }

  function changeRelation(state, botId, delta) {
    state.player.relations[botId] = clamp(relation(state, botId) + delta, -100, 100);
  }

  function requestPermission(state, planet) {
    const owner = ownerOf(state, planet.id);
    if (owner === null || owner === 0) return { ok: false, why: 'Планета свободна' };
    const rel = relation(state, owner);
    const friendly = rel >= 25 || state.player.wars[owner] !== true && rel > 0;
    if (friendly) {
      changeRelation(state, owner, 8);
      const col = state.colonies.get(planet.id);
      if (col) { col.owner = 0; col.pop *= 0.9; }
      state.owners.set(planet.id, 0);
      reindex(state);
      state.player.res.money = Math.max(0, state.player.res.money - 50);
      pushLog(state, '🤝 ' + factionName(state, owner) + ' разрешил заселить ' + planet.name, 'diplomacy');
      return { ok: true, granted: true };
    }
    changeRelation(state, owner, -5);
    pushLog(state, '❌ ' + factionName(state, owner) + ' отказал в заселении ' + planet.name, 'diplomacy');
    return { ok: true, granted: false };
  }

  function forceCapture(state, planet) {
    const owner = ownerOf(state, planet.id);
    if (owner === null) return { ok: false, why: 'Планета свободна' };
    if (owner === 0) return { ok: false, why: 'Это ваша планета' };
    const myScore = scoreOf(state, 0);
    const theirScore = owner === 0 ? myScore : scoreOf(state, owner);
    const success = myScore >= theirScore * 1.15;
    state.player.wars[owner] = true;
    changeRelation(state, owner, -40);
    state.player.rep = clamp(state.player.rep - 25, 0, 100);
    state.stats.repLost += 25;
    state.stats.decisions++;
    if (success) {
      const col = state.colonies.get(planet.id);
      if (col) { col.owner = 0; col.pop *= 0.5; col.happiness = 30; }
      state.owners.set(planet.id, 0);
      reindex(state);
      state.stats.captured++;
      pushLog(state, '⚔ Планета ' + planet.name + ' захвачена силой. Репутация −25, война с ' + factionName(state, owner), 'war');
      return { ok: true, captured: true };
    }
    pushLog(state, '⚔ Атака на ' + planet.name + ' отбита. Репутация −25, война с ' + factionName(state, owner), 'war');
    return { ok: true, captured: false };
  }

  // ---------- ИИ ----------
  function botTick(state, dt) {
    for (const bot of state.bots) {
      bot.nextExpand -= dt;
      if (bot.nextExpand > 0) continue;
      bot.nextExpand = 6 + rand(state) * 14;
      // расширение: ищем свободную планету рядом со своими колониями
      if (rand(state) > 0.5) continue;
      const own = state.byOwner.get(bot.id) || [];
      if (!own.length) continue;
      if (own.length > 24) continue;
      const src = own[randInt(state, own.length)];
      const srcPlanet = planetOf(state, src.planetId);
      if (!srcPlanet) continue;
      const hex = starHexIndex(state.galaxy, srcPlanet.starIdx);
      if (hex < 0) continue;
      const nb = GEN.neighbors(hex % state.galaxy.cols, (hex / state.galaxy.cols) | 0, state.galaxy.cols, state.galaxy.rows);
      if (!nb.length) continue;
      const targetHex = nb[randInt(state, nb.length)];
      const stars = state.galaxy.hexStarsList(targetHex);
      if (!stars.length) continue;
      const star = state.galaxy.getStar(stars[randInt(state, stars.length)]);
      if (!star.planets.length) continue;
      const p = star.planets[randInt(state, star.planets.length)];
      if (state.owners.has(p.id)) continue;
      if (state.fleets.some(f => f.owner === bot.id && f.toPlanetId === p.id && !f.done && !f.dead)) continue;
      if (!habitableForRace({ env: 'land', size: 'medium' }, p)) continue;
      if (TRAVEL) {
        TRAVEL.launch(state, {
          owner: bot.id,
          hull: 'colony',
          fromPlanetId: src.planetId,
          toPlanetId: p.id,
          mission: 'colonize'
        });
      } else {
        makeColony(state, p, bot.id, 2500, { habitat: 2, mine: 1, farm: 1, power: 1 });
      }
    }
  }

  // ---------- Очки ----------
  function scoreOf(state, factionId) {
    let score = 0;
    let pop = 0, cols = 0, builds = 0;
    state.colonies.forEach(c => {
      if (c.owner !== factionId) return;
      cols++;
      pop += c.pop;
      for (const k in c.buildings) builds += c.buildings[k];
    });
    score += cols * 10 + pop / 1000 + builds * 5;
    if (factionId === 0) {
      let techs = 0;
      for (const k in state.player.techs) if (state.player.techs[k]) techs++;
      score += techs * 100 + state.player.research / 100 + state.player.res.money / 500;
    } else {
      score += Math.min(20, cols) * 2;
    }
    return Math.round(score);
  }

  function playerStats(state) {
    let pop = 0, cols = 0, builds = 0, mass = 0;
    state.colonies.forEach(c => {
      if (c.owner !== 0) return;
      cols++;
      pop += c.pop;
      for (const k in c.buildings) builds += c.buildings[k];
      mass += c.massLeft;
    });
    return { pop, cols, builds, mass, score: scoreOf(state, 0) };
  }

  // ---------- Сутки: рейтинг и советы ----------
  function checkDay(state) {
    const day = 1 + Math.floor(state.t / CFG.DAY_HOURS);
    if (day === state.day) return;
    state.day = day;
    const st = playerStats(state);
    state.scoreHistory.push({ day, score: st.score, pop: Math.round(st.pop), cols: st.cols });
    if (state.scoreHistory.length > 400) state.scoreHistory.shift();

    // советы: только про текущее состояние, без прогнозов на недели вперёд
    const totals = netRates(state);
    const add = (text, impact, type) => {
      const recent = state.advice.slice(-16);
      if (recent.some(a => a.text === text && day - a.day < 5)) return;
      state.advice.push({ day, text, impact, type: type || 'advice' });
      if (state.advice.length > 200) state.advice.shift();
    };

    if (totals.food < -0.5) add('Еды не хватает: ' + fmt(totals.food) + ' т/ч. Поля не успевают за населением.', 'Голод снижает счастье и население.');
    if (totals.water < -0.5) add('Воды не хватает: ' + fmt(totals.water) + ' т/ч.', 'Нехватка воды сильнее всего бьёт по счастью.');
    if (hasTech(state, 'electricity') && (totals.electricity || 0) < -0.5) add('Электричества не хватает: ' + fmt(totals.electricity) + ' МВт·ч/ч.', 'Постройки работают вполсилы.');
    if (hasTech(state, 'trade') && state.player.res.money < 1) add('Казна пуста — торговля идёт, но доходов нет.', 'Нечем платить за экспедиции.');

    // люди без дела
    let jobs = 0, labor = 0;
    const mine = state.byOwner.get(0) || [];
    mine.forEach(c => {
      jobs += totalJobs(c);
      labor += c.pop * CFG.WORKER_SHARE;
    });
    if (labor > jobs * 1.6 && labor - jobs > 100) {
      add('Люди без дела: рабочих мест ' + fmt(jobs) + ' на ' + fmt(labor) + ' трудоспособных.', 'Стройте собирателей, поля и мастерские.');
    }

    // жильё
    mine.forEach(c => {
      const housing = housingOf(c);
      if (c.pop > housing * 0.95) {
        const p = planetOf(state, c.planetId);
        add('В поселении ' + (p ? p.name : '') + ' тесно: ' + fmt(Math.round(c.pop)) + ' человек на ' + fmt(housing) + ' мест.', 'Теснота снижает счастье и рост.');
      }
    });

    // истощение недр
    state.colonies.forEach(c => {
      if (c.owner !== 0) return;
      const p = planetOf(state, c.planetId);
      if (!p) return;
      if (c.massLeft / p.mass < 0.2 && (c.buildings.mine || 0) > 0) {
        add('Запасы ' + p.name + ' истощены на ' + Math.round((1 - c.massLeft / p.mass) * 100) + '%.', 'Добыча упадёт — ищи новые планеты.', 'warning');
      }
    });

    // войны
    for (const bid in state.player.wars) {
      if (!state.player.wars[bid]) continue;
      const theirs = scoreOf(state, Number(bid));
      if (theirs > st.score) add('Война с ' + factionName(state, Number(bid)) + ': противник сильнее (' + theirs + ' против ' + st.score + ').', 'Плохая война — попробуй мир или союз.', 'war');
    }

    // автосейв-хук
    state.dirty = true;
  }

  function netRates(state) {
    const totals = {};
    state.colonies.forEach(c => {
      if (c.owner !== 0) return;
      const info = incomeRates(state, c);
      for (const k in info.rates) totals[k] = (totals[k] || 0) + info.rates[k];
    });
    return totals;
  }

  // ---------- Лог ----------
  function pushLog(state, text, type) {
    state.log.push({ t: state.t, day: state.day, text, type: type || 'info' });
    if (state.log.length > 300) state.log.shift();
  }

  // ---------- Сохранение ----------
  function serialize(state) {
    const colonies = [];
    state.colonies.forEach(c => colonies.push(c));
    const owners = [];
    state.owners.forEach((v, k) => owners.push([k, v]));
    return {
      v: 4,
      seed: state.seed, rngState: state.rngState >>> 0,
      t: state.t, day: state.day, speed: state.speed,
      player: state.player,
      bots: state.bots,
      colonies, owners,
      expeditions: state.expeditions,
      fleets: (state.fleets || []).filter(f => f.mission !== 'demo'),
      wrecks: state.wrecks || [],
      log: state.log,
      advice: state.advice,
      scoreHistory: state.scoreHistory,
      stats: state.stats,
      hexMined: state.hexMined,
      ships: state.ships || [],
      scanned: state.scanned || {},
      hexFound: state.hexFound || {},
      shipId: state._shipId || 0,
      fauna: state.fauna
    };
  }

  function deserialize(save) {
    if (!save || typeof save !== 'object' || (save.v !== 2 && save.v !== 3 && save.v !== 4)) return null;
    if (typeof save.seed !== 'string' || !save.player || typeof save.player !== 'object') return null;
    if (!Array.isArray(save.colonies) || !Array.isArray(save.owners) || !Array.isArray(save.bots)) return null;
    if (!Number.isFinite(save.t) || save.t < 0) return null;
    for (const c of save.colonies) {
      if (!c || typeof c !== 'object' || typeof c.planetId !== 'number' || typeof c.owner !== 'number') return null;
    }
    const state = createGame(save.seed);
    state.t = save.t;
    state.day = Number.isFinite(save.day) ? save.day : 1;
    state.rngState = Number.isFinite(save.rngState)
      ? (save.rngState >>> 0)
      : (GEN.hashStr(save.seed + ':save-v' + save.v) >>> 0);
    state.speed = save.speed || 1;
    state.player = save.player;
    state.bots = save.bots;
    state.colonies = new Map();
    for (const c of save.colonies) {
      state.colonies.set(c.planetId, c);
      const p = planetOf(state, c.planetId);
      if (p) p.massLeft = c.massLeft;
    }
    state.owners = new Map(save.owners);
    state.expeditions = save.expeditions || [];
    state.fleets = save.fleets || [];
    state.wrecks = save.wrecks || [];
    state.travelEvents = [];
    state._travelId = 0;
    for (const f of state.fleets) if (f.id > state._travelId) state._travelId = f.id;
    for (const w of state.wrecks) if (w.id > state._travelId) state._travelId = w.id;
    state.log = save.log || [];
    state.advice = save.advice || [];
    state.scoreHistory = save.scoreHistory || [];
    state.stats = save.stats || state.stats;
    state.hexMined = save.hexMined || {};
    state.ships = save.ships || [];
    state.scanned = save.scanned || {};
    state.hexFound = save.hexFound || {};
    state._shipId = save.shipId || 0;
    if (SHIPS) SHIPS.ensure(state);
    if (save.fauna) state.fauna = save.fauna;
    reindex(state);
    return state;
  }

  // ---------- космическая фауна ----------
  function faunaAt(state, planetId) {
    return FAUNA ? FAUNA.at(state, planetId) : null;
  }

  function faunaDescribe(state, planetId) {
    return FAUNA ? FAUNA.describe(state, planetId) : '';
  }

  function faunaHuntOptions(state, planetId) {
    return FAUNA ? FAUNA.huntOptions(state, planetId) : [];
  }

  function huntFauna(state, planetId, kind) {
    return FAUNA ? FAUNA.hunt(state, planetId, kind) : { ok: false, why: 'Фауна не загружена' };
  }

  const API = {
    createGame, startGame, advance, serialize, deserialize,
    foundPlayerHome,
    build, colonize, canColonize, canBuild, buyTech,
    sendFleet, TRAVEL, SHIPS,
    requestPermission, forceCapture,
    colonyAt, ownerOf, factionName, factionColor, relation, changeRelation,
    playerColonies, scoreOf, playerStats, netRates, incomeRates,
    planetOf, starHexIndex, housingOf, totalJobs, storageCap,
    hasTech, fmt, pushLog, clamp, raceOf, colonizeFactor,
    habitableForRace, habitabilityWhy, homePlanetForRace, atmosphereOf,
    faunaAt, faunaDescribe, faunaHuntOptions, huntFauna
  };

  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.GAME = API;
})(typeof self !== 'undefined' ? self : this);
