/* ==========================================================================
   Браузерная read-only страница «Живой мир» в визуальном стиле игры:
   карта провинций серверного мира, державы, войны, договоры, Хроника.
   Данные — window.LIVING_WORLD из js/living-data.js
   (генерируется `node server/cli.js view --file=...`).
   ========================================================================== */
(function () {
  'use strict';

  const V = window.LIVING_WORLD;
  const $ = (id) => document.getElementById(id);
  const metaEl = $('lwMeta');
  const sideEl = $('lwSide');
  const canvas = $('lwMap');
  const infoEl = $('lwInfo');
  if (!V) {
    if (metaEl) metaEl.textContent = 'Нет данных: выполните node server/cli.js view --file=<снапшот>';
    return;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function fmt(n) {
    n = Math.round(Number(n) || 0);
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + ' млн';
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }
  function pct(n) { return Math.round(Number(n) || 0) + '%'; }

  const region = V.meta.region;
  const gridCols = V.meta.gridCols;
  // В гексе может быть несколько звёздных систем, а в каждой — несколько планет
  // с провинциями, руинами или свободными мирами: храним списки по гексу.
  function groupByHex(list) {
    const map = new Map();
    for (const item of list || []) {
      if (!Number.isFinite(item.hex)) continue;
      let arr = map.get(item.hex);
      if (!arr) { arr = []; map.set(item.hex, arr); }
      arr.push(item);
    }
    return map;
  }
  const provByHex = groupByHex(V.provinces);
  const ruinByHex = groupByHex(V.ruins);
  const frontierByHex = groupByHex(V.frontier);
  const polityById = new Map();
  const polityByName = new Map();
  for (const p of V.polities) {
    polityById.set(p.id, p);
    polityByName.set(p.name, p);
  }

  // --- Ячейки региона (позиции в единичных координатах GEN) ---
  let cells = null;
  let bounds = null;
  let capitals = null;
  function buildCells() {
    if (cells) return;
    cells = [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let r = 0; r < region.rows; r++) {
      const rowAbs = region.row + r;
      for (let c = 0; c < region.cols; c++) {
        const colAbs = region.col + c;
        const hex = rowAbs * gridCols + colAbs;
        const ce = GEN.hexCenter(colAbs, rowAbs, 1);
        const pts = GEN.hexCorners(ce.x, ce.y, 1);
        const cell = { hex, col: colAbs, row: rowAbs, x: ce.x, y: ce.y, pts };
        cells.push(cell);
        for (const pt of pts) {
          if (pt[0] < minX) minX = pt[0];
          if (pt[0] > maxX) maxX = pt[0];
          if (pt[1] < minY) minY = pt[1];
          if (pt[1] > maxY) maxY = pt[1];
        }
      }
    }
    bounds = { minX, maxX, minY, maxY };
    capitals = [];
    for (const cell of cells) {
      const caps = (provByHex.get(cell.hex) || []).filter((p) => p.capital);
      for (let i = 0; i < caps.length; i++) capitals.push({ cell, pid: caps[i].pid, idx: i, count: caps.length });
    }
  }

  let selectedId = null;
  let hoverHex = -1;
  const ui = {
    tab: 'overview',
    detailOpen: false,
    polSearch: '',
    polSort: 'provinces',
    chronSearch: '',
    chronSig: 0,
    chronType: ''
  };

  // --- Камера карты: масштаб (колесо/кнопки) и сдвиг (перетаскивание) ---
  const MIN_ZOOM = 1;
  const MAX_ZOOM = 16;
  const cam = { zoom: 1, fx: null, fy: null };

  function clampFocus() {
    const b = draw.base;
    if (!b) return;
    if (cam.zoom <= MIN_ZOOM) { cam.zoom = 1; cam.fx = b.W / 2; cam.fy = b.H / 2; return; }
    cam.fx = Math.max(b.lx, Math.min(b.rx, cam.fx));
    cam.fy = Math.max(b.ty, Math.min(b.ry, cam.fy));
  }

  /** Приблизить/отдалить карту в точке (sx, sy) в координатах канваса. */
  function zoomAt(sx, sy, factor) {
    const b = draw.base;
    if (!b) return;
    const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor));
    if (nz === cam.zoom) return;
    const fx = cam.fx == null ? b.W / 2 : cam.fx;
    const fy = cam.fy == null ? b.H / 2 : cam.fy;
    cam.fx = fx + (sx - b.W / 2) / cam.zoom - (sx - b.W / 2) / nz;
    cam.fy = fy + (sy - b.H / 2) / cam.zoom - (sy - b.H / 2) / nz;
    cam.zoom = nz;
    clampFocus();
    draw();
  }

  function resetView() {
    cam.zoom = 1;
    cam.fx = null;
    cam.fy = null;
    draw();
  }

  let focusProv = null;

  /** Приблизить карту к гексу и подсветить его; provName — конкретная провинция в гексе. */
  function focusHex(hex, provName) {
    buildCells();
    const cell = cells.find((c) => c.hex === hex);
    const b = draw.base;
    if (!cell || !b) return;
    cam.zoom = Math.max(cam.zoom, 3.2);
    cam.fx = cell.x * b.bs + b.bx;
    cam.fy = cell.y * b.bs + b.by;
    clampFocus();
    hoverHex = hex;
    focusProv = provName ? { hex: hex, name: String(provName) } : null;
    draw();
    infoEl.innerHTML = describeHex(hex);
  }

  const HINT = 'Наведите на гекс — появится информация. Колесо — масштаб, клик — выбрать державу; в гексе может быть несколько планет и систем.';

  function ownerColor(pid) {
    const pol = polityById.get(pid);
    if (!pol) return '#2a3550';
    if (selectedId && selectedId !== pol.id) return 'rgba(120,135,160,0.22)';
    return pol.color || '#56d8ff';
  }

  function draw() {
    buildCells();
    const wrap = canvas.parentElement;
    const W = Math.max(320, wrap.clientWidth);
    const H = Math.max(320, wrap.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const padX = 12, padTop = 54, padBottom = 12;
    const bw = Math.max(0.001, bounds.maxX - bounds.minX);
    const bh = Math.max(0.001, bounds.maxY - bounds.minY);
    const bs = Math.min((W - padX * 2) / bw, (H - padTop - padBottom) / bh);
    const bx = (W - bw * bs) / 2 - bounds.minX * bs;
    const by = padTop + (H - padTop - padBottom - bh * bs) / 2 - bounds.minY * bs;
    draw.base = {
      W: W, H: H, bs: bs, bx: bx, by: by,
      lx: bx + bounds.minX * bs, rx: bx + bounds.maxX * bs,
      ty: by + bounds.minY * bs, ry: by + bounds.maxY * bs
    };
    if (cam.fx == null || cam.fy == null) { cam.fx = W / 2; cam.fy = H / 2; }
    clampFocus();
    const scale = bs * cam.zoom;
    const offX = (bx - cam.fx) * cam.zoom + W / 2;
    const offY = (by - cam.fy) * cam.zoom + H / 2;

    for (const cell of cells) {
      const provs = provByHex.get(cell.hex) || [];
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const x = offX + cell.pts[i][0] * scale;
        const y = offY + cell.pts[i][1] * scale;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      if (provs.length) {
        const owners = [];
        for (const pr of provs) {
          let o = null;
          for (const x of owners) if (x.pid === pr.pid) { o = x; break; }
          if (!o) { o = { pid: pr.pid, n: 0 }; owners.push(o); }
          o.n++;
        }
        if (owners.length === 1) {
          g.fillStyle = ownerColor(owners[0].pid);
          g.fill();
        } else {
          // Несколько держав в одном гексе — сектор делится на доли цветами держав.
          const cx = offX + cell.x * scale, cy = offY + cell.y * scale;
          g.save();
          g.clip();
          g.fillStyle = 'rgba(8,12,24,0.9)';
          g.fillRect(cx - scale * 1.2, cy - scale * 1.2, scale * 2.4, scale * 2.4);
          let a0 = -Math.PI / 2;
          for (const o of owners) {
            const a1 = a0 + Math.PI * 2 * (o.n / provs.length);
            g.beginPath();
            g.moveTo(cx, cy);
            g.arc(cx, cy, scale * 1.05, a0, a1);
            g.closePath();
            g.fillStyle = ownerColor(o.pid);
            g.fill();
            a0 = a1;
          }
          g.restore();
        }
      } else if (ruinByHex.has(cell.hex)) {
        g.fillStyle = '#6b5540';
        g.fill();
      } else if (frontierByHex.has(cell.hex)) {
        g.fillStyle = '#16324a';
        g.fill();
      } else {
        g.fillStyle = 'rgba(10,16,32,0.32)';
        g.fill();
      }
      const selHere = provs.length && selectedId && provs.some((p) => p.pid === selectedId);
      if (cell.hex === hoverHex) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1.5;
        g.stroke();
      } else if (selHere) {
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = 1;
        g.stroke();
      } else if (provs.length || ruinByHex.has(cell.hex)) {
        g.strokeStyle = 'rgba(4,5,10,0.55)';
        g.lineWidth = 0.8;
        g.stroke();
      }
    }
    // Бейдж «сколько планет-провинций в гексе» для гексов с несколькими провинциями.
    for (const cell of cells) {
      const provs = provByHex.get(cell.hex);
      if (!provs || provs.length < 2) continue;
      const sx = offX + cell.x * scale, sy = offY + cell.y * scale;
      if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
      const br = Math.max(5, Math.min(8, scale * 0.42));
      const bx = sx + scale * 0.5, by = sy - scale * 0.46;
      g.beginPath();
      g.arc(bx, by, br, 0, Math.PI * 2);
      g.fillStyle = 'rgba(6,10,20,0.92)';
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(150,200,255,0.7)';
      g.stroke();
      g.fillStyle = '#eaf3ff';
      g.font = '700 ' + Math.round(br * 1.3) + 'px "Segoe UI", Roboto, Tahoma, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(provs.length), bx, by + 0.5);
    }
    for (const cap of capitals) {
      let sx = offX + cap.cell.x * scale;
      let sy = offY + cap.cell.y * scale;
      if (cap.count > 1) {
        const ang = -Math.PI / 2 + (Math.PI * 2 * cap.idx) / cap.count;
        const rr = Math.max(2.5, scale * 0.28);
        sx += Math.cos(ang) * rr;
        sy += Math.sin(ang) * rr;
      }
      if (sx < -8 || sy < -8 || sx > W + 8 || sy > H + 8) continue;
      g.beginPath();
      g.arc(sx, sy, Math.max(1.6, Math.min(4.5, scale * 0.24)), 0, Math.PI * 2);
      g.fillStyle = selectedId && selectedId !== cap.pid ? 'rgba(225,235,250,0.35)' : '#ffffff';
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(4,5,10,0.85)';
      g.stroke();
    }
    if (scale >= 18) {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '600 ' + Math.max(9, Math.min(11, Math.round(scale * 0.38))) + 'px "Segoe UI", Roboto, Tahoma, sans-serif';
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(4,6,12,0.85)';
      const maxLabelW = Math.max(26, scale * 2.0);
      for (const cell of cells) {
        const provs = provByHex.get(cell.hex);
        if (!provs || !provs.length) continue;
        const sx = offX + cell.x * scale;
        const sy = offY + cell.y * scale;
        if (sx < -40 || sy < -40 || sx > W + 40 || sy > H + 40) continue;
        const shown = provs.length > 3 ? provs.slice(0, 3) : provs;
        for (let j = 0; j < shown.length; j++) {
          const prov = shown[j];
          const dim = selectedId && selectedId !== prov.pid;
          const ly = sy + scale * (provs.length === 1 ? 0.52 : 0.24 + j * 0.26);
          g.strokeText(prov.name, sx, ly, maxLabelW);
          g.fillStyle = dim ? 'rgba(210,222,240,0.55)' : '#eef6ff';
          g.fillText(prov.name, sx, ly, maxLabelW);
        }
      }
    }
    draw.offX = offX;
    draw.offY = offY;
    draw.scale = scale;
    draw.cellPx = scale;
    draw.W = W;
    draw.H = H;
  }

  function provinceRow(prov, compact) {
    const pol = polityById.get(prov.pid);
    const b = prov.buildings || {};
    const hi = focusProv && focusProv.hex === prov.hex && focusProv.name === prov.name;
    const head = '<i class="dot" style="background:' + esc(pol ? pol.color : '#556') + '"></i>' +
      '<span class="lw-i-name">' + esc(prov.name) + '</span>' +
      (prov.capital ? ' · <span class="lw-i-warn">столица</span>' : '') + ' · ' + esc(pol ? pol.name : '?');
    if (compact) {
      return '<div class="lw-i-row' + (hi ? ' hi' : '') + '">' + head + ' · ' + fmt(prov.pop) +
        ' · недра ' + (prov.rich == null ? 1 : prov.rich) +
        ' · здания ' + (b.farm || 0) + '/' + (b.mine || 0) + '/' + (b.plant || 0) + '/' + (b.works || 0) + '</div>';
    }
    return '<div class="lw-i-row' + (hi ? ' hi' : '') + '">' + head + '</div>' +
      '<div class="lw-i-muted" style="margin-left:13px">население ' + fmt(prov.pop) + ' · недра ' + (prov.rich == null ? 1 : prov.rich) +
      ' · фермы ' + (b.farm || 0) + ' · шахты ' + (b.mine || 0) + ' · энергия ' + (b.plant || 0) +
      ' · мастерские ' + (b.works || 0) + (prov.star ? ' · система ' + esc(prov.star) : '') + '</div>';
  }

  function describeHex(hex) {
    const col = hex % gridCols, row = Math.floor(hex / gridCols);
    const provs = provByHex.get(hex) || [];
    const ruins = ruinByHex.get(hex) || [];
    const frs = frontierByHex.get(hex) || [];
    if (!provs.length && !ruins.length && !frs.length) return 'Гекс ' + col + ':' + row + ' · пусто';
    const h = [];
    let head = 'Гекс ' + col + ':' + row;
    if (provs.length > 1) {
      const owners = new Set(provs.map((p) => p.pid));
      const systems = new Set(provs.map((p) => p.star || '?'));
      head += ' · планет ' + provs.length + ' · держав ' + owners.size + ' · систем ' + systems.size;
    }
    h.push('<div class="lw-i-head">' + head + '</div>');
    if (provs.length === 1) {
      h.push(provinceRow(provs[0], false));
    } else if (provs.length > 1) {
      // Группируем провинции по звёздным системам: в одном гексе их может быть несколько.
      const groups = new Map();
      for (const prov of provs) {
        const key = prov.star || 'система не указана';
        let arr = groups.get(key);
        if (!arr) { arr = []; groups.set(key, arr); }
        arr.push(prov);
      }
      for (const [star, list] of groups) {
        h.push('<div class="lw-i-star">★ ' + esc(star) + '</div>');
        for (const prov of list) h.push(provinceRow(prov, true));
      }
    }
    for (const ruin of ruins) {
      h.push('<div class="lw-i-row lw-i-ruin"><span class="lw-i-name">Руины «' + esc(ruin.name) + '»</span>' +
        '<br><span class="lw-i-muted">' + (ruin.people ? 'народ: ' + esc(ruin.people) : '') +
        (ruin.era ? ' · эпоха ' + ruin.era : '') + (ruin.polity ? ' · бывшая держава: ' + esc(ruin.polity) : '') +
        (ruin.star ? ' · система ' + esc(ruin.star) : '') + '</span></div>');
    }
    if (frs.length) {
      const list = frs.map((f) => '<b>' + esc(f.name) + '</b> (пригодность ' + (f.hab || 0) + '%' +
        (f.star ? ', система ' + esc(f.star) : '') + ')');
      h.push('<div class="lw-i-row lw-i-free"><span class="lw-i-name">' +
        (frs.length === 1 ? 'Свободный мир: ' + list[0] : 'Свободные миры (' + frs.length + '): ' + list.join('; ')) + '</span></div>');
    }
    return h.join('');
  }

  function hexAt(ev) {
    if (!cells || !draw.base) return -1;
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    let best = -1, bestD = Infinity;
    const r2 = Math.max(4, draw.cellPx * 1.05);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const cx = draw.offX + c.x * draw.scale, cy = draw.offY + c.y * draw.scale;
      const d = (cx - x) * (cx - x) + (cy - y) * (cy - y);
      if (d < bestD && d <= r2 * r2) { bestD = d; best = i; }
    }
    return best >= 0 ? cells[best].hex : -1;
  }

  function setHover(hex) {
    if (hex === hoverHex) return;
    hoverHex = hex;
    draw();
    if (hex >= 0) infoEl.innerHTML = describeHex(hex);
    else infoEl.textContent = HINT;
  }

  const drag = { on: false, moved: false, wasDrag: false, x: 0, y: 0 };

  canvas.addEventListener('mousemove', (ev) => {
    if (drag.on) return;
    setHover(hexAt(ev));
  });
  window.addEventListener('mousemove', (ev) => {
    if (!drag.on) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.moved && cam.zoom > MIN_ZOOM && draw.base) {
      const k = draw.base.bs * cam.zoom;
      cam.fx -= dx / k;
      cam.fy -= dy / k;
      drag.x = ev.clientX;
      drag.y = ev.clientY;
      clampFocus();
      draw();
    }
  });
  canvas.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    drag.on = true;
    drag.moved = false;
    drag.wasDrag = false;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    canvas.classList.add('dragging');
  });
  window.addEventListener('mouseup', () => {
    if (!drag.on) return;
    drag.on = false;
    drag.wasDrag = drag.moved;
    canvas.classList.remove('dragging');
  });
  canvas.addEventListener('mouseleave', () => {
    if (drag.on) return;
    setHover(-1);
  });
  canvas.addEventListener('click', (ev) => {
    if (drag.wasDrag) { drag.wasDrag = false; return; }
    const hex = hexAt(ev);
    if (hex < 0) return;
    setHover(hex);
    const provs = provByHex.get(hex) || [];
    if (!provs.length) return;
    // Клик выбирает державу провинции; если держав в гексе несколько — следующую по кругу.
    const owners = [];
    for (const pr of provs) if (owners.indexOf(pr.pid) < 0) owners.push(pr.pid);
    let pick = owners[0];
    if (selectedId != null) {
      const at = owners.indexOf(selectedId);
      if (at >= 0) pick = owners[(at + 1) % owners.length];
    }
    focusProv = null;
    selectAndOpen(pick);
    infoEl.innerHTML = describeHex(hex);
  });
  canvas.addEventListener('wheel', (ev) => {
    if (!draw.base) return;
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, ev.deltaY < 0 ? 1.25 : 0.8);
  }, { passive: false });

  const zoomInEl = $('lwZoomIn');
  const zoomOutEl = $('lwZoomOut');
  const zoomResetEl = $('lwZoomReset');
  if (zoomInEl) zoomInEl.addEventListener('click', () => { if (draw.base) zoomAt(draw.base.W / 2, draw.base.H / 2, 1.4); });
  if (zoomOutEl) zoomOutEl.addEventListener('click', () => { if (draw.base) zoomAt(draw.base.W / 2, draw.base.H / 2, 1 / 1.4); });
  if (zoomResetEl) zoomResetEl.addEventListener('click', resetView);

  window.addEventListener('keydown', (ev) => {
    const tag = ev.target && ev.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (ev.key === '+' || ev.key === '=') { if (draw.base) zoomAt(draw.base.W / 2, draw.base.H / 2, 1.3); }
    else if (ev.key === '-' || ev.key === '_') { if (draw.base) zoomAt(draw.base.W / 2, draw.base.H / 2, 1 / 1.3); }
    else if (ev.key === '0' || ev.key === 'Home') resetView();
  });

  // --- Боковая панель: вкладки, обзор, державы, хроника ---
  const paneOverview = $('lwPaneOverview');
  const panePolities = $('lwPanePolities');
  const paneChronicle = $('lwPaneChronicle');
  const tabs = Array.from(document.querySelectorAll('.lw-tab'));
  const polListWrap = $('lwPolListWrap');
  const polListEl = $('lwPolList');
  const polDetailEl = $('lwPolDetail');
  const polSearchEl = $('lwPolSearch');
  const polSortEl = $('lwPolSort');
  const polSummaryEl = $('lwPolSummary');
  const chronSearchEl = $('lwChronSearch');
  const chronSigEl = $('lwChronSig');
  const chronTypeEl = $('lwChronType');
  const chronSummaryEl = $('lwChronSummary');
  const chronListEl = $('lwChronList');

  const RES_META = [
    { key: 'food', icon: '🍞', name: 'еда' },
    { key: 'materials', icon: '🧱', name: 'материалы' },
    { key: 'energy', icon: '⚡', name: 'энергия' },
    { key: 'goods', icon: '📦', name: 'товары' }
  ];

  const EV_LABELS = {
    world_founded: 'основание мира', polity_founded: 'основание державы', civ_founded: 'рождение цивилизации',
    civ_reborn: 'возрождение', war_declared: 'объявление войны', war_ended: 'мир', battle: 'сражение',
    province_ceded: 'уступка провинции', reparations: 'контрибуции', colony_founded: 'колония',
    tech_discovered: 'технология', tech_diffused: 'распространение технологии', tech_era: 'новая эпоха',
    election: 'выборы', ruler_death: 'смерть правителя', ruler_crowned: 'коронация', famine: 'голод',
    coup: 'переворот', unrest: 'смута', splinter: 'отделение', collapse: 'распад', shock: 'потрясение',
    treaty_signed: 'договор', alliance_signed: 'союз', relic_found: 'реликвия'
  };
  function evLabel(t) { return EV_LABELS[t] || t; }

  function stat(value, label) {
    return '<div class="lw-stat"><b>' + esc(value) + '</b><span>' + esc(label) + '</span></div>';
  }

  function deficitOf(p) {
    const sh = p.shortage || {};
    const out = [];
    for (const r of RES_META) if ((sh[r.key] || 0) >= 5) out.push(r.name + ' ' + sh[r.key] + '%');
    return out.join(' · ');
  }

  function warHtml(w) {
    const score = Number(w.score) || 0;
    const leadA = score >= 0;
    const leadPol = polityByName.get(leadA ? w.a : w.b);
    const color = (leadPol && leadPol.color) || '#56d8ff';
    const width = Math.min(100, 10 + Math.abs(score) * 2);
    const leadText = score === 0 ? 'равный счёт' : 'перевес: ' + esc(leadA ? w.a : w.b) + ' +' + Math.abs(score);
    return '<div class="lw-war">' +
      '<div class="lw-war-head"><span>⚔ ' + esc(w.a) + ' — ' + esc(w.b) + '</span><span class="lw-war-score">' + leadText + '</span></div>' +
      '<div class="lw-war-bar"><i style="width:' + width + '%;margin-left:' + (leadA ? 0 : (100 - width)) + '%;background:' + esc(color) + '"></i></div>' +
      '<div class="lw-war-meta">битв: ' + (w.battles || 0) + (w.reason ? ' · причина: ' + esc(w.reason) : '') + '</div>' +
      '</div>';
  }

  function renderOverview() {
    const c = V.counts || {}, st = V.stats || {}, m = V.meta;
    const h = [];
    h.push('<div class="lw-hero">' +
      '<div class="lw-hero-title">' + esc(m.name || 'Живой мир') + '</div>' +
      '<div class="sub" style="margin:3px 0 0">сид ' + esc(m.seed) + ' · ' +
      (m.sandbox ? 'мини-песочница' : 'пресет ' + esc(m.preset || '—')) + ' · регион ' +
      region.cols + '×' + region.rows + ' гексов</div>' +
      '<div class="lw-tags"><span class="tag own">год ' + m.year + ' · день ' + m.day + '</span>' +
      '<span class="tag">' + esc(m.season) + '</span></div></div>');

    h.push('<h3>Сводка</h3><div class="lw-stats">');
    h.push(stat(m.day, 'день (год ' + m.year + ')'));
    h.push(stat(c.polities + ' · ' + c.species, 'держав · видов'));
    h.push(stat(c.wars, 'активных войн'));
    h.push(stat(c.frontierFree, 'свободных миров фронтира'));
    h.push(stat(c.ruins + ' · ' + c.relics, 'руин · реликвий'));
    h.push(stat(fmt(st.warsDeclared || 0), 'войн объявлено · битв ' + (st.battles || 0)));
    h.push(stat(fmt(st.coloniesFounded || 0), 'колоний основано'));
    h.push(stat((st.collapses || 0) + ' / ' + (st.splinters || 0), 'распадов / отделений'));
    h.push(stat((st.coups || 0) + ' / ' + (st.unrests || 0), 'переворотов / смут'));
    h.push(stat(fmt(st.techsLearned || 0), 'технологий открыто'));
    h.push('</div>');

    const top = V.polities.slice().sort((a, b) => (b.provinces - a.provinces) || (b.pop - a.pop) || (a.id - b.id)).slice(0, 5);
    if (top.length) {
      const maxProv = Math.max(1, top[0].provinces);
      h.push('<h3>Крупнейшие державы</h3>');
      for (const p of top) {
        h.push('<div class="lw-mini" data-id="' + p.id + '">' +
          '<span class="dot" style="background:' + esc(p.color) + '"></span>' +
          '<span class="lw-mini-name">' + esc(p.name) + '</span>' +
          '<span class="lw-mini-step"><i style="width:' + Math.round(p.provinces / maxProv * 100) + '%"></i></span>' +
          '<b>' + p.provinces + ' пров.</b></div>');
      }
    }

    if (V.waves && V.waves.length) {
      h.push('<h3>Волны истории</h3>');
      for (const w of V.waves) {
        h.push('<div class="lw-wave"><div class="lw-wave-head"><span>' + esc(w.type) + '</span>' +
          '<span class="lw-wave-year">год ' + w.year + ' · ' + w.duration + ' лет</span></div>' +
          '<div class="lw-note">колоний потеряно ' + w.lostColonies + ' · осколков ' + w.splinters +
          ' · распадов ' + w.collapses + '</div></div>');
      }
    }

    h.push('<h3>Войны и договоры</h3>');
    if (!V.wars.length) h.push('<div class="lw-note">Активных войн нет.</div>');
    for (const w of V.wars) h.push(warHtml(w));
    const tr = V.treaties || {};
    h.push('<div class="lw-tags" style="margin-top:6px">' +
      '<span class="tag">торговля: ' + (tr.trade || 0) + '</span>' +
      '<span class="tag">союзы: ' + (tr.alliance || 0) + '</span>' +
      '<span class="tag">дань: ' + (tr.tribute || 0) + '</span>' +
      '<span class="tag">мир: ' + (tr.peace || 0) + '</span></div>');

    if (V.legends && V.legends.length) {
      h.push('<h3>Легенды</h3>');
      for (const lg of V.legends) {
        h.push('<div class="lw-ev"><div class="d"><span>год ' + lg.year + '</span></div>' + esc(lg.title) + '</div>');
      }
    }
    paneOverview.innerHTML = h.join('');
  }

  function cardHtml(p) {
    const deficit = deficitOf(p);
    return '<div class="lw-card' + (selectedId === p.id ? ' sel' : '') + '" data-id="' + p.id + '">' +
      '<div class="lw-card-head"><span class="dot" style="background:' + esc(p.color) + '"></span>' +
      '<span class="lw-name">' + esc(p.name) + '</span>' +
      (p.atWar ? '<span class="tag war">война</span>' : '') + '<span class="lw-chev">›</span></div>' +
      '<div class="lw-m">' + esc(p.species) + ' · ' + esc(p.governmentLabel) + ' · эпоха ' + p.era +
      ' · правитель: ' + esc(p.ruler) + (p.dynasty ? ' (' + esc(p.dynasty) + ')' : '') + '</div>' +
      '<div class="lw-k">провинций ' + p.provinces + ' · население ' + fmt(p.pop) + ' · казна ' + fmt(p.treasury) +
      ' · армия ' + fmt(p.military) + '</div>' +
      '<div class="lw-m">склад: еда ' + fmt(p.stock && p.stock.food) + ' · материалы ' + fmt(p.stock && p.stock.materials) +
      ' · энергия ' + fmt(p.stock && p.stock.energy) + ' · товары ' + fmt(p.stock && p.stock.goods) + '</div>' +
      (deficit ? '<div class="lw-m lw-def">дефицит: ' + esc(deficit) + '</div>' : '') +
      '<div class="lw-m">стабильность ' + pct(p.stability) + ' · легитимность ' + pct(p.legitimacy) +
      ' · налог ' + p.taxRate + '% · технологий ' + p.techs + '</div>' +
      '</div>';
  }

  function renderPolList() {
    const q = ui.polSearch.trim().toLowerCase();
    let list = V.polities.slice();
    if (q) {
      list = list.filter((p) => (p.name + ' ' + p.species + ' ' + p.governmentLabel + ' ' + p.ruler + ' ' + (p.dynasty || ''))
        .toLowerCase().indexOf(q) >= 0);
    }
    const sorters = {
      provinces: (a, b) => (b.provinces - a.provinces) || (b.pop - a.pop) || (a.id - b.id),
      pop: (a, b) => (b.pop - a.pop) || (a.id - b.id),
      treasury: (a, b) => (b.treasury - a.treasury) || (a.id - b.id),
      military: (a, b) => (b.military - a.military) || (a.id - b.id),
      era: (a, b) => (b.era - a.era) || (b.provinces - a.provinces) || (a.id - b.id),
      name: (a, b) => a.name.localeCompare(b.name, 'ru')
    };
    list.sort(sorters[ui.polSort] || sorters.provinces);
    if (polSummaryEl) {
      polSummaryEl.textContent = list.length === V.polities.length
        ? 'Всего держав: ' + list.length
        : 'Найдено: ' + list.length + ' из ' + V.polities.length;
    }
    if (!polListEl) return;
    if (!list.length) {
      polListEl.innerHTML = '<div class="lw-note">Ничего не найдено.</div>';
      return;
    }
    polListEl.innerHTML = list.map(cardHtml).join('');
  }

  function kv(label, value, cls) {
    return '<div class="lw-kv"><span>' + esc(label) + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + esc(value) + '</b></div>';
  }

  function kvBar(label, value, text) {
    const v = Math.max(0, Math.min(100, Number(value) || 0));
    const cls = v >= 60 ? 'good' : v >= 35 ? 'warn' : 'bad';
    return '<div class="lw-kv" style="display:block"><div style="display:flex;justify-content:space-between;gap:10px">' +
      '<span>' + esc(label) + '</span><b>' + esc(text) + '</b></div>' +
      '<div class="lw-bar"><i class="' + cls + '" style="width:' + v + '%"></i></div></div>';
  }

  function renderPolDetail() {
    const p = polityById.get(selectedId);
    if (!p) {
      ui.detailOpen = false;
      if (polDetailEl) polDetailEl.innerHTML = '';
      return;
    }
    const h = [];
    h.push('<div class="lw-detail-head">' +
      '<button class="act ghost" id="lwPolBack" type="button">← Все державы</button>' +
      '<button class="act ghost" id="lwPolClear" type="button">Снять выбор</button></div>');
    h.push('<div class="lw-detail-title"><span class="dot" style="background:' + esc(p.color) + '"></span>' +
      '<h2>' + esc(p.name) + '</h2></div>');
    h.push('<div class="sub" style="margin:4px 0 6px">' + esc(p.species) + ' · ' + esc(p.governmentLabel) +
      ' · эпоха ' + p.era + ' · технологий ' + p.techs + '</div>');
    h.push('<div class="lw-tags" style="margin:0 0 8px">' +
      (p.atWar ? '<span class="tag war">в войне</span>' : '<span class="tag">мир</span>') +
      '<span class="tag own">правитель: ' + esc(p.ruler) + (p.dynasty ? ' (' + esc(p.dynasty) + ')' : '') + '</span></div>');

    h.push('<h3>Показатели</h3>');
    h.push(kv('Провинций', p.provinces));
    h.push(kv('Население', fmt(p.pop)));
    h.push(kv('Казна', fmt(p.treasury)));
    h.push(kv('Армия', fmt(p.military)));
    h.push(kv('Налог', p.taxRate + '%'));
    h.push(kvBar('Стабильность', p.stability, pct(p.stability)));
    h.push(kvBar('Легитимность', p.legitimacy, pct(p.legitimacy)));

    h.push('<h3>Ресурсы</h3>');
    const st = p.stock || {}, sh = p.shortage || {}, fl = p.flow || {};
    let anyFlow = false;
    h.push('<table class="lw-res-table"><thead><tr><th>ресурс</th><th>склад</th><th>поток</th><th>дефицит</th></tr></thead><tbody>');
    for (const r of RES_META) {
      const stockV = Number(st[r.key]) || 0;
      const flowV = Number(fl[r.key]) || 0;
      const shortV = Number(sh[r.key]) || 0;
      if (flowV !== 0 || shortV !== 0) anyFlow = true;
      h.push('<tr><td>' + r.icon + ' ' + esc(r.name) + '</td>' +
        '<td>' + fmt(stockV) + '</td>' +
        '<td class="' + (flowV < 0 ? 'neg' : '') + '">' + (flowV > 0 ? '+' : '') + fmt(flowV) + '</td>' +
        '<td class="' + (shortV >= 5 ? 'warn' : '') + '">' + (shortV > 0 ? shortV + '%' : '—') + '</td></tr>');
    }
    h.push('</tbody></table>');
    if (!anyFlow) h.push('<div class="lw-note" style="margin-top:4px">Поток и дефицит считаются в живом прогоне; у мира предыстории их ещё нет.</div>');

    const provs = V.provinces.filter((x) => x.pid === p.id)
      .sort((a, b) => ((b.capital ? 1 : 0) - (a.capital ? 1 : 0)) || ((b.pop || 0) - (a.pop || 0)));
    h.push('<h3>Провинции (' + p.provinces + ')</h3>');
    for (const prov of provs) {
      h.push('<div class="lw-prov" data-prov-hex="' + prov.hex + '" data-prov-name="' + esc(prov.name) + '" title="Показать на карте">' +
        '<span class="lw-prov-name">' + esc(prov.name) + (prov.capital ? ' <span class="tag own">столица</span>' : '') + '</span>' +
        '<span class="lw-prov-pop">' + fmt(prov.pop) + '</span>' +
        '<span class="lw-prov-act">на карте ↗</span></div>');
    }

    const myWars = V.wars.filter((w) => w.a === p.name || w.b === p.name);
    if (myWars.length) {
      h.push('<h3>Войны</h3>');
      for (const w of myWars) h.push(warHtml(w));
    }
    if (polDetailEl) polDetailEl.innerHTML = h.join('');
  }

  function syncPolView() {
    const open = !!(ui.detailOpen && selectedId != null && polityById.has(selectedId));
    if (polListWrap) polListWrap.classList.toggle('lw-hidden', open);
    if (polDetailEl) polDetailEl.classList.toggle('lw-hidden', !open);
    if (open) renderPolDetail();
    else renderPolList();
  }

  function showTab(name) {
    ui.tab = name;
    for (const t of tabs) t.classList.toggle('on', t.dataset.tab === name);
    if (paneOverview) paneOverview.classList.toggle('lw-hidden', name !== 'overview');
    if (panePolities) panePolities.classList.toggle('lw-hidden', name !== 'polities');
    if (paneChronicle) paneChronicle.classList.toggle('lw-hidden', name !== 'chronicle');
    if (name === 'polities') syncPolView();
  }

  function renderChronicle() {
    const q = ui.chronSearch.trim().toLowerCase();
    const minSig = Number(ui.chronSig) || 0;
    const type = ui.chronType;
    const all = [];
    for (const e of V.archived || []) all.push(Object.assign({ arch: true }, e));
    for (const e of V.chronicle || []) all.push(e);
    const list = all.filter((e) => {
      if (minSig && (e.sig || 0) < minSig) return false;
      if (type && e.type !== type) return false;
      if (q && (String(e.text || '') + ' ' + evLabel(e.type)).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    if (chronSummaryEl) {
      chronSummaryEl.textContent = list.length === all.length
        ? 'Событий: ' + all.length
        : 'Показано: ' + list.length + ' из ' + all.length;
    }
    if (!chronListEl) return;
    if (!list.length) {
      chronListEl.innerHTML = '<div class="lw-note">Ничего не найдено.</div>';
      return;
    }
    chronListEl.innerHTML = list.map((e) => '<div class="lw-ev' + (e.arch ? ' arch' : '') + '">' +
      '<div class="d"><span>' + (e.arch ? 'архив · ' : '') + 'год ' + e.year + ' · день ' + e.day + '</span>' +
      '<span class="lw-ev-type">' + esc(evLabel(e.type)) + '</span>' +
      '<span class="lw-sig s' + (e.sig || 2) + '">важность ' + (e.sig || 2) + '</span></div>' +
      esc(e.text) + '</div>').join('');
  }

  function initChronTypes() {
    if (!chronTypeEl) return;
    const counts = new Map();
    for (const e of V.archived || []) counts.set(e.type, (counts.get(e.type) || 0) + 1);
    for (const e of V.chronicle || []) counts.set(e.type, (counts.get(e.type) || 0) + 1);
    const opts = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    chronTypeEl.innerHTML = '<option value="">все типы событий</option>' +
      opts.map(([t, n]) => '<option value="' + esc(t) + '">' + esc(evLabel(t)) + ' (' + n + ')</option>').join('');
  }

  function selectAndOpen(id) {
    if (!polityById.has(id)) return;
    selectedId = id;
    ui.detailOpen = true;
    draw();
    showTab('polities');
  }

  function clearSelection() {
    selectedId = null;
    ui.detailOpen = false;
    draw();
    if (ui.tab === 'polities') syncPolView();
    else renderPolList();
  }

  /** API-обёртка для тестов/отладки: повторный выбор снимает выделение. */
  function selectPolity(id) {
    if (selectedId === id) clearSelection();
    else selectAndOpen(id);
  }

  sideEl.addEventListener('click', (ev) => {
    const t = ev.target;
    if (!t || !t.closest) return;
    const tab = t.closest('.lw-tab');
    if (tab) { showTab(tab.dataset.tab); return; }
    if (t.closest('#lwPolBack')) {
      ui.detailOpen = false;
      syncPolView();
      return;
    }
    if (t.closest('#lwPolClear')) {
      clearSelection();
      return;
    }
    const prov = t.closest('[data-prov-hex]');
    if (prov) {
      focusHex(Number(prov.dataset.provHex), prov.dataset.provName || '');
      return;
    }
    const card = t.closest('.lw-card, .lw-mini');
    if (card) selectAndOpen(Number(card.dataset.id));
  });

  if (polSearchEl) {
    polSearchEl.addEventListener('input', () => {
      ui.polSearch = polSearchEl.value;
      renderPolList();
    });
  }
  if (polSortEl) {
    polSortEl.addEventListener('change', () => {
      ui.polSort = polSortEl.value;
      renderPolList();
    });
  }
  if (chronSearchEl) {
    chronSearchEl.addEventListener('input', () => {
      ui.chronSearch = chronSearchEl.value;
      renderChronicle();
    });
  }
  if (chronSigEl) {
    chronSigEl.addEventListener('change', () => {
      ui.chronSig = Number(chronSigEl.value) || 0;
      renderChronicle();
    });
  }
  if (chronTypeEl) {
    chronTypeEl.addEventListener('change', () => {
      ui.chronType = chronTypeEl.value;
      renderChronicle();
    });
  }

  // --- Шапка и заголовок карты ---
  const m = V.meta, c = V.counts || {};
  const dateEl = $('lwDate');
  if (dateEl) dateEl.textContent = 'Год ' + m.year + ' · день ' + m.day + ' · ' + m.season;
  const worldNameEl = $('lwWorldName');
  if (worldNameEl) worldNameEl.textContent = m.name || 'Живой мир';
  const worldSubEl = $('lwWorldSub');
  if (worldSubEl) {
    worldSubEl.textContent = 'сид ' + m.seed + ' · ' +
      (m.sandbox ? 'мини-песочница' : 'пресет ' + (m.preset || '—')) + ' · регион ' + region.cols + '×' + region.rows;
  }
  if (metaEl) {
    const chips = [
      'держав ' + (c.polities || 0),
      'видов ' + (c.species || 0),
      'войн ' + (c.wars || 0),
      'фронтир ' + (c.frontierFree || 0),
      'руин ' + (c.ruins || 0)
    ];
    if (c.relics) chips.push('реликвий ' + c.relics);
    metaEl.innerHTML = chips.map((x) => '<span class="chip">' + esc(x) + '</span>').join('');
  }
  const tabPolCount = $('lwTabPolCount');
  if (tabPolCount) tabPolCount.textContent = V.polities.length;
  const tabEvCount = $('lwTabEvCount');
  if (tabEvCount) tabEvCount.textContent = (V.chronicle || []).length + (V.archived || []).length;

  renderOverview();
  initChronTypes();
  renderPolList();
  renderChronicle();
  draw();

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resetView, 80);
  });

  window.__living = {
    view: V,
    selectPolity,
    clearSelection,
    focusHex,
    zoomAt,
    resetView,
    showTab,
    get selectedId() { return selectedId; },
    get camera() { return { zoom: cam.zoom, fx: cam.fx, fy: cam.fy }; },
    get hoverHex() { return hoverHex; },
    get focusProv() { return focusProv; },
    get tab() { return ui.tab; },
    /** Провинции гекса (в гексе их может быть несколько — по планетам и системам). */
    hexProvinces(hex) {
      return (provByHex.get(Number(hex)) || []).map((p) => ({ id: p.pid, name: p.name, star: p.star || '', capital: !!p.capital }));
    },
    redraw: draw
  };
})();
