/* ==========================================================================
   Древо технологий (каркас этапа 1; в полном своде — 80–120 узлов).

   Здесь 30 ключевых узлов (0..29) в 6 ветках и 6 эпохах — ровно столько,
   чтобы маска знаний помещалась в один uint32 (битовые операции для
   проверки предпосылок). При расширении до 120 узлов маска станет
   массивом слов, интерфейс (has/prereqMet/learn/modsFor) сохранится.

   Ключи galaxy (writing, trade, metallurgy, mining, industry, electricity,
   orbital, colony, gravgen) сохранены.
   ========================================================================== */
'use strict';

const BRANCHES = {
  econ: 'Хозяйство',
  soc: 'Общество',
  sci: 'Наука',
  mil: 'Военное дело',
  space: 'Космос',
  bio: 'Жизнь и медицина'
};

const ERAS = [
  'Пробуждение', 'Древний мир', 'Средние века / раннее Новое время',
  'Индустриальная эра', 'Атомная / информационная эра', 'Термоядерная / межзвёздная эра'
];

// [key, name, era, branch, cost, prereqs, mods, desc]
const RAW = [
  // --- Эпоха 0 ---
  ['farming', 'Земледелие', 0, 'econ', 40, [], { food: 0.25, growth: 0.05 }, 'Поля и севооборот: больше еды, быстрее рост.'],
  ['herding', 'Скотоводство', 0, 'econ', 40, [], { food: 0.10, growth: 0.10 }, 'Стада дают пищу и приплод.'],
  ['weaving', 'Ткачество', 0, 'econ', 45, [], { production: 0.10 }, 'Пряжа, ткани, первые ремёсла.'],
  // --- Эпоха 1 ---
  ['writing', 'Письменность', 1, 'soc', 90, [], { science: 0.10, admin: 1, stability: 0.03 }, 'Учёт, архивы, летописи.'],
  ['bronze', 'Бронзовое литьё', 1, 'mil', 110, [], { army: 0.15, production: 0.05 }, 'Бронзовое оружие и орудия.'],
  ['sailing', 'Парус и весло', 1, 'econ', 100, [], { income: 0.08 }, 'Речные и морские пути, торговля.'],
  ['irrigation', 'Ирригация', 1, 'econ', 120, ['farming'], { food: 0.20, growth: 0.05 }, 'Каналы и дамбы кормят города.'],
  ['trade', 'Торговля', 1, 'econ', 130, ['sailing'], { income: 0.12, science: 0.03 }, 'Деньги, рынки, обмен.'],
  ['law', 'Писаное право', 1, 'soc', 140, ['writing'], { stability: 0.08, admin: 1, income: 0.05 }, 'Кодексы и суды укрепляют порядок.'],
  // --- Эпоха 2 ---
  ['metallurgy', 'Металлургия', 2, 'econ', 260, ['bronze'], { production: 0.15, army: 0.10 }, 'Железо, сталь, домны.'],
  ['mining', 'Глубинная добыча', 2, 'econ', 240, ['bronze'], { production: 0.12, income: 0.08 }, 'Шахты и рудники глубже.'],
  ['printing', 'Книгопечатание', 2, 'soc', 300, ['writing', 'trade'], { science: 0.15, stability: 0.03 }, 'Книги дешевеют — знание расходится.'],
  ['gunpowder', 'Порох', 2, 'mil', 320, ['metallurgy'], { army: 0.20 }, 'Мушкеты и пушки меняют войну.'],
  ['banking', 'Банковское дело', 2, 'econ', 340, ['trade'], { income: 0.15 }, 'Кредит и векселя питают торговлю.'],
  ['university', 'Университеты', 2, 'sci', 360, ['printing'], { science: 0.20 }, 'Корпорации учёных и школы.'],
  ['navigation', 'Навигация', 2, 'econ', 300, ['sailing'], { income: 0.08, army: 0.05 }, 'Дальние плавания и карты.'],
  ['medicine', 'Медицина', 2, 'bio', 320, ['writing'], { growth: 0.08, stability: 0.05 }, 'Анатомия, госпитали, уход за больными.'],
  // --- Эпоха 3 ---
  ['industry', 'Промышленный рост', 3, 'econ', 700, ['banking', 'metallurgy'], { production: 0.25, income: 0.10 }, 'Мануфактуры и заводы.'],
  ['electricity', 'Электричество', 3, 'econ', 800, ['industry'], { production: 0.15, science: 0.08, income: 0.08 }, 'Энергия для машин и городов.'],
  ['chemistry', 'Химия', 3, 'sci', 760, ['university'], { production: 0.10, growth: 0.05, science: 0.05 }, 'Реактивы, удобрения, лекарства.'],
  ['railways', 'Железные дороги', 3, 'econ', 820, ['industry'], { income: 0.12, admin: 1 }, 'Связь провинций и рынков.'],
  ['sanitation', 'Санитария', 3, 'bio', 780, ['medicine'], { growth: 0.12, stability: 0.05 }, 'Водопровод и канализация городов.'],
  ['conscription', 'Всеобщая повинность', 3, 'mil', 850, ['gunpowder', 'law'], { army: 0.30 }, 'Массовые армии и резервы.'],
  // --- Эпоха 4 ---
  ['orbital', 'Орбитальные полёты', 4, 'space', 2400, ['electricity', 'university'], { science: 0.10, army: 0.10 }, 'Космопорты, спутники, орбита.'],
  ['colony', 'Колонизация', 4, 'space', 2200, ['orbital'], { income: 0.10, growth: 0.05 }, 'Колониальные корабли и новые миры.'],
  ['computers', 'Вычислительная техника', 4, 'sci', 2600, ['electricity', 'university'], { science: 0.25, admin: 1 }, 'ЭВМ, сети, автоматизация учёта.'],
  ['nuclear', 'Ядерная энергетика', 4, 'econ', 3000, ['electricity', 'chemistry'], { production: 0.20, army: 0.15 }, 'Реакторы и ядерные технологии.'],
  ['genetics', 'Генетика', 4, 'bio', 2800, ['chemistry', 'sanitation'], { growth: 0.10, science: 0.10, stability: 0.03 }, 'Генетика, селекция, биотех.'],
  // --- Эпоха 5 ---
  ['fusion', 'Термоядерный синтез', 5, 'econ', 9000, ['nuclear', 'computers'], { production: 0.30, science: 0.10, income: 0.10 }, 'Термоядерные реакторы и двигатели.'],
  ['gravgen', 'Гравитационные генераторы', 5, 'space', 12000, ['fusion', 'orbital'], { income: 0.05, science: 0.10 }, 'Энергия из чёрных дыр, кольцо 3.']
];

const NODES = [];
const BY_KEY = Object.create(null);
for (let i = 0; i < RAW.length; i++) {
  const r = RAW[i];
  const node = { idx: i, key: r[0], name: r[1], era: r[2], branch: r[3], cost: r[4], reqKeys: r[5], mods: r[6], desc: r[7], reqMask: 0 };
  NODES.push(node);
  BY_KEY[node.key] = node;
}
for (let i = 0; i < NODES.length; i++) {
  const node = NODES[i];
  let mask = 0;
  for (let k = 0; k < node.reqKeys.length; k++) {
    const req = BY_KEY[node.reqKeys[k]];
    if (!req) throw new Error('tech.js: неизвестная предпосылка ' + node.reqKeys[k]);
    mask |= (1 << req.idx);
  }
  node.reqMask = mask;
}
if (NODES.length > 31) throw new Error('tech.js: маска на 30 узлов максимум (пока один uint32)');

const MOD_KEYS = ['food', 'growth', 'production', 'income', 'army', 'admin', 'science', 'stability'];

function zeroMods() {
  const m = {};
  for (let i = 0; i < MOD_KEYS.length; i++) m[MOD_KEYS[i]] = 0;
  return m;
}

/** Сумма эффектов выученных технологий (по маске). */
function modsFor(mask) {
  const m = zeroMods();
  for (let i = 0; i < NODES.length; i++) {
    if ((mask & (1 << i)) === 0) continue;
    const add = NODES[i].mods;
    for (let k = 0; k < MOD_KEYS.length; k++) {
      const key = MOD_KEYS[k];
      if (add[key]) m[key] += add[key];
    }
  }
  return m;
}

function has(mask, idx) {
  return (mask & (1 << idx)) !== 0;
}

function knows(mask, key) {
  const n = BY_KEY[key];
  return !!n && (mask & (1 << n.idx)) !== 0;
}

function prereqMet(mask, idx) {
  return (mask & NODES[idx].reqMask) === NODES[idx].reqMask;
}

function learn(mask, idx) {
  return (mask | (1 << idx)) >>> 0;
}

/** Доступные для исследования узлы (предпосылки выполнены, ещё не выучены). */
function available(mask) {
  const out = [];
  for (let i = 0; i < NODES.length; i++) {
    if ((mask & (1 << i)) !== 0) continue;
    if (prereqMet(mask, i)) out.push(i);
  }
  return out;
}

/** Маска всех узлов с эпохой <= era. */
function maskUpToEra(era) {
  let mask = 0;
  for (let i = 0; i < NODES.length; i++) if (NODES[i].era <= era) mask = learn(mask, i);
  return mask >>> 0;
}

/** Высшая выученная эпоха (для летописей/руин). */
function eraOf(mask) {
  let era = 0;
  for (let i = 0; i < NODES.length; i++) {
    if ((mask & (1 << i)) !== 0 && NODES[i].era > era) era = NODES[i].era;
  }
  return era;
}

/** Сколько технологий выучено (для метрик/интерфейса). */
function knownCount(mask) {
  let n = 0;
  for (let i = 0; i < NODES.length; i++) if ((mask & (1 << i)) !== 0) n++;
  return n;
}

module.exports = {
  NODES, BY_KEY, BRANCHES, ERAS, MOD_KEYS,
  zeroMods, modsFor, has, knows, prereqMet, learn, available, maskUpToEra, eraOf, knownCount
};
