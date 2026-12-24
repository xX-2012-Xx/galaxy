/* ==========================================================================
   Панели интерфейса (вынесено из ui.js): панель гекса (звёзды и планеты) и
   панель колонии (население, стройка, корабли, производство).
   window.UI_PANELS.create(deps) -> { openHex, closePanel, openColony, renderPanel }.
   ========================================================================== */
(function () {
  'use strict';

  function create(deps) {
    const D = deps.D;
    const GEN = deps.GEN;
    const GM = deps.GM;
    const S = deps.S;
    const CFG = deps.CFG;
    const fmt = deps.fmt;
    const side = deps.side;
    const sideBody = deps.sideBody;
    const view = deps.view;
    const panel = deps.panel;
    const plural = deps.plural;
    const getState = deps.getState;
    const getGalaxy = deps.getGalaxy;
    const clampCamera = deps.clampCamera;
    const requestRender = deps.requestRender;
    // ---------- Панель: гекс ----------
    function openHex(hexIdx) {
      panel.mode = 'hex';
      panel.hex = hexIdx;
      panel.planet = -1;
      // если гекс вне экрана — подводим камеру
      const c = GEN.hexCenter(hexIdx % getGalaxy().cols, (hexIdx / getGalaxy().cols) | 0, S);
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
      panel.mode = null;
      panel.hex = -1;
      panel.planet = -1;
      side.classList.remove('open');
      requestRender();
    }
  
    function ownerTag(pid) {
      const owner = getState().owners.get(pid);
      if (owner === undefined) return '<span class="powner">свободна</span>';
      return '<span class="powner" style="border-color:' + GM.factionColor(getState(), owner) + '55;color:' + GM.factionColor(getState(), owner) + '">' +
        GM.factionName(getState(), owner) + '</span>';
    }
  
    function planetRow(pl) {
      const owner = getState().owners.get(pl.id);
      const isMine = owner === 0;
      const isFree = owner === undefined;
      let act = '';
      if (isMine) {
        act = '<button class="act primary" data-act="colony" data-pid="' + pl.id + '">Колония</button>';
      } else if (isFree) {
        const chk = GM.canColonize(getState(), pl);
        act = '<button class="act' + (chk.ok ? ' primary' : '') + '" data-act="colonize" data-pid="' + pl.id + '"' +
          (chk.ok ? '' : ' disabled title="' + chk.why + '"') + '>Заселить</button>';
      } else {
        act = '<button class="act" data-act="request" data-pid="' + pl.id + '">Запросить</button>' +
          '<button class="act danger" data-act="force" data-pid="' + pl.id + '">Захват</button>';
      }
      return '<div class="planet">' +
        '<span class="dot" style="background:' + (owner === undefined ? '#3a465c' : GM.factionColor(getState(), owner)) + '"></span>' +
        '<span class="pname" title="' + pl.name + '">' + pl.name + (pl.isDwarf ? ' <span class="muted small">карлик</span>' : '') + '</span>' +
        '<span class="powner">' + (owner === undefined ? 'свободна' : GM.factionName(getState(), owner)) + '</span>' +
        '<span class="ptype">' + pl.typeName + '</span>' +
        '<span class="pacts">' + act + '</span>' +
        '</div>';
    }
  
    function renderHexPanel() {
      const i = panel.hex;
      const kind = getGalaxy().kind[i];
      const col = i % getGalaxy().cols, row = (i / getGalaxy().cols) | 0;
      let html = '<h2>Гекс ' + col + ':' + row + '</h2>';
  
      if (kind === D.KIND.BLACKHOLE) {
        const ring = getGalaxy().bhRing[i];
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
  
      const stars = getGalaxy().hexStarsList(i);
      let planets = 0, free = 0;
      for (const si of stars) {
        const st = getGalaxy().getStar(si);
        planets += st.planets.length + st.dwarfs.length;
        for (const p of st.planets) if (!getState().owners.has(p.id)) free++;
      }
      html += '<div class="sub">Звёздный гекс · ' + stars.length + ' ' + plural(stars.length, 'звезда', 'звезды', 'звёзд') +
        ' · планет ' + planets + ' · свободных ' + free + '</div>';
  
      for (const si of stars) {
        const st = getGalaxy().getStar(si);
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
  
    function starName(si) { return getGalaxy().getStar(si).name; }
  
  
    // ---------- Панель: колония ----------
    function openColony(pid) {
      panel.mode = 'colony';
      panel.planet = pid;
      renderPanel();
      side.classList.add('open');
      requestRender();
    }
  
    function renderColonyPanel() {
      const pid = panel.planet;
      const col = getState().colonies.get(pid);
      const planet = getGalaxy().planetById(pid);
      if (!col || !planet) { closePanel(); return; }
  
      const housing = GM.housingOf(col);
      const jobs = GM.totalJobs(col);
      const info = GM.incomeRates(getState(), col);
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
        const check = GM.canBuild(getState(), col, key);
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
        const docked = (getState().ships || []).filter(s => s.owner === 0 && s.planetId === pid);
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
            '<div class="small muted" style="margin-bottom:6px">Исследования: <b>' + fmt(getState().player.research || 0) + '</b> очк. ' +
            'Изученные модули можно ставить в шаблоны.</div>';
          for (const mk of SHP.MODULE_ORDER) {
            const mod = SHP.MODULES[mk];
            const known = SHP.isModuleResearched(getState(), mk);
            const can = !known && (getState().player.research || 0) + 1e-9 >= mod.research;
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
          for (const info of SHP.templatesOf(getState())) {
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
              const chk = SHP.canBuild(getState(), col, def.key);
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
              const chk = SHP.canAssemble(getState(), def.key);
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
      if (panel.mode === 'hex') renderHexPanel();
      else if (panel.mode === 'colony') renderColonyPanel();
    }
    return { openHex, closePanel, openColony, renderPanel };
  }

  window.UI_PANELS = { create };
})();
