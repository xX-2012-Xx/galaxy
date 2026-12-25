/* ==========================================================================
   Генерация галактики: 144x100 гексов, 5 чёрных дыр со кольцами,
   туманности, метеоритные поля, 32 000 звёзд, 235 000 планет, 30 000 карликов.
   Тела планет создаются лениво (по запросу) — в памяти только то, что нужно.
   ========================================================================== */
(function (root) {
  'use strict';

  const D = (typeof module === 'object' && module.exports) ? require('./data.js') : root.DATA;
  const CFG = D.CONFIG;
  const SQRT3 = Math.sqrt(3);
  const ATMO_INDEX = {};
  D.ATMOSPHERES.forEach((a, i) => { ATMO_INDEX[a.key] = i; });

  // ---------- Имена ----------
  const NAME_A = ['Аль', 'Бел', 'Вег', 'Гал', 'Дор', 'Зен', 'Кас', 'Лир', 'Нор', 'Ор',
    'Пел', 'Рус', 'Сар', 'Тал', 'Фен', 'Хел', 'Цир', 'Шад', 'Эль', 'Юр'];
  const NAME_B = ['дар', 'тар', 'нис', 'рон', 'лия', 'тор', 'нир', 'вей', 'лас', 'мир',
    'гон', 'рит', 'сар', 'тис', 'нус', 'вар', 'лин', 'дор', 'рия', 'кет'];
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
    'XI', 'XII', 'XIII', 'XIV', 'XV'];

  function makeName(rnd) {
    let n = NAME_A[rnd.int(NAME_A.length)] + NAME_B[rnd.int(NAME_B.length)];
    if (rnd.next() < 0.25) n += '-' + (1 + rnd.int(9));
    return n;
  }

  const starNameCache = new Map();
  function starName(seed, idx) {
    const key = seed + ':' + idx;
    if (starNameCache.has(key)) return starNameCache.get(key);
    const r = rngFor(seed, 'starname', idx);
    const n = makeName(r);
    starNameCache.set(key, n);
    return n;
  }

  // ---------- ГПСЧ ----------
  function hashStr(s) {
    let h = 2166136261 >>> 0;
    s = String(s);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }

  function mulberry(a) {
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFor() {
    const parts = Array.prototype.slice.call(arguments);
    let seed = 0;
    for (const p of parts) seed = (Math.imul(seed ^ hashStr(p), 2654435761) >>> 0);
    const next = mulberry(seed || 1);
    return {
      next,
      int: n => Math.floor(next() * n),
      range: (a, b) => a + Math.floor(next() * (b - a + 1)),
      pick: arr => arr[Math.floor(next() * arr.length)],
      shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(next() * (i + 1));
          const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        }
        return arr;
      }
    };
  }

  // ---------- Геометрия ----------
  function hexCenter(col, row, size) {
    return { x: size * SQRT3 * (col + 0.5 * (row & 1)), y: size * 1.5 * row };
  }

  function hexCorners(cx, cy, size) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 30);
      pts.push([cx + size * Math.cos(a), cy + size * Math.sin(a)]);
    }
    return pts;
  }

  function mapSize(cols, rows, size) {
    return { w: size * SQRT3 * (cols + 0.5), h: size * 1.5 * (rows - 1) + 2 * size };
  }

  function offsetToCube(col, row) {
    const x = col - (row - (row & 1)) / 2;
    const z = row;
    return { x, y: -x - z, z };
  }

  function hexDistance(c1, r1, c2, r2) {
    // Быстрая версия без объектов: кубические координаты, умноженные на 2.
    const x1 = 2 * c1 - r1 + (r1 & 1), z1 = 2 * r1;
    const x2 = 2 * c2 - r2 + (r2 & 1), z2 = 2 * r2;
    const dx = x1 - x2, dz = z1 - z2, dy = -dx - dz;
    const ax = dx < 0 ? -dx : dx, ay = dy < 0 ? -dy : dy, az = dz < 0 ? -dz : dz;
    const m = ax > ay ? ax : ay;
    return (m > az ? m : az) / 2;
  }

  const NEIGH = [[+1, 0], [0, -1], [-1, -1], [-1, 0], [-1, +1], [0, +1]];
  const NEIGH_ODD = [[+1, 0], [+1, -1], [0, -1], [-1, 0], [0, +1], [+1, +1]];

  function neighbors(col, row, cols, rows) {
    const del = (row & 1) ? NEIGH_ODD : NEIGH;
    const out = [];
    for (let i = 0; i < 6; i++) {
      const c = col + del[i][0], r = row + del[i][1];
      if (c >= 0 && c < cols && r >= 0 && r < rows) out.push(r * cols + c);
    }
    return out;
  }

  // ---------- Генерация мира ----------
  function generate(seed) {
    const cols = CFG.HEX_W, rows = CFG.HEX_H, nHex = cols * rows;
    const rnd = rngFor(seed, 'galaxy');

    const kind = new Uint8Array(nHex);       // 0 звезда, 1 туманность, 2 метеориты, 3 ЧД
    const bhRing = new Uint8Array(nHex);     // 0 ядро, 1..3 кольца (только для kind=3)
    const bhIndex = new Int8Array(nHex).fill(-1);
    const nebulaDensity = new Uint8Array(nHex);
    const meteorDensity = new Uint8Array(nHex);

    // --- 1. Чёрные дыры: ядро + 3 кольца (6/12/18 гексов) ---
    const bhCenters = [];
    const spots = [
      [0.17, 0.26], [0.73, 0.20], [0.50, 0.54], [0.26, 0.79], [0.82, 0.74]
    ];
    for (let b = 0; b < CFG.BH_COUNT; b++) {
      let placed = false;
      for (let attempt = 0; attempt < 40 && !placed; attempt++) {
        const col = Math.round(spots[b][0] * cols + (rnd.next() - 0.5) * 8);
        const row = Math.round(spots[b][1] * rows + (rnd.next() - 0.5) * 8);
        if (col < 4 || row < 4 || col > cols - 5 || row > rows - 5) continue;
        let far = true;
        for (const c of bhCenters) {
          if (hexDistance(col, row, c.col, c.row) < 30) { far = false; break; }
        }
        if (!far) continue;
        bhCenters.push({ col, row });
        placed = true;
      }
      if (!placed) bhCenters.push({ col: Math.round(spots[b][0] * cols), row: Math.round(spots[b][1] * rows) });
    }

    for (let b = 0; b < bhCenters.length; b++) {
      const c = bhCenters[b];
      for (let dr = -3; dr <= 3; dr++) {
        for (let dc = -3; dc <= 3; dc++) {
          const col = c.col + dc, row = c.row + dr;
          if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
          const dist = hexDistance(col, row, c.col, c.row);
          if (dist > 3) continue;
          const i = row * cols + col;
          kind[i] = D.KIND.BLACKHOLE;
          bhRing[i] = dist;
          bhIndex[i] = b;
        }
      }
    }

    // --- 2. Туманности и метеориты: хаотичные группы по 1-4 гекса ---
    const free = [];
    for (let i = 0; i < nHex; i++) if (kind[i] !== D.KIND.BLACKHOLE) free.push(i);
    rnd.shuffle(free);

    const nebulaClusters = [];
    const meteorClusters = [];

    const growClusters = (total, kindValue, clusters, namePrefix, maxSize) => {
      let left = total;
      let p = 0;
      let guard = 0;
      while (left > 0 && guard++ < 30000) {
        while (p < free.length && kind[free[p]] !== 0) p++;
        if (p >= free.length) break;
        const start = free[p++];
        if (kind[start] !== 0) continue;

        const size = 1 + Math.floor(rnd.next() * maxSize);   // 1..maxSize
        const cells = [start];
        kind[start] = kindValue;
        if (kindValue === D.KIND.NEBULA) nebulaDensity[start] = 90 + rnd.int(120);
        else meteorDensity[start] = 100 + rnd.int(140);
        left--;

        while (cells.length < size && left > 0) {
          const cand = [];
          for (const cell of cells) {
            for (const nb of neighbors(cell % cols, (cell / cols) | 0, cols, rows)) {
              if (kind[nb] === 0 && cand.indexOf(nb) < 0) cand.push(nb);
            }
          }
          if (!cand.length) break;
          const pick = cand[Math.floor(rnd.next() * cand.length)];
          kind[pick] = kindValue;
          if (kindValue === D.KIND.NEBULA) nebulaDensity[pick] = 90 + rnd.int(120);
          else meteorDensity[pick] = 100 + rnd.int(140);
          cells.push(pick);
          left--;
        }

        let sx = 0, sy = 0;
        for (const cell of cells) {
          const c = hexCenter(cell % cols, (cell / cols) | 0, 1);
          sx += c.x; sy += c.y;
        }
        clusters.push({
          cells,
          x: sx / cells.length,
          y: sy / cells.length,
          name: namePrefix + ' ' + makeName(rnd)
        });
      }
    };

    growClusters(CFG.NEBULAE, D.KIND.NEBULA, nebulaClusters, 'Туманность', 4);
    growClusters(CFG.METEORS, D.KIND.METEOR, meteorClusters, 'Пояс', 4);

    // всё оставшееся — звёздные гексы
    let starHexes = 0;
    for (let i = 0; i < nHex; i++) if (kind[i] === 0) starHexes++;

    // --- 3. Звёзды по гексам (0..4), ровно 32 000 ---
    const perHexPool = [];
    [[0, 660], [1, 494], [2, 6553], [3, 3600], [4, 1900]].forEach(([cnt, num]) => {
      for (let k = 0; k < num; k++) perHexPool.push(cnt);
    });
    rnd.shuffle(perHexPool);

    const hexStars = new Uint8Array(nHex);
    const starStart = new Uint32Array(nHex + 1);
    let si = 0, hi = 0;
    for (let i = 0; i < nHex; i++) {
      starStart[i] = si;
      if (kind[i] === D.KIND.STAR) {
        const cnt = perHexPool[hi++] || 0;
        hexStars[i] = cnt;
        si += cnt;
      }
    }
    starStart[nHex] = si;
    const totalStars = si;

    // --- 4. Классы звёзд: ровно по ТЗ ---
    const classQuota = [6720, 4160, 5760, 6080, 3200, 2560, 2240, 1280];
    const classPool = [];
    classQuota.forEach((num, cls) => { for (let k = 0; k < num; k++) classPool.push(cls); });
    rnd.shuffle(classPool);
    const starClass = new Uint8Array(totalStars);
    for (let i = 0; i < totalStars; i++) starClass[i] = classPool[i] || 0;

    // --- 5. Планеты у звёзд: 0..15, ровно 235 000 ---
    const planetsPerStar = new Uint8Array(totalStars);
    {
      let sum = 0;
      for (let i = 0; i < totalStars; i++) { const c = rnd.int(16); planetsPerStar[i] = c; sum += c; }
      // подгоняем к точному числу
      let guard = 0;
      while (sum > CFG.PLANETS && guard++ < 5000000) {
        const i = rnd.int(totalStars);
        if (planetsPerStar[i] > 0) { planetsPerStar[i]--; sum--; }
      }
      while (sum < CFG.PLANETS && guard++ < 10000000) {
        const i = rnd.int(totalStars);
        if (planetsPerStar[i] < 15) { planetsPerStar[i]++; sum++; }
      }
      if (sum !== CFG.PLANETS) throw new Error('Планеты: ' + sum);
    }

    // --- 6. Карликовые планеты: 0..2, ровно 30 000 ---
    const dwarfsPerStar = new Uint8Array(totalStars);
    {
      let sum = 0;
      for (let i = 0; i < totalStars; i++) {
        const r = rnd.next();
        const c = r < 0.28 ? 0 : r < 0.78 ? 1 : 2;
        dwarfsPerStar[i] = c;
        sum += c;
      }
      let guard = 0;
      while (sum > CFG.DWARFS && guard++ < 2000000) {
        const i = rnd.int(totalStars);
        if (dwarfsPerStar[i] > 0) { dwarfsPerStar[i]--; sum--; }
      }
      while (sum < CFG.DWARFS && guard++ < 5000000) {
        const i = rnd.int(totalStars);
        if (dwarfsPerStar[i] < 2) { dwarfsPerStar[i]++; sum++; }
      }
    }

    // --- 7. Типы планет: ровно 235 000 по квотам ---
    const typeQuota = [94000, 45000, 31000, 13000, 27000, 25000];
    const typePool = [];
    typeQuota.forEach((num, t) => { for (let k = 0; k < num; k++) typePool.push(t); });
    rnd.shuffle(typePool);
    const planetType = new Uint8Array(CFG.PLANETS);
    for (let i = 0; i < CFG.PLANETS; i++) planetType[i] = typePool[i];

    // --- 8. Начало планет у каждой звезды ---
    const starPlanetStart = new Uint32Array(totalStars + 1);
    let acc = 0;
    for (let i = 0; i < totalStars; i++) { starPlanetStart[i] = acc; acc += planetsPerStar[i]; }
    starPlanetStart[totalStars] = acc;

    // --- 8b. Порядок в системе: металл и камни у звезды, гиганты — на окраине ---
    // Состав каждой системы сохраняется, меняется только очерёдность орбит.
    {
      const ORDER = [1, 2, 3, 0, 5, 4];   // desert, continental, ocean, metal, solidGiant, gasGiant
      for (let s = 0; s < totalStars; s++) {
        const start = starPlanetStart[s], n = planetsPerStar[s];
        if (n < 2) continue;
        const types = [];
        for (let k = 0; k < n; k++) types.push(planetType[start + k]);
        types.sort((a, b) => ORDER[a] - ORDER[b] || a - b);
        for (let k = 0; k < n; k++) planetType[start + k] = types[k];
      }
    }

    // --- 9. Ленивое создание тел ---
    const starCache = new Map();
    const planetCache = new Map();

    const RAW_POOL = {
      desert:      ['iron', 'copper', 'sand', 'sulfur', 'tungsten', 'gold', 'silver', 'uranium', 'water'],
      continental: ['wood', 'water', 'iron', 'coal', 'oil', 'stone', 'copper', 'zinc'],
      ocean:       ['water', 'hydrogen', 'oxygen', 'oil', 'salt'],
      metal:       ['iron', 'copper', 'aluminum', 'zinc', 'lead', 'tungsten', 'gold', 'silver', 'uranium'],
      gasGiant:    ['hydrogen', 'oxygen', 'sulfur'],
      solidGiant:  ['iron', 'uranium', 'tungsten', 'titaniumOre', 'gold', 'silver'],
      frozen:      ['water', 'hydrogen', 'oxygen', 'iron', 'stone']
    };
    const TYPE_KEYS = ['desert', 'continental', 'ocean', 'metal', 'gasGiant', 'solidGiant', 'frozen'];
    // Пул ресурсов без соли/титановой руды и код «ледяного мира» не меняются —
    // считаем один раз, а не на каждой планете.
    const FILTERED_POOL = {};
    for (const k in RAW_POOL) FILTERED_POOL[k] = RAW_POOL[k].filter(x => x !== 'salt' && x !== 'titaniumOre');
    const FROZEN_CODE = D.PLANET_TYPES.findIndex(t => t.key === 'frozen');

    // ---------- Крупные спутники ----------
    const MOON_META = {
      barren:      { name: 'Пустынный',      color: [150, 146, 140] },
      frozen:      { name: 'Мёрзлый',        color: [198, 224, 246] },
      ocean:       { name: 'Океанический',   color: [84, 148, 220] },
      continental: { name: 'С материками',   color: [104, 168, 128] },
      lava:        { name: 'Лавовый',        color: [224, 112, 58] }
    };

    // газовые гиганты: 0..4 спутника размером 0.2..1.9 лун;
    // планеты земного типа: 14% — 1..2 спутника размером 0.1..1.4 лун
    function makeMoons(planetId, hostType, hostTemp, hostName) {
      const r = rngFor(seed, 'moons', planetId);
      let count = 0;
      if (hostType === 'gasGiant') {
        count = r.int(5);
      } else if (hostType === 'continental' || hostType === 'ocean' || hostType === 'desert'
        || hostType === 'metal' || hostType === 'frozen') {
        if (r.next() < 0.14) count = 1 + r.int(2);
      }

      const out = [];
      for (let i = 0; i < count; i++) {
        const size = hostType === 'gasGiant'
          ? 0.2 + r.next() * 1.7
          : 0.1 + r.next() * 1.3;
        const temp = Math.round(hostTemp + (r.next() - 0.5) * 40);

        let key;
        if (temp >= 300) key = 'lava';
        else if (temp <= -20) key = 'frozen';
        else if (temp > 85) key = 'barren';
        else if (hostType === 'gasGiant') key = r.next() < 0.25 ? 'ocean' : 'barren';
        else {
          const roll = r.next();
          key = roll < 0.5 ? 'barren' : roll < 0.72 ? 'ocean' : 'continental';
        }

        const sizeMoon = Math.round(size * 100) / 100;

        // атмосфера: у тел меньше Луны её не бывает
        let atmo = 0;
        if (sizeMoon >= 1.0) {
          const ar = r.next();
          if (hostType === 'gasGiant' && sizeMoon >= 1.3) {
            atmo = ar < 0.22 ? 4 : ar < 0.65 ? 2 : 0;
          } else {
            atmo = ar < 0.30 ? 2 : 0;
          }
        }

        out.push({
          id: planetId * 10 + i,
          planetId: planetId,
          index: i,
          name: hostName + '–' + String.fromCharCode(97 + i),
          typeKey: key,
          typeName: MOON_META[key].name,
          color: MOON_META[key].color,
          sizeMoon: sizeMoon,
          atmo: atmo,
          temperature: temp
        });
      }
      return out;
    }


    function makePlanet(starIdx, index, isDwarf) {
      const id = starIdx * 20 + index;
      if (planetCache.has(id)) return planetCache.get(id);
      const rndP = rngFor(seed, 'p', starIdx, index, isDwarf ? 'd' : 'p');
      let typeCode = isDwarf ? (rndP.next() < 0.5 ? 3 : 0) : planetType[starPlanetStart[starIdx] + index];
      let ptype = D.PLANET_TYPES[typeCode];
      let tkey = TYPE_KEYS[typeCode];

      const massBase = ptype.mass;
      let mass = Math.round(massBase[0] + rndP.next() * (massBase[1] - massBase[0]));
      if (isDwarf) mass = Math.round(mass * 0.06);   // карлик — маленькое тело
      const massLeft = mass;

      // расстояние и температура: ближние планеты раскалены, дальние — ледяные
      const starInfo = D.STAR_CLASSES[starClass[starIdx]];
      const distance = 0.25 + index * 0.22 + rndP.next() * 0.08;
      const greenhouse = { desert: 40, continental: 15, ocean: 30, metal: 0, gasGiant: 5, solidGiant: -10, frozen: -10 }[tkey] || 0;
      let temp = 278 * Math.pow(starInfo.lum, 0.25) / Math.sqrt(distance) - 273 + greenhouse;
      temp = Math.max(-230, Math.min(1200, Math.round(temp)));

      const pool = FILTERED_POOL[tkey] || FILTERED_POOL.desert;
      const depositCount = 3 + rndP.int(4);
      const deposits = {};
      const chosen = rndP.shuffle(pool.slice()).slice(0, Math.min(depositCount, pool.length));
      for (const key of chosen) deposits[key] = 0.25 + rndP.next() * 1.15;

      // вода на поверхности: океаны — всегда, материки/пустыни — при залежах воды.
      // Выше 100 °C вода уже не держится на поверхности.
      const surfaceWater = temp <= 100 && (tkey === 'ocean'
        || !!(deposits.water && (tkey === 'continental' || tkey === 'desert')));

      // ледяной мир: водный мир, замёрзший ниже −60 °C
      if (!isDwarf && surfaceWater && temp <= -60 && (tkey === 'ocean' || tkey === 'continental')) {
        if (FROZEN_CODE >= 0) {
          typeCode = FROZEN_CODE;
          ptype = D.PLANET_TYPES[FROZEN_CODE];
          tkey = 'frozen';
          // «много воды на поверхности»: вода должна быть и в залежах,
          // иначе подлёдные сценарии биосферы не сработают
          deposits.water = Math.max(deposits.water || 0, 0.8);
        }
      }

      const nameIdx = starIdx + 1;
      const sName = starName(seed, starIdx);
      const name = isDwarf
        ? sName + ' d' + (index - 14)
        : sName + ' ' + (ROMAN[index] || (index + 1));
      const suffix = '';

      const moons = makeMoons(id, tkey, temp, name);

      // атмосфера зависит от температуры: пригодная — только в жидком диапазоне
      const rndA = rngFor(seed, 'atmo', starIdx, index, isDwarf ? 'd' : 'p');
      const atmoRoll = rndA.next();
      const mild = temp >= 0 && temp <= 100;
      let atmo = ATMO_INDEX.none;
      if (isDwarf) {
        atmo = ATMO_INDEX.none;
      } else if (tkey === 'gasGiant') {
        atmo = atmoRoll < 0.7 ? ATMO_INDEX.hydrogen : ATMO_INDEX.methane;
      } else if (tkey === 'solidGiant') {
        atmo = atmoRoll < 0.6 ? ATMO_INDEX.thin : ATMO_INDEX.none;
      } else if (mild) {
        const pBreath = tkey === 'continental' ? 0.6 : tkey === 'ocean' ? 0.52 : tkey === 'desert' ? 0.34 : 0.12;
        atmo = atmoRoll < pBreath ? ATMO_INDEX.breathable
          : atmoRoll < pBreath + 0.2 ? ATMO_INDEX.thin
            : atmoRoll < pBreath + 0.32 ? ATMO_INDEX.toxic : ATMO_INDEX.none;
      } else if (temp > 105) {
        atmo = atmoRoll < 0.55 ? ATMO_INDEX.toxic
          : atmoRoll < 0.85 ? ATMO_INDEX.thin : ATMO_INDEX.none;
      } else {
        atmo = atmoRoll < 0.55 ? ATMO_INDEX.none
          : atmoRoll < 0.88 ? ATMO_INDEX.thin : ATMO_INDEX.toxic;
      }

      // пригодность считается по факту: нужна пригодная атмосфера и жидкая вода
      const breathable = atmo === ATMO_INDEX.breathable;
      const habitable = !isDwarf && breathable && temp >= 0 && temp <= 100
        && tkey !== 'gasGiant' && tkey !== 'solidGiant';

      const planet = {
        id, starIdx, index, isDwarf,
        typeCode, typeKey: ptype.key,
        typeName: isDwarf ? 'Карликовая планета' : ptype.name,
        name,
        mass, massLeft,
        surfaceWater,
        distance, temperature: temp,
        tempMin: Math.round(temp - 12 - Math.abs(temp) * 0.04),
        tempMax: Math.round(temp + 12 + Math.abs(temp) * 0.04),
        hab: habitable ? ptype.hab : 0,
        habitable,
        deposits,
        atmo,
        moons,
        richnessFactor: 1 + (rndP.next() - 0.5) * 0.2
      };
      planetCache.set(id, planet);
      return planet;
    }

    function getStar(starIdx) {
      if (starCache.has(starIdx)) return starCache.get(starIdx);
      const n = planetsPerStar[starIdx];
      const d = dwarfsPerStar[starIdx];
      const planets = [];
      for (let k = 0; k < n; k++) planets.push(makePlanet(starIdx, k, false));
      const dwarfs = [];
      for (let k = 0; k < d; k++) dwarfs.push(makePlanet(starIdx, 15 + k, true));
      const star = {
        index: starIdx,
        name: starName(seed, starIdx),
        classIdx: starClass[starIdx],
        className: D.STAR_CLASSES[starClass[starIdx]].name,
        color: D.STAR_CLASSES[starClass[starIdx]].color,
        temperature: D.STAR_CLASSES[starClass[starIdx]].temp,
        luminosity: D.STAR_CLASSES[starClass[starIdx]].lum,
        planets, dwarfs
      };
      starCache.set(starIdx, star);
      return star;
    }

    function hexStarsList(hexIdx) {
      const out = [];
      const start = starStart[hexIdx], cnt = hexStars[hexIdx];
      for (let k = 0; k < cnt; k++) out.push(start + k);
      return out;
    }

    function planetById(id) {
      const starIdx = Math.floor(id / 20);
      const index = id % 20;
      const star = getStar(starIdx);
      if (index < 15) return star.planets[index] || null;
      return star.dwarfs[index - 15] || null;
    }

    // --- паспортные данные чёрных дыр (название и масса) ---
    const BH_NAMES = [
      'Стрелец A*', 'Центавр A', 'Лебедь X-1', 'Тёмное Сердце',
      'Вихрь Бездны', 'Кровавый Глаз', 'Сингулярность X', 'Пожиратель'
    ];
    const bhInfo = bhCenters.map((c, b) => {
      const r = rngFor(seed, 'bhinfo', b);
      const mass = (1.2 + r.next() * 38) * 1e6;              // масс Солнца
      return {
        name: BH_NAMES[b % BH_NAMES.length],
        mass: mass,
        radiusKm: mass * 2.95,                                // радиус Шварцшильда, км
        discovered: false
      };
    });

    const galaxy = {
      seed: String(seed),
      cols, rows, nHex,
      kind, bhRing, bhIndex, bhCenters, bhInfo,
      nebulaDensity, meteorDensity,
      hexStars, starStart, starClass, planetsPerStar, dwarfsPerStar,
      starPlanetStart, planetType,
      totalStars, starHexes,
      nebulaClusters, meteorClusters,
      getStar, hexStarsList, planetById
    };

    return galaxy;
  }

  // ---------- Геометрия для отрисовки ----------
  function makeGalaxyGeometry(g, size) {
    return {
      size,
      sizeW: mapSize(g.cols, g.rows, size).w,
      sizeH: mapSize(g.cols, g.rows, size).h,
      center: (hexIdx) => hexCenter(hexIdx % g.cols, (hexIdx / g.cols) | 0, size),
      corners: hexCorners
    };
  }

  const API = {
    generate, rngFor, hashStr, hexCenter, hexCorners, mapSize,
    offsetToCube, hexDistance, neighbors, makeGalaxyGeometry
  };

  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.GEN = API;
})(typeof self !== 'undefined' ? self : this);
