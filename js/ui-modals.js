/* ==========================================================================
   Модальные окна интерфейса (вынесено из ui.js): ресурсы, наука, советник,
   статистика, меню, числа мира, раса, «как играть».
   window.UI_MODALS.create(deps) -> { openModal, closeModal, show... }.
   ========================================================================== */
(function () {
  'use strict';

  function create(deps) {
    const $ = deps.$;
    const GM = deps.GM;
    const D = deps.D;
    const fmt = deps.fmt;
    const dpr = deps.dpr;
    const getState = deps.getState;
    const getGalaxy = deps.getGalaxy;
    const onAdviceSeen = deps.onAdviceSeen;
    // ---------- Модальные окна ----------
    function openModal(html) {
      $('modalBody').innerHTML = html;
      $('modal').classList.remove('hidden');
    }
    function closeModal() { $('modal').classList.add('hidden'); }
  
    function showResources() {
      const net = GM.netRates(getState());
      const res = getState().player.res;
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
      let html = '<h2>Наука</h2><div class="sub">очки исследований: <b>' + fmt(getState().player.research) + '</b></div>';
      for (const t of D.TECHS) {
        const have = !!getState().player.techs[t.key];
        const can = !have && getState().player.research >= t.cost;
        const pct = have ? 100 : Math.min(100, Math.round((getState().player.research / t.cost) * 100));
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
      if (!getState().advice.length) html += '<p class="muted small">Пока всё ровно. События появятся после первых суток.</p>';
      const list = getState().advice.slice().reverse().slice(0, 40);
      for (const a of list) {
        html += '<div class="advice ' + (a.type || '') + '">' +
          '<div class="day">день ' + a.day + '</div>' +
          '<div class="txt">' + a.text + '</div>' +
          '<div class="imp">' + a.impact + '</div></div>';
      }
      const log = getState().log.slice().reverse().slice(0, 25);
      if (log.length) {
        html += '<h3>Журнал</h3>';
        for (const l of log) html += '<div class="small muted" style="padding:2px 0">День ' + l.day + ' · ' + l.text + '</div>';
      }
      openModal(html);
      onAdviceSeen(getState().advice.length);
    }
  
    function showStats() {
      const st = GM.playerStats(getState());
      const race = GM.raceOf(getState());
      let html = '<h2>Статистика</h2>' +
        '<div class="sub">день ' + getState().day + ' · очки ' + st.score + '</div>' +
        '<div class="kv"><span class="muted">Раса</span><b>' + race.env.name + ', ' + race.size.name.toLowerCase() + '</b></div>' +
        '<div class="kv"><span class="muted">Колоний</span><b>' + st.cols + '</b></div>' +
        '<div class="kv"><span class="muted">Население</span><b>' + fmt(st.pop) + '</b></div>' +
        '<div class="kv"><span class="muted">Построек</span><b>' + st.builds + '</b></div>' +
        '<div class="kv"><span class="muted">Остаток массы в недрах</span><b>' + fmt(st.mass) + ' т</b></div>' +
        '<div class="kv"><span class="muted">Репутация</span><b>' + Math.round(getState().player.rep) + '</b></div>' +
        '<div class="kv"><span class="muted">Колоний основано</span><b>' + getState().stats.colonized + '</b></div>' +
        '<div class="kv"><span class="muted">Захвачено силой</span><b>' + getState().stats.captured + '</b></div>' +
        '<div class="kv"><span class="muted">Потеряно репутации</span><b class="' + (getState().stats.repLost ? 'neg' : '') + '">' + getState().stats.repLost + '</b></div>';
  
      const hist = getState().scoreHistory;
      if (hist.length > 1) {
        html += '<h3>Очки по дням</h3><canvas id="spark" class="spark"></canvas>';
      }
  
      const top = getState().bots.map(b => ({ b, s: GM.scoreOf(getState(), b.id) })).sort((a, b) => b.s - a.s).slice(0, 10);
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
      let html = '<h2>Меню</h2><div class="sub">сид ' + getState().seed + ' · день ' + getState().day + '</div>' +
        '<div class="choices">' +
        '<button class="choice" data-act="numbers"><b>Числа мира</b><span>сколько гексов, звёзд и планет в этом мире</span></button>' +
        '<button class="choice" data-act="save"><b>Сохранить</b><span>записать прогресс в браузер</span></button>' +
        '<button class="choice" data-act="toMenu"><b>В главное меню</b><span>мир останется в сохранении</span></button>' +
        '<button class="choice" data-act="newGame"><b>Новая игра</b><span>начать другой мир</span></button>' +
        '</div>';
      openModal(html);
    }
  
    function showNumbers() {
      const g = getGalaxy();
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
        '<tr><td>Колоний всего</td><td class="num">' + getState().colonies.size + '</td></tr>' +
        '<tr><td>Фракций</td><td class="num">' + (getState().bots.length + 1) + '</td></tr>' +
        '</tbody></table>';
      openModal(html);
    }
  
    function showRace() {
      if (!getState()) return;
      const r = GM.raceOf(getState());
      const techs = Object.keys(getState().player.techs).filter(k => getState().player.techs[k]).length;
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
    return {
      openModal, closeModal, showResources, showScience, showAdvisor, showStats,
      showMenu, showNumbers, showRace, showHow
    };
  }

  window.UI_MODALS = { create };
})();
