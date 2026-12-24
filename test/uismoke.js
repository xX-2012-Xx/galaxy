/* Дымовой тест интерфейса без браузера: подставляем минимальный DOM,
   чтобы поймать ошибки загрузки ui.js (обращения к несуществующим элементам,
   опечатки, падения при инициализации). Рендер при этом не проверяется. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

function makeEl(id) {
  const el = {
    id: id || '',
    style: {},
    dataset: {},
    classList: {
      add() {}, remove() {}, toggle() {}, contains() { return false; }
    },
    children: [],
    html: '',
    textContent: '',
    title: '',
    value: '',
    disabled: false,
    onclick: null,
    onchange: null,
    width: 0,
    height: 0,
    addEventListener() {},
    removeEventListener() {},
    appendChild(c) { this.children.push(c); },
    removeChild() {},
    setAttribute() {},
    getAttribute() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    getBoundingClientRect() { return { width: 1000, height: 700, left: 0, top: 0 }; },
    getContext() { return ctxProxy; },
    focus() {},
    blur() {}
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return this.html; },
    set(v) { this.html = String(v); }
  });
  return el;
}

const ctxProxy = new Proxy({}, {
  get(t, k) {
    if (k === 'canvas') return { width: 1000, height: 700 };
    if (k === 'createRadialGradient' || k === 'createLinearGradient') {
      return () => ({ addColorStop() {} });
    }
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'getImageData') return () => ({ data: [] });
    if (k === 'save' || k === 'restore') return () => {};
    if (typeof k === 'string' && k in t) return t[k];
    return () => {};
  },
  set(t, k, v) { t[k] = v; return true; }
});

const elements = new Map();
const document = {
  documentElement: { lang: 'ru' },
  body: makeEl('body'),
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, makeEl(id));
    return elements.get(id);
  },
  createElement() { return makeEl(); },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  addEventListener() {}
};

const window = {
  document,
  devicePixelRatio: 1,
  addEventListener() {},
  removeEventListener() {},
  requestAnimationFrame(cb) { return 0; },
  setTimeout(cb) { cb(); return 0; },
  clearTimeout() {},
  setInterval() { return 0; },
  clearInterval() {},
  localStorage: {
    _d: {},
    getItem(k) { return this._d[k] === undefined ? null : this._d[k]; },
    setItem(k, v) { this._d[k] = String(v); },
    removeItem(k) { delete this._d[k]; }
  },
  location: { search: '' },
  matchMedia() { return { matches: false, addEventListener() {} }; },
  innerWidth: 1000,
  innerHeight: 700,
  performance: { now: () => Date.now() }
};
window.window = window;
window.self = window;
window.globalThis = window;

// Браузерный Image: заглушка, чтобы фоны систем не роняли загрузку ui.js
class FakeImage {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.naturalWidth = 0;
    this.naturalHeight = 0;
    this.complete = false;
    this.onload = null;
    this.onerror = null;
    this._src = '';
  }
  set src(v) { this._src = v; }
  get src() { return this._src; }
}

const sandbox = Object.assign({}, window, {
  document,
  console,
  Image: FakeImage,
  setTimeout: window.setTimeout,
  clearTimeout: window.clearTimeout,
  setInterval: window.setInterval,
  requestAnimationFrame: window.requestAnimationFrame,
  performance: window.performance,
  localStorage: window.localStorage,
  location: window.location,
  URLSearchParams,
  Map,
  Set,
  Math,
  Date,
  JSON,
  Float32Array, Uint8Array, Uint16Array, Uint32Array, Int8Array
});
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const files = ['js/data.js', 'js/gen.js', 'js/i18n.js', 'js/travel.js', 'js/biosphere.js', 'js/game.js', 'js/planet-art.js', 'js/origin-anim.js', 'js/ui-art.js', 'js/ui-modals.js', 'js/ui-panels.js', 'js/ui.js'];
for (const f of files) {
  const code = fs.readFileSync(path.join(root, f), 'utf8');
  try {
    vm.runInContext(code, sandbox, { filename: f });
    console.log('OK  ' + f);
  } catch (e) {
    console.log('FAIL ' + f + ': ' + e.message);
    console.log(e.stack.split('\n').slice(0, 4).join('\n'));
    process.exit(1);
  }
}

console.log('интерфейс загрузился без ошибок');

// прогон игровых экранов
const GM = sandbox.GAME;
const s = GM.createGame('smoke');
GM.startGame(s, { bots: 10 });

function step(name, fn) {
  try { fn(); console.log('OK  ' + name); }
  catch (e) {
    console.log('FAIL ' + name + ': ' + e.message);
    console.log(e.stack.split('\n').slice(0, 4).join('\n'));
    process.exit(1);
  }
}

step('старт мира', () => sandbox.__game.beginWorld(s));
step('отрисовка карты', () => sandbox.__game.render());

const home = GM.planetOf(s, s.player.homePlanet);
const hex = GM.starHexIndex(s.galaxy, home.starIdx);
step('панель гекса', () => sandbox.__game.openHex(hex));
step('вид гекса', () => { sandbox.__game.openHexView(hex); sandbox.__game.render(); });
step('система звезды', () => { sandbox.__game.openSystem(home.starIdx); sandbox.__game.render(); });
step('карточка планеты', () => sandbox.__game.openPlanetCard(home.id));
step('открытие колонии', () => sandbox.__game.openColony(s.player.homePlanet));
const G = sandbox.__game;
step('действия планеты', () => { G.openPlanetActions(s.player.homePlanet); G.closeModal(); });
step('карточка звезды', () => { G.openStarActions(home.starIdx); G.closeModal(); G.openStarCard(home.starIdx); G.closeModal(); });
step('осмотр планеты', () => { G.openPlanetInspect(home.id); G.closeModal(); });
step('осмотр звезды', () => { G.openStarInspect(home.starIdx); G.closeModal(); });
step('полноэкранный вид планеты', () => { G.openPlanetView(home.id); G.render(); });
step('карточка спутника', () => {
  const withMoon = s.colonies.get(s.player.homePlanet);
  const pl = GM.planetOf(s, withMoon.planetId);
  if (pl.moons && pl.moons.length) G.openMoonCard(pl.id, pl.moons[0]);
  else G.openPlanetCard(pl.id);
  G.closeModal();
});
step('модалка: ресурсы', () => G.showResources());
step('модалка: наука', () => G.showScience());
step('модалка: советник', () => G.showAdvisor());
step('модалка: статистика', () => G.showStats());
step('модалка: меню', () => G.showMenu());
step('модалка: числа мира', () => G.showNumbers());
step('модалка: раса', () => G.showRace());
step('модалка: как играть', () => G.showHow());
step('модалка: закрыть', () => G.closeModal());
step('действие: постройка в колонии', () => {
  for (const k of Object.keys(s.player.res)) s.player.res[k] = 5000;
  G.openColony(s.player.homePlanet);
  const col = s.colonies.get(s.player.homePlanet);
  const before = col.queue.length;
  G.handleAction('build', { dataset: { key: 'habitat' } });
  if (col.queue.length !== before + 1) throw new Error('очередь стройки не изменилась');
  GM.advance(s, 24 * 20);
  G.renderPanel();
});
step('действие: изучение технологии', () => {
  s.player.research = 5000;
  G.showScience();
  G.handleAction('tech', { dataset: { key: 'writing' } });
  if (!GM.hasTech(s, 'writing')) throw new Error('технология не изучена');
});
step('действие: сохранение', () => { G.handleAction('save', { dataset: {} }); if (!hasSaveCheck()) throw new Error('сейв не записан'); });
function hasSaveCheck() {
  try { return !!sandbox.localStorage.getItem(sandbox.DATA.CONFIG.SAVE_KEY); } catch (e) { return false; }
}
step('действие: переключение скорости', () => { G.handleAction('speed', { dataset: { v: '1' } }); G.render(); });
step('своя колония и панель', () => { G.openHex(hex); G.openColony(s.player.homePlanet); G.renderPanel(); });
console.log('все экраны открылись без ошибок');

