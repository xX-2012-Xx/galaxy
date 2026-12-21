/* ==========================================================================
   Интерфейс: меню, карта, панели, модальные окна, ввод.
   ========================================================================== */
(function () {
  'use strict';

  const D = window.DATA, GEN = window.GEN, GM = window.GAME;
  const BIO = window.BIOSPHERE;
  const ORIGIN = window.ORIGIN_ANIM;
  const CFG = D.CONFIG;
  const S = 6;
  const SQRT3 = Math.sqrt(3);
  const DETAIL_ZOOM = 2.6;

  const $ = id => document.getElementById(id);
  const canvas = $('map');
  const ctx = canvas.getContext('2d');
  const side = $('side');
  const sideBody = $('sideBody');
  const wallet = $('wallet');
  const speedBox = $('speedBox');
  const dayLabel = $('dayLabel');
  const timeLabel = $('timeLabel');
  const adviceBadge = $('adviceBadge');
  const toastEl = $('toast');

  const view = { camX: 0, camY: 0, zoom: 1, w: 800, h: 600 };
  let state = null;
  let galaxy = null;
  let worldW = 1, worldH = 1;
  let overviewBase = null;
  let overviewFar = null;
  let overviewNear = null;
  let minZoom = 0.3;
  let dpr = Math.min(window.devicePixelRatio || 1, 1.75);
  let dirty = true;
  let rafPending = false;
  let panelMode = null;           // 'hex' | 'colony'
  let panelHex = -1;
  let panelPlanet = -1;
  let lastHud = 0;
  let lastPanel = 0;
  let pointerDown = null;
  let pointers = new Map();
  let pinch = null;
  let planetHexCache = new Map();
  let hexContentCache = new Map();
  let hexObjectHits = [];
  let seenAdvice = 0;
  let userMovedMap = false;

  // уровни карты
  let viewMode = 'global';        // 'global' | 'hex' | 'system'
  let hexViewIdx = -1;
  let sysStarIdx = -1;
  let planetViewPid = -1;        // полноэкранный вид планеты
  let starViewIdx = -1;          // полноэкранный вид звезды
  let animT = 0;
  let hexStarHits = [];
  let fleetHits = [];
  let sysPlanetHits = [];
  let sysMoonHits = [];
  let planetMoonHits = [];
  let hexPanX = 0;
  let hexPanY = 0;

  // камера вида гекса: наклон «стол» + свободное вращение
  let hexYaw = 0;
  let hexZoom = 1;
  let sysYaw = 0;                 // поворот вида звезды
  let sysZoom = 1;                // зум вида звезды
  const HEX_TILT = 0.62;          // сжатие по вертикали (1 = вид сверху)
  const OUTER_RING = 5;           // туманное кольцо: 24 гекса, по 4 на сторону (углы убраны)
  let hexLabels = [];             // подписи, которые рисуем вне 3D-трансформа
  
  let pendingRace = { env: 'land', size: 'medium' };

  // ---------- Утилиты ----------
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const fmt = GM.fmt;

  function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';

  function hexPath(p, cx, cy, size) {
    const pts = GEN.hexCorners(cx, cy, size);
    p.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < 6; i++) p.lineTo(pts[i][0], pts[i][1]);
    p.closePath();
  }

  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  // ---------- Размеры / камера ----------
  function resize() {
    const r = canvas.getBoundingClientRect();
    const w = Math.max(1, r.width), h = Math.max(1, r.height);
    if (w === view.w && h === view.h && canvas.width) return;
    view.w = w; view.h = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    dirty = true;
  }

  function fit() {
    const pad = 30;
    const portrait = view.h > view.w;
    if (portrait) {
      view.zoom = clamp((view.w - 20) / worldW, 0.3, 4);
    } else {
      view.zoom = clamp(Math.min((view.w - pad) / worldW, (view.h - pad) / worldH), 0.3, 4);
    }
    minZoom = view.zoom;          // дальше не отдаляемся: пустоты по краям не будет
    view.camX = worldW / 2;
    view.camY = worldH / 2;
    if (portrait && state && state.player.homePlanet != null) {
      const p = GM.planetOf(state, state.player.homePlanet);
      if (p) {
        const hex = GM.starHexIndex(state.galaxy, p.starIdx);
        if (hex >= 0) {
          const c = GEN.hexCenter(hex % state.galaxy.cols, (hex / state.galaxy.cols) | 0, S);
          view.camX = c.x;
          view.camY = c.y;
        }
      }
    }
    if (portrait) view.camY += view.h * 0.18 / view.zoom;
    clampCamera();
    dirty = true;
  }

  function clampCamera() {
    const vw = view.w / view.zoom, vh = view.h / view.zoom;
    // если карта меньше экрана — держим её по центру
    if (worldW <= vw) view.camX = worldW / 2;
    else view.camX = clamp(view.camX, vw / 2, worldW - vw / 2);
    if (worldH <= vh) view.camY = worldH / 2;
    else view.camY = clamp(view.camY, vh / 2, worldH - vh / 2);
  }

  function zoomAt(sx, sy, factor) {
    const z0 = view.zoom;
    const z1 = clamp(z0 * factor, minZoom, 12);
    if (z1 === z0) return;
    const wx = (sx - view.w / 2) / z0 + view.camX;
    const wy = (sy - view.h / 2) / z0 + view.camY;
    view.zoom = z1;
    view.camX = wx - (sx - view.w / 2) / z1;
    view.camY = wy - (sy - view.h / 2) / z1;
    clampCamera();
    dirty = true;
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - view.w / 2) / view.zoom + view.camX,
      y: (sy - view.h / 2) / view.zoom + view.camY
    };
  }

  // ---------- Обзорная картинка ----------
  const CLASS_BRIGHT = [0.55, 0.55, 0.6, 0.58, 0.8, 0.75, 0.88, 0.92];
  const CLASS_SIZE = [0, -0.15, 0.05, 0, 0.55, 0.4, 0.75, 0.9];

  // декоративное затемнение: крупные «пылевые» волны, чтобы поле не выглядело ковром
  function sceneFade(x, y, W, H) {
    const nx = x / W, ny = y / H;
    const a = Math.sin(nx * 9.1 + 1.7) * Math.sin(ny * 7.3 + 0.4);
    const b = Math.sin(nx * 21.3 - 2.1) * Math.sin(ny * 17.7 + 1.1);
    const c = Math.sin((nx + ny) * 13.7 + 0.9);
    return 0.45 + 0.55 * (0.5 + 0.5 * (0.5 * a + 0.32 * b + 0.18 * c));
  }

  function hexCenterOf(i) {
    return GEN.hexCenter(i % galaxy.cols, (i / galaxy.cols) | 0, S);
  }

  function buildDust(ctx2, W, H) {
    // крупные облака пыли: светлые и тёмные, чтобы космос не был однородным
    const rnd = GEN.rngFor(galaxy.seed, 'dust');
    for (let i = 0; i < 26; i++) {
      const x = rnd.next() * W, y = rnd.next() * H;
      const r = 60 + rnd.next() * 220;
      const light = rnd.next() > 0.45;
      const g = ctx2.createRadialGradient(x, y, 0, x, y, r);
      if (light) {
        g.addColorStop(0, 'rgba(80,110,190,0.055)');
        g.addColorStop(0.6, 'rgba(50,70,140,0.03)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        g.addColorStop(0, 'rgba(2,3,8,0.28)');
        g.addColorStop(0.7, 'rgba(2,3,8,0.12)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
      }
      ctx2.fillStyle = g;
      ctx2.beginPath(); ctx2.arc(x, y, r, 0, 6.2832); ctx2.fill();
    }
  }

  function buildOverview() {
    const W = Math.ceil(worldW), H = Math.ceil(worldH);
    const make = () => {
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      return cv;
    };
    const base = make();
    const o = base.getContext('2d');
    const KIND = D.KIND;

    o.fillStyle = '#03040a';
    o.fillRect(0, 0, W, H);

    // общее свечение диска
    const core = o.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.55);
    core.addColorStop(0, 'rgba(70,95,160,0.14)');
    core.addColorStop(0.5, 'rgba(35,50,95,0.07)');
    core.addColorStop(1, 'rgba(0,0,0,0)');
    o.fillStyle = core;
    o.fillRect(0, 0, W, H);

    buildDust(o, W, H);

    // далёкий фон: мелкие белые точки по всем гексам, кроме ЧД и колец 1–2
    for (let i = 0; i < galaxy.nHex; i++) {
      if (galaxy.kind[i] === KIND.BLACKHOLE && galaxy.bhRing[i] <= 2) continue;
      const h = (Math.imul(i + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
      const c = hexCenterOf(i);
      const count = 1;
      for (let k = 0; k < count; k++) {
        const h2 = (Math.imul(h ^ (k + 1), 1597334677) >>> 0);
        const dx = (((h2 & 255) / 255) - 0.5) * S * 1.25;
        const dy = ((((h2 >>> 8) & 255) / 255) - 0.5) * S * 1.25;
        o.fillStyle = 'rgba(200,220,255,' + (0.07 + ((h2 >>> 16) & 63) / 63 * 0.13) + ')';
        o.beginPath();
        o.arc(c.x + dx, c.y + dy, 0.4 + ((h2 >>> 22) & 31) / 31 * 0.55, 0, 6.2832);
        o.fill();
      }
    }

    o.globalCompositeOperation = 'lighter';

    // туманности: одно облако на группу гексов
    for (const cl of galaxy.nebulaClusters) {
      const x = cl.x * S, y = cl.y * S;
      const r = 14 + cl.cells.length * 9;
      const a = 0.16;
      const haze = o.createRadialGradient(x, y, 0, x, y, r);
      haze.addColorStop(0, 'rgba(130,95,235,' + (a * 0.75) + ')');
      haze.addColorStop(0.5, 'rgba(95,65,195,' + (a * 0.35) + ')');
      haze.addColorStop(1, 'rgba(60,35,140,0)');
      o.fillStyle = haze;
      o.beginPath(); o.arc(x, y, r, 0, 6.2832); o.fill();
    }

    // метеоритные поля: астероиды вокруг центра группы
    for (const cl of galaxy.meteorClusters) {
      const x = cl.x * S, y = cl.y * S;
      const h = (Math.imul(cl.cells[0] + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
      const count = 6 + cl.cells.length * 4;
      for (let k = 0; k < count; k++) {
        const a1 = ((h >>> (k % 20)) & 255) / 255 * 6.2832;
        const r1 = 3 + ((h >>> ((k * 3) % 20)) & 63) / 63 * (7 + cl.cells.length * 3);
        o.fillStyle = 'rgba(205,170,130,' + (0.35 + (k % 3) * 0.1) + ')';
        o.beginPath();
        o.arc(x + Math.cos(a1) * r1, y + Math.sin(a1) * r1, 0.7 + (k % 2) * 0.6, 0, 6.2832);
        o.fill();
      }
    }
    o.globalCompositeOperation = 'source-over';

    // чёрные дыры (рисуем только ядра)
    for (let i = 0; i < galaxy.nHex; i++) {
      if (galaxy.kind[i] !== KIND.BLACKHOLE || galaxy.bhRing[i] !== 0) continue;
      const c = hexCenterOf(i);
      const halo = o.createRadialGradient(c.x, c.y, 2, c.x, c.y, 16);
      halo.addColorStop(0, 'rgba(150,90,255,0.30)');
      halo.addColorStop(0.5, 'rgba(110,60,220,0.14)');
      halo.addColorStop(1, 'rgba(80,40,180,0)');
      o.fillStyle = halo;
      o.beginPath(); o.arc(c.x, c.y, 16, 0, 6.2832); o.fill();
      o.fillStyle = '#000000';
      o.beginPath(); o.arc(c.x, c.y, 3.2, 0, 6.2832); o.fill();
      o.strokeStyle = 'rgba(255,155,70,0.9)';
      o.lineWidth = 1.4;
      o.beginPath(); o.arc(c.x, c.y, 4.2, 0, 6.2832); o.stroke();
    }

    // виньетка
    o.save();
    o.translate(W / 2, H / 2);
    o.scale(1, H / W);
    const vg = o.createRadialGradient(0, 0, W * 0.2, 0, 0, W * 0.6);
    vg.addColorStop(0, 'rgba(3,4,10,0)');
    vg.addColorStop(0.62, 'rgba(3,4,10,0.20)');
    vg.addColorStop(0.85, 'rgba(2,3,8,0.58)');
    vg.addColorStop(1, 'rgba(2,3,8,0.92)');
    o.fillStyle = vg;
    o.fillRect(-W, -W, W * 2, W * 2);
    o.restore();

    // ---- звёзды: прежний вид ----
    const near = make();
    const nctx = near.getContext('2d');
    nctx.globalCompositeOperation = 'lighter';

    const far = make();

    for (let i = 0; i < galaxy.nHex; i++) {
      if (galaxy.kind[i] !== KIND.STAR) continue;
      const n = galaxy.hexStars[i];
      if (!n) continue;
      const c = hexCenterOf(i);
      const s0 = galaxy.starStart[i];
      const fade = sceneFade(c.x, c.y, W, H);

      for (let k = 0; k < n; k++) {
        const cls = galaxy.starClass[s0 + k];
        const pt = starPoint(i, k, n, c.x, c.y);

        const bright = Math.min(1, CLASS_BRIGHT[cls] * fade * 1.15);
        const col = D.STAR_CLASSES[cls].color;

        const sp = starSprite(col, false);
        const sz = 2.4 + CLASS_SIZE[cls] * 1.6 + bright * 0.8;
        nctx.globalAlpha = 0.55 + bright * 0.4;
        nctx.drawImage(sp, pt.x - sz / 2, pt.y - sz / 2, sz, sz);
        nctx.globalAlpha = 1;
      }
    }

    overviewBase = base;
    overviewNear = near;
    overviewFar = far;
  }

  // ---------- Гекс планеты ----------
  function planetHex(planet) {
    if (planetHexCache.has(planet.starIdx)) return planetHexCache.get(planet.starIdx);
    const hx = GM.starHexIndex(galaxy, planet.starIdx);
    planetHexCache.set(planet.starIdx, hx);
    return hx;
  }

  function ownerColor(pid) {
    const owner = state.owners.get(pid);
    if (owner === undefined) return null;
    return GM.factionColor(state, owner);
  }

  // ---------- Отрисовка ----------
  function visibleRange() {
    const vw = view.w / view.zoom, vh = view.h / view.zoom;
    return {
      x0: view.camX - vw / 2, y0: view.camY - vh / 2,
      x1: view.camX + vw / 2, y1: view.camY + vh / 2
    };
  }

  function collectVisible() {
    const r = visibleRange();
    const rowH = 1.5 * S, colW = SQRT3 * S;
    const r0 = Math.max(0, Math.floor(r.y0 / rowH) - 1);
    const r1 = Math.min(galaxy.rows - 1, Math.ceil(r.y1 / rowH) + 1);
    const out = [];
    for (let row = r0; row <= r1; row++) {
      const shift = (row & 1) ? colW / 2 : 0;
      const c0 = Math.max(0, Math.floor((r.x0 - shift) / colW) - 1);
      const c1 = Math.min(galaxy.cols - 1, Math.ceil((r.x1 - shift) / colW) + 1);
      for (let c = c0; c <= c1; c++) out.push(row * galaxy.cols + c);
    }
    return out;
  }

  // Позиция звезды внутри гекса: слоты, повёрнутые на случайный угол,
  // чтобы звёзды не пересекались и не стояли правильной сеткой
  function starHash(a, b) {
    let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  const STAR_LAYOUTS = [
    [[0, 0]],
    [[0, -0.34], [0, 0.34]],
    [[0, -0.38], [-0.33, 0.22], [0.33, 0.22]],
    [[-0.30, -0.30], [0.30, -0.30], [-0.30, 0.30], [0.30, 0.30]]
  ];

  function starPoint(hexIdx, k, count, cx, cy) {
    const layout = STAR_LAYOUTS[Math.max(1, Math.min(4, count)) - 1];
    const base = layout[k] || layout[0];
    const h1 = starHash(hexIdx, 1);
    const h2 = starHash(hexIdx, k + 7);
    const rot = ((h1 & 1023) / 1023) * 6.2832;
    const jx = (((h2 & 63) / 63) - 0.5) * 0.07;
    const jy = ((((h2 >>> 6) & 63) / 63) - 0.5) * 0.07;
    const x = (base[0] + jx) * S;
    const y = (base[1] + jy) * S;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos };
  }

  function drawOverview() {
    // buildOverview() выполняется отложенно: до него обзорных холстов ещё нет
    if (!overviewBase || !overviewFar || !overviewNear) {
      ctx.fillStyle = '#04050a';
      ctx.fillRect(0, 0, view.w, view.h);
      return;
    }
    ctx.imageSmoothingEnabled = true;
    const z = view.zoom;
    ctx.drawImage(overviewBase, 0, 0, worldW, worldH);
    const k = clamp((z - 0.95) / 0.3, 0, 1);
    ctx.globalAlpha = (1 - k) * 0.9;
    ctx.drawImage(overviewFar, 0, 0, worldW, worldH);
    ctx.globalAlpha = 0.35 + 0.65 * k;
    ctx.drawImage(overviewNear, 0, 0, worldW, worldH);
    ctx.globalAlpha = 1;
  }

  function drawDetail() {
    const list = collectVisible();
    const KIND = D.KIND;
    const lw = 1 / view.zoom;
    const fills = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    const grid = new Path2D();
    const centers = new Float32Array(list.length * 2);

    for (let n = 0; n < list.length; n++) {
      const i = list[n];
      const c = GEN.hexCenter(i % galaxy.cols, (i / galaxy.cols) | 0, S);
      centers[2 * n] = c.x; centers[2 * n + 1] = c.y;
      hexPath(fills[galaxy.kind[i]], c.x, c.y, S * 0.97);
      hexPath(grid, c.x, c.y, S * 0.99);
    }

    const base = ['#0a1220', '#170f2b', '#141110', '#05030a'];
    for (let k = 0; k < 4; k++) { ctx.fillStyle = base[k]; ctx.fill(fills[k]); }

    // чёрные дыры: точные гексы, без кругов, вылезающих на соседние звёзды
    for (let n = 0; n < list.length; n++) {
      const i = list[n];
      if (galaxy.kind[i] !== KIND.BLACKHOLE) continue;
      const cx = centers[2 * n], cy = centers[2 * n + 1];
      const ring = galaxy.bhRing[i];
      const hp = new Path2D();
      hexPath(hp, cx, cy, S * 0.96);
      ctx.fillStyle = ring === 0 ? '#000' : ring <= 2 ? 'rgba(18,6,34,0.9)' : 'rgba(40,22,82,0.75)';
      ctx.fill(hp);
      if (ring === 0) {
        ctx.strokeStyle = 'rgba(255,150,70,0.9)';
        ctx.lineWidth = lw * 2.4;
        ctx.beginPath(); ctx.arc(cx, cy, S * 0.72, 0, 6.2832); ctx.stroke();
      } else if (ring === 3) {
        ctx.strokeStyle = 'rgba(160,110,255,0.35)';
        ctx.lineWidth = lw * 1.4;
        ctx.stroke(hp);
      }
    }

    ctx.strokeStyle = 'rgba(120,170,255,0.10)';
    ctx.lineWidth = lw;
    ctx.stroke(grid);

    for (let n = 0; n < list.length; n++) {
      const i = list[n];
      const k = galaxy.kind[i];
      const cx = centers[2 * n], cy = centers[2 * n + 1];

      if (k === KIND.NEBULA) {
        const a = 0.14 + (galaxy.nebulaDensity[i] / 255) * 0.26;
        const R = S * 1.55;
        const neb = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
        neb.addColorStop(0, 'rgba(165,135,255,' + (a * 0.85) + ')');
        neb.addColorStop(0.45, 'rgba(120,85,225,' + (a * 0.45) + ')');
        neb.addColorStop(1, 'rgba(80,55,170,0)');
        ctx.fillStyle = neb;
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();
      } else if (k === KIND.METEOR) {
        ctx.fillStyle = 'rgba(215,190,155,0.6)';
        for (let b = 0; b < 6; b++) {
          const ang = b * 1.9 + i;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(ang) * 3.3, cy + Math.sin(ang) * 3.3, 0.55, 0, 6.2832);
          ctx.fill();
        }
      } else if (k === KIND.STAR) {
        const cnt = galaxy.hexStars[i];
        if (!cnt) continue;
        const s0 = galaxy.starStart[i];
        const rBase = cnt === 1 ? 1.15 : 0.8;
        const pts = [];

        // лёгкий детерминированный разброс, чтобы звёзды не стояли по сетке
        for (let kk = 0; kk < cnt; kk++) {
          const pt = starPoint(i, kk, cnt, cx, cy);
          pts.push({ x: pt.x, y: pt.y, cls: galaxy.starClass[s0 + kk] });
        }

        ctx.globalCompositeOperation = 'lighter';
        for (const q of pts) {
          ctx.fillStyle = rgba(hexToRgb(D.STAR_CLASSES[q.cls].color), 0.08);
          ctx.beginPath(); ctx.arc(q.x, q.y, rBase * 1.8, 0, 6.2832); ctx.fill();
        }
        ctx.globalCompositeOperation = 'source-over';
        for (const q of pts) {
          ctx.fillStyle = D.STAR_CLASSES[q.cls].color;
          ctx.beginPath(); ctx.arc(q.x, q.y, rBase, 0, 6.2832); ctx.fill();
        }
      }
    }

    drawSelection();
  }

  function drawSelection() {
    if (panelMode !== 'hex' || panelHex < 0) return;
    const c = GEN.hexCenter(panelHex % galaxy.cols, (panelHex / galaxy.cols) | 0, S);
    const p = new Path2D();
    hexPath(p, c.x, c.y, S * 0.92);
    ctx.strokeStyle = 'rgba(86,216,255,0.95)';
    ctx.lineWidth = 2 / view.zoom;
    ctx.stroke(p);
  }

  // владения: точки планет
  function drawOwners() {
    const r = visibleRange();
    const rad = Math.max(0.22, 2.6 / view.zoom);

    state.owners.forEach((owner, pid) => {
      const hex = planetHexById(pid);
      if (hex < 0) return;
      const c = GEN.hexCenter(hex % galaxy.cols, (hex / galaxy.cols) | 0, S);
      if (c.x < r.x0 - 12 || c.x > r.x1 + 12 || c.y < r.y0 - 12 || c.y > r.y1 + 12) return;
      const pos = planetDotPos(pid, c);
      const color = GM.factionColor(state, owner);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.12;
      ctx.beginPath(); ctx.arc(pos.x, pos.y, rad * 2.0, 0, 6.2832); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(pos.x, pos.y, rad, 0, 6.2832); ctx.fill();
    });
  }

  function planetHexById(pid) {
    const pl = galaxy.planetById(pid);
    if (!pl) return -1;
    return planetHex(pl);
  }

  const GOLDEN = 2.39996323;
  function planetOffset(pid, c) {
    const a = pid * GOLDEN;
    const rr = 1.15 + (pid % 3) * 0.5;
    return { x: c.x + Math.cos(a) * rr, y: c.y + Math.sin(a) * rr };
  }
  function planetDotPos(pid, c) { return planetOffset(pid, c); }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#04050a';
    ctx.fillRect(0, 0, view.w, view.h);
    if (!state) return;

    if (viewMode === 'hex') { drawHexView(); return; }
    if (viewMode === 'system') { drawSystemView(); return; }
    if (viewMode === 'planet') { drawPlanetView(); return; }
    if (viewMode === 'star') { drawStarView(); return; }

    ctx.save();
    ctx.translate(view.w / 2, view.h / 2);
    ctx.scale(view.zoom, view.zoom);
    ctx.translate(-view.camX, -view.camY);
    if (view.zoom >= DETAIL_ZOOM) drawDetail();
    else drawOverview();
    if (view.zoom < DETAIL_ZOOM) drawSelection();
    ctx.restore();
  }

  // ======================================================================
  //  Уровень «Гекс»: 61 родной мини-гекс + 24 туманных по краям, звёзды
  // ======================================================================
  const HEX_VIEW_RINGS = 4;
  // мини-клетки, в которых стоят звёзды гекса (совпадает с drawHexView)
  const STAR_SPOTS = [[0, 0], [2, 0], [-1, 2], [1, -2]];

  // Раскладка мини-сетки «flat-top»: у большого гекса на игрока смотрит угол,
  // а каждая сторона из 4 туманных клеток выходит ровно в ОДИН соседний гекс
  // (в «pointy-top» сторона смотрела в стык двух соседей и делилась 2+2).
  function axialToScreen(q, r, R, cx, cy) {
    return { x: cx + R * 1.5 * q, y: cy + R * SQRT3 * (r + q / 2) };
  }

  // Вершины плоского гекса (слева/справа), в отличие от GEN.hexCorners
  function hexCornersFlat(cx, cy, size) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i);
      pts.push([cx + size * Math.cos(a), cy + size * Math.sin(a)]);
    }
    return pts;
  }

  // --- проекция «наклонённый стол» ---------------------------------------
  // Точка в мире (плоскость стола) -> экран. Камера всегда смотрит в (cx,cy).
  function projectPoint(x, y, cx, cy) {
    const ca = Math.cos(hexYaw), sa = Math.sin(hexYaw);
    const dx = x - cx, dy = y - cy;
    return {
      x: cx + (dx * ca - dy * sa) * hexZoom,
      y: cy + (dx * sa + dy * ca) * hexZoom * HEX_TILT
    };
  }

  // экран -> мир
  function unprojectPoint(x, y, cx, cy) {
    const ca = Math.cos(hexYaw), sa = Math.sin(hexYaw);
    const dx = (x - cx) / hexZoom;
    const dy = (y - cy) / (hexZoom * HEX_TILT);
    return { x: cx + dx * ca + dy * sa, y: cy - dx * sa + dy * ca };
  }

  function applyHexCam(cx, cy) {
    const ca = Math.cos(hexYaw), sa = Math.sin(hexYaw);
    ctx.translate(cx, cy);
    ctx.transform(ca * hexZoom, sa * hexZoom * HEX_TILT, -sa * hexZoom, ca * hexZoom * HEX_TILT, 0, 0);
    ctx.translate(-cx, -cy);
  }

  // мир -> осевые координаты мини-сетки
  function worldToAxial(x, y, cx, cy, R) {
    const u = (x - cx) / R, v = (y - cy) / R;
    const qf = (2 / 3) * u;
    const rf = v / SQRT3 - u / 3;
    return axialRound(qf, rf);
  }

  function axialRound(qf, rf) {
    let xf = qf, zf = rf, yf = -xf - zf;
    let rx = Math.round(xf), ry = Math.round(yf), rz = Math.round(zf);
    const dx = Math.abs(rx - xf), dy = Math.abs(ry - yf), dz = Math.abs(rz - zf);
    if (dx > dy && dx > dz) rx = -ry - rz;
    else if (dy > dz) ry = -rx - rz;
    else rz = -rx - ry;
    return { q: rx, r: rz };
  }

  // клетки туманного кольца (радиус OUTER_RING) и их соседний большой гекс.
  // Углы (две координаты на радиусе) не создаём: иначе клетка попадает
  // сразу в два сектора и ломает логику переходов.
  function buildOuterRing(cx, cy, R) {
    const out = [];
    const nbs = GEN.neighbors(hexViewIdx % galaxy.cols, (hexViewIdx / galaxy.cols) | 0, galaxy.cols, galaxy.rows);
    if (!nbs.length) return out;
    const nbAngles = [];
    for (const nb of nbs) {
      const c = nb % galaxy.cols, r = (nb / galaxy.cols) | 0;
      // позиция соседа в координатах галактики (не в локальной мини-сетке!)
      const nx = R * SQRT3 * (c + 0.5 * (r & 1));
      const ny = R * 1.5 * r;
      const ox = R * SQRT3 * ((hexViewIdx % galaxy.cols) + 0.5 * (((hexViewIdx / galaxy.cols) | 0) & 1));
      const oy = R * 1.5 * ((hexViewIdx / galaxy.cols) | 0);
      nbAngles.push(Math.atan2(ny - oy, nx - ox));
    }
    for (let q = -OUTER_RING; q <= OUTER_RING; q++) {
      for (let r = -OUTER_RING; r <= OUTER_RING; r++) {
        if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) !== OUTER_RING) continue;
        // угловые клетки: на радиусе две координаты одновременно — пропускаем
        const onRadius = (Math.abs(q) === OUTER_RING ? 1 : 0) +
          (Math.abs(r) === OUTER_RING ? 1 : 0) +
          (Math.abs(q + r) === OUTER_RING ? 1 : 0);
        if (onRadius > 1) continue;
        const p = axialToScreen(q, r, R, cx, cy);
        const a = Math.atan2(p.y - cy, p.x - cx);
        let best = 0, bd = 1e9;
        for (let i = 0; i < nbAngles.length; i++) {
          let d = Math.abs(a - nbAngles[i]);
          if (d > Math.PI) d = 2 * Math.PI - d;
          if (d < bd) { bd = d; best = i; }
        }
        out.push({ q, r, x: p.x, y: p.y, nb: bd <= 0.62 ? nbs[best] : -1 });
      }
    }
    return out;
  }

  function lighten(col, t) {
    return [
      col[0] + (255 - col[0]) * t,
      col[1] + (255 - col[1]) * t,
      col[2] + (255 - col[2]) * t
    ];
  }

  function darken(col, k) {
    return [col[0] * k, col[1] * k, col[2] * k];
  }

  // Чёрная дыра видна только в центральном гексе.
  // Кольца 1–2 — пустота, кольцо 3 — пустой космос.
  function drawBlackHoleView(cx, cy, R, ring) {
    if (ring === 0) {
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 5);
      glow.addColorStop(0, 'rgba(80,30,150,0.30)');
      glow.addColorStop(0.55, 'rgba(35,10,70,0.16)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(-6000, -6000, 12000, 12000);

      // аккреционный диск статичен: при вращении гекса он остаётся на месте
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.35);
      ctx.scale(1, 0.30 * (HEX_TILT / 0.62));
      const disc = ctx.createRadialGradient(0, 0, R * 0.8, 0, 0, R * 4);
      disc.addColorStop(0, 'rgba(255,200,120,0.85)');
      disc.addColorStop(0.35, 'rgba(255,120,60,0.42)');
      disc.addColorStop(1, 'rgba(120,40,160,0)');
      ctx.fillStyle = disc;
      ctx.beginPath(); ctx.arc(0, 0, R * 4, 0, 6.2832); ctx.fill();

      // горячие сгустки в диске — статичные
      for (let k = 0; k < 3; k++) {
        const a = 0.6 + k * 2.094;
        const rr = R * (1.5 + k * 0.55);
        const hx = Math.cos(a) * rr, hy = Math.sin(a) * rr;
        const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, R * 0.7);
        hg.addColorStop(0, 'rgba(255,235,190,0.55)');
        hg.addColorStop(1, 'rgba(255,140,80,0)');
        ctx.fillStyle = hg;
        ctx.beginPath(); ctx.arc(hx, hy, R * 0.7, 0, 6.2832); ctx.fill();
      }
      ctx.restore();

      // ядро — объёмный чёрный шар с горячим лимбом
      const coreR = R * 0.5;
      const cg = ctx.createRadialGradient(cx - coreR * 0.35, cy - coreR * 0.35, coreR * 0.08, cx, cy, coreR * 1.05);
      cg.addColorStop(0, 'rgba(30,14,44,0.95)');
      cg.addColorStop(0.55, 'rgba(7,4,12,1)');
      cg.addColorStop(1, 'rgba(0,0,0,1)');
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.arc(cx, cy, coreR, 0, 6.2832); ctx.fill();

      ctx.strokeStyle = 'rgba(255,220,170,0.95)';
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.arc(cx, cy, coreR * 1.06, 0, 6.2832); ctx.stroke();

      ctx.globalCompositeOperation = 'lighter';
      const lrg = ctx.createRadialGradient(cx, cy, coreR * 0.92, cx, cy, coreR * 1.9);
      lrg.addColorStop(0, 'rgba(255,180,110,0.30)');
      lrg.addColorStop(1, 'rgba(255,120,60,0)');
      ctx.fillStyle = lrg;
      ctx.beginPath(); ctx.arc(cx, cy, coreR * 1.9, 0, 6.2832); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      return;
    }

    if (ring <= 2) {
      const voidG = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 4.5);
      voidG.addColorStop(0, 'rgba(24,8,48,0.35)');
      voidG.addColorStop(0.6, 'rgba(10,4,24,0.22)');
      voidG.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = voidG;
      ctx.fillRect(-6000, -6000, 12000, 12000);
      return;
    }

    // кольцо 3 — просто пустой космос, сетку гексов оставляем
    ctx.fillStyle = 'rgba(4,5,10,0.18)';
    ctx.fillRect(-6000, -6000, 12000, 12000);
  }

  // Детерминированный ГПСЧ содержимого гекса
  function hexRng(hexIdx, tag) {
    return GEN.rngFor(galaxy.seed, tag, hexIdx);
  }

  function drawRock(x, y, r, rnd, small) {
    const n = 6 + rnd.int(3);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = i / n * 6.2832;
      const rr = r * (0.72 + rnd.next() * 0.36);
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    // объём: свет сверху-слева, тёмный лимб, яркий блик
    const g = ctx.createRadialGradient(x - r * 0.42, y - r * 0.42, r * 0.05, x, y, r * 1.05);
    if (small) {
      g.addColorStop(0, 'rgba(232,214,176,0.98)');
      g.addColorStop(0.45, 'rgba(150,128,96,0.98)');
      g.addColorStop(1, 'rgba(58,44,30,0.98)');
    } else {
      g.addColorStop(0, 'rgba(238,222,188,1)');
      g.addColorStop(0.30, 'rgba(196,170,130,1)');
      g.addColorStop(0.62, 'rgba(126,104,74,1)');
      g.addColorStop(1, 'rgba(40,30,20,1)');
    }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,14,9,0.55)';
    ctx.lineWidth = Math.max(0.6, r * 0.06);
    ctx.stroke();

    // блик и кратеры
    ctx.fillStyle = 'rgba(255,248,225,' + (small ? 0.30 : 0.38) + ')';
    ctx.beginPath(); ctx.ellipse(x - r * 0.34, y - r * 0.36, r * 0.26, r * 0.17, -0.7, 0, 6.2832); ctx.fill();
    ctx.fillStyle = 'rgba(35,24,15,0.30)';
    ctx.beginPath(); ctx.arc(x - r * 0.12, y + r * 0.05, r * 0.20, 0, 6.2832); ctx.fill();
    ctx.beginPath(); ctx.arc(x + r * 0.30, y + r * 0.22, r * 0.12, 0, 6.2832); ctx.fill();
  }

  // Объекты гекса: газ, рассеянные материалы, метеориты.
  // Каждый объект привязан к мини-гексу и лежит внутри его границ.
  function getHexObjects(hexIdx) {
    if (hexContentCache.has(hexIdx)) return hexContentCache.get(hexIdx);
    const kind = galaxy.kind[hexIdx];
    if (kind !== D.KIND.NEBULA && kind !== D.KIND.METEOR) return [];
    const rnd = GEN.rngFor(galaxy.seed, 'content', hexIdx);
    const objs = [];
    const used = new Set();
    let id = 0;

    const cell = () => {
      for (let guard = 0; guard < 200; guard++) {
        const q = rnd.int(9) - 4;
        const r = rnd.int(9) - 4;
        if (Math.abs(q + r) > 4) continue;
        const key = q + ',' + r;
        if (used.has(key)) continue;
        used.add(key);
        return { q, r };
      }
      return { q: 0, r: 0 };
    };

    const add = (kindName, opts) => {
      objs.push({
        id: id++, kind: kindName, cell: opts.cell,
        ox: opts.ox || 0, oy: opts.oy || 0,
        r: opts.r, resource: opts.resource, amount: opts.amount
      });
    };

    const gasRes = ['hydrogen', 'oxygen'];
    const matRes = ['iron', 'copper', 'aluminum', 'zinc'];
    const rockRes = ['iron', 'stone'];
    const richRes = ['iron', 'stone', 'gold', 'silver', 'uranium'];

    if (kind === D.KIND.NEBULA) {
      const gas = 1 + rnd.int(4);
      for (let i = 0; i < gas; i++) {
        add('gas', {
          cell: cell(),
          ox: (rnd.next() - 0.5) * 0.2, oy: (rnd.next() - 0.5) * 0.2,
          r: 0.28 + rnd.next() * 0.14,
          resource: gasRes[rnd.int(2)], amount: 40 + rnd.int(81)
        });
      }
      const mats = 1 + rnd.int(2);
      for (let i = 0; i < mats; i++) {
        add('material', {
          cell: cell(),
          ox: (rnd.next() - 0.5) * 0.2, oy: (rnd.next() - 0.5) * 0.2,
          r: 0.34,
          resource: matRes[rnd.int(matRes.length)], amount: 20 + rnd.int(41)
        });
      }
      const clusters = rnd.int(4);
      for (let c = 0; c < clusters; c++) {
        const cellC = cell();
        const n = 3 + rnd.int(4);
        for (let j = 0; j < n; j++) {
          add('smallRock', {
            cell: cellC,
            ox: (rnd.next() - 0.5) * 0.28, oy: (rnd.next() - 0.5) * 0.28,
            r: 0.05 + rnd.next() * 0.035,
            resource: rockRes[rnd.int(2)], amount: 10 + rnd.int(21)
          });
        }
      }
    } else {
      const large = 2 + rnd.int(4);
      for (let i = 0; i < large; i++) {
        add('largeRock', {
          cell: cell(),
          ox: (rnd.next() - 0.5) * 0.16, oy: (rnd.next() - 0.5) * 0.16,
          r: 0.2 + rnd.next() * 0.1,
          resource: richRes[rnd.int(richRes.length)], amount: 80 + rnd.int(121)
        });
      }
      const groups = 2 + rnd.int(3);
      for (let g = 0; g < groups; g++) {
        const cellG = cell();
        const n = 1 + rnd.int(3);
        for (let j = 0; j < n; j++) {
          add('smallRock', {
            cell: cellG,
            ox: (rnd.next() - 0.5) * 0.3, oy: (rnd.next() - 0.5) * 0.3,
            r: 0.055 + rnd.next() * 0.035,
            resource: rockRes[rnd.int(2)], amount: 10 + rnd.int(21)
          });
        }
      }
    }

    hexContentCache.set(hexIdx, objs);
    return objs;
  }

  function drawGas(x, y, radius, rnd) {
    const palette = [[175, 135, 255], [120, 160, 255], [150, 110, 230], [110, 200, 220]];
    const c = palette[rnd.int(palette.length)];
    // объёмное облако: ядро смещено к свету, край темнее
    const g = ctx.createRadialGradient(x - radius * 0.22, y - radius * 0.28, 0, x, y, radius);
    g.addColorStop(0, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0.42)');
    g.addColorStop(0.35, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0.22)');
    g.addColorStop(0.75, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0.07)');
    g.addColorStop(1, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, radius, 0, 6.2832); ctx.fill();

    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const a = rnd.next() * 6.2832;
      const d = radius * 0.35;
      const x2 = x - radius * 0.15 + Math.cos(a) * d;
      const y2 = y - radius * 0.2 + Math.sin(a) * d;
      const r2 = radius * (0.25 + rnd.next() * 0.25);
      const g2 = ctx.createRadialGradient(x2, y2, 0, x2, y2, r2);
      g2.addColorStop(0, 'rgba(230,222,255,0.20)');
      g2.addColorStop(1, 'rgba(150,130,255,0)');
      ctx.fillStyle = g2;
      ctx.beginPath(); ctx.arc(x2, y2, r2, 0, 6.2832); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawMaterial(x, y, radius, rnd) {
    const n = 12 + rnd.int(8);
    for (let i = 0; i < n; i++) {
      const a = rnd.next() * 6.2832;
      const d = radius * (0.15 + rnd.next() * 0.7);
      ctx.fillStyle = i % 3 ? 'rgba(215,200,160,0.7)' : 'rgba(135,220,205,0.55)';
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 0.8 + rnd.next() * 1.3, 0, 6.2832);
      ctx.fill();
    }
  }

  function drawHexObjects(hexIdx, cx, cy, R) {
    hexObjectHits = [];
    const objs = getHexObjects(hexIdx);
    for (const o of objs) {
      const key = hexIdx + ':' + o.id;
      if (state.hexMined && state.hexMined[key]) continue;
      const cellP = axialToScreen(o.cell.q, o.cell.r, R, cx, cy);
      const wp = { x: cellP.x + o.ox * R, y: cellP.y + o.oy * R };
      const sp = projectPoint(wp.x, wp.y, cx, cy);
      const x = sp.x;
      const y = sp.y;
      const rr = o.r * R * hexZoom;
      const ornd = GEN.rngFor(galaxy.seed, 'objdraw', hexIdx, o.id);
      if (o.kind === 'gas') drawGas(x, y, rr, ornd);
      else if (o.kind === 'material') drawMaterial(x, y, rr, ornd);
      else if (o.kind === 'largeRock') drawRock(x, y, rr, ornd, false);
      else drawRock(x, y, rr, ornd, true);
      hexObjectHits.push({ x, y, r: Math.max(10, rr * 1.3), obj: o, hexIdx });
    }
  }

  function drawScanObjects(hexIdx, cx, cy, R) {
    if (!GM.SHIPS) return;
    const found = state.hexFound || {};
    const prefix = hexIdx + ':';
    for (const key in found) {
      if (key.indexOf(prefix) !== 0) continue;
      const o = found[key];
      if (!o || !o.cell) continue;
      const cellP = axialToScreen(o.cell.q, o.cell.r, R, cx, cy);
      const sp = projectPoint(cellP.x, cellP.y, cx, cy);
      const rr = R * 0.05 * hexZoom;
      if (o.kind === 'wreck') {
        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.rotate(0.4);
        ctx.strokeStyle = 'rgba(150,235,225,0.85)';
        ctx.lineWidth = Math.max(1, rr * 0.3);
        ctx.beginPath();
        ctx.moveTo(-rr, -rr * 0.4);
        ctx.lineTo(rr * 0.2, 0);
        ctx.lineTo(-rr, rr * 0.4);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, rr * 1.1, 0, 6.2832);
        ctx.strokeStyle = 'rgba(120,220,210,0.35)';
        ctx.stroke();
        ctx.restore();
      } else {
        const ornd = GEN.rngFor(galaxy.seed, 'scanfx', hexIdx, o.cell.q, o.cell.r);
        drawRock(sp.x, sp.y, rr, ornd, true);
      }
      ctx.fillStyle = 'rgba(90,235,225,0.9)';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y - rr * 1.6, 1.8, 0, 6.2832);
      ctx.fill();
    }
  }

  const shipSpriteCache = new Map();

  function shipSprite(hull, color) {
    const key = hull + '|' + color;
    if (shipSpriteCache.has(key)) return shipSpriteCache.get(key);
    const SZ = 64;
    const cv = document.createElement('canvas');
    cv.width = SZ; cv.height = SZ;
    const c = cv.getContext('2d');
    c.translate(SZ / 2, SZ / 2);
    const rgb = hexToRgb(color);
    const hullCol = '#dfe7f5';
    const dark = '#2b3550';
    c.lineWidth = 1.2;
    c.strokeStyle = 'rgba(255,255,255,0.9)';

    // сопло и свечение двигателя
    const eg = c.createRadialGradient(-17, 0, 0, -17, 0, 14);
    eg.addColorStop(0, 'rgba(255,200,130,0.95)');
    eg.addColorStop(1, 'rgba(255,120,60,0)');
    c.fillStyle = eg;
    c.beginPath(); c.arc(-17, 0, 14, 0, 6.2832); c.fill();

    if (hull === 'transport') {
      // контейнеры
      c.fillStyle = rgba(rgb, 0.85);
      c.beginPath(); c.rect(-12, -19, 13, 7); c.fill(); c.stroke();
      c.beginPath(); c.rect(-12, 12, 13, 7); c.fill(); c.stroke();
      // корпус
      c.beginPath();
      c.moveTo(-18, -9); c.lineTo(16, -9); c.lineTo(24, 0); c.lineTo(16, 9); c.lineTo(-18, 9); c.closePath();
      c.fillStyle = hullCol; c.fill(); c.stroke();
      // кабина
      c.fillStyle = rgba(rgb, 1);
      c.beginPath(); c.rect(9, -4, 7, 8); c.fill(); c.stroke();
      // двигатели
      c.fillStyle = dark;
      c.beginPath(); c.rect(-22, -7, 5, 5); c.fill();
      c.beginPath(); c.rect(-22, 2, 5, 5); c.fill();
    } else if (hull === 'colony') {
      // тарелка
      c.beginPath(); c.ellipse(0, 0, 22, 9, 0, 0, 6.2832);
      c.fillStyle = hullCol; c.fill(); c.stroke();
      // купол
      c.beginPath(); c.arc(0, -3, 10, Math.PI, 0); c.closePath();
      c.fillStyle = rgba(rgb, 0.9); c.fill(); c.stroke();
      // окна
      c.fillStyle = 'rgba(255,255,255,0.85)';
      for (let i = -2; i <= 2; i++) {
        c.beginPath(); c.arc(i * 5, 2, 1.1, 0, 6.2832); c.fill();
      }
      // двигатель
      c.fillStyle = dark;
      c.beginPath(); c.rect(-25, -4, 6, 8); c.fill();
    } else {
      // разведчик: стрела с крыльями
      c.beginPath();
      c.moveTo(28, 0); c.lineTo(-8, 13); c.lineTo(-2, 3); c.lineTo(-14, 0);
      c.lineTo(-2, -3); c.lineTo(-8, -13); c.closePath();
      c.fillStyle = hullCol; c.fill(); c.stroke();
      // акцентные полосы
      c.beginPath();
      c.moveTo(10, 0); c.lineTo(-4, 7); c.lineTo(-4, -7); c.closePath();
      c.fillStyle = rgba(rgb, 0.95); c.fill();
      // кабина
      c.beginPath(); c.arc(9, 0, 3.2, 0, 6.2832);
      c.fillStyle = '#bfefff'; c.fill(); c.stroke();
      // двигатель
      c.fillStyle = dark;
      c.beginPath(); c.rect(-17, -3, 5, 6); c.fill();
    }

    shipSpriteCache.set(key, cv);
    return cv;
  }

  function fmtTravelTime(hoursLeft) {
    const total = Math.max(0, Math.round((hoursLeft || 0) * 3600));
    const d = Math.floor(total / 86400);
    const h = Math.floor((total % 86400) / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    let out = '';
    if (d) out += d + 'д ';
    if (d || h) out += h + 'ч ';
    if (d || h || m) out += m + 'м ';
    out += s + 'с';
    return out;
  }

  function drawTimerPill(x, y, text) {
    ctx.save();
    ctx.font = '600 12px "Segoe UI", Roboto, sans-serif';
    const w = ctx.measureText(text).width + 16;
    const h = 20;
    const r = 7;
    const x0 = x - w / 2, y0 = y - h / 2;
    ctx.beginPath();
    ctx.moveTo(x0 + r, y0);
    ctx.lineTo(x0 + w - r, y0);
    ctx.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
    ctx.lineTo(x0 + w, y0 + h - r);
    ctx.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
    ctx.lineTo(x0 + r, y0 + h);
    ctx.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
    ctx.lineTo(x0, y0 + r);
    ctx.quadraticCurveTo(x0, y0, x0 + r, y0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(6,9,18,0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(178,120,255,0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#e6d9ff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  // визуальная модель: корабль стоит в начале прямого луча, таймер — над лучом
  function fleetVisual(f) {
    if (f.visFrom && f.visTo &&
      f.visFrom.hex === hexViewIdx && f.visTo.hex === hexViewIdx) {
      return {
        from: f.visFrom,
        to: f.visTo,
        left: Math.max(0, (f.arriveT || 0) - state.t)
      };
    }
    const pos = f.pos || {};
    if (pos.scale === 'local' && pos.cell) {
      const hex = pos.hex != null ? pos.hex : f.originHex;
      if (hex !== hexViewIdx) return null;
      let to = null;
      for (let i = f.leg; i < f.legs.length; i++) {
        if (f.legs[i].scale === 'local' && f.legs[i].cell) { to = f.legs[i].cell; break; }
      }
      if (!to) to = pos.cell;
      const leg = f.legs[f.leg];
      return {
        from: { hex, q: pos.cell.q, r: pos.cell.r },
        to: { hex, q: to.q, r: to.r },
        left: leg ? Math.max(0, leg.dur - f.legT) : 0
      };
    }
    return null;
  }

  function drawFleetMarkers(cx, cy, R) {
    if (!state || !state.fleets || !state.fleets.length) return;
    for (const f of state.fleets) {
      if (f.done || f.dead || f.docked) continue;
      const v = fleetVisual(f);
      if (!v) continue;

      const w1 = axialToScreen(v.from.q, v.from.r, R, cx, cy);
      const w2 = axialToScreen(v.to.q, v.to.r, R, cx, cy);
      const p1 = projectPoint(w1.x, w1.y, cx, cy);
      const p2 = projectPoint(w2.x, w2.y, cx, cy);
      const col = GM.factionColor(state, f.owner);
      const rgb = hexToRgb(col);
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);

      if (dist > 6) {
        // фиолетовый луч со свечением
        ctx.save();
        ctx.lineCap = 'round';
        const stages = [
          [12, 'rgba(105,65,165,0.12)'],
          [6, 'rgba(125,80,195,0.26)'],
          [1.6, 'rgba(185,155,235,0.72)']
        ];
        for (const st of stages) {
          ctx.strokeStyle = st[1];
          ctx.lineWidth = st[0];
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }
        // метка прибытия
        ctx.strokeStyle = 'rgba(200,170,255,0.65)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(p2.x, p2.y, 6, 0, 6.2832);
        ctx.stroke();
        ctx.restore();

        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        drawTimerPill(mx, my - 16, fmtTravelTime(v.left));
      }

      // начало пути — сплошная точка в 2 раза меньше метки прибытия
      ctx.save();
      ctx.fillStyle = 'rgba(178,120,255,0.95)';
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, 3, 0, 6.2832);
      ctx.fill();
      ctx.restore();

      // сам корабль стоит чуть выше начала луча и смещён к цели
      const ang = dist > 2 ? Math.atan2(p2.y - p1.y, p2.x - p1.x) : 0;
      const ux = dist > 1 ? (p2.x - p1.x) / dist : 0;
      const uy = dist > 1 ? (p2.y - p1.y) / dist : 0;
      const sx = p1.x + ux * 8;
      const sy = p1.y + uy * 8 - 9;
      const sprite = shipSprite(f.hull, col);
      ctx.save();
      ctx.translate(sx, sy);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 20);
      g.addColorStop(0, rgba(rgb, 0.24));
      g.addColorStop(1, rgba(rgb, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, 20, 0, 6.2832); ctx.fill();
      ctx.rotate(ang);
      ctx.drawImage(sprite, -17, -17, 34, 34);
      ctx.restore();
      fleetHits.push({ x: sx, y: sy, r: 22, id: f.id });
    }
  }

  function drawHexView() {
    const cx = view.w / 2 + hexPanX, cy = view.h / 2 + 10 + hexPanY;
    const R = Math.min(view.w, view.h) * 0.42 / (OUTER_RING * 1.5 + 0.5);
    hexStarHits = [];
    hexObjectHits = [];
    fleetHits = [];
    hexLabels = [];

    const hexIdx = hexViewIdx;
    const kind = galaxy.kind[hexIdx];
    const isHole = kind === D.KIND.BLACKHOLE;
    const ring = isHole ? galaxy.bhRing[hexIdx] : 0;

    // фон: те же обои, что в системе, с затемнением
    drawSpaceBg(hexBgKey(hexIdx), cx, cy);

    ctx.save();
    applyHexCam(cx, cy);

    // мини-сетка полупрозрачная (40%), чтобы просвечивал фон
    ctx.globalAlpha = 0.6;

    for (let q = -HEX_VIEW_RINGS; q <= HEX_VIEW_RINGS; q++) {
      for (let r = -HEX_VIEW_RINGS; r <= HEX_VIEW_RINGS; r++) {
        if (Math.abs(q + r) > HEX_VIEW_RINGS) continue;
        const p = axialToScreen(q, r, R, cx, cy);
        const dist = Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));

        ctx.beginPath();
        const pts = hexCornersFlat(p.x, p.y, R * 0.96);
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < 6; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();

        let fill = '#091120';
        if (kind === D.KIND.NEBULA) fill = 'rgba(60,35,120,0.35)';
        else if (kind === D.KIND.METEOR) fill = '#12100d';
        else if (isHole) {
          fill = dist === 1 ? 'rgba(6,2,12,0.98)'
            : dist === 2 ? 'rgba(22,11,44,0.85)'
              : 'rgba(8,10,20,0.55)';
        } else fill = dist % 2 ? '#081020' : '#0a1526';

        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = 'rgba(110,150,220,0.12)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // изученные клетки — слабый бирюзовый свет
    if (GM.SHIPS) {
      ctx.save();
      ctx.globalAlpha = 1;
      for (let q = -HEX_VIEW_RINGS; q <= HEX_VIEW_RINGS; q++) {
        for (let r = -HEX_VIEW_RINGS; r <= HEX_VIEW_RINGS; r++) {
          if (Math.abs(q + r) > HEX_VIEW_RINGS) continue;
          if (!GM.SHIPS.isScanned(state, hexIdx, q, r)) continue;
          const p = axialToScreen(q, r, R, cx, cy);
          const pts = hexCornersFlat(p.x, p.y, R * 0.96);
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < 6; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.closePath();
          ctx.fillStyle = 'rgba(80,225,215,0.10)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(95,240,230,0.30)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // туманное кольцо: 24 гекса (по 4 на сторону, без углов)
    const outer = buildOuterRing(cx, cy, R);
    const cellKey = (q, r) => q + ',' + r;

    for (const c of outer) {
      const pts = hexCornersFlat(c.x, c.y, R * 0.955);
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < 6; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      const off = c.nb < 0;
      ctx.fillStyle = off
        ? 'rgba(5,7,11,0.95)'
        : 'rgba(7,11,18,' + (0.90 + (c.nb % 3) * 0.018) + ')';
      ctx.fill();
      ctx.strokeStyle = off ? 'rgba(70,90,130,0.04)' : 'rgba(90,120,170,0.06)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // рамки сторон: каждая сторона — прямая линия из 4 клеток (без углов)
    const DIRS6 = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
    const SIDES = [
      c => c.q === OUTER_RING,
      c => c.q === -OUTER_RING,
      c => c.r === OUTER_RING,
      c => c.r === -OUTER_RING,
      c => c.q + c.r === OUTER_RING,
      c => c.q + c.r === -OUTER_RING
    ];
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(130,180,255,0.20)';
    for (const side of SIDES) {
      const cells = outer.filter(side);
      const inSide = new Set(cells.map(c => cellKey(c.q, c.r)));
      for (const c of cells) {
        const pts = hexCornersFlat(c.x, c.y, R * 0.955);
        for (let i = 0; i < 6; i++) {
          if (inSide.has(cellKey(c.q + DIRS6[i][0], c.r + DIRS6[i][1]))) continue;
          ctx.beginPath();
          ctx.moveTo(pts[i][0], pts[i][1]);
          ctx.lineTo(pts[(i + 1) % 6][0], pts[(i + 1) % 6][1]);
          ctx.stroke();
        }
      }
    }

    ctx.restore();   // объекты ниже — в экранных координатах, чтобы шарики не плющились

    if (isHole) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(hexZoom, hexZoom);
      ctx.translate(-cx, -cy);
      drawBlackHoleView(cx, cy, R, ring);
      ctx.restore();
      drawHexLabels(cx, cy);
      drawFleetMarkers(cx, cy, R);
      return;
    }

    if (kind === D.KIND.NEBULA || kind === D.KIND.METEOR) {
      drawHexObjects(hexIdx, cx, cy, R);
      drawScanObjects(hexIdx, cx, cy, R);
      drawHexLabels(cx, cy);
      drawFleetMarkers(cx, cy, R);
      return;
    }

    // звёзды в мини-гексах — рисуем сферами в экранных координатах
    const stars = galaxy.hexStarsList(hexIdx);
    const spots = STAR_SPOTS;
    for (let i = 0; i < stars.length; i++) {
      const sIdx = stars[i];
      const star = galaxy.getStar(sIdx);
      const [q, r] = spots[i] || [0, 0];
      const w = axialToScreen(q, r, R, cx, cy);
      const p = projectPoint(w.x, w.y, cx, cy);
      const sr = R * 0.22 * hexZoom;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const halo0 = ctx.createRadialGradient(p.x, p.y, sr * 0.8, p.x, p.y, sr * 2.8);
      halo0.addColorStop(0, rgba(hexToRgb(star.color), 0.18));
      halo0.addColorStop(0.5, rgba(hexToRgb(star.color), 0.06));
      halo0.addColorStop(1, rgba(hexToRgb(star.color), 0));
      ctx.fillStyle = halo0;
      ctx.beginPath(); ctx.arc(p.x, p.y, sr * 2.8, 0, 6.2832); ctx.fill();
      ctx.restore();

      if (!drawStarArt(ctx, p.x, p.y, sr, star)) {
        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, sr * 2.2);
        glow.addColorStop(0, 'rgba(255,255,255,0.20)');
        glow.addColorStop(0.35, rgba(hexToRgb(star.color), 0.22));
        glow.addColorStop(1, rgba(hexToRgb(star.color), 0));
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(p.x, p.y, sr * 2.2, 0, 6.2832); ctx.fill();

        const base = hexToRgb(star.color);
        const hi = lighten(base, 0.55);
        const lo = darken(base, 0.42);

        // сфера: блик сверху-слева, тёмный лимб
        const sg = ctx.createRadialGradient(p.x - sr * 0.40, p.y - sr * 0.42, sr * 0.05, p.x, p.y, sr * 1.05);
        sg.addColorStop(0, rgba(hi, 1));
        sg.addColorStop(0.42, rgba(base, 1));
        sg.addColorStop(0.85, rgba(darken(base, 0.7), 1));
        sg.addColorStop(1, rgba(lo, 1));
        ctx.fillStyle = sg;
        ctx.beginPath(); ctx.arc(p.x, p.y, sr, 0, 6.2832); ctx.fill();

        // мягкий лимб
        ctx.strokeStyle = rgba(hi, 0.30);
        ctx.lineWidth = Math.max(0.6, sr * 0.07);
        ctx.beginPath(); ctx.arc(p.x, p.y, sr * 0.97, 0, 6.2832); ctx.stroke();

        // блик
        ctx.fillStyle = 'rgba(255,255,255,0.60)';
        ctx.beginPath();
        ctx.ellipse(p.x - sr * 0.33, p.y - sr * 0.36, sr * 0.26, sr * 0.16, -0.7, 0, 6.2832);
        ctx.fill();
      }

      // планеты на орбитах — орбиты лежат в плоскости стола
      const bodyList = star.planets.concat(star.dwarfs);
      const n = bodyList.length;
      const pr = Math.max(1.4, R * 0.040 * hexZoom);
      for (let k = 0; k < n; k++) {
        const orbit = sr / hexZoom * 1.5 + (k / Math.max(1, n - 1)) * R * 0.62;
        const speed = 0.35 / (1 + k * 0.18);
        const ang = animT * speed + k * 0.9;
        const pw = { x: w.x + Math.cos(ang) * orbit, y: w.y + Math.sin(ang) * orbit };
        const pp = projectPoint(pw.x, pw.y, cx, cy);
        const owner = state.owners.get(bodyList[k].id);
        const pc = owner === undefined ? [143, 160, 184] : hexToRgb(GM.factionColor(state, owner));
        const pg = ctx.createRadialGradient(pp.x - pr * 0.45, pp.y - pr * 0.45, pr * 0.08, pp.x, pp.y, pr);
        pg.addColorStop(0, rgba(lighten(pc, 0.55), 1));
        pg.addColorStop(0.6, rgba(pc, 1));
        pg.addColorStop(1, rgba(darken(pc, 0.5), 1));
        ctx.fillStyle = pg;
        ctx.beginPath(); ctx.arc(pp.x, pp.y, pr, 0, 6.2832); ctx.fill();
      }

      hexStarHits.push({ x: p.x, y: p.y, r: sr * 2.2, starIdx: sIdx });
    }

    drawScanObjects(hexIdx, cx, cy, R);
    drawHexLabels(cx, cy);
    drawFleetMarkers(cx, cy, R);
  }

  function drawHexLabels(cx, cy) {
    for (const l of hexLabels) {
      const p = projectPoint(l.x, l.y, cx, cy);
      ctx.fillStyle = 'rgba(190,170,245,0.8)';
      ctx.font = '13px "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(l.text, p.x, p.y);
      ctx.textAlign = 'left';
    }
    hexLabels = [];
  }

  // ======================================================================
  //  Уровень «Звезда»: планеты на орбитах
  // ======================================================================
  // ---------- Звёздные спрайты и планеты ----------
  const starSpriteCache = new Map();

  function starSprite(color, withRays) {
    const key = color + (withRays === false ? '|n' : '|r');
    if (starSpriteCache.has(key)) return starSpriteCache.get(key);
    const SZ = 48;
    const cv = document.createElement('canvas');
    cv.width = SZ; cv.height = SZ;
    const c = cv.getContext('2d');
    const cx = SZ / 2, cy = SZ / 2;
    const col = hexToRgb(color);

    const g = c.createRadialGradient(cx, cy, 0, cx, cy, SZ * 0.5);
    g.addColorStop(0, rgba(col, 0.55));
    g.addColorStop(0.22, rgba(col, 0.20));
    g.addColorStop(1, rgba(col, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, SZ, SZ);

    if (withRays !== false) {
      const ray = (dx, dy, len, w) => {
        const px = -dy, py = dx;
        c.beginPath();
        c.moveTo(cx + px * w, cy + py * w);
        c.lineTo(cx + dx * len, cy + dy * len);
        c.lineTo(cx - px * w, cy - py * w);
        c.closePath();
        c.fill();
      };

      c.fillStyle = rgba(col, 0.8);
      ray(0, -1, SZ * 0.47, SZ * 0.05);
      ray(0, 1, SZ * 0.47, SZ * 0.05);
      c.fillStyle = rgba(col, 0.6);
      ray(1, 0, SZ * 0.26, SZ * 0.045);
      ray(-1, 0, SZ * 0.26, SZ * 0.045);
    }

    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(cx, cy, SZ * 0.05, 0, 6.2832); c.fill();

    starSpriteCache.set(key, cv);
    return cv;
  }

  function planetSize(p) {
    if (p.isDwarf) return 0.45;
    switch (p.typeKey) {
      case 'gasGiant': return 1.7;
      case 'solidGiant': return 1.35;
      case 'continental': return 1.05;
      case 'ocean': return 0.98;
      case 'desert': return 0.92;
      case 'metal': return 0.82;
      default: return 1;
    }
  }

  function shade(col, k) {
    return 'rgb(' + Math.round(col[0] * k) + ',' + Math.round(col[1] * k) + ',' + Math.round(col[2] * k) + ')';
  }

  function drawPlanet(c, x, y, r, typeKey, seedNum, ringed) {
    const base = {
      desert: [217, 160, 102], continental: [111, 208, 140], ocean: [90, 168, 255],
      metal: [160, 176, 200], gasGiant: [232, 184, 120], solidGiant: [154, 143, 181]
    }[typeKey] || [150, 160, 180];

    if (ringed) {
      c.save();
      c.translate(x, y);
      c.rotate(-0.35);
      c.strokeStyle = 'rgba(230,220,190,0.35)';
      c.lineWidth = Math.max(1, r * 0.16);
      c.beginPath();
      c.ellipse(0, 0, r * 1.9, r * 0.55, 0, 0, 6.2832);
      c.stroke();
      c.restore();
    }

    const g = c.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.15, x, y, r);
    g.addColorStop(0, 'rgb(' + Math.min(255, base[0] + 55) + ',' + Math.min(255, base[1] + 55) + ',' + Math.min(255, base[2] + 55) + ')');
    g.addColorStop(0.55, 'rgb(' + base[0] + ',' + base[1] + ',' + base[2] + ')');
    g.addColorStop(1, shade(base, 0.35));
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fill();

    if (typeKey === 'gasGiant') {
      c.save();
      c.beginPath(); c.arc(x, y, r * 0.97, 0, 6.2832); c.clip();
      c.strokeStyle = 'rgba(255,255,255,0.18)';
      c.lineWidth = Math.max(1, r * 0.14);
      for (let i = -2; i <= 2; i++) {
        c.beginPath();
        c.ellipse(x, y + i * r * 0.38, r * 0.96, r * 0.2, 0, 0, 6.2832);
        c.stroke();
      }
      c.restore();
    }

    c.strokeStyle = 'rgba(255,255,255,0.28)';
    c.lineWidth = Math.max(0.7, r * 0.08);
    c.beginPath(); c.arc(x, y, r * 0.99, 0, 6.2832); c.stroke();
  }

  // ---------- Спрайты объектов (прозрачные PNG из итоговых объектов) ----------
  const SPRITE_MAX = 40;            // ограничение кэша на слабой машине
  const sprites = new Map();

  function spriteEntry(path) {
    let e = sprites.get(path);
    if (!e) {
      e = { img: new Image(), ready: false };
      e.img.onload = function () { e.ready = true; requestRender(); };
      e.img.onerror = function () { e.err = true; requestRender(); };
      e.img.src = path;
      sprites.set(path, e);
      if (sprites.size > SPRITE_MAX) {
        const first = sprites.keys().next().value;
        if (first !== path) sprites.delete(first);
      }
    }
    return e;
  }

  // уменьшенная копия спрайта (512 не держим в памяти на каждый объект)
  function spriteCanvas(e, size) {
    const key = 'c' + size;
    if (e[key]) return e[key];
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(e.img, 0, 0, size, size);
    e[key] = c;
    return c;
  }

  // у звёзд ореол доходит до края карточки — плавно гасим его, чтобы не было квадрата
  function starMasked(e, size) {
    size = size || 256;
    const key = 'mask' + size;
    if (e[key]) return e[key];
    const c = spriteCanvas(e, size);
    const out = document.createElement('canvas');
    out.width = out.height = size;
    const g = out.getContext('2d');
    g.drawImage(c, 0, 0);
    const r = size / 2;
    const mask = g.createRadialGradient(r, r, r * 0.88, r, r, r);
    mask.addColorStop(0, 'rgba(0,0,0,1)');
    mask.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalCompositeOperation = 'destination-in';
    g.fillStyle = mask;
    g.fillRect(0, 0, size, size);
    e[key] = out;
    return out;
  }

  // вид планеты вынесен в js/planet-art.js — он же используется в тестах
  const ART = window.PLANET_ART;
  const spriteFile = ART.spriteFile;
  const planetArtType = ART.artType;
  const planetSpritePath = ART.spritePath;

  const STAR_ART_DIR = {
    whiteDwarf: 'white-dwarf', redDwarf: 'red-dwarf', yellowDwarf: 'yellow',
    orangeDwarf: 'orange-dwarf', giant: 'giant', subgiant: 'subgiant',
    supergiant: 'supergiant', hypergiant: 'hypergiant'
  };

  const STAR_SIZE_K = {
    whiteDwarf: 1, redDwarf: 0.9, yellowDwarf: 1, orangeDwarf: 1,
    giant: 1, subgiant: 1, supergiant: 1, hypergiant: 1
  };

  function starClassKey(st) {
    const cls = D.STAR_CLASSES[st.classIdx];
    return cls ? cls.key : 'yellowDwarf';
  }

  function starSpritePath(st) {
    const dir = STAR_ART_DIR[starClassKey(st)] || 'yellow';
    return 'sprites/stars/' + dir + '/' + spriteFile(dir, st.index * 11 + 5);
  }

  // атмосфера и температура подкрашивают готовый спрайт (правила в planet-art.js)
  const planetSpriteFilter = ART.filter;

  function starSpriteFilter(st) {
    const k = starClassKey(st);
    if (k === 'whiteDwarf') return 'saturate(0.2) hue-rotate(190deg) brightness(1.1)';
    if (k === 'hypergiant') return 'hue-rotate(-25deg) saturate(1.1)';
    if (k === 'supergiant') return 'hue-rotate(15deg)';
    return 'none';
  }

  // ширина спрайта в радиусах объекта (в карточке 512 тело занимает ~1/3)
  const PLANET_SPRITE_K = 3.05;
  const STAR_SPRITE_K = 3.2;

  // отфильтрованная копия (атмосфера/температура) — фильтр считается один раз
  function spriteTinted(e, filter, masked, size) {
    size = size || 256;
    const key = (masked ? 'm' + size + '|' : 'p' + size + '|') + filter;
    if (e[key]) return e[key];
    const base = masked ? starMasked(e, size) : spriteCanvas(e, size);
    const w = base.width;
    const c = document.createElement('canvas');
    c.width = c.height = w;
    const g = c.getContext('2d');
    if (filter && filter !== 'none') g.filter = filter;
    g.drawImage(base, 0, 0, w, w);
    e[key] = c;
    return c;
  }

  function drawPlanetArt(c, x, y, r, p, ringed, hiRes) {
    const e = spriteEntry(planetSpritePath(p));
    if (!e.ready) {
      drawPlanet(c, x, y, r, p.typeKey, p.id, ringed);
      return;
    }
    const s = r * PLANET_SPRITE_K;
    c.drawImage(spriteTinted(e, planetSpriteFilter(p), false, hiRes ? 512 : 256), x - s / 2, y - s / 2, s, s);
  }

  function drawStarArt(c, x, y, r, st, hiRes) {
    const e = spriteEntry(starSpritePath(st));
    if (!e.ready) return false;
    const s = r * STAR_SPRITE_K;
    c.drawImage(spriteTinted(e, starSpriteFilter(st), true, hiRes ? 512 : 256), x - s / 2, y - s / 2, s, s);
    return true;
  }

  // ---------- Спутники ----------
  const MOON_PALETTE = {
    barren:      [[92, 88, 82], [150, 146, 140], [198, 194, 186]],
    frozen:      [[120, 160, 200], [198, 224, 246], [245, 250, 255]],
    ocean:       [[30, 70, 130], [84, 148, 220], [170, 210, 250]],
    continental: [[40, 80, 60], [104, 168, 128], [190, 220, 240]],
    lava:        [[40, 22, 18], [120, 50, 30], [255, 140, 40]]
  };

  function drawMoonBody(c, x, y, r, moon) {
    if (r <= 0) return;
    const pal = MOON_PALETTE[moon.typeKey] || MOON_PALETTE.barren;
    const g = c.createRadialGradient(x - r * 0.4, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, 'rgb(' + pal[2].join(',') + ')');
    g.addColorStop(0.55, 'rgb(' + pal[1].join(',') + ')');
    g.addColorStop(1, 'rgb(' + pal[0].join(',') + ')');
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fill();

    if (r < 2.2) return;
    const rnd = artRng(moon.id * 31 + 7);
    if (moon.typeKey === 'lava') {
      c.strokeStyle = 'rgba(255,150,50,0.85)';
      c.lineWidth = Math.max(0.6, r * 0.12);
      for (let i = 0; i < 3; i++) {
        const a = rnd() * 6.2832, l = r * (0.6 + rnd() * 0.5);
        c.beginPath();
        c.moveTo(x + Math.cos(a) * r * 0.2, y + Math.sin(a) * r * 0.2);
        c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        c.stroke();
      }
    } else {
      c.fillStyle = 'rgba(0,0,0,0.16)';
      for (let i = 0; i < 3; i++) {
        const a = rnd() * 6.2832, d = rnd() * r * 0.55;
        c.beginPath();
        c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, r * (0.06 + rnd() * 0.1), 0, 6.2832);
        c.fill();
      }
    }
  }

  // ---------- Карточки для окон «Осмотреть»: фон с гекс-сеткой ----------
  function artRng(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // тот же рецепт, что у фона карточек в билдерах
  function drawCardBackdrop(c, S, seed, tint) {
    const k = S / 512;
    const r = artRng(seed);
    const g = c.createRadialGradient(S / 2, S * 0.43, 30 * k, S / 2, S / 2, 380 * k);
    g.addColorStop(0, '#0a1830');
    g.addColorStop(0.5, '#060b16');
    g.addColorStop(1, '#020308');
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);

    for (let i = 0; i < 4; i++) {
      const x = r() * S, y = r() * S, rad = (120 + r() * 200) * k;
      const ng = c.createRadialGradient(x, y, 0, x, y, rad);
      ng.addColorStop(0, rgba(tint, 0.04 + r() * 0.04));
      ng.addColorStop(1, rgba(tint, 0));
      c.fillStyle = ng;
      c.fillRect(0, 0, S, S);
    }

    c.strokeStyle = 'rgba(86,216,255,0.055)';
    c.lineWidth = 1;
    const hs = 44 * k, hw = Math.sqrt(3) * hs;
    const rows = Math.ceil(S / (hs * 1.5)) + 2;
    const cols = Math.ceil(S / hw) + 2;
    for (let row = -1; row < rows; row++) {
      for (let col = -1; col < cols; col++) {
        const cx = col * hw + (row % 2 ? hw / 2 : 0);
        const cy = row * hs * 1.5;
        c.beginPath();
        for (let j = 0; j < 6; j++) {
          const a = Math.PI / 3 * j + Math.PI / 6;
          const px = cx + Math.cos(a) * hs, py = cy + Math.sin(a) * hs;
          if (j === 0) c.moveTo(px, py); else c.lineTo(px, py);
        }
        c.closePath();
        c.stroke();
      }
    }

    const count = Math.round(170 * k * k);
    for (let i = 0; i < count; i++) {
      const x = r() * S, y = r() * S;
      const a = 0.15 + r() * 0.75;
      c.fillStyle = r() < 0.18 ? rgba([255, 220, 150], a) : rgba([200, 230, 255], a);
      c.beginPath(); c.arc(x, y, (0.5 + r() * 1.4) * k, 0, 6.2832); c.fill();
    }
  }

  const PLANET_CARD_TINT = {
    continental: [80, 150, 220], ocean: [60, 140, 220], desert: [220, 120, 70],
    frozen: [120, 190, 240], 'gas-giant': [204, 124, 58], 'solid-giant': [220, 120, 70],
    metal: [140, 165, 205], airless: [130, 140, 160], lava: [230, 110, 55]
  };

  function drawPlanetModel(cv, p) {
    const c = cv.getContext('2d');
    const S = cv.width;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, S, S);
    const dir = planetArtType(p);
    drawCardBackdrop(c, S, 8100 + p.id * 37, PLANET_CARD_TINT[dir] || [120, 160, 220]);
    const e = spriteEntry(planetSpritePath(p));
    const draw = function () {
      if (!e.ready) return;
      c.save();
      const f = planetSpriteFilter(p);
      if (f !== 'none') c.filter = f;
      c.drawImage(e.img, 0, 0, S, S);
      c.restore();
    };
    if (e.ready) draw(); else e.img.addEventListener('load', draw, { once: true });
  }

  function drawStarModel(cv, st) {
    const c = cv.getContext('2d');
    const S = cv.width;
    c.clearRect(0, 0, S, S);
    const col = hexToRgb(st.color);
    drawCardBackdrop(c, S, 9000 + st.index * 41, [col[0] * 0.85, col[1] * 0.85, col[2] * 0.85]);
    const e = spriteEntry(starSpritePath(st));
    const draw = function () {
      if (!e.ready) return;
      const f = starSpriteFilter(st);
      c.save();
      if (f !== 'none') c.filter = f;
      c.drawImage(starMasked(e, S), 0, 0, S, S);
      c.restore();
    };
    if (e.ready) draw(); else e.img.addEventListener('load', draw, { once: true });
  }

  function drawMeteorModel(cv, o, hexIdx) {
    const c = cv.getContext('2d');
    const S = cv.width;
    c.clearRect(0, 0, S, S);
    const large = o.kind === 'largeRock';
    const count = large ? 20 : 50;
    const idx = 1 + (((o.id * 13 + hexIdx * 7) % count) + count) % count;
    const dir = large ? 'large' : 'small';
    const file = 'meteorite-' + dir + '-' + (idx < 10 ? '0' + idx : idx) + '.webp';
    drawCardBackdrop(c, S, 700 + o.id * 53 + hexIdx * 11, [170, 172, 176]);
    const e = spriteEntry('sprites/meteorites/' + dir + '/' + file);
    const draw = function () { if (e.ready) c.drawImage(e.img, 0, 0, S, S); };
    if (e.ready) draw(); else e.img.addEventListener('load', draw, { once: true });
  }

  // ---------- Фон системы: чистые обои из art/итоговые объекты/wallpapers ----------
  const SYS_BG_SRC = {
    blue: 'bg/bg-blue.webp',
    teal: 'bg/bg-teal.webp',
    violet: 'bg/bg-violet.webp',
    amber: 'bg/bg-amber.webp'
  };
  const sysBgCache = new Map();

  // оттенок обоев подбирается по цвету звезды, как фоны у её спрайта
  function sysBgKey(star) {
    const c = hexToRgb(star.color);
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0.0001) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    if (h >= 240) return 'violet';
    if (h >= 205) return 'blue';
    if (h >= 160) return 'teal';
    return 'amber';
  }

  function bgImage(key) {
    let img = sysBgCache.get(key);
    if (!img) {
      img = new Image();
      img.onload = function () { requestRender(); };
      img.src = SYS_BG_SRC[key] || SYS_BG_SRC.blue;
      sysBgCache.set(key, img);
    }
    return img;
  }

  // фон на весь экран (cover) + затемнение; extraDark/violet — добавки для вида планеты
  function drawSpaceBg(key, cx, cy, extraDark, violet) {
    const img = bgImage(key);
    if (img.complete && img.naturalWidth) {
      const s = Math.max(view.w / img.naturalWidth, view.h / img.naturalHeight);
      const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
      ctx.drawImage(img, (view.w - dw) / 2, (view.h - dh) / 2, dw, dh);
    } else {
      const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(view.w, view.h) * 0.7);
      bg.addColorStop(0, '#0b1424');
      bg.addColorStop(1, '#03040a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, view.w, view.h);
    }
    ctx.fillStyle = 'rgba(2,3,8,' + (0.15 + (extraDark || 0)) + ')';
    ctx.fillRect(0, 0, view.w, view.h);
    if (violet) {
      ctx.fillStyle = 'rgba(122,88,200,' + violet + ')';
      ctx.fillRect(0, 0, view.w, view.h);
    }
  }

  // оттенок фона для мини-сетки внутри большого гекса
  function hexBgKey(hexIdx) {
    const kind = galaxy.kind[hexIdx];
    if (kind === D.KIND.STAR) {
      const stars = galaxy.hexStarsList(hexIdx);
      if (stars.length) return sysBgKey(galaxy.getStar(stars[0]));
      return 'blue';
    }
    if (kind === D.KIND.NEBULA) return 'violet';
    if (kind === D.KIND.METEOR) return 'amber';
    return 'violet';
  }

  // ---------- Вид планеты: крупная модель на фоне сетки ----------
  // Заготовка орбиты: спутники, корабли, станции.
  // Добавлять так: planetOrbitObjects.push({ kind: 'satellite', radius: 1.55, angle: 0, speed: 0.25 });
  const planetOrbitObjects = [];

  function planetOrbitPositions(cx, cy, r) {
    const out = [];
    for (let i = 0; i < planetOrbitObjects.length; i++) {
      const o = planetOrbitObjects[i];
      const a = (o.angle || 0) + animT * (o.speed == null ? 0.25 : o.speed) + i * 1.7;
      const rad = r * (o.radius || 1.55);
      out.push({
        o: o,
        x: cx + Math.cos(a) * rad,
        y: cy + Math.sin(a) * rad * 0.35,
        back: Math.sin(a) < 0
      });
    }
    return out;
  }

  function drawOrbitObject(it) {
    const o = it.o, x = it.x, y = it.y;
    const k = Math.max(6, Math.min(view.w, view.h) * 0.012);
    ctx.save();
    if (o.kind === 'ship') {
      ctx.fillStyle = 'rgba(150,220,255,0.9)';
      ctx.beginPath();
      ctx.moveTo(x, y - k * 0.6);
      ctx.lineTo(x + k * 0.45, y + k * 0.5);
      ctx.lineTo(x - k * 0.45, y + k * 0.5);
      ctx.closePath();
      ctx.fill();
    } else if (o.kind === 'station') {
      ctx.strokeStyle = 'rgba(200,220,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x - k * 0.5, y - k * 0.5, k, k);
      ctx.beginPath();
      ctx.moveTo(x - k * 0.8, y); ctx.lineTo(x + k * 0.8, y);
      ctx.moveTo(x, y - k * 0.8); ctx.lineTo(x, y + k * 0.8);
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.arc(x, y, k * 0.22, 0, 6.2832); ctx.fill();
      ctx.strokeStyle = 'rgba(160,200,255,0.75)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - k * 0.75, y - k * 0.17, k * 0.34, k * 0.34);
      ctx.strokeRect(x + k * 0.41, y - k * 0.17, k * 0.34, k * 0.34);
    }
    ctx.restore();
  }

  function drawPlanetView() {
    const p = galaxy.planetById(planetViewPid);
    if (!p) { viewMode = 'global'; return; }

    const panelW = side.classList.contains('open') ? side.offsetWidth : 0;
    const areaW = Math.max(1, view.w - panelW);
    const cx = areaW / 2;
    const cy = view.h / 2;
    const r = Math.min(areaW, view.h) * 0.30;

    // те же обои, что в системе: чуть темнее и на 10% фиолетовее
    drawSpaceBg('violet', cx, cy, 0.08, 0.10);

    // спутники на орбите планеты
    planetMoonHits = [];
    const moons = p.moons || [];
    const mpos = [];
    const orbTilt = -Math.PI / 6;   // орбита под 30° к горизонту
    for (let i = 0; i < moons.length; i++) {
      const m = moons[i];
      const a = animT * (0.22 / (1 + i * 0.45)) + i * 1.9;
      const rx = r * (1.15 + i * 0.24);
      const ex = Math.cos(a) * rx;
      const ey = Math.sin(a) * rx * 0.34;
      mpos.push({
        m: m,
        x: cx + ex * Math.cos(orbTilt) - ey * Math.sin(orbTilt),
        y: cy + ex * Math.sin(orbTilt) + ey * Math.cos(orbTilt),
        back: Math.sin(a) < 0,
        r: Math.max(3, r * 0.05 * (0.35 + 0.65 * m.sizeMoon))
      });
    }

    const pos = planetOrbitPositions(cx, cy, r);
    for (let i = 0; i < pos.length; i++) if (pos[i].back) drawOrbitObject(pos[i]);
    for (let i = 0; i < mpos.length; i++) if (mpos[i].back) drawMoonArt(ctx, mpos[i].x, mpos[i].y, mpos[i].r, mpos[i].m);
    drawPlanetArt(ctx, cx, cy, r, p, false, true);
    for (let i = 0; i < pos.length; i++) if (!pos[i].back) drawOrbitObject(pos[i]);
    for (let i = 0; i < mpos.length; i++) {
      const it = mpos[i];
      if (!it.back) drawMoonArt(ctx, it.x, it.y, it.r, it.m);
      const dist = Math.hypot(it.x - cx, it.y - cy);
      // скрытый за диском спутник не кликабелен
      if (!it.back || dist > r * 0.95) {
        planetMoonHits.push({ x: it.x, y: it.y, r: Math.max(18, it.r + 10), pid: planetViewPid, moon: it.m });
      }
    }
  }

  // спутники: свои спрайты по типу
  const MOON_SPRITE_K = 512 / 150;

  function moonSpritePath(m) {
    const dir = m.typeKey;
    let n = 1 + ((m.id * 7 + 3) % 24);
    const nn = n < 10 ? '0' + n : '' + n;
    return 'sprites/moons/' + dir + '/moon-' + dir + '-' + nn + '.webp';
  }

  // атмосфера спутника: только у крупных (больше Луны)
  function drawMoonAtmo(c, x, y, r, m) {
    if (!m || !m.atmo) return;
    const col = m.atmo === 4 ? '120,220,200' : '150,200,255';
    const g = c.createRadialGradient(x, y, r * 0.88, x, y, r * 1.42);
    g.addColorStop(0, 'rgba(' + col + ',0.30)');
    g.addColorStop(0.45, 'rgba(' + col + ',0.13)');
    g.addColorStop(1, 'rgba(' + col + ',0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(x, y, r * 1.42, 0, 6.2832);
    c.fill();
  }

  function drawMoonArt(c, x, y, r, m) {
    const e = spriteEntry(moonSpritePath(m));
    if (!e.ready) {
      drawMoonBody(c, x, y, r, m);
      drawMoonAtmo(c, x, y, r, m);
      return;
    }
    drawMoonAtmo(c, x, y, r, m);
    const s = r * MOON_SPRITE_K;
    c.drawImage(spriteCanvas(e, 192), x - s / 2, y - s / 2, s, s);
  }

  function drawStarView() {
    const st = galaxy.getStar(starViewIdx);
    if (!st) { viewMode = 'global'; return; }
    const panelW = side.classList.contains('open') ? side.offsetWidth : 0;
    const areaW = Math.max(1, view.w - panelW);
    const cx = areaW / 2, cy = view.h / 2;
    const R = Math.min(areaW, view.h) * 0.24;

    drawSpaceBg(sysBgKey(st), cx, cy, 0.06, 0.05);

    const sc = hexToRgb(st.color);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const gl = ctx.createRadialGradient(cx, cy, R * 0.8, cx, cy, R * 3.4);
    gl.addColorStop(0, rgba(sc, 0.22));
    gl.addColorStop(0.45, rgba(sc, 0.07));
    gl.addColorStop(1, rgba(sc, 0));
    ctx.fillStyle = gl;
    ctx.beginPath(); ctx.arc(cx, cy, R * 3.4, 0, 6.2832); ctx.fill();
    ctx.restore();

    if (!drawStarArt(ctx, cx, cy, R, st, true)) {
      const sprite = starSprite(st.color);
      const s = R * 4.4;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(sprite, cx - s / 2, cy - s / 2, s, s);
      ctx.restore();
      const body = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.2, R * 0.1, cx, cy, R);
      body.addColorStop(0, '#ffffff');
      body.addColorStop(0.5, st.color);
      body.addColorStop(1, shade(sc, 0.8));
      ctx.fillStyle = body;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.fill();
    }
  }

  function drawSystemMoon(it, m, mi, backPass) {
    const a = animT * (0.55 / (1 + mi * 0.6)) + mi * 2.1 + it.p.id * 0.7;
    const orbit = it.r * (1.75 + mi * 0.55);
    const x = it.x + Math.cos(a) * orbit;
    const y = it.y + Math.sin(a) * orbit * 0.35;
    const back = Math.sin(a) < 0;
    if (back !== backPass) return;
    const mr = Math.max(1.6, Math.min(it.r * 0.55, it.r * 0.22 * (0.4 + 0.6 * m.sizeMoon)));
    drawMoonArt(ctx, x, y, mr, m);
    // скрытый за диском спутник не кликабелен — клик уйдёт планете
    if (!back || Math.hypot(x - it.x, y - it.y) > it.r * 0.95) {
      sysMoonHits.push({ x: x, y: y, r: Math.max(7, mr + 4), pid: it.p.id, moon: m });
    }
  }

  function drawSystemView() {
    const star = galaxy.getStar(sysStarIdx);
    const cx = view.w / 2, cy = view.h / 2 + 8;
    const minDim = Math.min(view.w, view.h);
    const starR = Math.max(14, minDim * 0.058) * sysZoom;
    const maxOrbit = minDim * 0.44 * sysZoom;
    const tilt = 0.42;                     // взгляд чуть сверху

    sysPlanetHits = [];
    sysMoonHits = [];

    drawSpaceBg(sysBgKey(star), cx, cy);

    // диск эклиптики — статичен, масштабируется только зумом
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, tilt);
    const disc = ctx.createRadialGradient(0, 0, starR * 0.5, 0, 0, maxOrbit * 1.06);
    disc.addColorStop(0, 'rgba(95,125,195,0.12)');
    disc.addColorStop(0.65, 'rgba(60,80,140,0.05)');
    disc.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = disc;
    ctx.beginPath(); ctx.arc(0, 0, maxOrbit * 1.06, 0, 6.2832); ctx.fill();
    ctx.restore();

    const planets = star.planets.concat(star.dwarfs);
    const n = Math.max(1, planets.length);

    // орбиты — статичные кольца, масштабируются зумом, не вращаются
    for (let i = 0; i < planets.length; i++) {
      const orbit = starR * 1.7 + (i / n) * (maxOrbit - starR * 1.7);
      ctx.strokeStyle = 'rgba(120,160,225,0.16)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.ellipse(cx, cy, orbit, orbit * tilt, 0, 0, 6.2832);
      ctx.stroke();
    }

    // положения планет: вращение сдвигает фазу, но планеты остаются на своих кольцах
    const items = planets.map((p, i) => {
      const orbit = starR * 1.7 + (i / n) * (maxOrbit - starR * 1.7);
      const speed = 0.55 / Math.pow(orbit / starR, 1.5);
      const ang = animT * speed + i * 2.3999632 + sysYaw;
      const wz = Math.sin(ang) * orbit;
      return {
        p: p,
        x: cx + Math.cos(ang) * orbit,
        y: cy + wz * tilt,
        z: wz,
        r: Math.max(3.2, minDim * 0.011) * planetSize(p) * sysZoom
      };
    });

    const drawOne = it => {
      const p = it.p;
      const owner = state.owners.get(p.id);
      if (owner !== undefined) {
        ctx.strokeStyle = GM.factionColor(state, owner);
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(it.x, it.y, it.r + 4, 0, 6.2832); ctx.stroke();
      }
      const moons = p.moons || [];
      // дальние спутники — за планетой
      for (let mi = 0; mi < moons.length; mi++) drawSystemMoon(it, moons[mi], mi, true);
      drawPlanetArt(ctx, it.x, it.y, it.r, p, p.typeKey === 'gasGiant' && (p.id % 3 === 0));
      // ближние — перед планетой
      for (let mi = 0; mi < moons.length; mi++) drawSystemMoon(it, moons[mi], mi, false);
      sysPlanetHits.push({ x: it.x, y: it.y, r: Math.max(14, it.r + 8), pid: p.id });
    };

    // дальние планеты — за звездой
    items.filter(it => it.z < 0).forEach(drawOne);

    // звезда: арт-спрайт, иначе процедурные лучи + тело
    const artR = starR * (STAR_SIZE_K[starClassKey(star)] || 1);
    const scGlow = hexToRgb(star.color);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sysHalo = ctx.createRadialGradient(cx, cy, artR * 0.85, cx, cy, artR * 3.0);
    sysHalo.addColorStop(0, rgba(scGlow, 0.18));
    sysHalo.addColorStop(0.45, rgba(scGlow, 0.06));
    sysHalo.addColorStop(1, rgba(scGlow, 0));
    ctx.fillStyle = sysHalo;
    ctx.beginPath(); ctx.arc(cx, cy, artR * 3.0, 0, 6.2832); ctx.fill();
    ctx.restore();

    if (!drawStarArt(ctx, cx, cy, artR, star)) {
      const sprite = starSprite(star.color);
      const sSize = starR * 4.4;
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(sprite, cx - sSize / 2, cy - sSize / 2, sSize, sSize);
      ctx.globalCompositeOperation = 'source-over';

      const sc2 = hexToRgb(star.color);
      const body = ctx.createRadialGradient(cx - starR * 0.2, cy - starR * 0.2, starR * 0.1, cx, cy, starR);
      body.addColorStop(0, '#ffffff');
      body.addColorStop(0.45, 'rgb(' + Math.min(255, sc2[0] + 25) + ',' + Math.min(255, sc2[1] + 25) + ',' + Math.min(255, sc2[2] + 25) + ')');
      body.addColorStop(0.85, star.color);
      body.addColorStop(1, shade(sc2, 0.85));
      ctx.fillStyle = body;
      ctx.beginPath(); ctx.arc(cx, cy, starR, 0, 6.2832); ctx.fill();
    }

    // ближние планеты — перед звездой
    items.filter(it => it.z >= 0).forEach(drawOne);

    sysPlanetHits.push({ x: cx, y: cy, r: starR * 1.2, star: true });
  }

  // ---------- Навигация по уровням ----------
  function setViewBar() {
    const bar = $('viewbar');
    const cap = $('sysCaption');
    if (viewMode === 'global') {
      bar.classList.add('hidden');
      cap.classList.add('hidden');
      $('hint').style.display = '';
      return;
    }
    $('hint').style.display = 'none';
    bar.classList.remove('hidden');
    let html = '<b>Галактика</b>';
    if (hexViewIdx >= 0) {
      const kind = galaxy.kind[hexViewIdx];
      const kindName = kind === D.KIND.STAR ? 'Звёздный гекс'
        : kind === D.KIND.NEBULA ? 'Туманность'
          : kind === D.KIND.METEOR ? 'Метеоритное поле' : 'Чёрная дыра';
      html += ' / <b>Гекс ' + (hexViewIdx % galaxy.cols) + ':' + ((hexViewIdx / galaxy.cols) | 0) + '</b>' +
        ' <span class="muted">· ' + kindName;
      if (kind === D.KIND.STAR) {
        const stars = galaxy.hexStarsList(hexViewIdx);
        let planets = 0;
        for (const si of stars) planets += galaxy.getStar(si).planets.length;
        html += ' · ' + stars.length + ' ' + plural(stars.length, 'звезда', 'звезды', 'звёзд') +
          ' · ' + planets + ' ' + plural(planets, 'планета', 'планеты', 'планет');
      } else if (kind === D.KIND.BLACKHOLE) {
        const ring = galaxy.bhRing[hexViewIdx];
        html += ' · ' + (ring === 0 ? 'ядро' : 'кольцо ' + ring);
      }
      html += '</span>';
    }
    if (viewMode === 'system' && sysStarIdx >= 0) {
      html += ' / <b>' + galaxy.getStar(sysStarIdx).name + '</b>';
      const st = galaxy.getStar(sysStarIdx);
      cap.textContent = st.className + ' · ' + st.temperature + ' K · планет ' + st.planets.length +
        (st.dwarfs.length ? ' · карликов ' + st.dwarfs.length : '');
      cap.classList.remove('hidden');
    } else if (viewMode === 'star' && starViewIdx >= 0) {
      const stv = galaxy.getStar(starViewIdx);
      if (stv) {
        html += ' / <b>' + stv.name + '</b>';
        cap.textContent = stv.className + ' · ' + stv.temperature + ' K · планет ' + stv.planets.length +
          (stv.dwarfs.length ? ' · карликов ' + stv.dwarfs.length : '');
        cap.classList.remove('hidden');
      } else {
        cap.classList.add('hidden');
      }
    } else if (viewMode === 'planet' && planetViewPid >= 0) {
      const pv = galaxy.planetById(planetViewPid);
      if (pv) {
        html += ' / <b>' + pv.name + '</b>';
        const at = GM.atmosphereOf(pv);
        cap.textContent = pv.typeName + ' · ' + pv.temperature + ' °C · ' + (at ? at.name : '');
        cap.classList.remove('hidden');
      } else {
        cap.classList.add('hidden');
      }
    } else {
      cap.classList.add('hidden');
    }
    $('crumbs').innerHTML = html;
    $('viewManage').style.display = viewMode === 'hex' ? '' : 'none';
    $('viewDemo').style.display = viewMode === 'hex' ? '' : 'none';
  }

  function openHexView(hexIdx) {
    viewMode = 'hex';
    hexViewIdx = hexIdx;
    sysStarIdx = -1;
    planetViewPid = -1;
    starViewIdx = -1;
    hexPanX = 0;
    hexPanY = 0;
    hexYaw = 0;
    hexZoom = 1;
    closePanel();
    setViewBar();
    requestRender();
  }

  function openSystem(starIdx) {
    viewMode = 'system';
    sysStarIdx = starIdx;
    planetViewPid = -1;
    starViewIdx = -1;
    sysYaw = 0;
    sysZoom = 1;
    setViewBar();
    requestRender();
  }

  function goBack() {
    if (viewMode === 'star') {
      if (starViewIdx >= 0) {
        const hx = GM.starHexIndex(galaxy, starViewIdx);
        if (hx >= 0) hexViewIdx = hx;
      }
      starViewIdx = -1;
      viewMode = hexViewIdx >= 0 ? 'hex' : 'global';
      closePanel();
      setViewBar();
      requestRender();
      return;
    }
    if (viewMode === 'planet') {
      const pv = planetViewPid >= 0 ? galaxy.planetById(planetViewPid) : null;
      if (pv) {
        const hx = GM.starHexIndex(galaxy, pv.starIdx);
        if (hx >= 0) hexViewIdx = hx;
      }
      planetViewPid = -1;
      viewMode = hexViewIdx >= 0 ? 'hex' : 'global';
      closePanel();
      setViewBar();
      requestRender();
      return;
    }
    if (viewMode === 'system') {
      // выходим в гекс, где находится эта звезда, а не сразу в галактику
      if (sysStarIdx >= 0) {
        const hx = GM.starHexIndex(galaxy, sysStarIdx);
        if (hx >= 0) hexViewIdx = hx;
      }
      viewMode = hexViewIdx >= 0 ? 'hex' : 'global';
      sysStarIdx = -1;
    } else if (viewMode === 'hex') {
      viewMode = 'global';
      hexViewIdx = -1;
    }
    closePanel();
    setViewBar();
    requestRender();
  }

  function requestRender() {
    dirty = true;
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () {
      rafPending = false;
      if (dirty) { render(); dirty = false; }
    });
  }

  // ---------- Карточки планеты и звезды ----------
  function findHit(list, x, y) {
    let best = null, bestD = Infinity;
    for (const h of list) {
      const d = (h.x - x) ** 2 + (h.y - y) ** 2;
      if (d <= h.r * h.r && d < bestD) { bestD = d; best = h; }
    }
    return best;
  }

  // Карточка спутника (фон пока простой, без карточки-сетки)
  function openMoonCard(pid, moon) {
    if (!moon) return;
    const p = galaxy.planetById(pid);
    const host = p ? p.name : '—';
    const sizeTxt = String(moon.sizeMoon).replace('.', ',');
    const html = '<h2>' + moon.name + '</h2>' +
      '<div class="sub">Спутник · ' + host + '</div>' +
      '<div class="inspect-art"><canvas id="moonArt" class="moon" width="220" height="220"></canvas></div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Тип</span><b>' + moon.typeName + '</b></div>' +
      '<div class="kv"><span class="muted">Размер</span><b>' + sizeTxt + ' × Луны</b></div>' +
      '<div class="kv"><span class="muted">Температура</span><b>' + moon.temperature + ' °C</b></div>' +
      '<div class="kv"><span class="muted">Атмосфера</span><b class="' + (moon.atmo ? '' : 'neg') + '">' +
        (moon.atmo === 4 ? 'Метановая' : moon.atmo === 2 ? 'Разреженная' : 'Нет') + '</b></div>' +
      '<div class="kv"><span class="muted">Планета</span><b>' + host + '</b></div>' +
      '</div>' +
      '<div class="popup-actions">' +
      (p ? '<button class="big ghost" data-act="planetview" data-pid="' + pid + '">Планета</button>' : '') +
      '</div>';
    openModal(html);
    const cv = $('moonArt');
    if (cv) {
      const c = cv.getContext('2d');
      const W = cv.width, H = cv.height;
      c.clearRect(0, 0, W, H);
      const g = c.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W * 0.5);
      g.addColorStop(0, 'rgba(120,150,200,0.12)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      drawMoonArt(c, W / 2, H / 2, W * 0.34, moon);
    }
  }

  function openPlanetCard(pid) {
    const p = galaxy.planetById(pid);
    if (!p) return;
    const owner = state.owners.get(pid);
    const star = galaxy.getStar(p.starIdx);

    let status;
    if (owner === undefined) status = '<span class="tag">свободна</span>';
    else if (owner === 0) status = '<span class="tag own">ваша колония</span>';
    else status = '<span class="tag war">' + GM.factionName(state, owner) + '</span>';

    let actions = '';
    let hint = '';
    if (owner === undefined) {
      const chk = GM.canColonize(state, p);
      actions = '<button class="big" data-act="colonize" data-pid="' + pid + '"' + (chk.ok ? '' : ' disabled') + '>Заселить</button>';
      if (!chk.ok) hint = '<div class="small muted" style="margin-top:6px">' + chk.why + '</div>';
    } else if (owner === 0) {
      actions = '<button class="big" data-act="opencolony" data-pid="' + pid + '">Открыть колонию</button>';
    } else {
      actions = '<button class="big" data-act="request" data-pid="' + pid + '">Запросить разрешение</button>' +
        '<button class="big ghost" data-act="force" data-pid="' + pid + '">Захватить силой</button>';
    }
    actions += faunaActionButtons(pid, owner);

    const habOk = GM.habitableForRace(state.player.race, p);
    const habWhy = habOk ? '' : GM.habitabilityWhy(state.player.race, p);
    const atmo = GM.atmosphereOf(p);
    const fauna = GM.faunaDescribe(state, pid);

    const html = '<h2>' + p.name + (p.isDwarf ? ' <span class="muted small">карликовая</span>' : '') + '</h2>' +
      '<div class="sub">' + p.typeName + ' · ' + star.name + '</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Средняя температура</span><b>' + p.temperature + ' °C</b></div>' +
      '<div class="kv"><span class="muted">Диапазон</span><b>' + p.tempMin + ' … ' + p.tempMax + ' °C</b></div>' +
      '<div class="kv"><span class="muted">Масса</span><b>' + fmt(p.mass) + ' т</b></div>' +
      '<div class="kv"><span class="muted">Осталось в недрах</span><b>' + fmt((state.colonies.get(pid) || p).massLeft) + ' т</b></div>' +
      '<div class="kv"><span class="muted">Орбита</span><b>' + p.distance.toFixed(2) + ' а.е.</b></div>' +
      '<div class="kv"><span class="muted">Пригодность</span><b class="' + (habOk ? '' : 'neg') + '">' +
        (habOk ? Math.round(p.hab * 100) + '%' : '0%') + '</b></div>' +
      (habOk ? '' : '<div class="kv"><span class="muted">Почему непригодна</span><b class="neg">' + habWhy + '</b></div>') +
      '<div class="kv"><span class="muted">Атмосфера</span><b class="' + (atmo.ok ? '' : 'neg') + '">' + atmo.name + '</b></div>' +
      '<div class="small muted" style="margin:2px 0 8px">Состав: ' + atmo.mix + '</div>' +
      '<div class="kv"><span class="muted">Биосфера</span><b>' + bioLine(p) + '</b></div>' +
      (bioSubLine(p) ? '<div class="kv"><span class="muted">Подземный океан</span><b>' + bioSubLine(p) + '</b></div>' : '') +
      (fauna ? '<div class="kv"><span class="muted">Фауна</span><b>' + fauna + '</b></div>' : '') +
      '<div class="kv"><span class="muted">Статус</span><b>' + status + '</b></div>' +
      '</div>' +
      '<h3>Действия</h3>' + actions + hint;
    openModal(html);
  }

  // строка биосферы для карточки планеты
  function bioLine(p) {
    if (!BIO || !p || !state) return '—';
    if (p.typeKey === 'solidGiant' || p.typeKey === 'metal') return 'жизни нет';
    return BIO.describe(BIO.forPlanet(p, state.seed));
  }

  // отдельная строка для подземного океана (может жить параллельно с поверхностью)
  function bioSubLine(p) {
    if (!BIO || !BIO.forSubsurface || !p || !state) return '';
    if (p.typeKey === 'gasGiant' || p.typeKey === 'solidGiant' || p.typeKey === 'metal') return '';
    const bio = BIO.forSubsurface(p, state.seed);
    return bio && bio.alive ? BIO.describe(bio) : '';
  }

  function planetStatusTag(pid) {
    const owner = state.owners.get(pid);
    if (owner === undefined) return '<span class="tag">свободна</span>';
    if (owner === 0) return '<span class="tag own">ваша колония</span>';
    return '<span class="tag war">' + GM.factionName(state, owner) + '</span>';
  }

  // кнопки охоты на космическую фауну
  function faunaActionButtons(pid, owner) {
    if (owner !== undefined && owner !== 0) return '';
    const opts = GM.faunaHuntOptions(state, pid);
    return opts.map(o =>
      '<button class="big ghost" data-act="hunt" data-pid="' + pid + '" data-kind="' + o.kind + '">' +
      'Охота: ' + o.label + ' (' + o.count + ')</button>'
    ).join('');
  }

  function planetActionButtons(pid) {
    const p = galaxy.planetById(pid);
    if (!p) return '';
    const owner = state.owners.get(pid);
    let html = '';
    if (owner === undefined) {
      const chk = GM.canColonize(state, p);
      html += '<button class="big" data-act="colonize" data-pid="' + pid + '"' + (chk.ok ? '' : ' disabled') + '>Колонизация</button>';
      if (!chk.ok) html += '<div class="small muted" style="margin-top:-2px">' + chk.why + '</div>';
    } else if (owner === 0) {
      html += '<button class="big" data-act="opencolony" data-pid="' + pid + '">Моя колония</button>';
    } else {
      html += '<button class="big" data-act="request" data-pid="' + pid + '">Запросить разрешение</button>';
      html += '<button class="big ghost" data-act="force" data-pid="' + pid + '">Захватить силой</button>';
    }
    html += faunaActionButtons(pid, owner);
    return html;
  }

  function openPlanetActions(pid) {
    const p = galaxy.planetById(pid);
    if (!p) return;
    const st = galaxy.getStar(p.starIdx);
    const html = '<div class="popup-head">' +
      '<canvas id="popupPlanet" width="96" height="96"></canvas>' +
      '<div><h2>' + p.name + '</h2>' +
      '<div class="sub">' + p.typeName + ' · ' + st.name + '</div>' +
      '<div>' + planetStatusTag(pid) + '</div></div>' +
      '</div>' +
      '<div class="popup-actions">' +
      '<button class="big" data-act="inspectplanet" data-pid="' + pid + '">Осмотреть планету</button>' +
      planetActionButtons(pid) +
      '<button class="big ghost" data-act="planetcard" data-pid="' + pid + '">Карточка</button>' +
      '</div>';
    openModal(html);
    spriteEntry(planetSpritePath(p));
    const cv = $('popupPlanet');
    if (cv) {
      const ringed = p.typeKey === 'gasGiant' && p.id % 3 === 0;
      drawPlanetArt(cv.getContext('2d'), 48, 48, ringed ? 22 : 34, p, ringed);
    }
  }

  // ---------- Полноэкранный вид планеты ----------
  function openPlanetView(pid) {
    const p = galaxy.planetById(pid);
    if (!p) return;
    const st = galaxy.getStar(p.starIdx);
    const habOk = GM.habitableForRace(state.player.race, p);
    const habWhy = habOk ? '' : GM.habitabilityWhy(state.player.race, p);
    const atmo = GM.atmosphereOf(p);
    const fauna = GM.faunaDescribe(state, pid);

    panelMode = null;
    planetViewPid = pid;
    starViewIdx = -1;
    viewMode = 'planet';
    sideBody.innerHTML =
      '<h2>' + p.name + '</h2>' +
      '<div class="sub">' + p.typeName + ' · ' + st.name + '</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Температура</span><b>' + p.temperature + ' °C</b></div>' +
      '<div class="kv"><span class="muted">Масса</span><b>' + fmt(p.mass) + ' т</b></div>' +
      '<div class="kv"><span class="muted">Пригодность</span><b class="' + (habOk ? '' : 'neg') + '">' +
        (habOk ? Math.round(p.hab * 100) + '%' : '0%') + '</b></div>' +
      (habOk ? '' : '<div class="kv"><span class="muted">Почему непригодна</span><b class="neg">' + habWhy + '</b></div>') +
      '<div class="kv"><span class="muted">Атмосфера</span><b class="' + (atmo.ok ? '' : 'neg') + '">' + atmo.name + '</b></div>' +
      '<div class="kv"><span class="muted">Биосфера</span><b>' + bioLine(p) + '</b></div>' +
      (bioSubLine(p) ? '<div class="kv"><span class="muted">Подземный океан</span><b>' + bioSubLine(p) + '</b></div>' : '') +
      (fauna ? '<div class="kv"><span class="muted">Фауна</span><b>' + fauna + '</b></div>' : '') +
      '<div class="kv"><span class="muted">Спутники</span><b>' + ((p.moons || []).length || '—') + '</b></div>' +
      '<div class="kv"><span class="muted">Статус</span><b>' + planetStatusTag(pid) + '</b></div>' +
      '</div>' +
      '<div class="popup-actions">' +
      planetActionButtons(pid) +
      '<button class="big ghost" data-act="planetcard" data-pid="' + pid + '">Карточка</button>' +
      '<button class="big ghost" data-act="planetback" data-pid="' + pid + '">← Назад</button>' +
      '</div>';

    side.classList.add('open');
    setViewBar();
    requestRender();
  }

  function openPlanetInspect(pid) {
    const p = galaxy.planetById(pid);
    if (p) spriteEntry(planetSpritePath(p));   // начинаем грузить спрайт заранее
    closeModal();
    openPlanetView(pid);
  }

  function drawStarPreview(cv, st) {
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    const cx = w / 2, cy = h / 2;
    const col = hexToRgb(st.color);
    ctx.clearRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.5);
    glow.addColorStop(0, rgba(col, 0.5));
    glow.addColorStop(0.35, rgba(col, 0.16));
    glow.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    const art = spriteEntry(starSpritePath(st));
    if (art.ready) {
      ctx.drawImage(spriteTinted(art, starSpriteFilter(st), true), 0, 0, w, h);
      return;
    }
    ctx.drawImage(starSprite(st.color, true), 0, 0, w, h);
    if (w >= 200) {
      ctx.fillStyle = st.color;
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.11, 0, 6.2832); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(cx, cy, w * 0.055, 0, 6.2832); ctx.fill();
    }
  }

  function openStarActions(starIdx) {
    const st = galaxy.getStar(starIdx);
    if (!st) return;
    const html = '<div class="popup-head">' +
      '<canvas id="popupStar" class="star" width="96" height="96"></canvas>' +
      '<div><h2>' + st.name + '</h2>' +
      '<div class="sub">' + st.className + '</div>' +
      '<div class="small muted">' + st.planets.length + ' планет · ' + st.dwarfs.length + ' карликовых</div></div>' +
      '</div>' +
      '<div class="popup-actions">' +
      '<button class="big" data-act="inspectstar" data-star="' + starIdx + '">Осмотреть звезду</button>' +
      '<button class="big ghost" data-act="starcard" data-star="' + starIdx + '">Карточка звезды</button>' +
      '</div>';
    openModal(html);
    const cv = $('popupStar');
    if (cv) drawStarPreview(cv, st);
  }

  function openStarPanel(starIdx) {
    const st = galaxy.getStar(starIdx);
    const hex = GM.starHexIndex(galaxy, starIdx);
    const hexTxt = hex >= 0 ? (hex % galaxy.cols) + ':' + ((hex / galaxy.cols) | 0) : '—';
    panelMode = null;
    starViewIdx = starIdx;
    planetViewPid = -1;
    viewMode = 'star';
    sideBody.innerHTML =
      '<h2>' + st.name + '</h2>' +
      '<div class="sub">' + st.className + '</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Температура</span><b>' + st.temperature + ' K</b></div>' +
      '<div class="kv"><span class="muted">Светимость</span><b>' + st.luminosity + ' L☉</b></div>' +
      '<div class="kv"><span class="muted">Гекс</span><b>' + hexTxt + '</b></div>' +
      '<div class="kv"><span class="muted">Планет</span><b>' + st.planets.length + '</b></div>' +
      '<div class="kv"><span class="muted">Карликовых</span><b>' + st.dwarfs.length + '</b></div>' +
      '</div>' +
      '<div class="popup-actions">' +
      '<button class="big ghost" data-act="starcard" data-star="' + starIdx + '">Карточка звезды</button>' +
      '<button class="big ghost" data-act="starback">← Назад</button>' +
      '</div>';
    side.classList.add('open');
  }

  // перекрывает старую модальную версию: «Осмотреть звезду» открывает вид звезды
  function openStarInspect(starIdx) {
    closeModal();
    openStarPanel(starIdx);
    setViewBar();
    requestRender();
  }

  function openHexCellCard(q, r) {
    const hex = hexViewIdx;
    const col = hex % galaxy.cols;
    const row = (hex / galaxy.cols) | 0;
    const SHP = GM.SHIPS;
    const scanned = SHP ? SHP.isScanned(state, hex, q, r) : false;
    const found = SHP ? SHP.foundAt(state, hex, q, r) : null;

    let html = '<h2>' + (scanned ? 'Изученный гекс' : 'Пустой гекс') + '</h2>' +
      '<div class="sub">Клетка ' + q + ':' + r + ' · большой гекс ' + col + ':' + row + '</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Содержимое</span><b>' +
      (found ? (found.kind === 'wreck' ? 'обломки' : 'метеориты') : 'пусто') + '</b></div>' +
      '<div class="kv"><span class="muted">Координаты</span><b>' + q + ':' + r + '</b></div>' +
      '<div class="kv"><span class="muted">Статус</span><b>' + (scanned ? 'изучен' : 'не изучен') + '</b></div>' +
      (found ? '<div class="kv"><span class="muted">Найдено</span><b>' +
        (D.RES_BY_KEY[found.resource] ? D.RES_BY_KEY[found.resource].name : found.resource) +
        ' · ' + Math.round(found.amount) + '</b></div>' : '') +
      '</div>';

    if (SHP && !scanned) {
      html += '<div class="popup-actions">' +
        '<button class="big" data-act="scanopen" data-hex="' + hex + '" data-q="' + q + '" data-r="' + r + '">📡 Сканировать гекс</button>' +
        '</div>';
    } else if (SHP) {
      html += '<div class="small muted" style="margin-top:8px">Гекс изучен: корабли ходят здесь быстрее' +
        (found ? ', объекты видны только вам.' : '.') + '</div>';
    }
    openModal(html);
  }

  // ---------- Разведка: выбор корабля ----------
  let scanTarget = null;   // { hex, q, r, shipId }

  function scanShipPosition(s) {
    if (s.hex == null || s.hex < 0) return '—';
    return (s.hex % galaxy.cols) + ':' + ((s.hex / galaxy.cols) | 0) + ' · ' + s.q + ':' + s.r;
  }

  function shipTemplateName(s) {
    const def = GM.SHIPS && GM.SHIPS.SHIP_DEFS[s.template || s.hull];
    return def ? def.name : (s.name || 'корабль');
  }

  function openScanDialog() {
    if (!scanTarget) return;
    const SHP = GM.SHIPS;
    const free = SHP.freeScanShips(state);
    const picked = scanTarget.shipId != null ? state.ships.find(s => s.id === scanTarget.shipId) : null;

    let html = '<h2>Сканировать гекс</h2>' +
      '<div class="sub">Большой гекс ' + (scanTarget.hex % galaxy.cols) + ':' + ((scanTarget.hex / galaxy.cols) | 0) +
      ' · клетка ' + scanTarget.q + ':' + scanTarget.r + '</div>';

    if (!free.length) {
      html += '<div class="small muted" style="margin:10px 0">Нет свободных кораблей со сканером. ' +
        'Постройте разведчика в колонии с космопортом.</div>';
    } else {
      html += '<div class="block">';
      for (const s of free) {
        const sel = picked && picked.id === s.id;
        const hours = SHP.hoursBetween(state, s, scanTarget.hex, scanTarget.q, scanTarget.r);
        html += '<div class="build-row">' +
          '<span class="bicon">🛰</span>' +
          '<span class="bname">' + SHP.shipTitle(s) + '<div class="bcost">' + scanShipPosition(s) +
          ' · ' + hours.toFixed(1) + ' ч</div></span>' +
          '<button class="act' + (sel ? ' primary' : '') + '" data-act="scanship" data-ship="' + s.id + '">' +
          (sel ? '✓' : 'Выбрать') + '</button>' +
          '</div>';
      }
      html += '</div>';
    }

    const hours = picked ? SHP.hoursBetween(state, picked, scanTarget.hex, scanTarget.q, scanTarget.r) : 0;
    html += '<div class="popup-actions" style="flex-wrap:wrap">' +
      '<button class="big" data-act="scanconfirm"' + (picked ? '' : ' disabled') + '>' +
      (picked ? 'Отправить флот · ' + hours.toFixed(1) + ' ч' : 'Отправить флот') + '</button>' +
      '<button class="big ghost" data-act="scanbusy">Другие</button>' +
      '<button class="big ghost" data-act="closemodal">Отмена</button>' +
      '</div>';
    openModal(html);
  }

  function openBusyShips() {
    const SHP = GM.SHIPS;
    const busy = SHP.busyShips(state);
    let html = '<h2>Занятые корабли</h2>' +
      '<div class="sub">Можно завершить миссию и освободить корабль</div>';
    if (!busy.length) {
      html += '<div class="small muted" style="margin:10px 0">Все корабли свободны.</div>';
    } else {
      html += '<div class="block">';
      for (const s of busy) {
        const m = s.mission || {};
        const left = Math.max(0, (m.arriveT || 0) - state.t);
        html += '<div class="build-row">' +
          '<span class="bicon">🛰</span>' +
          '<span class="bname">' + SHP.shipTitle(s) + '<div class="bcost">' +
          (m.type === 'scan' ? 'сканирование' : 'миссия') + ' · осталось ' + left.toFixed(1) + ' ч</div></span>' +
          '<button class="act" data-act="shipcard" data-ship="' + s.id + '">Карточка</button>' +
          '</div>';
      }
      html += '</div>';
    }
    html += '<div class="popup-actions">' +
      '<button class="big ghost" data-act="scanopen">← К выбору</button>' +
      '<button class="big ghost" data-act="closemodal">Закрыть</button>' +
      '</div>';
    openModal(html);
  }

  function openShipCard(id) {
    const SHP = GM.SHIPS;
    const s = (state.ships || []).find(x => x.id === id);
    if (!s) return;
    const m = s.mission;
    const left = m ? Math.max(0, (m.arriveT || 0) - state.t) : 0;
    const status = s.status === 'mission' ? 'на миссии' : 'свободен';
    const st = SHP.statsOf(s);
    const moduleRows = (s.modules || []).map(k => {
      const mod = SHP.MODULES[k];
      if (!mod) return '<div class="kv"><span>' + k + '</span><b>—</b></div>';
      return '<div class="kv"><span>' + mod.icon + ' ' + mod.name + '</span><b class="small muted">' +
        mod.desc + '</b></div>';
    }).join('');
    let html = '<h2>' + SHP.shipTitle(s) + '</h2>' +
      '<div class="sub">' + status + ' · шаблон «' + shipTemplateName(s) + '»</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Модули</span><b>' + (s.modules || []).length + '</b></div>' +
      moduleRows +
      '<div class="kv"><span class="muted">Экипаж</span><b>' + st.crew + '</b></div>' +
      '<div class="kv"><span class="muted">Трюм</span><b>' + st.cargo + ' т</b></div>' +
      '<div class="kv"><span class="muted">Топливо</span><b>' + st.fuel + '</b></div>' +
      '<div class="kv"><span class="muted">Скорость</span><b>×' + st.speedFactor.toFixed(2) + '</b></div>' +
      (st.weaponSlots || st.shieldSlots
        ? '<div class="kv"><span class="muted">Слоты</span><b>🛡 ' + st.shieldSlots + ' · ⚔ ' + st.weaponSlots + '</b></div>'
        : '') +
      '<div class="kv"><span class="muted">Позиция</span><b>' + scanShipPosition(s) + '</b></div>' +
      (m ? '<div class="kv"><span class="muted">Миссия</span><b>' +
        (m.type === 'scan' ? 'сканирование ' + m.q + ':' + m.r : m.type) + '</b></div>' +
        '<div class="kv"><span class="muted">Осталось</span><b>' + left.toFixed(1) + ' ч</b></div>' : '') +
      '</div>';

    if (m) {
      html += '<div class="popup-actions">' +
        '<button class="big" data-act="stopship" data-ship="' + s.id + '">Завершить миссию и остановиться</button>' +
        '<button class="big ghost" data-act="closemodal">Закрыть</button>' +
        '</div>';
    } else {
      html += '<div class="popup-actions"><button class="big ghost" data-act="closemodal">Закрыть</button></div>';
    }
    openModal(html);
  }

  function openBlackHoleCard(hexIdx) {
    const b = galaxy.bhIndex[hexIdx];
    const info = (galaxy.bhInfo && galaxy.bhInfo[b]) || { name: 'Горизонт событий', mass: 5e6, radiusKm: 1.5e7 };
    const ring = galaxy.bhRing[hexIdx];
    const ringName = ring === 0 ? 'ядро' : (ring <= 2 ? 'зона всасывания' : 'орбитальная зона');
    const col = hexIdx % galaxy.cols;
    const row = (hexIdx / galaxy.cols) | 0;
    const massMln = (info.mass / 1e6).toFixed(1).replace('.', ',');
    const radMln = (info.radiusKm / 1e6).toFixed(1).replace('.', ',');

    const html = '<h2>' + info.name + '</h2>' +
      '<div class="sub">Чёрная дыра · ' + ringName + '</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Масса</span><b>' + massMln + ' млн M☉</b></div>' +
      '<div class="kv"><span class="muted">Радиус горизонта</span><b>' + radMln + ' млн км</b></div>' +
      '<div class="kv"><span class="muted">Координаты</span><b>' + col + ':' + row + '</b></div>' +
      '<div class="kv"><span class="muted">Сектор</span><b>' + ringName + '</b></div>' +
      '</div>' +
      '<div class="small muted" style="margin-top:8px">Кольца 1–2 уничтожают корабли, кольцо 3 — орбитальная зона для добычи тёмной материи.</div>';
    openModal(html);
  }

  function openFleetCard(id) {
    const f = state.fleets.find(x => x.id === id);
    if (!f) return;
    const hull = (GM.TRAVEL && GM.TRAVEL.HULLS[f.hull]) || { name: f.hull, tank: 1, vHex: 0, vLocal: 0 };
    const col = GM.factionColor(state, f.owner);
    const mission = f.mission === 'colonize' ? 'Колонизация'
      : f.mission === 'demo' ? 'Демо-патруль'
        : f.mission === 'move' ? 'Перелёт' : (f.mission || 'Полёт');
    const pos = f.pos || {};
    let stage = '—';
    if (f.docked) stage = 'в доке';
    else if (pos.scale === 'local') stage = 'в мини-сетке';
    else if (pos.scale === 'galaxy') stage = 'межгексовый перелёт';
    else if (pos.scale === 'orbit') stage = 'орбита';
    else if (pos.scale === 'planet') stage = 'планета';
    const left = Math.max(0, (f.arriveT || 0) - state.t);
    const fromP = f.fromPlanetId != null ? GM.planetOf(state, f.fromPlanetId) : null;
    const toP = f.toPlanetId != null ? GM.planetOf(state, f.toPlanetId) : null;
    let posText = '—';
    if (pos.scale === 'local' && pos.cell) posText = 'мини-гекс ' + pos.cell.q + ':' + pos.cell.r;
    else if (pos.scale === 'galaxy' && pos.hex != null) {
      posText = 'гекс ' + (pos.hex % galaxy.cols) + ':' + ((pos.hex / galaxy.cols) | 0);
    } else if (fromP && pos.scale === 'orbit') posText = fromP.name;
    else if (toP && pos.scale === 'orbit') posText = toP.name;

    let cargoHtml = '';
    for (const k in (f.cargo || {})) {
      if (!f.cargo[k]) continue;
      const r = D.RES_BY_KEY[k];
      const label = k === 'colonists' ? 'Колонисты' : (r ? (r.icon + ' ' + r.name) : k);
      const unit = r ? r.unit : 'чел.';
      cargoHtml += '<div class="kv"><span class="muted">' + label + '</span><b>' +
        Math.round(f.cargo[k]) + ' ' + unit + '</b></div>';
    }

    const html = '<h2>' + (hull.name || f.hull) + '</h2>' +
      '<div class="sub">' + mission + ' · <span style="color:' + col + '">' +
      GM.factionName(state, f.owner) + '</span></div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Этап</span><b>' + stage + '</b></div>' +
      '<div class="kv"><span class="muted">Позиция</span><b>' + posText + '</b></div>' +
      '<div class="kv"><span class="muted">Прибытие</span><b>' +
      (left > 0.0001 ? fmtTravelTime(left) : 'на месте') + '</b></div>' +
      '<div class="kv"><span class="muted">Прочность</span><b>' + f.condition.toFixed(1) + '%</b></div>' +
      '<div class="kv"><span class="muted">Топливо</span><b>' +
      (f.abstract ? 'не учитывается' : f.fuel.toFixed(1) + ' / ' + hull.tank + ' т') + '</b></div>' +
      '<div class="kv"><span class="muted">Экипаж</span><b>' + f.crew + ' чел.</b></div>' +
      '<div class="kv"><span class="muted">Скорость</span><b>' +
      (hull.vHex != null ? hull.vHex + ' гекс/ч' : '—') + '</b></div>' +
      (fromP ? '<div class="kv"><span class="muted">Откуда</span><b>' + fromP.name + '</b></div>' : '') +
      (toP ? '<div class="kv"><span class="muted">Куда</span><b>' + toP.name + '</b></div>' : '') +
      cargoHtml +
      '</div>' +
      (f.mission === 'demo'
        ? '<div class="small muted" style="margin-top:8px">Демонстрационный корабль: логический путь по гексам, на экране — прямой луч и таймер.</div>'
        : '');
    openModal(html);
  }

  function openHexObject(hit) {
    const o = hit.obj;
    const res = D.RES_BY_KEY[o.resource];
    const key = hit.hexIdx + ':' + o.id;
    const collected = !!(state.hexMined && state.hexMined[key]);
    const label = o.kind === 'gas' ? 'Сгусток газа'
      : o.kind === 'material' ? 'Рассеянный материал'
        : o.kind === 'largeRock' ? 'Крупный метеорит' : 'Мелкий метеорит';
    const col = hit.hexIdx % galaxy.cols;
    const row = (hit.hexIdx / galaxy.cols) | 0;
    const isRock = o.kind === 'largeRock' || o.kind === 'smallRock';
    const html = '<h2>' + label + '</h2>' +
      '<div class="sub">Гекс ' + col + ':' + row + '</div>' +
      (isRock ? '<div class="inspect-art"><canvas id="inspectMeteor" width="512" height="512"></canvas></div>' : '') +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Ресурс</span><b>' + (res.icon || '') + ' ' + res.name + '</b></div>' +
      '<div class="kv"><span class="muted">Количество</span><b>' + o.amount + ' ' + (res.unit || '') + '</b></div>' +
      '</div>' +
      (collected
        ? '<div class="small muted">Уже собрано</div>'
        : '<button class="big" id="collectHexObj">Собрать</button>');
    openModal(html);
    const mcv = $('inspectMeteor');
    if (mcv) drawMeteorModel(mcv, o, hit.hexIdx);
    if (!collected) {
      $('collectHexObj').onclick = () => collectHexObject(hit);
    }
  }

  function collectHexObject(hit) {
    const o = hit.obj;
    const key = hit.hexIdx + ':' + o.id;
    if (!state.hexMined) state.hexMined = {};
    if (state.hexMined[key]) return;
    state.hexMined[key] = true;
    const res = D.RES_BY_KEY[o.resource];
    state.player.res[o.resource] = (state.player.res[o.resource] || 0) + o.amount;
    state.stats.decisions = (state.stats.decisions || 0) + 1;
    GM.pushLog(state, '⛏ Собрано: ' + res.name + ' ' + o.amount + ' ' + (res.unit || ''), 'build');
    closeModal();
    saveGame(false);
    toast('Собрано: ' + res.name + ' ' + o.amount + ' ' + (res.unit || ''));
    lastHud = 0;
    updateHud();
    requestRender();
  }

  function openStarCard(starIdx) {
    const st = galaxy.getStar(starIdx);
    const hex = GM.starHexIndex(galaxy, starIdx);
    const hexTxt = hex >= 0 ? (hex % galaxy.cols) + ':' + ((hex / galaxy.cols) | 0) : '—';
    const html = '<h2>' + st.name + '</h2>' +
      '<div class="sub">' + st.className + '</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Температура</span><b>' + st.temperature + ' K</b></div>' +
      '<div class="kv"><span class="muted">Светимость</span><b>' + st.luminosity + ' L☉</b></div>' +
      '<div class="kv"><span class="muted">Гекс</span><b>' + hexTxt + '</b></div>' +
      '<div class="kv"><span class="muted">Планет</span><b>' + st.planets.length + '</b></div>' +
      '<div class="kv"><span class="muted">Карликовых</span><b>' + st.dwarfs.length + '</b></div>' +
      '</div>' +
      '<h3>Планеты</h3>' +
      '<div class="choices">' + st.planets.map(p =>
        '<button class="choice" data-act="planetactions" data-pid="' + p.id + '"><b>' + p.name + '</b><span>' + p.typeName + ' · ' + p.temperature + ' °C</span></button>'
      ).join('') + '</div>';
    openModal(html);
  }

  // ---------- Выбор расы ----------
  function updateRacePick() {
    const env = D.RACE_ENVS.find(e => e.key === pendingRace.env) || D.RACE_ENVS[0];
    const size = D.RACE_SIZES.find(s => s.key === pendingRace.size) || D.RACE_SIZES[1];
    document.querySelectorAll('[data-env]').forEach(b => b.classList.toggle('on', b.dataset.env === pendingRace.env));
    document.querySelectorAll('[data-size]').forEach(b => b.classList.toggle('on', b.dataset.size === pendingRace.size));
    const sum = $('raceSummary');
    if (sum) {
      sum.innerHTML = '<b>' + env.name + ', ' + size.name.toLowerCase() + '</b> · ' + env.plus + '; ' + env.minus +
        '. Размер: ' + size.plus + '; ' + size.minus + '.';
    }
  }

  function buildRacePicker() {
    const envs = D.RACE_ENVS.map(e =>
      '<button class="race-btn" data-env="' + e.key + '"><b>' + e.icon + ' ' + e.name + '</b>' +
      '<span>' + e.desc + '</span><span class="small">' + e.plus + '</span></button>').join('');
    const sizes = D.RACE_SIZES.map(s =>
      '<button class="race-btn" data-size="' + s.key + '"><b>' + s.name + '</b>' +
      '<span>' + s.size + '</span><span class="small">' + s.plus + '</span></button>').join('');
    $('racePick').innerHTML = '<div class="race-block">' +
      '<h3>' + I18N.t('env') + '</h3><div class="race-grid">' + envs + '</div>' +
      '<h3>' + I18N.t('size') + '</h3><div class="race-grid">' + sizes + '</div>' +
      '<div id="raceSummary"></div></div>';
    $('racePick').onclick = e => {
      const b = e.target.closest('[data-env],[data-size]');
      if (!b) return;
      if (b.dataset.env) pendingRace.env = b.dataset.env;
      if (b.dataset.size) pendingRace.size = b.dataset.size;
      updateRacePick();
    };
    updateRacePick();
  }

  // ---------- Выбор гекса ----------
  function pickHex(wx, wy) {
    const rowH = 1.5 * S;
    const row0 = Math.round(wy / rowH);
    let best = -1, bestD = Infinity;
    for (let rr = row0 - 1; rr <= row0 + 1; rr++) {
      if (rr < 0 || rr >= galaxy.rows) continue;
      const base = S * SQRT3 * (0.5 * (rr & 1));
      const c0 = Math.round((wx - base) / (S * SQRT3));
      for (let c = c0 - 1; c <= c0 + 1; c++) {
        if (c < 0 || c >= galaxy.cols) continue;
        const ctr = GEN.hexCenter(c, rr, S);
        const d = (ctr.x - wx) ** 2 + (ctr.y - wy) ** 2;
        if (d < bestD) { bestD = d; best = rr * galaxy.cols + c; }
      }
    }
    return best;
  }

  // ---------- HUD ----------
  function speedButtons() {
    speedBox.innerHTML = CFG.SPEEDS.map((sp, i) => {
      const label = sp === 0 ? '‖' : (sp >= 3600 ? '3600×' : sp + '×');
      return '<button class="btn' + (state && state.speed === sp ? ' on' : '') + '" data-speed="' + sp + '">' + label + '</button>';
    }).join('');
  }

  function updateHud() {
    if (!state) return;
    const now = performance.now();
    if (now - lastHud < 250) return;
    lastHud = now;

    dayLabel.textContent = 'День ' + state.day;
    const hrs = Math.floor(state.t % 24);
    const mins = Math.floor((state.t % 1) * 60);
    timeLabel.textContent = String(hrs).padStart(2, '0') + ':' + String(mins).padStart(2, '0');

    const net = GM.netRates(state);
    const res = state.player.res;
    // показываем только то, что реально есть или производится
    const priority = ['food', 'water', 'wood', 'stone', 'money', 'steel', 'coal', 'electricity', 'iron', 'oil', 'copper'];
    const items = [];
    for (const key of priority) {
      const def = D.RES_BY_KEY[key];
      const v = res[key] || 0;
      const rate = net[key] || 0;
      const always = key === 'food' || key === 'water';
      if (!def) continue;
      if (!always && v < 0.5 && Math.abs(rate) < 0.01) continue;
      items.push([key, def.icon, true]);
    }
    let researchChip = '';
    if (state.player.research > 0.5) {
      researchChip = '<span class="chip">🔬 ' + fmt(state.player.research) + ' <span class="rate">очк.</span></span>';
    }
    wallet.innerHTML = items.slice(0, 7).map(([key, icon]) => {
      const v = res[key] || 0;
      let html = '<span class="chip" data-key="' + key + '">' + icon + ' ' + fmt(v);
      const rate = net[key] || 0;
      const cls = rate >= 0 ? 'pos' : 'neg';
      html += ' <span class="rate ' + cls + '">' + (rate >= 0 ? '+' : '') + fmt(rate) + '/ч</span>';
      return html + '</span>';
    }).join('') + researchChip;

    const unread = state.advice.length - seenAdvice;
    if (unread > 0) {
      adviceBadge.textContent = unread > 9 ? '9+' : unread;
      adviceBadge.classList.remove('hidden');
    } else {
      adviceBadge.classList.add('hidden');
    }

    speedButtons();
  }

  // ---------- Панель: гекс ----------
  function openHex(hexIdx) {
    panelMode = 'hex';
    panelHex = hexIdx;
    panelPlanet = -1;
    // если гекс вне экрана — подводим камеру
    const c = GEN.hexCenter(hexIdx % galaxy.cols, (hexIdx / galaxy.cols) | 0, S);
    const halfW = view.w / view.zoom / 2, halfH = view.h / view.zoom / 2;
    if (Math.abs(c.x - view.camX) > halfW * 0.8 || Math.abs(c.y - view.camY) > halfH * 0.8) {
      view.camX = c.x;
      view.camY = c.y;
      if (view.w < 820) view.camY += view.h * 0.18 / view.zoom;
      clampCamera();
    }
    renderPanel();
    side.classList.add('open');
    requestRender();
  }

  function closePanel() {
    panelMode = null;
    panelHex = -1;
    panelPlanet = -1;
    side.classList.remove('open');
    requestRender();
  }

  function ownerTag(pid) {
    const owner = state.owners.get(pid);
    if (owner === undefined) return '<span class="powner">свободна</span>';
    return '<span class="powner" style="border-color:' + GM.factionColor(state, owner) + '55;color:' + GM.factionColor(state, owner) + '">' +
      GM.factionName(state, owner) + '</span>';
  }

  function planetRow(pl) {
    const owner = state.owners.get(pl.id);
    const isMine = owner === 0;
    const isFree = owner === undefined;
    let act = '';
    if (isMine) {
      act = '<button class="act primary" data-act="colony" data-pid="' + pl.id + '">Колония</button>';
    } else if (isFree) {
      const chk = GM.canColonize(state, pl);
      act = '<button class="act' + (chk.ok ? ' primary' : '') + '" data-act="colonize" data-pid="' + pl.id + '"' +
        (chk.ok ? '' : ' disabled title="' + chk.why + '"') + '>Заселить</button>';
    } else {
      act = '<button class="act" data-act="request" data-pid="' + pl.id + '">Запросить</button>' +
        '<button class="act danger" data-act="force" data-pid="' + pl.id + '">Захват</button>';
    }
    return '<div class="planet">' +
      '<span class="dot" style="background:' + (owner === undefined ? '#3a465c' : GM.factionColor(state, owner)) + '"></span>' +
      '<span class="pname" title="' + pl.name + '">' + pl.name + (pl.isDwarf ? ' <span class="muted small">карлик</span>' : '') + '</span>' +
      '<span class="powner">' + (owner === undefined ? 'свободна' : GM.factionName(state, owner)) + '</span>' +
      '<span class="ptype">' + pl.typeName + '</span>' +
      '<span class="pacts">' + act + '</span>' +
      '</div>';
  }

  function renderHexPanel() {
    const i = panelHex;
    const kind = galaxy.kind[i];
    const col = i % galaxy.cols, row = (i / galaxy.cols) | 0;
    let html = '<h2>Гекс ' + col + ':' + row + '</h2>';

    if (kind === D.KIND.BLACKHOLE) {
      const ring = galaxy.bhRing[i];
      const names = ['ядро', 'Кольцо 1 — всасывание', 'Кольцо 2 — всасывание', 'Кольцо 3 — орбитальная зона'];
      html += '<div class="sub">Чёрная дыра · ' + names[ring] + '</div>';
      if (ring <= 2) {
        html += '<div class="block"><div class="kv"><span class="muted">Эффект</span><b>корабли гибнут</b></div>' +
          '<div class="kv"><span class="muted">Вход</span><b>×2 медленнее</b></div>' +
          '<div class="kv"><span class="muted">Разворот</span><b>×4 медленнее</b></div></div>' +
          '<p class="small muted">Магистрали не строятся, ресурсы исчезают. Проходить можно только через Кольцо 3.</p>';
      } else {
        html += '<div class="block"><div class="kv"><span class="muted">Полёт</span><b>×2 быстрее</b></div>' +
          '<div class="kv"><span class="muted">Тёмная материя</span><b>есть</b></div>' +
          '<div class="kv"><span class="muted">Энергия</span><b>×10–20</b></div></div>' +
          '<p class="small muted">Здесь ставят спутники, станции и гравитационные генераторы. Кто держит кольца — держит топливо и энергию.</p>';
      }
      sideBody.innerHTML = html;
      return;
    }

    if (kind === D.KIND.NEBULA) {
      html += '<div class="sub">Туманность</div><p class="small muted">Облако газа и пыли. Планет и колоний здесь нет, но сквозь него проходят маршруты.</p>' +
        '<p class="small muted">Клик по сгустку газа, материалу или метеориту в гексе — собрать ресурс.</p>';
      sideBody.innerHTML = html;
      return;
    }
    if (kind === D.KIND.METEOR) {
      html += '<div class="sub">Метеоритное поле</div><p class="small muted">Астероиды с залежами. Масса каждого тела конечна — добыча её уменьшает.</p>' +
        '<p class="small muted">Клик по крупному или мелкому метеориту в гексе — собрать ресурс.</p>';
      sideBody.innerHTML = html;
      return;
    }

    const stars = galaxy.hexStarsList(i);
    let planets = 0, free = 0;
    for (const si of stars) {
      const st = galaxy.getStar(si);
      planets += st.planets.length + st.dwarfs.length;
      for (const p of st.planets) if (!state.owners.has(p.id)) free++;
    }
    html += '<div class="sub">Звёздный гекс · ' + stars.length + ' ' + plural(stars.length, 'звезда', 'звезды', 'звёзд') +
      ' · планет ' + planets + ' · свободных ' + free + '</div>';

    for (const si of stars) {
      const st = galaxy.getStar(si);
      html += '<div class="star-block"><div class="star-head">' +
        '<span class="dot" style="background:' + st.color + ';box-shadow:0 0 8px ' + st.color + '"></span>' +
        '<span class="star-name">' + starName(si) + '</span>' +
        '<span class="muted">' + st.className + '</span></div>';
      if (!st.planets.length) html += '<div class="small muted">планет нет</div>';
      for (const pl of st.planets) html += planetRow(pl);
      for (const pl of st.dwarfs) {
        const row = planetRow(pl);
        html += row.replace('<span class="ptype">' + pl.typeName + '</span>',
          '<span class="ptype">карлик · ' + pl.typeName + '</span>');
      }
      html += '</div>';
    }

    sideBody.innerHTML = html;
  }

  function starName(si) { return galaxy.getStar(si).name; }

  function plural(n, one, few, many) {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
    return many;
  }

  // ---------- Панель: колония ----------
  function openColony(pid) {
    panelMode = 'colony';
    panelPlanet = pid;
    renderPanel();
    side.classList.add('open');
    requestRender();
  }

  function renderColonyPanel() {
    const pid = panelPlanet;
    const col = state.colonies.get(pid);
    const planet = galaxy.planetById(pid);
    if (!col || !planet) { closePanel(); return; }

    const housing = GM.housingOf(col);
    const jobs = GM.totalJobs(col);
    const info = GM.incomeRates(state, col);
    const net = info.rates;

    let html = '<button class="act ghost" data-act="back">← к гексу</button>' +
      '<h2>' + planet.name + '</h2>' +
      '<div class="sub">' + planet.typeName + ' · масса ' + fmt(col.massLeft) + ' т' +
      (planet.isDwarf ? ' · карликовая планета' : '') + '</div>';

    html += '<div class="block">' +
      '<div class="kv"><span class="muted">Население</span><b>' + fmt(Math.round(col.pop)) + ' / ' + fmt(Math.round(housing * planet.hab)) + '</b></div>' +
      '<div class="kv"><span class="muted">Жильё</span><b>' + fmt(housing) + '</b></div>' +
      '<div class="kv"><span class="muted">Счастье</span><b class="' + (col.happiness > 50 ? 'pos' : col.happiness > 30 ? '' : 'neg') + '">' + Math.round(col.happiness) + '</b></div>' +
      '<div class="kv"><span class="muted">Рабочие места</span><b>' + fmt(jobs) + ' / ' + fmt(Math.round(col.pop * CFG.WORKER_SHARE)) + '</b></div>' +
      '<div class="kv"><span class="muted">Эффективность</span><b>' + Math.round(info.eff * 100) + '%</b></div>' +
      '</div>';

    // очередь
    if (col.queue.length) {
      html += '<h3>Строительство</h3><div class="queue">';
      col.queue.slice(0, 4).forEach((q, idx) => {
        const def = D.BUILDINGS[q.key];
        const pct = Math.round((1 - q.left / q.total) * 100);
        html += '<div class="qitem"><span>' + (def ? def.icon + ' ' + def.name : q.key) + '</span>' +
          '<span class="qbar"><i style="width:' + pct + '%"></i></span>' +
          '<span>' + q.left.toFixed(1) + ' ч</span></div>';
      });
      html += '</div>';
    }

    // постройки
    html += '<h3>Постройки</h3><div class="build-grid">';
    for (const key in D.BUILDINGS) {
      const def = D.BUILDINGS[key];
      const count = col.buildings[key] || 0;
      const check = GM.canBuild(state, col, key);
      const costStr = Object.keys(def.cost).map(k => D.RES_BY_KEY[k].name + ' ' + def.cost[k]).join(', ');
      html += '<div class="build-row">' +
        '<span class="bicon">' + def.icon + '</span>' +
        '<span class="bname">' + def.name + '<div class="bcost">' + costStr + ' · ' + def.time + ' ч</div></span>' +
        '<span class="bcount">' + count + '</span>' +
        '<button class="act' + (check.ok ? ' primary' : '') + '" data-act="build" data-key="' + key + '"' +
        (check.ok ? '' : ' disabled title="' + check.why + '"') + '>+</button>' +
        '</div>';
    }
    html += '</div>';

    // корабли, модули и шаблоны (нужен космопорт)
    if (GM.SHIPS) {
      const SHP = GM.SHIPS;
      const docked = (state.ships || []).filter(s => s.owner === 0 && s.planetId === pid);
      const hasPort = (col.buildings.spaceport || 0) > 0;
      html += '<h3>Корабли</h3>';
      if (!hasPort) {
        html += '<div class="small muted">Нужен космопорт, чтобы строить корабли и исследовать модули.</div>';
      } else {
        for (const s of docked) {
          const busy = s.status === 'mission';
          html += '<div class="build-row">' +
            '<span class="bicon">🛰</span>' +
            '<span class="bname">' + SHP.shipTitle(s) + '<div class="bcost">' +
            (busy ? 'на миссии' : 'свободен') + ' · ' +
            (SHP.hasScanner(s) ? '📡 сканер' : 'без сканера') + '</div></span>' +
            '<button class="act" data-act="shipcard" data-ship="' + s.id + '">Карточка</button>' +
            '</div>';
        }
        if (!docked.length) html += '<div class="small muted">Кораблей пока нет.</div>';

        // исследования модулей
        html += '<h3>Модули кораблей</h3>' +
          '<div class="small muted" style="margin-bottom:6px">Исследования: <b>' + fmt(state.player.research || 0) + '</b> очк. ' +
          'Изученные модули можно ставить в шаблоны.</div>';
        for (const mk of SHP.MODULE_ORDER) {
          const mod = SHP.MODULES[mk];
          const known = SHP.isModuleResearched(state, mk);
          const can = !known && (state.player.research || 0) + 1e-9 >= mod.research;
          html += '<div class="build-row">' +
            '<span class="bicon">' + mod.icon + '</span>' +
            '<span class="bname">' + mod.name + '<div class="bcost">' + mod.group + ' · ' + mod.desc + '</div></span>' +
            (known
              ? '<span class="tag ok">изучен</span>'
              : '<button class="act' + (can ? ' primary' : '') + '" data-act="researchmod" data-key="' + mk + '"' +
                (can ? '' : ' disabled title="Нужно ' + mod.research + ' очк. исследований"') + '>' +
                mod.research + ' очк.</button>') +
            '</div>';
        }

        // шаблоны кораблей
        html += '<h3>Шаблоны кораблей</h3>' +
          '<div class="small muted" style="margin-bottom:6px">Шаблон собирается из изученных модулей. ' +
          'По готовому шаблону можно строить корабли.</div>';
        for (const info of SHP.templatesOf(state)) {
          const def = info.def;
          const modChips = info.modules.map(m => {
            const mm = m.mod || {};
            return '<span class="tag ' + (m.researched ? 'ok' : '') + '" style="margin-right:4px">' +
              (m.researched ? '✓' : '••') + ' ' + (mm.icon || '') + ' ' + (mm.name || m.key) + '</span>';
          }).join('');
          const st = info.stats;
          const statLine = 'экипаж ' + st.crew + ' · трюм ' + st.cargo + ' · топливо ' + st.fuel +
            (st.weaponSlots || st.shieldSlots ? ' · 🛡 ' + st.shieldSlots + ' / ⚔ ' + st.weaponSlots : '');
          if (info.assembled) {
            const chk = SHP.canBuild(state, col, def.key);
            const costStr = Object.keys(def.cost).map(k => D.RES_BY_KEY[k].name + ' ' + def.cost[k]).join(', ');
            html += '<div class="build-row" style="flex-wrap:wrap">' +
              '<span class="bicon">🧩</span>' +
              '<span class="bname">' + def.name + ' <span class="tag ok">шаблон</span>' +
              '<div class="bcost">' + statLine + '</div>' +
              '<div style="margin-top:3px">' + modChips + '</div>' +
              '<div class="bcost">постройка: ' + costStr + ' · сразу</div></span>' +
              '<button class="act' + (chk.ok ? ' primary' : '') + '" data-act="buildship" data-template="' + def.key + '"' +
              (chk.ok ? '' : ' disabled title="' + chk.why + '"') + '>Построить</button>' +
              '</div>';
          } else {
            const chk = SHP.canAssemble(state, def.key);
            const costStr = Object.keys(def.assembly || {}).map(k => D.RES_BY_KEY[k].name + ' ' + def.assembly[k]).join(', ') || 'бесплатно';
            html += '<div class="build-row" style="flex-wrap:wrap">' +
              '<span class="bicon">🧩</span>' +
              '<span class="bname">' + def.name + ' <span class="tag">не собран</span>' +
              '<div class="bcost">' + statLine + '</div>' +
              '<div style="margin-top:3px">' + modChips + '</div>' +
              '<div class="bcost">сборка: ' + costStr + '</div></span>' +
              '<button class="act' + (chk.ok ? ' primary' : '') + '" data-act="assemble" data-key="' + def.key + '"' +
              (chk.ok ? '' : ' disabled title="' + chk.why + '"') + '>Собрать</button>' +
              '</div>';
          }
        }
      }
    }

    // профиль завода
    if ((col.buildings.factory || 0) > 0) {
      html += '<h3>Профиль завода</h3><select data-act="recipe">';
      for (const rk in D.RECIPES) {
        html += '<option value="' + rk + '"' + (col.recipe === rk ? ' selected' : '') + '>' + D.RECIPES[rk].name + '</option>';
      }
      html += '</select>';
    }

    // производство
    html += '<h3>В час</h3>';
    const keys = Object.keys(net).filter(k => Math.abs(net[k]) > 0.001).sort((a, b) => Math.abs(net[b]) - Math.abs(net[a]));
    if (!keys.length) html += '<div class="small muted">пока ничего не производится</div>';
    for (const k of keys.slice(0, 12)) {
      const def = D.RES_BY_KEY[k];
      if (!def) continue;
      html += '<div class="kv"><span>' + def.icon + ' ' + def.name + '</span><b class="' + (net[k] >= 0 ? 'pos' : 'neg') + '">' +
        (net[k] >= 0 ? '+' : '') + fmt(net[k]) + '</b></div>';
    }

    sideBody.innerHTML = html;
  }

  function renderPanel() {
    if (panelMode === 'hex') renderHexPanel();
    else if (panelMode === 'colony') renderColonyPanel();
  }

  // ---------- Модальные окна ----------
  function openModal(html) {
    $('modalBody').innerHTML = html;
    $('modal').classList.remove('hidden');
  }
  function closeModal() { $('modal').classList.add('hidden'); }

  function showResources() {
    const net = GM.netRates(state);
    const res = state.player.res;
    let html = '<h2>Ресурсы</h2><div class="sub">склад и поступления в час</div>';
    for (const cat of D.CATS) {
      const items = D.RESOURCES.filter(r => r.cat === cat.key);
      html += '<h3>' + cat.name + '</h3><table><tbody>';
      for (const r of items) {
        const v = res[r.key] || 0;
        const n = net[r.key] || 0;
        if (v === 0 && Math.abs(n) < 0.001) continue;
        html += '<tr><td>' + r.icon + ' ' + r.name + '</td><td class="num">' + fmt(v) + ' ' + r.unit + '</td>' +
          '<td class="num ' + (n >= 0 ? 'ok' : 'bad') + '">' + (n >= 0 ? '+' : '') + fmt(n) + '</td></tr>';
      }
      html += '</tbody></table>';
    }
    openModal(html);
  }

  function showScience() {
    let html = '<h2>Наука</h2><div class="sub">очки исследований: <b>' + fmt(state.player.research) + '</b></div>';
    for (const t of D.TECHS) {
      const have = !!state.player.techs[t.key];
      const can = !have && state.player.research >= t.cost;
      const pct = have ? 100 : Math.min(100, Math.round((state.player.research / t.cost) * 100));
      html += '<div class="build-row" style="margin:6px 0;flex-wrap:wrap">' +
        '<span class="bicon">' + (have ? '✅' : '🔬') + '</span>' +
        '<span class="bname">' + t.name + '<div class="bcost">' + t.desc + '</div></span>' +
        (have ? '<span class="tag ok">изучено</span>' :
          '<button class="act' + (can ? ' primary' : '') + '" data-act="tech" data-key="' + t.key + '"' + (can ? '' : ' disabled') + '>' +
          (can ? 'Изучить' : t.cost + ' очк.') + '</button>') +
        '</div>';
      if (!have) html += '<div class="qbar" style="margin:0 0 8px"><i style="width:' + pct + '%"></i></div>';
    }
    openModal(html);
  }

  function showAdvisor() {
    let html = '<h2>Советник</h2><div class="sub">решения и их последствия</div>';
    if (!state.advice.length) html += '<p class="muted small">Пока всё ровно. События появятся после первых суток.</p>';
    const list = state.advice.slice().reverse().slice(0, 40);
    for (const a of list) {
      html += '<div class="advice ' + (a.type || '') + '">' +
        '<div class="day">день ' + a.day + '</div>' +
        '<div class="txt">' + a.text + '</div>' +
        '<div class="imp">' + a.impact + '</div></div>';
    }
    const log = state.log.slice().reverse().slice(0, 25);
    if (log.length) {
      html += '<h3>Журнал</h3>';
      for (const l of log) html += '<div class="small muted" style="padding:2px 0">День ' + l.day + ' · ' + l.text + '</div>';
    }
    openModal(html);
    seenAdvice = state.advice.length;
    adviceBadge.classList.add('hidden');
  }

  function showStats() {
    const st = GM.playerStats(state);
    const race = GM.raceOf(state);
    let html = '<h2>Статистика</h2>' +
      '<div class="sub">день ' + state.day + ' · очки ' + st.score + '</div>' +
      '<div class="kv"><span class="muted">Раса</span><b>' + race.env.name + ', ' + race.size.name.toLowerCase() + '</b></div>' +
      '<div class="kv"><span class="muted">Колоний</span><b>' + st.cols + '</b></div>' +
      '<div class="kv"><span class="muted">Население</span><b>' + fmt(st.pop) + '</b></div>' +
      '<div class="kv"><span class="muted">Построек</span><b>' + st.builds + '</b></div>' +
      '<div class="kv"><span class="muted">Остаток массы в недрах</span><b>' + fmt(st.mass) + ' т</b></div>' +
      '<div class="kv"><span class="muted">Репутация</span><b>' + Math.round(state.player.rep) + '</b></div>' +
      '<div class="kv"><span class="muted">Колоний основано</span><b>' + state.stats.colonized + '</b></div>' +
      '<div class="kv"><span class="muted">Захвачено силой</span><b>' + state.stats.captured + '</b></div>' +
      '<div class="kv"><span class="muted">Потеряно репутации</span><b class="' + (state.stats.repLost ? 'neg' : '') + '">' + state.stats.repLost + '</b></div>';

    const hist = state.scoreHistory;
    if (hist.length > 1) {
      html += '<h3>Очки по дням</h3><canvas id="spark" class="spark"></canvas>';
    }

    const top = state.bots.map(b => ({ b, s: GM.scoreOf(state, b.id) })).sort((a, b) => b.s - a.s).slice(0, 10);
    html += '<h3>Сильнейшие фракции</h3><table><tbody>' +
      '<tr><td>Вы</td><td class="num">' + st.score + '</td></tr>' +
      top.map(t => '<tr><td><span class="dot" style="display:inline-block;background:' + t.b.color + '"></span> ' + t.b.name + '</td><td class="num">' + t.s + '</td></tr>').join('') +
      '</tbody></table>';

    openModal(html);

    if (hist.length > 1) {
      const cv = $('spark');
      const w = cv.clientWidth || 400, h = 90;
      cv.width = w * dpr; cv.height = h * dpr;
      cv.style.width = w + 'px'; cv.style.height = h + 'px';
      const c = cv.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);
      const max = Math.max.apply(null, hist.map(p => p.score)) || 1;
      c.strokeStyle = '#56d8ff';
      c.lineWidth = 2;
      c.beginPath();
      hist.forEach((p, i) => {
        const x = i / (hist.length - 1) * (w - 4) + 2;
        const y = h - 4 - (p.score / max) * (h - 8);
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      });
      c.stroke();
    }
  }

  function showMenu() {
    let html = '<h2>Меню</h2><div class="sub">сид ' + state.seed + ' · день ' + state.day + '</div>' +
      '<div class="choices">' +
      '<button class="choice" data-act="numbers"><b>Числа мира</b><span>сколько гексов, звёзд и планет в этом мире</span></button>' +
      '<button class="choice" data-act="save"><b>Сохранить</b><span>записать прогресс в браузер</span></button>' +
      '<button class="choice" data-act="toMenu"><b>В главное меню</b><span>мир останется в сохранении</span></button>' +
      '<button class="choice" data-act="newGame"><b>Новая игра</b><span>начать другой мир</span></button>' +
      '</div>';
    openModal(html);
  }

  function showNumbers() {
    const g = galaxy;
    let stars = 0, planets = 0, dwarfs = 0, nebula = 0, meteor = 0, bh = 0, starHex = 0;
    const cls = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < g.nHex; i++) {
      if (g.kind[i] === D.KIND.NEBULA) nebula++;
      else if (g.kind[i] === D.KIND.METEOR) meteor++;
      else if (g.kind[i] === D.KIND.BLACKHOLE) bh++;
      else starHex++;
    }
    for (let i = 0; i < g.totalStars; i++) {
      stars++;
      planets += g.planetsPerStar[i];
      dwarfs += g.dwarfsPerStar[i];
      cls[g.starClass[i]]++;
    }
    let html = '<h2>Числа мира</h2><div class="sub">сид ' + g.seed + '</div>' +
      '<table><tbody>' +
      '<tr><td>Гексов</td><td class="num">' + g.nHex + '</td></tr>' +
      '<tr><td>Звёздных гексов</td><td class="num">' + starHex + '</td></tr>' +
      '<tr><td>Туманностей</td><td class="num">' + nebula + '</td></tr>' +
      '<tr><td>Метеоритных полей</td><td class="num">' + meteor + '</td></tr>' +
      '<tr><td>Гексов чёрных дыр</td><td class="num">' + bh + ' (5 зон)</td></tr>' +
      '<tr><td>Звёзд</td><td class="num">' + stars + '</td></tr>' +
      '<tr><td>Планет</td><td class="num">' + planets + '</td></tr>' +
      '<tr><td>Карликовых планет</td><td class="num">' + dwarfs + '</td></tr>' +
      '</tbody></table>' +
      '<h3>Классы звёзд</h3><table><tbody>' +
      D.STAR_CLASSES.map((c, i) => '<tr><td>' + c.name + '</td><td class="num">' + cls[i] + '</td></tr>').join('') +
      '</tbody></table>' +
      '<h3>Занятость</h3><table><tbody>' +
      '<tr><td>Колоний всего</td><td class="num">' + state.colonies.size + '</td></tr>' +
      '<tr><td>Фракций</td><td class="num">' + (state.bots.length + 1) + '</td></tr>' +
      '</tbody></table>';
    openModal(html);
  }

  function showRace() {
    if (!state) return;
    const r = GM.raceOf(state);
    const techs = Object.keys(state.player.techs).filter(k => state.player.techs[k]).length;
    const culture = techs < 2 ? 'Первобытная' : techs < 4 ? 'Племенная' : techs < 6 ? 'Ранняя цивилизация' : techs < 8 ? 'Индустриальная' : 'Космическая';
    openModal('<h2>' + r.env.icon + ' ' + r.env.name + '</h2>' +
      '<div class="sub">' + r.size.name + ' · ' + r.size.size + '</div>' +
      '<div class="block">' +
      '<div class="kv"><span class="muted">Среда</span><b>' + r.env.desc + '</b></div>' +
      '<div class="kv"><span class="muted">Культура</span><b>' + culture + '</b></div>' +
      '<div class="kv"><span class="muted">Технологий</span><b>' + techs + '</b></div>' +
      '</div>' +
      '<h3>Бонусы среды</h3><p class="small">' + r.env.plus + '<br><span class="muted">' + r.env.minus + '</span></p>' +
      '<h3>Бонусы размера</h3><p class="small">' + r.size.plus + '<br><span class="muted">' + r.size.minus + '</span></p>');
  }

  function showHow() {
    openModal('<h2>Как играть</h2>' +
      '<p class="small">Выберите гекс на карте — откроется список звёзд и планет. Клик по планете в системе открывает окно действий: «Осмотреть планету», «Колонизация» (или «Моя колония») и «Карточка». Клик по звезде — «Осмотреть звезду» или «Карточка звезды».</p>' +
      '<p class="small">Свободную планету можно заселить (нужны технология «Колонизация» и космопорт). Планеты других фракций — только по договорённости или силой.</p>' +
      '<p class="small">В колонии стройте жильё, шахты, фермы, водозаборы и электростанции. Заводы перерабатывают сырьё, лаборатории дают исследования.</p>' +
      '<p class="small">С космопортом открываются «Модули кораблей»: исследуйте двигатель, сканер, топливный бак, жилой модуль, склад и модуль вооружения, затем соберите из них шаблон и постройте корабль.</p>' +
      '<p class="small">Время идёт само. Скорость меняется кнопками в правом верхнем углу: 1× — реальное время (день = 24 часа), 3600× — секунда за час, удобно для проверки.</p>' +
      '<p class="small">Чёрные дыры: кольца 1–2 уничтожают корабли, кольцо 3 — орбитальная зона с тёмной материей и энергией.</p>');
  }

  // ---------- Действия ----------
  function handleAction(act, el) {
    if (!state) return;
    const pid = el.dataset.pid ? Number(el.dataset.pid) : null;

    if (act === 'buildship') {
      const col = state.colonies.get(panelPlanet);
      const key = el.dataset.template || 'scout';
      const r = GM.SHIPS.build(state, col, key);
      if (!r.ok) toast(r.why);
      else { toast('Построен ' + r.ship.name + ' #' + r.ship.id); renderPanel(); }
      updateHud();
      return;
    }
    if (act === 'researchmod') {
      const r = GM.SHIPS.researchModule(state, el.dataset.key);
      if (!r.ok) toast(r.why);
      else { toast('Изучен модуль: ' + r.mod.name); renderPanel(); }
      updateHud();
      return;
    }
    if (act === 'assemble') {
      const r = GM.SHIPS.assemble(state, el.dataset.key);
      if (!r.ok) toast(r.why);
      else { toast('Собран шаблон: ' + r.def.name); renderPanel(); }
      updateHud();
      return;
    }
    if (act === 'shipcard') {
      openShipCard(Number(el.dataset.ship));
      return;
    }
    if (act === 'scanopen') {
      const hex = el.dataset.hex != null ? Number(el.dataset.hex) : hexViewIdx;
      const q = el.dataset.q != null ? Number(el.dataset.q) : (scanTarget ? scanTarget.q : 0);
      const r = el.dataset.r != null ? Number(el.dataset.r) : (scanTarget ? scanTarget.r : 0);
      scanTarget = { hex: hex, q: q, r: r, shipId: null };
      openScanDialog();
      return;
    }
    if (act === 'scanship') {
      if (!scanTarget) return;
      scanTarget.shipId = Number(el.dataset.ship);
      openScanDialog();
      return;
    }
    if (act === 'scanconfirm') {
      if (!scanTarget || scanTarget.shipId == null) return;
      const res = GM.SHIPS.sendScan(state, scanTarget.shipId, scanTarget.hex, scanTarget.q, scanTarget.r);
      if (!res.ok) { toast(res.why); return; }
      toast('Разведчик отправлен · ' + res.hours.toFixed(1) + ' ч');
      closeModal();
      if (panelMode === 'hex') renderPanel();
      updateHud();
      return;
    }
    if (act === 'scanbusy') {
      openBusyShips();
      return;
    }
    if (act === 'stopship') {
      const res = GM.SHIPS.stop(state, Number(el.dataset.ship));
      if (!res.ok) { toast(res.why); return; }
      toast('Миссия завершена, корабль свободен');
      if (scanTarget) {
        const t = scanTarget;
        openModal('<h2>Корабль свободен</h2>' +
          '<div class="sub">' + GM.SHIPS.shipTitle(res.ship) + ' остановлен</div>' +
          '<div class="small muted" style="margin:10px 0">Отправить его сканировать гекс ' +
          (t.hex % galaxy.cols) + ':' + ((t.hex / galaxy.cols) | 0) + ' · клетка ' + t.q + ':' + t.r + '?</div>' +
          '<div class="popup-actions">' +
          '<button class="big" data-act="shipsendstopped" data-ship="' + res.ship.id + '">Отправить сканировать</button>' +
          '<button class="big ghost" data-act="closemodal">Позже</button>' +
          '</div>');
      } else {
        closeModal();
      }
      updateHud();
      return;
    }
    if (act === 'shipsendstopped') {
      if (!scanTarget) return;
      const res = GM.SHIPS.sendScan(state, Number(el.dataset.ship), scanTarget.hex, scanTarget.q, scanTarget.r);
      if (!res.ok) { toast(res.why); return; }
      toast('Разведчик отправлен · ' + res.hours.toFixed(1) + ' ч');
      closeModal();
      updateHud();
      return;
    }
    if (act === 'closemodal') {
      closeModal();
      return;
    }

    if (act === 'build') {
      const col = state.colonies.get(panelPlanet);
      const r = GM.build(state, col, el.dataset.key);
      if (!r.ok) toast(r.why); else toast('Строительство начато');
      renderPanel(); updateHud();
    } else if (act === 'tech') {
      const r = GM.buyTech(state, el.dataset.key);
      if (!r.ok) toast(r.why);
      else { toast('Изучено'); showScience(); }
      updateHud();
    } else if (act === 'recipe') {
      const col = state.colonies.get(panelPlanet);
      if (col) col.recipe = el.value;
    } else if (act === 'back') {
      openHex(panelHex);
    } else if (act === 'colony') {
      openColony(pid);
    } else if (act === 'colonize') {
      const pl = galaxy.planetById(pid);
      const r = GM.colonize(state, pl);
      if (!r.ok) toast(r.why);
      else {
        toast('Экспедиция отправлена: ' + r.hours.toFixed(1) + ' ч');
        closeModal();
        if (panelMode === 'hex') renderPanel();
      }
      updateHud();
    } else if (act === 'request') {
      const pl = galaxy.planetById(pid);
      const r = GM.requestPermission(state, pl);
      toast(r.granted ? 'Разрешение получено' : 'Отказано');
      closeModal();
      if (panelMode === 'hex') renderPanel();
      updateHud();
    } else if (act === 'force') {
      const pl = galaxy.planetById(pid);
      const r = GM.forceCapture(state, pl);
      if (!r.ok) toast(r.why);
      else toast(r.captured ? 'Планета захвачена' : 'Атака отбита');
      closeModal();
      if (panelMode === 'hex') renderPanel();
      updateHud();
    } else if (act === 'hunt') {
      const r = GM.huntFauna(state, pid, el.dataset.kind);
      if (!r.ok) {
        toast(r.why);
      } else {
        const loot = Object.keys(r.loot || {}).map(k => {
          const res = D.RES_BY_KEY[k];
          return (res ? res.name : k) + ' +' + r.loot[k];
        }).join(', ');
        toast('Добыто: ' + loot);
      }
      openPlanetCard(pid);
      updateHud();
    } else if (act === 'starback') {
      goBack();
    } else if (act === 'planetview') {
      closeModal();
      openPlanetView(pid);
    } else if (act === 'planetcard') {
      openPlanetCard(pid);
    } else if (act === 'planetback') {
      goBack();
    } else if (act === 'planetactions') {
      openPlanetActions(pid);
    } else if (act === 'inspectplanet') {
      openPlanetInspect(pid);
    } else if (act === 'staractions') {
      openStarActions(Number(el.dataset.star));
    } else if (act === 'inspectstar') {
      openStarInspect(Number(el.dataset.star));
    } else if (act === 'starcard') {
      openStarCard(Number(el.dataset.star));
    } else if (act === 'opencolony') {
      closeModal();
      openColony(pid);
    } else if (act === 'save') {
      saveGame(true); closeModal();
    } else if (act === 'numbers') {
      showNumbers();
    } else if (act === 'toMenu') {
      saveGame(true); closeModal(); toMenu();
    } else if (act === 'newGame') {
      closeModal();
      startPlanetFirstNewGame();
    }
  }

  sideBody.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'SELECT') return;
    handleAction(el.dataset.act, el);
  });
  sideBody.addEventListener('change', e => {
    const el = e.target.closest('[data-act]');
    if (el && el.dataset.act === 'recipe') handleAction('recipe', el);
  });

  $('modalBody').addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    handleAction(el.dataset.act, el);
  });

  // ---------- Сохранение ----------
  function saveGame(showToast) {
    if (!state) return;
    try {
      localStorage.setItem(CFG.SAVE_KEY, JSON.stringify(GM.serialize(state)));
      if (showToast) toast('Сохранено');
    } catch (err) {
      toast('Не удалось сохранить');
    }
  }

  function loadGame() {
    try {
      const raw = localStorage.getItem(CFG.SAVE_KEY);
      if (!raw) return null;
      const s = GM.deserialize(JSON.parse(raw));
      if (s) return s;
    } catch (err) { console.warn(err); }
    return null;
  }

  function hasSave() { return !!localStorage.getItem(CFG.SAVE_KEY); }

  // ---------- Запуск мира ----------
  function beginWorld(newState) {
    const loading = $('loading');
    if (loading) loading.classList.remove('hidden');

    // состояние ставим сразу, тяжёлую отрисовку откладываем на кадр
    state = newState;
    galaxy = state.galaxy;
    viewMode = 'global';
    hexViewIdx = -1;
    sysStarIdx = -1;
    planetViewPid = -1;
    // фоны систем и гексов — заранее, чтобы не мигало при открытии
    ['blue', 'teal', 'violet', 'amber'].forEach(function (k) { bgImage(k); });
    userMovedMap = false;
    hexContentCache = new Map();
    hexObjectHits = [];
    overviewBase = null;
    overviewFar = null;
    overviewNear = null;
    const crash = $('crash');
    if (crash) { crash.style.display = 'none'; crash.textContent = ''; }
    const ms = GEN.mapSize(galaxy.cols, galaxy.rows, S);
    worldW = ms.w; worldH = ms.h;
    planetHexCache = new Map();
    seenAdvice = Math.max(0, state.advice.length - 3);

    setTimeout(() => {
      setViewBar();
      buildOverview();
      $('menu').classList.add('hidden');
      $('newGame').classList.add('hidden');
      closeModal();
      resize();
      if (!userMovedMap) fit();
      speedButtons();
      updateHud();
      requestRender();
      saveGame(false);
      if (loading) loading.classList.add('hidden');
    }, 40);
  }

  function toMenu() {
    closePanel();
    setViewBar();
    $('menu').classList.remove('hidden');
    $('menuSeed').textContent = state ? 'сид ' + state.seed : '';
    $('menuSeed').style.display = state ? '' : 'none';
  }

  // Показать родную планету на орбите её звезды
  function showHomeOrbit(planetId, delay) {
    if (planetId == null) return;
    setTimeout(() => {
      if (!state || !galaxy || state.player.homePlanet !== planetId) return;
      const p = GM.planetOf(state, planetId);
      if (!p) return;
      openSystem(p.starIdx);
      toast('Родная планета — ' + p.name + ' · «← Назад» — гекс системы');
    }, delay == null ? 500 : delay);
  }

  function newGameFlow(seed) {
    const s = GM.createGame(seed);
    s.player.race = { env: pendingRace.env, size: pendingRace.size };
    GM.startGame(s, { bots: 100 });
    s.speed = 1;

    // варианты старта: своя колония + три фракции ИИ
    const picks = [];
    const pool = s.bots.slice();
    for (let i = 0; i < 3 && pool.length; i++) {
      picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    }

    const counts = id => {
      let n = 0;
      s.colonies.forEach(c => { if (c.owner === id) n++; });
      return n;
    };

    $('startChoices').innerHTML =
      '<button class="choice" data-mode="own"><b>Своя колония</b><span>новая фракция с одной планетой</span></button>' +
      picks.map(b => '<button class="choice" data-mode="' + b.id + '"><b>Наследовать: ' + b.name + '</b>' +
        '<span>колоний ' + counts(b.id) + ' · репутация ' + Math.round(s.player.rep) + ' · старт с чужих владений</span></button>').join('');

    $('startChoices').onclick = e => {
      const btn = e.target.closest('[data-mode]');
      if (!btn) return;
      const mode = btn.dataset.mode;
      if (mode !== 'own') {
        const botId = Number(mode);
        s.colonies.forEach(c => {
          if (c.owner === botId) { c.owner = 0; c.happiness = Math.max(40, c.happiness - 10); }
        });
        s.owners.forEach((v, k) => { if (v === botId) s.owners.set(k, 0); });
        const bot = s.bots.find(b => b.id === botId);
        if (bot) GM.pushLog(s, '👑 Вы приняли управление фракцией «' + bot.name + '»', 'diplomacy');
      }
      beginWorld(s);
      showHomeOrbit(s.player.homePlanet, 600);
    };

    $('newGame').classList.remove('hidden');
  }

  // ---------- Быстрый старт: выбор родной планеты ----------
  const PLANET_COLORS = {
    desert:      ['#f2c078', '#7a3d12'],
    continental: ['#86e0a8', '#14607a'],
    ocean:       ['#6fc8ff', '#0d3f86'],
    metal:       ['#c9d2dd', '#4a5568'],
    frozen:      ['#b9dcff', '#274b6e'],
    gasGiant:    ['#f4a6cd', '#6d2456'],
    solidGiant:  ['#b9a8ff', '#372a7a']
  };
  const PLANET_ICONS = {
    desert: '🏜', continental: '🌍', ocean: '🌊', frozen: '❄️',
    metal: '⚙️', gasGiant: '🪐', solidGiant: '🧊'
  };
  let quick = null;
  let quickBusy = false;
  let adminDemo = false;          // «Админ тест»: сразу показать космопорт и модули

  function planetColors(p) {
    return PLANET_COLORS[p.typeKey] || ['#9fb3c8', '#334155'];
  }

  // Стартовая планета: только материк или океан, с пригодной атмосферой
  // и нормальной температурой. Пустыни/льды — для колоний, не для старта.
  function planetFitsForChoice(p) {
    if (!p || p.isDwarf) return false;
    if (p.temperature < 0 || p.temperature > 100) return false;
    if (!GM.atmosphereOf(p).ok) return false;
    return p.typeKey === 'continental' || p.typeKey === 'ocean';
  }

  function samplePlanets(s, count, used, allTypes) {
    const out = [];
    const taken = new Set(used || []);
    const g = s.galaxy;
    let guard = 0;
    while (out.length < count && guard++ < 12000) {
      const si = Math.floor(Math.random() * g.totalStars);
      const st = g.getStar(si);
      if (!st.planets.length) continue;
      const p = st.planets[Math.floor(Math.random() * st.planets.length)];
      if (s.owners.has(p.id) || taken.has(p.id)) continue;
      if (allTypes) {
        if (!planetFitsForChoice(p)) continue;
      } else if (!GM.habitableForRace(s.player.race, p) || !GM.homePlanetForRace(s.player.race, p)) {
        continue;
      }
      taken.add(p.id);
      out.push(p);
    }
    return out;
  }

  function rollQuickPlanets(count) {
    if (!quick) return;
    const need = Math.max(1, Math.min(3, count));
    const picks = samplePlanets(quick.state, need, quick.used, quick.mode === 'newgame');
    if (!picks.length) return;
    picks.forEach(p => quick.used.add(p.id));
    quick.offers = picks;
    quick.selected = 0;
    renderQuickCards();
    $('worldStart').classList.remove('hidden');
  }

  function renderQuickCards() {
    if (!quick) return;
    const q = quick;
    const n = q.offers.length;
    $('wsSub').textContent = n >= 3
      ? 'Предложено 3 планеты'
      : n === 2
        ? 'Осталось 2 планеты — выберите одну'
        : 'Осталась 1 планета — можно сразу заселять';
    $('wsReroll').disabled = n <= 1;
    $('wsConfirm').disabled = q.selected < 0;
    $('wsConfirm').textContent = q.mode === 'newgame' ? 'Выбрать планету' : 'Заселить';

    $('wsCards').innerHTML = q.offers.map((p, i) => {
      const c = planetColors(p);
      const st = q.state.galaxy.getStar(p.starIdx);
      const dep = Object.keys(p.deposits)
        .sort((a, b) => p.deposits[b] - p.deposits[a])
        .slice(0, 2)
        .map(k => {
          const r = D.RES_BY_KEY[k];
          return (r ? r.icon : '•') + ' ' + (r ? r.name : k);
        }).join(' · ');
      return '<button class="planet-card' + (i === q.selected ? ' on' : '') + '" data-i="' + i + '"' +
        ' style="--p1:' + c[0] + ';--p2:' + c[1] + '">' +
        '<div class="planet-orb"></div>' +
        '<div class="p-name">' + p.name + '</div>' +
        '<div class="p-type">' + (PLANET_ICONS[p.typeKey] || '') + ' ' + p.typeName + '</div>' +
        '<div class="p-meta">' + st.name + ' · ' + Math.round(p.hab * 100) + '% пригодна</div>' +
        '<div class="p-meta">' + p.temperature + ' °C</div>' +
        '<div class="p-dep">' + dep + '</div>' +
        '</button>';
    }).join('');

    $('wsCards').querySelectorAll('[data-i]').forEach(btn => {
      btn.onclick = () => {
        if (!quick) return;
        quick.selected = Number(btn.dataset.i);
        renderQuickCards();
      };
    });
  }

  function settleQuickPlanet(planet) {
    if (!quick || !planet) return;
    const q = quick;
    if (!GM.homePlanetForRace(q.state.player.race, planet)) {
      toast('Эта раса не может стартовать на такой планете');
      return;
    }
    const token = q.token = (q.token || 0) + 1;
    $('worldStart').classList.add('hidden');

    // сначала хроника зарождения жизни, потом высадка
    const bio = BIO ? BIO.forHome(planet, q.state.seed) : null;
    const anim = $('originAnim');
    if (anim && ORIGIN && bio) {
      ORIGIN.play(anim, planet, bio, () => {
        if (token === q.token) runSettle(q, planet, token);
      });
    } else {
      runSettle(q, planet, token);
    }
  }

  function runSettle(q, planet, token) {
    const c = planetColors(planet);
    const st = q.state.galaxy.getStar(planet.starIdx);

    $('settleOrb').style.setProperty('--p1', c[0]);
    $('settleOrb').style.setProperty('--p2', c[1]);
    $('settleName').textContent = planet.name;
    $('settleSub').textContent = planet.typeName + ' · ' + st.name + ' · ' + Math.round(planet.hab * 100) + '% пригодна';
    $('settleStep').textContent = 'Сканирование поверхности…';
    $('settleBar').style.width = '6%';

    $('settle').classList.remove('hidden');

    const stages = [
      { at: 650,  width: 38,  text: 'Высадка колонистов…' },
      { at: 1450, width: 70,  text: 'Развёртывание куполов…' },
      { at: 2250, width: 100, text: 'Колония основана!' }
    ];
    stages.forEach(s => setTimeout(() => {
      if (token !== q.token) return;
      $('settleBar').style.width = s.width + '%';
      $('settleStep').textContent = s.text;
    }, s.at));

    setTimeout(() => {
      if (token !== q.token) return;
      GM.foundPlayerHome(q.state, planet);
      const demo = adminDemo && GM.SHIPS ? GM.SHIPS.setupDemo(q.state) : null;
      adminDemo = false;
      $('settle').classList.add('hidden');
      quick = null;
      beginWorld(q.state);
      if (demo && demo.ok) {
        openColony(demo.colony.planetId);
      } else {
        showHomeOrbit(planet.id, 600);
      }
    }, 3050);
  }

  function startQuickWorld() {
    if (quick || quickBusy) return;
    quickBusy = true;
    $('menu').classList.add('hidden');
    const loading = $('loading');
    if (loading) loading.classList.remove('hidden');

    setTimeout(() => {
      try {
        const seed = Math.random().toString(36).slice(2, 10);
        const s = GM.createGame(seed);
        GM.startGame(s, { bots: 100, playerHome: false });
        s.player.race = { env: pendingRace.env, size: pendingRace.size };
        s.speed = 1;
        quick = { state: s, offers: [], selected: -1, used: new Set(), token: 0, mode: 'play' };
        rollQuickPlanets(3);
      } catch (err) {
        console.error(err);
        toast('Не удалось создать мир');
        $('menu').classList.remove('hidden');
      } finally {
        quickBusy = false;
        if (loading) loading.classList.add('hidden');
      }
    }, 40);
  }

  // Планета → раса → игра (кнопка «Новая игра» в меню игры)
  function planetRaceHint(p) {
    if (p.typeKey === 'ocean') return { env: 'water', size: 'medium', text: 'Океан: лучше подходит водная раса' };
    return { env: 'land', size: 'medium', text: 'Материки: подходят любой расе' };
  }

  function startPlanetFirstNewGame() {
    if (quickBusy) return;
    if (quick) { quick.token++; quick = null; }
    $('worldStart').classList.add('hidden');
    $('settle').classList.add('hidden');
    closeModal();
    closePanel();
    $('menu').classList.add('hidden');
    quickBusy = true;
    const loading = $('loading');
    if (loading) loading.classList.remove('hidden');
    setTimeout(() => {
      try {
        const seed = Math.random().toString(36).slice(2, 10);
        const s = GM.createGame(seed);
        s.player.race = { env: 'land', size: 'medium' };
        GM.startGame(s, { bots: 100, playerHome: false });
        s.speed = 1;
        quick = { state: s, offers: [], selected: -1, used: new Set(), token: 0, mode: 'newgame' };
        rollQuickPlanets(3);
      } catch (err) {
        console.error(err);
        toast('Не удалось создать мир');
        $('menu').classList.remove('hidden');
      } finally {
        quickBusy = false;
        if (loading) loading.classList.add('hidden');
      }
    }, 40);
  }

  function openRaceForPlanet(planet) {
    if (!quick) return;
    const hint = planetRaceHint(planet);
    pendingRace = { env: hint.env, size: hint.size };
    $('worldStart').classList.add('hidden');
    $('seedField').style.display = 'none';
    $('seedNote').style.display = 'none';
    $('startChoices').onclick = null;
    $('startChoices').innerHTML =
      '<div class="small muted" style="margin:8px 0 10px">Родная планета: <b>' + planet.name + '</b> · ' +
        planet.typeName + ' · ' + planet.temperature + ' °C<br>' + hint.text + '</div>' +
      '<button class="big" id="startPlanetGame">Начать игру</button>';
    buildRacePicker();
    $('newGame').classList.remove('hidden');
    $('startPlanetGame').onclick = () => {
      if (!quick) return;
      if (!GM.homePlanetForRace({ env: pendingRace.env, size: pendingRace.size }, planet)) {
        toast('Эта раса не может стартовать на такой планете');
        return;
      }
      quick.state.player.race = { env: pendingRace.env, size: pendingRace.size };
      $('newGame').classList.add('hidden');
      settleQuickPlanet(planet);
    };
  }

  // Админ-тест: всегда новый мир с нуля, сохранение сбрасывается
  function startAdminWorld() {
    if (quickBusy) return;
    if (quick) { quick.token++; quick = null; }
    adminDemo = true;
    $('worldStart').classList.add('hidden');
    $('settle').classList.add('hidden');
    closeModal();
    closePanel();
    try { localStorage.removeItem(CFG.SAVE_KEY); } catch (err) {}
    state = null;
    galaxy = null;
    $('menu').classList.add('hidden');
    startQuickWorld();
  }

  $('wsConfirm').onclick = () => {
    if (!quick || quick.selected < 0) return;
    const planet = quick.offers[quick.selected];
    if (quick.mode === 'newgame') openRaceForPlanet(planet);
    else settleQuickPlanet(planet);
  };

  $('wsReroll').onclick = () => {
    if (!quick || quick.offers.length <= 1) return;
    rollQuickPlanets(quick.offers.length - 1);
  };

  $('wsSkip').onclick = () => {
    if (!quick) return;
    const allTypes = quick.mode === 'newgame';
    let p = samplePlanets(quick.state, 1, quick.used, allTypes)[0];
    if (!p) p = samplePlanets(quick.state, 1, new Set(), allTypes)[0];
    if (p) {
      if (allTypes) openRaceForPlanet(p);
      else settleQuickPlanet(p);
    }
  };

  // ---------- Меню ----------
  $('menuPlay').onclick = () => {
    const s = loadGame();
    if (s) {
      beginWorld(s);
      showHomeOrbit(s.player.homePlanet, 600);
    } else {
      startQuickWorld();
    }
  };

  $('menuSolo').onclick = () => {
    $('menu').classList.add('hidden');
    showNewGame();
  };

  $('menuAdmin').onclick = startAdminWorld;

  $('viewDemo').onclick = () => {
    if (!state) return;
    if (GM.SHIPS) {
      const demo = GM.SHIPS.setupDemo(state);
      if (demo.ok) {
        state.speed = 600;
        speedButtons();
        openColony(demo.colony.planetId);
        toast('Демо: космопорт, модули и шаблоны готовы');
        updateHud();
        return;
      }
    }
    if (!GM.TRAVEL || hexViewIdx < 0) return;
    const made = GM.TRAVEL.spawnDemoFleets(state, hexViewIdx, 3);
    state.speed = 600;
    speedButtons();
    toast('Демо: ' + made.length + ' корабля в гексе · скорость 600×');
    requestRender();
  };

  $('menuHow').onclick = showHow;

  I18N.renderButtons($('langs'));
  I18N.apply();

  function showNewGame() {
    $('seedField').style.display = '';
    $('seedNote').style.display = '';
    $('startChoices').innerHTML = '';
    buildRacePicker();
    $('newGame').classList.remove('hidden');
  }

  $('seedRandom').onclick = () => { $('seedInput').value = Math.random().toString(36).slice(2, 10); };

  $('newGame').addEventListener('click', e => {
    if (e.target !== $('newGame')) return;
    $('newGame').classList.add('hidden');
    if (quick && quick.mode === 'newgame') {
      quick = null;
      if (!state) $('menu').classList.remove('hidden');
      return;
    }
    if (!state) $('menu').classList.remove('hidden');
  });

  // кнопка «создать» появляется после ввода сида
  const seedInput = $('seedInput');
  function buildSeedButton() {
    let btn = $('seedGo');
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'seedGo';
      btn.className = 'big';
      btn.style.width = '100%';
      btn.style.marginTop = '10px';
      btn.textContent = I18N.t('generate');
      btn.dataset.i18n = 'generate';
      $('newGame').querySelector('.modal-inner').appendChild(btn);
      btn.onclick = () => {
        const seed = seedInput.value.trim() || Math.random().toString(36).slice(2, 10);
        newGameFlow(seed);
      };
    }
  }
  buildSeedButton();

  // ---------- HUD кнопки ----------
  $('btnResources').onclick = () => state && showResources();
  $('btnPlanet').onclick = () => {
    if (!state || state.player.homePlanet == null) return;
    const p = GM.planetOf(state, state.player.homePlanet);
    if (!p) return;
    hexViewIdx = GM.starHexIndex(galaxy, p.starIdx);
    closePanel();
    openSystem(p.starIdx);
    toast('Родная планета — ' + p.name);
  };
  $('btnRace').onclick = () => state && showRace();
  $('btnHome').onclick = () => {
    if (!state || state.player.homePlanet == null) return;
    const p = GM.planetOf(state, state.player.homePlanet);
    if (!p) return;
    const hex = GM.starHexIndex(galaxy, p.starIdx);
    if (hex < 0) return;
    const c = GEN.hexCenter(hex % galaxy.cols, (hex / galaxy.cols) | 0, S);
    view.camX = c.x; view.camY = c.y;
    if (view.zoom < 3) view.zoom = 6;
    clampCamera();
    requestRender();
    openColony(state.player.homePlanet);
  };
  $('btnScience').onclick = () => state && showScience();
  $('btnAdvisor').onclick = () => state && showAdvisor();
  $('btnMenu').onclick = () => state && showMenu();
  $('sideClose').onclick = closePanel;
  $('viewBack').onclick = goBack;
  $('viewManage').onclick = () => { if (hexViewIdx >= 0) openHex(hexViewIdx); };
  $('modalClose').onclick = closeModal;
  $('modal').addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });

  speedBox.addEventListener('click', e => {
    const b = e.target.closest('[data-speed]');
    if (!b || !state) return;
    state.speed = Number(b.dataset.speed);
    speedButtons();
    saveGame(false);
    toast(state.speed === 0 ? 'Пауза' : 'Скорость ' + state.speed + '×');
  });

  // ---------- Ввод по карте ----------
  function localPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, localPos(e));
    if (pointers.size === 1) {
      const p = localPos(e);
      pointerDown = {
        x: p.x, y: p.y,
        camX: view.camX, camY: view.camY,
        hexPanX: hexPanX, hexPanY: hexPanY,
        moved: false
      };
      canvas.classList.add('dragging');
    } else if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      pinch = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom: view.zoom
      };
      pointerDown = null;
    }
  });

  canvas.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, localPos(e));

    if (pointers.size === 2 && pinch) {
      if (viewMode !== 'global') return;
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2;
      const factor = dist / (pinch.dist || dist);
      pinch.dist = dist;
      zoomAt(cx, cy, factor);
      requestRender();
      return;
    }

    if (!pointerDown) return;
    const p = localPos(e);
    const dx = p.x - pointerDown.x, dy = p.y - pointerDown.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      pointerDown.moved = true;
      if (viewMode === 'global') userMovedMap = true;
    }
    if (!pointerDown.moved) return;

    if (viewMode === 'hex') {
      // свободное вращение стола влево/вправо
      const last = pointerDown.lastX == null ? pointerDown.x : pointerDown.lastX;
      hexYaw -= (p.x - last) * 0.006;
      pointerDown.lastX = p.x;
      requestRender();
      return;
    }
    if (viewMode === 'system') {
      const last = pointerDown.lastX == null ? pointerDown.x : pointerDown.lastX;
      sysYaw -= (p.x - last) * 0.006;
      pointerDown.lastX = p.x;
      requestRender();
      return;
    }
    if (viewMode !== 'global') return;

    view.camX = pointerDown.camX - dx / view.zoom;
    view.camY = pointerDown.camY - dy / view.zoom;
    clampCamera();
    requestRender();
  });

  canvas.addEventListener('pointerup', e => {
    const p = localPos(e);
    pointers.delete(e.pointerId);
    canvas.classList.remove('dragging');
    if (pointers.size < 2) pinch = null;

    if (pointerDown && !pointerDown.moved) {
      if (viewMode === 'global') {
        const w = screenToWorld(p.x, p.y);
        const hex = pickHex(w.x, w.y);
        if (hex >= 0) {
          userMovedMap = true;
          openHexView(hex);
        } else closePanel();
      } else if (viewMode === 'hex') {
        const hcx = view.w / 2 + hexPanX, hcy = view.h / 2 + 10 + hexPanY;
        const w = unprojectPoint(p.x, p.y, hcx, hcy);
        const R = Math.min(view.w, view.h) * 0.42 / (OUTER_RING * 1.5 + 0.5);

        // клик по кораблю — карточка флота
        const fh = findHit(fleetHits, p.x, p.y);
        if (fh) { openFleetCard(fh.id); return; }

        // клик по ядру чёрной дыры — карточка
        if (galaxy.kind[hexViewIdx] === D.KIND.BLACKHOLE && galaxy.bhRing[hexViewIdx] === 0) {
          const rr = R * 0.62 * hexZoom;
          if ((p.x - hcx) ** 2 + (p.y - hcy) ** 2 <= rr * rr) {
            openBlackHoleCard(hexViewIdx);
            return;
          }
        }

        const objHit = findHit(hexObjectHits, p.x, p.y);
        if (objHit) { openHexObject(objHit); return; }
        const hit = findHit(hexStarHits, p.x, p.y);
        if (hit) { openSystem(hit.starIdx); return; }
        // клик по внешнему кольцу — переход в соседний большой гекс
        const ring = buildOuterRing(hcx, hcy, R);
        let best = null, bd = (R * 0.95) * (R * 0.95);
        for (const c of ring) {
          const d = (c.x - w.x) ** 2 + (c.y - w.y) ** 2;
          if (d < bd) { bd = d; best = c; }
        }
        if (best && best.nb != null && best.nb >= 0) { openHexView(best.nb); return; }

        // клик в любую точку мини-гекса, где стоит звезда, — сразу в систему
        const cell = worldToAxial(w.x, w.y, hcx, hcy, R);
        const starList = galaxy.hexStarsList(hexViewIdx);
        for (let i = 0; i < starList.length; i++) {
          const sp = STAR_SPOTS[i] || STAR_SPOTS[0];
          if (cell.q === sp[0] && cell.r === sp[1]) { openSystem(starList[i]); return; }
        }

        // клик по клетке мини-сетки — карточка гекса (звёзды обработаны выше)
        if (Math.max(Math.abs(cell.q), Math.abs(cell.r), Math.abs(cell.q + cell.r)) <= HEX_VIEW_RINGS) {
          openHexCellCard(cell.q, cell.r);
        }
      } else if (viewMode === 'system') {
        const mh = findHit(sysMoonHits, p.x, p.y);
        if (mh) { openMoonCard(mh.pid, mh.moon); return; }
        const hit = findHit(sysPlanetHits, p.x, p.y);
        if (hit) {
          if (hit.star) openStarActions(sysStarIdx);
          else openPlanetActions(hit.pid);
        }
      } else if (viewMode === 'planet') {
        const mh2 = findHit(planetMoonHits, p.x, p.y);
        if (mh2) openMoonCard(mh2.pid, mh2.moon);
      }
    }
    pointerDown = null;
  });

  canvas.addEventListener('pointercancel', e => {
    pointers.delete(e.pointerId);
    pointerDown = null;
    pinch = null;
    canvas.classList.remove('dragging');
  });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    userMovedMap = true;
    const p = localPos(e);
    if (viewMode === 'hex') {
      hexZoom = clamp(hexZoom * Math.exp(-e.deltaY * 0.0012), 0.7, 1.8);
      requestRender();
      return;
    }
    if (viewMode === 'system') {
      sysZoom = clamp(sysZoom * Math.exp(-e.deltaY * 0.0012), 0.6, 1.8);
      requestRender();
      return;
    }
    zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0016));
    requestRender();
  }, { passive: false });

  canvas.addEventListener('dblclick', e => {
    const p = localPos(e);
    zoomAt(p.x, p.y, 1.8);
    requestRender();
  });

  window.addEventListener('keydown', e => {
    if (!state) return;
    if (e.target && /input|select|textarea/i.test(e.target.tagName)) return;
    if (e.key === 'Escape') { closePanel(); closeModal(); }
    if (e.key === '+' || e.key === '=') { zoomAt(view.w / 2, view.h / 2, 1.3); requestRender(); }
    if (e.key === '-' || e.key === '_') { zoomAt(view.w / 2, view.h / 2, 1 / 1.3); requestRender(); }
    if (e.key === 'Home' || e.key === '0') { fit(); requestRender(); }
  });

  if (window.ResizeObserver) {
    new ResizeObserver(() => { resize(); if (!userMovedMap) fit(); requestRender(); })
      .observe(document.getElementById('stage'));
  }
  window.addEventListener('resize', () => { resize(); if (!userMovedMap) fit(); requestRender(); });

  // ---------- Главный цикл ----------
  let lastTs = 0;
  let lastAnim = 0;
  let lastPaint = 0;
  function loop(ts) {
    const dt = lastTs ? Math.min(0.25, (ts - lastTs) / 1000) : 0;
    lastTs = ts;

    if (state && state.speed > 0 && dt > 0) {
      GM.advance(state, dt * state.speed / 3600);
      if (ts - lastPaint > 60) { lastPaint = ts; dirty = true; }
    }

    if (viewMode !== 'global') {
      animT += dt;
      if (ts - lastAnim > 40) { lastAnim = ts; dirty = true; }
    }

    updateHud();

    if (dirty && !rafPending) {
      rafPending = true;
      requestAnimationFrame(() => { rafPending = false; render(); dirty = false; });
    }

    if (panelMode && performance.now() - lastPanel > 1500) {
      lastPanel = performance.now();
      renderPanel();
    }

    if (window.__debugHint) {
      const h = $('hint');
      h.style.cssText = 'display:block;position:fixed;left:4px;bottom:4px;z-index:200;background:#000a;color:#9f6;padding:2px 4px;font-size:10px;max-width:100%';
      h.textContent = 'z=' + view.zoom.toFixed(2) + ' cam=' + Math.round(view.camX) + ',' + Math.round(view.camY) +
        ' view=' + Math.round(view.w) + 'x' + Math.round(view.h) +
        ' doc=' + document.documentElement.clientWidth + ' scroll=' + document.body.scrollWidth +
        ' canvas=' + canvas.width + 'x' + canvas.height;
    }

    requestAnimationFrame(loop);
  }

  setInterval(() => { if (state) saveGame(false); }, CFG.AUTOSAVE_SEC * 1000);

  // ---------- Старт ----------
  resize();
  fit();
  $('menuSeed').textContent = '';
  requestAnimationFrame(loop);

  // отладочная ссылка: ?seed=...&speed=3600
  const params = new URLSearchParams(location.search);
  if (params.get('debug') === '1') window.__debugHint = true;  if (params.get('autostart') === '1') {
    const seed = params.get('seed') || 'demo';
    const s = GM.createGame(seed);
    GM.startGame(s, { bots: 100 });
    s.speed = Number(params.get('speed') || 600);
    beginWorld(s);
    if (params.get('day')) {
      const hours = (Number(params.get('day')) - 1) * 24;
      GM.advance(s, Math.min(hours, 24 * 30));
      buildOverview();
    }
    let focusHex = -1;
    if (params.get('home') === '1' && state.player.homePlanet != null) {
      const p = GM.planetOf(state, state.player.homePlanet);
      focusHex = GM.starHexIndex(galaxy, p.starIdx);
    } else if (params.has('hx') && params.has('hy')) {
      const px = Number(params.get('hx')), py = Number(params.get('hy'));
      if (isFinite(px) && isFinite(py)) focusHex = py * galaxy.cols + px;
    }

    if (focusHex >= 0) {
      if (params.get('view') === 'hex') {
        openHexView(focusHex);
      } else if (params.get('view') === 'system') {
        const stars = galaxy.hexStarsList(focusHex);
        if (stars.length) {
          hexViewIdx = focusHex;
          openSystem(stars[0] + Number(params.get('star') || 0));
        } else openHexView(focusHex);
      } else {
        openHex(focusHex);
      }
    }
    if (params.has('hexkind')) {
      const map = { star: 0, nebula: 1, meteor: 2, hole: 3 };
      const want = map[params.get('hexkind')];
      if (want !== undefined) {
        for (let i = 0; i < galaxy.nHex; i++) {
          if (galaxy.kind[i] !== want) continue;
          if (want === D.KIND.BLACKHOLE && galaxy.bhRing[i] !== 0) continue;
          openHexView(i); break;
        }
      }
    }

    // отладка: ?opensys=N — открыть систему звезды N напрямую (без гекса)
    if (params.has('opensys')) {
      const si = Math.max(0, Number(params.get('opensys')) || 0);
      setTimeout(function () { openSystem(si); }, 300);
    }

    // отладка: ?planetview=ID — открыть вид планеты; ?mooncard=ID:INDEX — карточку спутника
    if (params.has('planetview')) {
      const pid = Number(params.get('planetview'));
      if (isFinite(pid)) setTimeout(function () { openPlanetView(pid); }, 300);
    }
    if (params.has('mooncard')) {
      const parts = String(params.get('mooncard')).split(':');
      const pid = Number(parts[0]), mi = Number(parts[1] || 0);
      setTimeout(function () {
        const p = galaxy.planetById(pid);
        if (p && p.moons && p.moons[mi]) openMoonCard(pid, p.moons[mi]);
      }, 400);
    }

    // отладка карточки объекта: ?inspectobj=1
    if (params.get('inspectobj') === '1' && hexViewIdx >= 0) {
      const objs = getHexObjects(hexViewIdx);
      const rock = objs.filter(function (o) { return o.kind === 'largeRock' || o.kind === 'smallRock'; })[0];
      if (rock) setTimeout(function () { openHexObject({ hexIdx: hexViewIdx, obj: rock }); }, 600);
    }

    if (params.get('colony') === '1') openColony(state.player.homePlanet);
    // демо-флоты в открытом гексе: ?demo=1
    if (params.get('demo') === '1' && GM.TRAVEL && hexViewIdx >= 0) {
      GM.TRAVEL.spawnDemoFleets(state, hexViewIdx, 3);
      state.speed = 600;
      speedButtons();
    }
    // отладка карточки корабля: ?fleetcard=1
    if (params.get('fleetcard') === '1' && state.fleets && state.fleets.length) {
      const fid = state.fleets[0].id;
      setTimeout(() => openFleetCard(fid), 300);
    }
    // отладка: ?yaw=0.6 — повернуть вид гекса
    if (params.has('yaw')) hexYaw = Number(params.get('yaw')) || 0;
    if (params.has('syaw')) sysYaw = Number(params.get('syaw')) || 0;
    if (params.has('hzoom')) hexZoom = clamp(Number(params.get('hzoom')) || 1, 0.5, 2.5);
    if (params.has('szoom')) sysZoom = clamp(Number(params.get('szoom')) || 1, 0.5, 2.5);
    if (params.has('z')) {
      userMovedMap = true;
      view.zoom = clamp(Number(params.get('z')) || 4, 0.3, 12);
      if (state.player.homePlanet != null) {
        const p = GM.planetOf(state, state.player.homePlanet);
        const hex = GM.starHexIndex(galaxy, p.starIdx);
        if (hex >= 0) {
          const c = GEN.hexCenter(hex % galaxy.cols, (hex / galaxy.cols) | 0, S);
          view.camX = c.x; view.camY = c.y;
        }
      }
      requestRender();
    }
  }

  if (params.get('newgame') === '1') {
    $('menu').classList.add('hidden');
    showNewGame();
  }

  if (state && params.has('modal')) {
    setTimeout(function () {
      if (!state) return;
      const m = params.get('modal');
      if (m === 'stats') showStats();
      else if (m === 'science') showScience();
      else if (m === 'advice') showAdvisor();
      else if (m === 'resources') showResources();
      else if (m === 'menu') showMenu();
      else if (m === 'how') showHow();
      else if (m === 'planet' && state.player.homePlanet != null) {
        const home = GM.planetOf(state, state.player.homePlanet);
        const st = galaxy.getStar(home.starIdx);
        if (st.planets.length) openPlanetCard(st.planets[0].id);
      }
      else if (m === 'planetactions' && state.player.homePlanet != null) {
        const home = GM.planetOf(state, state.player.homePlanet);
        const st = galaxy.getStar(home.starIdx);
        if (st.planets.length) openPlanetActions(st.planets[0].id);
      }
      else if (m === 'myplanetactions' && state.player.homePlanet != null) {
        openPlanetActions(state.player.homePlanet);
      }
      else if (m === 'staractions' && state.player.homePlanet != null) {
        const home = GM.planetOf(state, state.player.homePlanet);
        openStarActions(home.starIdx);
      }
      else if (m === 'inspectplanet' && state.player.homePlanet != null) {
        const home = GM.planetOf(state, state.player.homePlanet);
        const st = galaxy.getStar(home.starIdx);
        if (st.planets.length) openPlanetInspect(st.planets[0].id);
      }
      else if (m === 'inspectstar' && state.player.homePlanet != null) {
        const home = GM.planetOf(state, state.player.homePlanet);
        openStarInspect(home.starIdx);
      }
      updateHud();
    }, 200);
  }

  window.__game = {
    get state() { return state; },
    get hexObjectHits() { return hexObjectHits; },
    get sysPlanetHits() { return sysPlanetHits; },
    get view() { return view; },
    beginWorld, openHex, openColony, openHexView, openSystem, openPlanetCard,
    openPlanetActions, openStarActions, openPlanetInspect, openStarInspect,
    openPlanetView, openMoonCard,
    render: () => { render(); }
  };
})();

