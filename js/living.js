/* ==========================================================================
   Браузерная read-only страница «Живой мир»: карта провинций серверного мира,
   державы, войны, договоры и Хроника. Данные — window.LIVING_WORLD из
   js/living-data.js (генерируется `node server/cli.js view --file=...`).
   ========================================================================== */
(function () {
  'use strict';

  const V = window.LIVING_WORLD;
  const metaEl = document.getElementById('lwMeta');
  const sideEl = document.getElementById('lwSide');
  const canvas = document.getElementById('lwMap');
  const infoEl = document.getElementById('lwInfo');
  if (!V) {
    metaEl.textContent = 'Нет данных: выполните node server/cli.js view --file=<снапшот>';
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
  const provByHex = new Map();
  for (const p of V.provinces) provByHex.set(p.hex, p);
  const ruinByHex = new Map();
  for (const r of V.ruins) ruinByHex.set(r.hex, r);
  const frontierByHex = new Map();
  for (const f of V.frontier) frontierByHex.set(f.hex, f);
  const polityById = new Map();
  for (const p of V.polities) polityById.set(p.id, p);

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
      const prov = provByHex.get(cell.hex);
      if (prov && prov.capital) capitals.push({ cell, pid: prov.pid });
    }
  }

  let selectedId = null;
  let hoverHex = -1;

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

  const HINT = 'Наведите/кликните на гекс — появится информация. Колесо — масштаб, клик — выбрать державу; при приближении карту можно тащить мышью.';

  function cellColor(cell) {
    const prov = provByHex.get(cell.hex);
    if (prov) {
      const pol = polityById.get(prov.pid);
      if (!pol) return '#2a3550';
      if (selectedId && selectedId !== pol.id) return 'rgba(120,135,160,0.22)';
      return pol.color || '#56d8ff';
    }
    if (ruinByHex.has(cell.hex)) return '#5a4a3a';
    if (frontierByHex.has(cell.hex)) return '#16324a';
    return '#0a1020';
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
    const pad = 12;
    const bw = Math.max(0.001, bounds.maxX - bounds.minX);
    const bh = Math.max(0.001, bounds.maxY - bounds.minY);
    const bs = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh);
    const bx = (W - bw * bs) / 2 - bounds.minX * bs;
    const by = (H - bh * bs) / 2 - bounds.minY * bs;
    draw.base = {
      W: W, H: H, bs: bs,
      lx: bx + bounds.minX * bs, rx: bx + bounds.maxX * bs,
      ty: by + bounds.minY * bs, ry: by + bounds.maxY * bs
    };
    if (cam.fx == null || cam.fy == null) { cam.fx = W / 2; cam.fy = H / 2; }
    clampFocus();
    const scale = bs * cam.zoom;
    const offX = (bx - cam.fx) * cam.zoom + W / 2;
    const offY = (by - cam.fy) * cam.zoom + H / 2;

    for (const cell of cells) {
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const x = offX + cell.pts[i][0] * scale;
        const y = offY + cell.pts[i][1] * scale;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath();
      const prov = provByHex.get(cell.hex);
      g.fillStyle = cellColor(cell);
      g.fill();
      if (cell.hex === hoverHex) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1.5;
        g.stroke();
      } else if (prov && selectedId === prov.pid) {
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = 1;
        g.stroke();
      } else if (prov || ruinByHex.has(cell.hex)) {
        g.strokeStyle = 'rgba(4,5,10,0.55)';
        g.lineWidth = 0.8;
        g.stroke();
      }
    }
    for (const cap of capitals) {
      const sx = offX + cap.cell.x * scale;
      const sy = offY + cap.cell.y * scale;
      if (sx < -8 || sy < -8 || sx > W + 8 || sy > H + 8) continue;
      g.beginPath();
      g.arc(sx, sy, Math.max(1.6, Math.min(4.5, scale * 0.24)), 0, Math.PI * 2);
      g.fillStyle = selectedId && selectedId !== cap.pid ? 'rgba(225,235,250,0.35)' : '#ffffff';
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(4,5,10,0.85)';
      g.stroke();
    }
    draw.offX = offX;
    draw.offY = offY;
    draw.scale = scale;
    draw.cellPx = scale;
    draw.W = W;
    draw.H = H;
  }

  function describeHex(hex) {
    const col = hex % gridCols, row = Math.floor(hex / gridCols);
    const prov = provByHex.get(hex);
    if (prov) {
      const pol = polityById.get(prov.pid);
      const b = prov.buildings || {};
      return 'Гекс ' + col + ':' + row + ' · ' + esc(prov.name) + ' (' + esc(pol ? pol.name : '?') + ', ' +
        (prov.capital ? 'столица' : 'колония') + ') · население ' + fmt(prov.pop) +
        ' · недра ' + (prov.rich == null ? 1 : prov.rich) + ' · фермы ' + (b.farm || 0) + ' · шахты ' + (b.mine || 0) +
        ' · энергия ' + (b.plant || 0) + ' · мастерские ' + (b.works || 0);
    }
    const ruin = ruinByHex.get(hex);
    if (ruin) return 'Гекс ' + col + ':' + row + ' · руины «' + esc(ruin.name) + '»' + (ruin.polity ? ', бывшая держава: ' + esc(ruin.polity) : '');
    const fr = frontierByHex.get(hex);
    if (fr) return 'Гекс ' + col + ':' + row + ' · свободный мир ' + esc(fr.name) + ' · пригодность ' + (fr.hab || 0) + '%';
    return 'Гекс ' + col + ':' + row + ' · пусто';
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
    const prov = provByHex.get(hex);
    if (prov) setSelected(prov.pid);
  });
  canvas.addEventListener('wheel', (ev) => {
    if (!draw.base) return;
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, ev.deltaY < 0 ? 1.25 : 0.8);
  }, { passive: false });

  const zoomInEl = document.getElementById('lwZoomIn');
  const zoomOutEl = document.getElementById('lwZoomOut');
  const zoomResetEl = document.getElementById('lwZoomReset');
  if (zoomInEl) zoomInEl.addEventListener('click', () => { if (draw.base) zoomAt(draw.base.W / 2, draw.base.H / 2, 1.4); });
  if (zoomOutEl) zoomOutEl.addEventListener('click', () => { if (draw.base) zoomAt(draw.base.W / 2, draw.base.H / 2, 1 / 1.4); });
  if (zoomResetEl) zoomResetEl.addEventListener('click', resetView);

  function renderSide() {
    const c = V.counts, st = V.stats || {};
    const h = [];
    h.push('<h2>Сводка</h2><div class="lw-stats">');
    h.push(stat(V.meta.day, 'день (год ' + V.meta.year + ')'));
    h.push(stat(c.polities, 'держав · видов ' + c.species));
    h.push(stat(c.wars, 'активных войн'));
    h.push(stat(c.frontierFree, 'свободных миров фронтира'));
    h.push(stat(c.ruins, 'руин · реликвий ' + c.relics));
    h.push(stat(fmt(st.warsDeclared || 0), 'войн объявлено · битв ' + (st.battles || 0)));
    h.push(stat(fmt(st.coloniesFounded || 0), 'колоний основано'));
    h.push(stat((st.collapses || 0) + ' / ' + (st.splinters || 0), 'распадов / отделений'));
    h.push(stat((st.coups || 0) + ' / ' + (st.unrests || 0), 'переворотов / смут'));
    h.push(stat(fmt(st.techsLearned || 0), 'технологий открыто'));
    h.push('</div>');

    if (V.waves && V.waves.length) {
      h.push('<h2>Волны истории</h2>');
      for (const w of V.waves) {
        h.push('<div class="lw-note">Год ' + w.year + ' · ' + esc(w.type) + ' (' + w.duration + ' лет): колоний потеряно ' +
          w.lostColonies + ', осколков ' + w.splinters + ', распадов ' + w.collapses + '</div>');
      }
    }

    h.push('<h2>Державы (' + V.polities.length + ')</h2>');
    for (const p of V.polities) {
      h.push('<div class="lw-card' + (selectedId === p.id ? ' sel' : '') + '" data-id="' + p.id + '">' +
        '<div class="t"><span class="dot" style="background:' + esc(p.color) + '"></span>' + esc(p.name) +
        (p.atWar ? '<span class="lw-tag war">война</span>' : '') + '</div>' +
        '<div class="m">' + esc(p.species) + ' · ' + esc(p.governmentLabel) + ' · эпоха ' + p.era +
        ' · правитель: ' + esc(p.ruler) + (p.dynasty ? ' (' + esc(p.dynasty) + ')' : '') + '</div>' +
        '<div class="k">провинций ' + p.provinces + ' · население ' + fmt(p.pop) + ' · казна ' + fmt(p.treasury) +
        ' · армия ' + fmt(p.military) + '</div>' +
        '<div class="m">склад: еда ' + fmt(p.stock && p.stock.food) + ' · материалы ' + fmt(p.stock && p.stock.materials) +
        ' · энергия ' + fmt(p.stock && p.stock.energy) + ' · товары ' + fmt(p.stock && p.stock.goods) + '</div>' +
        (deficitOf(p) ? '<div class="m lw-def">дефицит: ' + deficitOf(p) + '</div>' : '') +
        '<div class="m">стабильность ' + pct(p.stability) + ' · легитимность ' + pct(p.legitimacy) +
        ' · налог ' + p.taxRate + '% · технологий ' + p.techs + '</div>' +
        '</div>');
    }

    h.push('<h2>Войны и договоры</h2>');
    if (!V.wars.length) h.push('<div class="lw-note">Активных войн нет.</div>');
    for (const w of V.wars) {
      h.push('<div class="lw-war">⚔ ' + esc(w.a) + ' — ' + esc(w.b) + ' · счёт ' + w.score +
        ' · битв ' + w.battles + (w.reason ? ' · причина: ' + esc(w.reason) : '') + '</div>');
    }
    h.push('<div class="lw-note">Договоры: торговля ' + V.treaties.trade + ' · союзы ' + V.treaties.alliance +
      ' · дань ' + V.treaties.tribute + ' · мир ' + V.treaties.peace + '</div>');

    h.push('<h2>Хроника</h2>');
    if (V.archived && V.archived.length) {
      for (const e of V.archived) {
        h.push('<div class="lw-ev arch"><span class="d">архив · год ' + e.year + ' · ' + esc(e.type) + '</span><br>' + esc(e.text) + '</div>');
      }
    }
    for (const e of V.chronicle) {
      h.push('<div class="lw-ev"><span class="d">год ' + e.year + ' · день ' + e.day + ' · ' + esc(e.type) +
        ' (важность ' + e.sig + ')</span><br>' + esc(e.text) + '</div>');
    }
    sideEl.innerHTML = h.join('');
  }

  function stat(value, label) {
    return '<div class="lw-stat"><b>' + value + '</b><span>' + esc(label) + '</span></div>';
  }

  const RES_NAMES = [['food', 'еда'], ['materials', 'материалы'], ['energy', 'энергия'], ['goods', 'товары']];
  function deficitOf(p) {
    const sh = p.shortage || {};
    const out = [];
    for (const r of RES_NAMES) if ((sh[r[0]] || 0) >= 5) out.push(r[1] + ' ' + sh[r[0]] + '%');
    return out.join(' · ');
  }

  function setSelected(id) {
    if (selectedId === id) return;
    selectedId = id;
    renderSide();
    draw();
  }

  function selectPolity(id) {
    selectedId = selectedId === id ? null : id;
    renderSide();
    draw();
  }
  sideEl.addEventListener('click', (ev) => {
    const card = ev.target && ev.target.closest ? ev.target.closest('.lw-card') : null;
    if (card) selectPolity(Number(card.dataset.id));
  });

  metaEl.innerHTML = esc(V.meta.name) + ' · сид ' + esc(V.meta.seed) + ' · год ' + V.meta.year +
    ', день ' + V.meta.day + ' (' + esc(V.meta.season) + ')' +
    (V.meta.sandbox ? ' · мини-песочница' : (V.meta.preset ? ' · пресет ' + esc(V.meta.preset) : '')) +
    ' · <span class="lw-note">только просмотр</span>';

  renderSide();
  draw();
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resetView, 80);
  });

  window.__living = {
    view: V,
    selectPolity,
    zoomAt,
    resetView,
    get selectedId() { return selectedId; },
    get camera() { return { zoom: cam.zoom, fx: cam.fx, fy: cam.fy }; },
    get hoverHex() { return hoverHex; },
    redraw: draw
  };
})();
