/* ==========================================================================
   Браузерный дымовой тест (без внешних зависимостей): запускает Chrome/Edge
   в headless-режиме по CDP (WebSocket), открывает игру с отладочными URL-
   параметрами (?seed=…&autostart=1&modal=…), ловит ошибки консоли/исключения
   и проверяет, что мир стартует, канвас рисуется, панели и модалки
   открываются.

   Запуск: node test/browser-smoke.js [--require] [--headed] [--browser=путь]
   Если браузер не найден — тест пропускается (код 0), кроме --require.
   ========================================================================== */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');

function parse(argv) {
  const args = {};
  for (const a of argv) {
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq >= 0) args[a.slice(2, eq)] = a.slice(eq + 1);
    else args[a.slice(2)] = true;
  }
  return args;
}

function findBrowser(args) {
  const cands = [];
  if (args.browser) cands.push(String(args.browser));
  if (process.env.BROWSER_PATH) cands.push(process.env.BROWSER_PATH);
  if (process.platform === 'win32') {
    cands.push(
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
    );
  } else if (process.platform === 'darwin') {
    cands.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    );
  } else {
    cands.push(
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'
    );
  }
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  return null;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForFile(file, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (fs.existsSync(file)) {
      const text = fs.readFileSync(file, 'utf8').trim();
      if (text) return text;
    }
    await sleep(100);
  }
  throw new Error('Браузер не открыл порт отладки (' + file + ')');
}

function launchBrowser(exe, headed, profileDir) {
  const args = [
    '--remote-debugging-port=0',
    '--user-data-dir=' + profileDir,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--mute-audio',
    '--window-size=1280,800',
    'about:blank'
  ];
  if (!headed) args.unshift('--headless=new', '--disable-gpu', '--hide-scrollbars');
  if (process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0) args.unshift('--no-sandbox');
  return spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'] });
}

/** Минимальный CDP-клиент поверх глобального WebSocket (Node 22+). */
function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 1;
    const api = {
      send(method, params) {
        return new Promise((res, rej) => {
          const id = nextId++;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params: params || {} }));
        });
      },
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(fn);
      },
      waitEvent(event, timeoutMs) {
        return new Promise((res, rej) => {
          let done = false;
          const timer = setTimeout(() => { if (!done) { done = true; rej(new Error('Таймаут события ' + event)); } }, timeoutMs);
          api.on(event, (p) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            res(p);
          });
        });
      },
      close() { try { ws.close(); } catch (err) { /* уже закрыт */ } }
    };
    ws.addEventListener('open', () => resolve(api));
    ws.addEventListener('error', (e) => reject(new Error('WebSocket CDP: ' + (e && e.message ? e.message : 'ошибка'))));
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch (err) { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.res(msg.result || {});
        return;
      }
      if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) fn(msg.params || {});
      }
    });
  });
}

async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error('JS-ошибка в сценарии: ' + (d.exception && d.exception.description ? d.exception.description : d.text));
  }
  return r.result ? r.result.value : undefined;
}

async function main() {
  const args = parse(process.argv.slice(2));
  const exe = findBrowser(args);
  if (!exe) {
    console.log('Браузерный smoke-тест: браузер не найден — пропуск (укажите --browser=путь или BROWSER_PATH).');
    if (args.require) process.exitCode = 1;
    return;
  }
  if (typeof WebSocket !== 'function') {
    console.log('Браузерный smoke-тест: в этой версии Node нет WebSocket — пропуск.');
    if (args.require) process.exitCode = 1;
    return;
  }

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-browser-'));
  const proc = launchBrowser(exe, !!args.headed, profileDir);
  let stderr = '';
  if (proc.stderr) proc.stderr.on('data', (d) => { stderr += String(d); });

  let cdp = null;
  const problems = [];
  try {
    const portText = await waitForFile(path.join(profileDir, 'DevToolsActivePort'), 20000);
    const port = Number(portText.split(/\r?\n/)[0]);
    let targets = [];
    for (let i = 0; i < 50; i++) {
      try {
        const res = await fetch('http://127.0.0.1:' + port + '/json/list');
        targets = await res.json();
        if (targets.length) break;
      } catch (err) { /* браузер ещё поднимается */ }
      await sleep(150);
    }
    const page = targets.find((t) => t.type === 'page') || targets[0];
    if (!page || !page.webSocketDebuggerUrl) throw new Error('Не найдена страница для CDP');
    cdp = await connectCdp(page.webSocketDebuggerUrl);

    let currentScenario = 'init';
    cdp.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails || {};
      const text = d.exception && d.exception.description ? d.exception.description : (d.text || 'исключение');
      problems.push('[' + currentScenario + '] исключение: ' + String(text).split('\n')[0]);
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type !== 'error') return;
      const text = (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : (a.description || ''))).join(' ');
      problems.push('[' + currentScenario + '] console.error: ' + text.slice(0, 300));
    });
    cdp.on('Log.entryAdded', (p) => {
      const e = p.entry || {};
      if (e.level === 'error') problems.push('[' + currentScenario + '] log: ' + String(e.text || '').slice(0, 300));
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');

    const indexUrl = pathToFileURL(path.join(ROOT, 'index.html')).href;
    const livingUrl = pathToFileURL(path.join(ROOT, 'living.html')).href;
    const scenario = async (name, query, waitMs, checks, action) => {
      currentScenario = name;
      const load = cdp.waitEvent('Page.loadEventFired', 20000);
      await cdp.send('Page.navigate', { url: /^file:/.test(query) ? query : indexUrl + query });
      await load;
      await sleep(waitMs);
      if (action) {
        for (const [label, expr] of action) {
          const val = await evaluate(cdp, expr);
          if (!val) problems.push('[' + name + '] действие не сработало: ' + label);
        }
        await sleep(700);
      }
      for (const [label, expr] of checks) {
        const val = await evaluate(cdp, expr);
        if (!val) problems.push('[' + name + '] проверка не прошла: ' + label);
      }
      const ok = !problems.some((p) => p.startsWith('[' + name + ']'));
      console.log('  ' + (ok ? '✓' : '✗') + ' ' + name);
    };

    console.log('Браузерный smoke-тест: ' + path.basename(exe) + ' (headless' + (args.headed ? ' выкл.' : '') + ')');
    await scenario('старт мира (?autostart=1)',
      '?seed=smoke-1&autostart=1', 1500, [
        ['window.GAME и window.__game.state есть', '!!(window.GAME && window.GEN && window.__game && window.__game.state)'],
        ['мир стартовал, есть колонии', 'window.__game.state.colonies.size > 0 && window.__game.state.day >= 1'],
        ['канвас карты ненулевой и нарисован', '(() => { const c = document.getElementById("map"); if (!c || c.width < 10) return false; const g = c.getContext("2d"); const d = g.getImageData((c.width / 2) | 0, (c.height / 2) | 0, 1, 1).data; return (d[0] + d[1] + d[2] + d[3]) > 0; })()'],
        ['время двигается (GAME.advance)', '(() => { const s = window.__game.state; const t0 = s.t; window.GAME.advance(s, 12); return s.t > t0; })()']
      ]);
    await scenario('панель колонии (?colony=1&home=1)',
      '?seed=smoke-1&autostart=1&home=1&colony=1', 1300, [
        ['боковая панель открыта', 'document.getElementById("side").classList.contains("open")'],
        ['в панели есть содержимое', 'document.getElementById("sideBody").innerHTML.length > 100']
      ]);
    await scenario('вид гекса (?view=hex&home=1)',
      '?seed=smoke-1&autostart=1&home=1&view=hex', 1300, [
        ['панель вида активна (viewbar виден)', '!document.getElementById("viewbar").classList.contains("hidden")']
      ]);
    await scenario('модалка статистики (?day=2&modal=stats)',
      '?seed=smoke-1&autostart=1&day=2&modal=stats', 1400, [
        ['день продвинулся', 'window.__game.state.day >= 2'],
        ['модалка открыта', '(() => { const m = document.getElementById("modal"); return !!m && !m.classList.contains("hidden"); })()']
      ]);
    for (const m of ['resources', 'science', 'advice', 'menu', 'planet']) {
      await scenario('модалка «' + m + '» (?modal=' + m + ')',
        '?seed=smoke-1&autostart=1&day=2&modal=' + m, 1300, [
          ['модалка открыта и не пустая', '(() => { const m = document.getElementById("modal"); const b = document.getElementById("modalBody"); return !!m && !m.classList.contains("hidden") && !!b && b.innerHTML.length > 20; })()']
        ]);
    }
    for (const m of ['myplanetactions', 'planetactions']) {
      await scenario('действия планеты (?modal=' + m + ')',
        '?seed=smoke-1&autostart=1&day=2&home=1&modal=' + m, 1300, [
          ['модалка/панель действий открыта', '(() => { const m = document.getElementById("modal"); const s = document.getElementById("side"); return (!!m && !m.classList.contains("hidden")) || s.classList.contains("open"); })()']
        ]);
    }
    await scenario('действие: постройка в колонии (клик по кнопке)',
      '?seed=smoke-1&autostart=1&home=1&colony=1', 1400, [
        ['в очереди стройки появилась постройка', '(() => { const s = window.__game.state; const col = s.colonies.get(s.player.homePlanet); return !!col && col.queue.length > 0; })()'],
        ['в журнале есть «Начато строительство»', 'window.__game.state.log.some((l) => /Начато строительство/.test(l.text))']
      ], [
        ['ресурсы и клик по доступной кнопке стройки', `(() => {
          const s = window.__game.state;
          for (const k of Object.keys(s.player.res)) s.player.res[k] = 9999;
          window.__game.openColony(s.player.homePlanet);
          const b = document.querySelector('#sideBody button.act.primary[data-act="build"]');
          if (!b) return false;
          b.click();
          return true;
        })()`]
      ]);
    await scenario('действие: изучение технологии (клик по кнопке)',
      '?seed=smoke-1&autostart=1&day=2&modal=science', 1400, [
        ['технология изучена', '(() => { const s = window.__game.state; return Object.keys(s.player.techs).some((k) => s.player.techs[k]); })()']
      ], [
        ['очки исследований и клик по кнопке «Изучить»', `(() => {
          const s = window.__game.state;
          s.player.research = 999999;
          window.__game.showScience();
          const b = document.querySelector('#modalBody button[data-act="tech"]:not([disabled])');
          if (!b) return false;
          b.click();
          return true;
        })()`]
      ]);
    await scenario('сохранение игры (кнопка «Сохранить» в меню)',
      '?seed=smoke-1&autostart=1&day=2', 1400, [
        ['сейв есть в localStorage', '!!localStorage.getItem(window.DATA.CONFIG.SAVE_KEY)'],
        ['сейв содержит состояние игрока', '(() => { try { const sv = JSON.parse(localStorage.getItem(window.DATA.CONFIG.SAVE_KEY)); return !!sv && !!sv.player && sv.day >= 2; } catch (e) { return false; } })()']
      ], [
        ['изменить ресурс, открыть меню и нажать «Сохранить»', `(() => {
          const s = window.__game.state;
          s.player.res.wood = 4321;
          window.__game.showMenu();
          const b = document.querySelector('#modalBody [data-act="save"]');
          if (!b) return false;
          b.click();
          return true;
        })()`]
      ]);
    await scenario('загрузка сохранения из меню («Играть»)',
      '', 1000, [
        ['состояние загружено из сейва (маркер сохранён)', '(() => { const s = window.__game.state; return !!s && s.player.res.wood === 4321 && s.day >= 2; })()']
      ], [
        ['нажать «Играть» в меню', `(() => { const b = document.getElementById("menuPlay"); if (!b) return false; b.click(); return true; })()`]
      ]);
    await scenario('страница живого мира (living.html, read-only карта)',
      livingUrl, 1400, [
        ['данные и API загружены', '!!(window.LIVING_WORLD && window.__living && window.LIVING_WORLD.polities.length > 0)'],
        ['карточки держав отрисованы', 'document.querySelectorAll("#lwSide .lw-card").length === window.LIVING_WORLD.polities.length'],
        ['канвас карты нарисован (не пустой)', '(() => { const c = document.getElementById("lwMap"); if (!c || c.width < 50) return false; const g = c.getContext("2d"); const d = g.getImageData((c.width / 2) | 0, (c.height / 2) | 0, 1, 1).data; return (d[0] + d[1] + d[2] + d[3]) > 0; })()'],
        ['Хроника и войны отрисованы', 'document.querySelectorAll("#lwSide .lw-ev").length > 0 && document.getElementById("lwSide").innerHTML.indexOf("Войны и договоры") >= 0'],
        ['карточки показывают склад ресурсов', 'document.getElementById("lwSide").innerHTML.indexOf("склад: еда") >= 0'],
        ['столицы есть в данных', 'window.LIVING_WORLD.provinces.some((p) => p.capital)'],
        ['в одном гексе бывает несколько планет-провинций и систем', `(() => {
          const byHex = new Map();
          for (const p of window.LIVING_WORLD.provinces) { if (!byHex.has(p.hex)) byHex.set(p.hex, []); byHex.get(p.hex).push(p); }
          const multi = [...byHex.values()].filter((a) => a.length > 1);
          return multi.length > 0 && multi.some((a) => new Set(a.map((p) => p.star)).size > 1) &&
            window.LIVING_WORLD.provinces.every((p) => typeof p.star === 'string' && p.star.length > 0);
        })()`]
      ], [
        ['клик по карточке державы подсвечивает её', `(() => {
          const card = document.querySelector('#lwSide .lw-card');
          if (!card) return false;
          card.click();
          return true;
        })()`],
        ['карточка открывает подробности державы', `(() => {
          const d = document.getElementById('lwPolDetail');
          return !!d && !d.classList.contains('lw-hidden') && d.innerHTML.indexOf('Ресурсы') >= 0 &&
            d.innerHTML.indexOf('Провинции') >= 0 &&
            document.getElementById('lwSide').innerHTML.indexOf('склад: еда') >= 0;
        })()`],
        ['колесо мыши приближает карту', `(() => {
          const c = document.getElementById('lwMap');
          const r = c.getBoundingClientRect();
          c.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
          return window.__living.camera.zoom > 1;
        })()`],
        ['кнопка «⟲» сбрасывает масштаб', `(() => {
          const b = document.getElementById('lwZoomReset');
          if (!b) return false;
          b.click();
          return window.__living.camera.zoom === 1 && window.__living.selectedId !== null;
        })()`],
        ['кнопка «+» приближает карту', `(() => {
          const b = document.getElementById('lwZoomIn');
          if (!b) return false;
          b.click();
          return window.__living.camera.zoom > 1;
        })()`],
        ['перетаскивание сдвигает приближённую карту', `(() => {
          const c = document.getElementById('lwMap');
          const r = c.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          const before = window.__living.camera;
          c.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: cx, clientY: cy, bubbles: true }));
          window.dispatchEvent(new MouseEvent('mousemove', { clientX: cx + 30, clientY: cy + 20, bubbles: true }));
          window.dispatchEvent(new MouseEvent('mouseup', { clientX: cx + 30, clientY: cy + 20, bubbles: true }));
          const after = window.__living.camera;
          return after.fx !== before.fx || after.fy !== before.fy;
        })()`],
        ['клик после перетаскивания не меняет выбор', `(() => {
          const c = document.getElementById('lwMap');
          const r = c.getBoundingClientRect();
          const sel = window.__living.selectedId;
          c.dispatchEvent(new MouseEvent('click', { button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
          return window.__living.selectedId === sel && window.__living.camera.zoom > 1;
        })()`],
        ['кнопка «⟲» снова сбрасывает масштаб', `(() => {
          const b = document.getElementById('lwZoomReset');
          if (!b) return false;
          b.click();
          return window.__living.camera.zoom === 1;
        })()`],
        ['фокус на провинции приближает карту', `(() => {
          const prov = window.LIVING_WORLD.provinces[0];
          if (!prov) return false;
          window.__living.focusHex(prov.hex);
          const ok = window.__living.camera.zoom > 1 && window.__living.hoverHex === prov.hex;
          window.__living.resetView();
          return ok;
        })()`],
        ['подсказка гекса показывает все провинции и группирует по системам', `(() => {
          const byHex = new Map();
          for (const p of window.LIVING_WORLD.provinces) { if (!byHex.has(p.hex)) byHex.set(p.hex, []); byHex.get(p.hex).push(p); }
          const entry = [...byHex.entries()].find(([, a]) => a.length > 1);
          if (!entry) return false;
          const hex = entry[0], list = entry[1];
          window.__living.focusHex(hex);
          const info = document.getElementById('lwInfo').innerHTML;
          const provs = window.__living.hexProvinces(hex);
          const ok = provs.length === list.length && list.every((p) => info.indexOf(p.name) >= 0) &&
            info.indexOf('★') >= 0 && info.indexOf('планет ' + list.length) >= 0;
          window.__living.resetView();
          return ok;
        })()`],
        ['переход из карточки державы к провинции подсвечивает её в гексе', `(() => {
          const tabPol = document.querySelector('.lw-tab[data-tab="polities"]');
          if (!tabPol) return false;
          tabPol.click();
          const card = document.querySelector('#lwPolList .lw-card') || document.querySelector('#lwSide .lw-card');
          if (!card) return false;
          card.click();
          const row = document.querySelector('#lwPolDetail [data-prov-hex]');
          if (!row) return false;
          row.click();
          const fp = window.__living.focusProv;
          const ok = !!fp && fp.name === row.dataset.provName && window.__living.camera.zoom > 1 &&
            document.getElementById('lwInfo').innerHTML.indexOf('lw-i-row hi') >= 0;
          window.__living.resetView();
          return ok;
        })()`],
        ['вкладки «Обзор» и «Хроника» переключаются, фильтр работает', `(() => {
          const tabChron = document.querySelector('.lw-tab[data-tab="chronicle"]');
          const tabPol = document.querySelector('.lw-tab[data-tab="polities"]');
          if (!tabChron || !tabPol) return false;
          tabChron.click();
          const pane = document.getElementById('lwPaneChronicle');
          if (!pane || pane.classList.contains('lw-hidden')) return false;
          const sel = document.getElementById('lwChronType');
          if (!sel || sel.options.length < 2) return false;
          const total = (window.LIVING_WORLD.chronicle || []).length + (window.LIVING_WORLD.archived || []).length;
          sel.value = 'battle';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          const filtered = document.querySelectorAll('#lwChronList .lw-ev').length;
          sel.value = '';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          return filtered > 0 && filtered < total && document.querySelectorAll('#lwChronList .lw-ev').length === total;
        })()`],
        ['поиск по державам фильтрует список', `(() => {
          const tabPol = document.querySelector('.lw-tab[data-tab="polities"]');
          if (!tabPol) return false;
          tabPol.click();
          const back = document.getElementById('lwPolBack');
          if (back) back.click();
          const inp = document.getElementById('lwPolSearch');
          if (!inp) return false;
          const total = window.LIVING_WORLD.polities.length;
          inp.value = window.LIVING_WORLD.polities[0].name;
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          const found = document.querySelectorAll('#lwPolList .lw-card').length;
          inp.value = '';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          return found >= 1 && found < total && document.querySelectorAll('#lwPolList .lw-card').length === total;
        })()`]
      ]);
    await scenario('экран племени (клик «Племя · прототип»)',
      '?seed=smoke-1', 900, [
        ['TRIBE_UI создан и состояние есть', '!!(window.TRIBE_UI && window.TRIBE_UI.state())'],
        ['экран племени открыт', '!document.getElementById("tribe").classList.contains("hidden")']
      ], [
        ['клик по кнопке меню', '(() => { const b = document.getElementById("menuTribe"); if (!b) return false; b.click(); return true; })()']
      ]);
    await scenario('экран новой игры (?newgame=1)',
      '?seed=smoke-1&newgame=1', 1000, [
        ['экран новой игры показан', '!document.getElementById("newGame").classList.contains("hidden")']
      ]);
    await scenario('меню без параметров',
      '', 800, [
        ['меню видно', '!document.getElementById("menu").classList.contains("hidden")'],
        ['кнопка «Играть» есть', '!!document.getElementById("menuPlay")'],
        ['кнопка «Живой мир» есть', '!!document.getElementById("menuLiving")']
      ]);
  } catch (err) {
    problems.push('сбой теста: ' + (err && err.message ? err.message : String(err)));
  } finally {
    if (cdp) cdp.close();
    try { proc.kill(); } catch (err) { /* уже завершён */ }
    await sleep(300);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (err) { /* профиль занят */ }
  }

  if (problems.length) {
    console.error('\nБраузерный smoke-тест: НАЙДЕНО ПРОБЛЕМ — ' + problems.length);
    for (const p of problems) console.error('  • ' + p);
    if (stderr && args.verbose) console.error(stderr.slice(-1500));
    process.exitCode = 1;
    return;
  }
  console.log('\nOK: браузерный smoke-тест — интерфейс стартует и открывает экраны без ошибок');
}

if (require.main === module) main();
