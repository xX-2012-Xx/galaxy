/* ==========================================================================
   Древо технологий (этап 1: 84 узла в 6 ветках и 6 эпохах).

   Маска знаний — массив 32-битных слов (Array of uint32): узел idx лежит
   в слове idx >>> 5, бит idx & 31. Старые маски-числа (uint32) функции
   по-прежнему понимают, а миграция схемы v2→v3 переводит их в массивы.
   Интерфейс (has/knows/prereqMet/learn/available/modsFor/maskUpToEra/eraOf)
   сохранён. Ключи galaxy (writing, trade, metallurgy, mining, industry,
   electricity, orbital, colony, gravgen) сохранены.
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
  // --- Эпоха 0 (8) ---
  ['farming', 'Земледелие', 0, 'econ', 40, [], { food: 0.25, growth: 0.05 }, 'Поля и севооборот: больше еды, быстрее рост.'],
  ['herding', 'Скотоводство', 0, 'econ', 40, [], { food: 0.10, growth: 0.10 }, 'Стада дают пищу и приплод.'],
  ['weaving', 'Ткачество', 0, 'econ', 45, [], { production: 0.10 }, 'Пряжа, ткани, первые ремёсла.'],
  ['pottery', 'Гончарное дело', 0, 'econ', 35, [], { production: 0.01, food: 0.01 }, 'Посуда и хранение припасов.'],
  ['fishing', 'Рыболовство', 0, 'econ', 35, [], { food: 0.01 }, 'Сети и лодки дают пищу с воды.'],
  ['storytelling', 'Сказительство', 0, 'soc', 35, [], { science: 0.01 }, 'Песни и предания сплачивают род.'],
  ['stonework', 'Каменное зодчество', 0, 'mil', 40, [], { army: 0.01, production: 0.01 }, 'Стены и оружие из камня.'],
  ['herbalism', 'Травничество', 0, 'bio', 40, [], { growth: 0.01 }, 'Знание трав и уход за больными.'],
  // --- Эпоха 1 (12) ---
  ['writing', 'Письменность', 1, 'soc', 90, [], { science: 0.10, admin: 1, stability: 0.03 }, 'Учёт, архивы, летописи.'],
  ['bronze', 'Бронзовое литьё', 1, 'mil', 110, [], { army: 0.15, production: 0.05 }, 'Бронзовое оружие и орудия.'],
  ['sailing', 'Парус и весло', 1, 'econ', 100, [], { income: 0.08 }, 'Речные и морские пути, торговля.'],
  ['irrigation', 'Ирригация', 1, 'econ', 120, ['farming'], { food: 0.20, growth: 0.05 }, 'Каналы и дамбы кормят города.'],
  ['trade', 'Торговля', 1, 'econ', 130, ['sailing'], { income: 0.12, science: 0.03 }, 'Деньги, рынки, обмен.'],
  ['law', 'Писаное право', 1, 'soc', 140, ['writing'], { stability: 0.08, admin: 1, income: 0.05 }, 'Кодексы и суды укрепляют порядок.'],
  ['masonry', 'Каменная кладка', 1, 'econ', 90, ['stonework'], { production: 0.02, army: 0.01 }, 'Прочные стены и города.'],
  ['seafaring', 'Мореходство', 1, 'econ', 100, ['fishing'], { income: 0.02 }, 'Дальние плавания и береговая торговля.'],
  ['calendar', 'Календарь', 1, 'sci', 95, ['storytelling'], { science: 0.02, food: 0.01 }, 'Счёт времени и сезонов.'],
  ['archives', 'Архивы', 1, 'soc', 110, ['writing'], { science: 0.01 }, 'Свитки и хранители записей.'],
  ['chariots', 'Колесницы', 1, 'mil', 120, ['herding'], { army: 0.03 }, 'Быстрые колесницы на полях сражений.'],
  ['herbalMedicine', 'Народная медицина', 1, 'bio', 105, ['herbalism'], { growth: 0.01 }, 'Настои и повитухи берегут род.'],
  // --- Эпоха 2 (18) ---
  ['metallurgy', 'Металлургия', 2, 'econ', 260, ['bronze'], { production: 0.15, army: 0.10 }, 'Железо, сталь, домны.'],
  ['mining', 'Глубинная добыча', 2, 'econ', 240, ['bronze'], { production: 0.12, income: 0.08 }, 'Шахты и рудники глубже.'],
  ['printing', 'Книгопечатание', 2, 'soc', 300, ['writing', 'trade'], { science: 0.15, stability: 0.03 }, 'Книги дешевеют — знание расходится.'],
  ['gunpowder', 'Порох', 2, 'mil', 320, ['metallurgy'], { army: 0.20 }, 'Мушкеты и пушки меняют войну.'],
  ['banking', 'Банковское дело', 2, 'econ', 340, ['trade'], { income: 0.15 }, 'Кредит и векселя питают торговлю.'],
  ['university', 'Университеты', 2, 'sci', 360, ['printing'], { science: 0.20 }, 'Корпорации учёных и школы.'],
  ['navigation', 'Навигация', 2, 'econ', 300, ['sailing'], { income: 0.08, army: 0.05 }, 'Дальние плавания и карты.'],
  ['medicine', 'Медицина', 2, 'bio', 320, ['writing'], { growth: 0.08, stability: 0.05 }, 'Анатомия, госпитали, уход за больными.'],
  ['smithing', 'Кузнечное дело', 2, 'econ', 230, ['masonry'], { production: 0.03, army: 0.02 }, 'Кованые орудия и оружие.'],
  ['aqueducts', 'Акведуки', 2, 'econ', 250, ['masonry'], { growth: 0.01, food: 0.01 }, 'Вода приходит в города.'],
  ['guilds', 'Цеховые гильдии', 2, 'econ', 270, ['trade'], { income: 0.03, production: 0.02 }, 'Мастера объединяются в цеха.'],
  ['libraries', 'Библиотеки', 2, 'sci', 280, ['archives'], { science: 0.03 }, 'Собрания книг и свитков.'],
  ['astronomy', 'Астрономия', 2, 'sci', 300, ['calendar'], { science: 0.03, income: 0.01 }, 'Наблюдения за звёздами и календари.'],
  ['cartography', 'Картография', 2, 'econ', 290, ['seafaring'], { income: 0.02, army: 0.01 }, 'Точные карты морей и земель.'],
  ['siegecraft', 'Осадное дело', 2, 'mil', 300, ['chariots'], { army: 0.04 }, 'Осадные машины и укрепления.'],
  ['surgery', 'Хирургия', 2, 'bio', 310, ['herbalMedicine'], { growth: 0.01, army: 0.01 }, 'Операции и перевязки спасают раненых.'],
  ['philosophy', 'Философия', 2, 'soc', 280, ['storytelling'], { science: 0.02 }, 'Школы мысли и спор о истине.'],
  ['shipyards', 'Корабельные верфи', 2, 'mil', 300, ['seafaring'], { army: 0.02, income: 0.02 }, 'Постройка боевых и торговых судов.'],
  // --- Эпоха 3 (16) ---
  ['industry', 'Промышленный рост', 3, 'econ', 700, ['banking', 'metallurgy'], { production: 0.25, income: 0.10 }, 'Мануфактуры и заводы.'],
  ['electricity', 'Электричество', 3, 'econ', 800, ['industry'], { production: 0.15, science: 0.08, income: 0.08 }, 'Энергия для машин и городов.'],
  ['chemistry', 'Химия', 3, 'sci', 760, ['university'], { production: 0.10, growth: 0.05, science: 0.05 }, 'Реактивы, удобрения, лекарства.'],
  ['railways', 'Железные дороги', 3, 'econ', 820, ['industry'], { income: 0.12, admin: 1 }, 'Связь провинций и рынков.'],
  ['sanitation', 'Санитария', 3, 'bio', 780, ['medicine'], { growth: 0.12, stability: 0.05 }, 'Водопровод и канализация городов.'],
  ['conscription', 'Всеобщая повинность', 3, 'mil', 850, ['gunpowder', 'law'], { army: 0.30 }, 'Массовые армии и резервы.'],
  ['steam', 'Паровая машина', 3, 'econ', 680, ['smithing'], { production: 0.05, income: 0.02 }, 'Пар приводит в движение станки и поезда.'],
  ['telegraph', 'Телеграф', 3, 'sci', 720, ['electricity'], { science: 0.03, income: 0.01 }, 'Дальняя связь по проводам.'],
  ['steel', 'Сталь', 3, 'econ', 700, ['smithing', 'metallurgy'], { production: 0.04, army: 0.03 }, 'Сталь для рельсов, мостов и пушек.'],
  ['publicSchools', 'Всеобщее образование', 3, 'soc', 740, ['libraries'], { science: 0.03 }, 'Школы для всех сословий.'],
  ['bacteriology', 'Бактериология', 3, 'bio', 760, ['surgery'], { growth: 0.01, science: 0.01 }, 'Микробы и причины болезней.'],
  ['anesthetics', 'Анестезия', 3, 'bio', 750, ['surgery'], { growth: 0.01, army: 0.01 }, 'Боль уходит из операционных.'],
  ['artillery', 'Артиллерия', 3, 'mil', 780, ['gunpowder', 'siegecraft'], { army: 0.05 }, 'Дальнобойные пушки и снаряды.'],
  ['diplomacy', 'Дипломатическая служба', 3, 'soc', 700, ['law', 'philosophy'], { income: 0.02 }, 'Послы и договоры как оружие.'],
  ['press', 'Пресса', 3, 'soc', 760, ['printing', 'telegraph'], { science: 0.02 }, 'Газеты распространяют новости.'],
  ['fertilizers', 'Удобрения', 3, 'econ', 800, ['chemistry'], { food: 0.02, growth: 0.01 }, 'Химия полей поднимает урожаи.'],
  // --- Эпоха 4 (28) ---
  ['orbital', 'Орбитальные полёты', 4, 'space', 2400, ['electricity', 'university'], { science: 0.10, army: 0.10 }, 'Космопорты, спутники, орбита.'],
  ['colony', 'Колонизация', 4, 'space', 2200, ['orbital'], { income: 0.10, growth: 0.05 }, 'Колониальные корабли и новые миры.'],
  ['computers', 'Вычислительная техника', 4, 'sci', 2600, ['electricity', 'university'], { science: 0.25, admin: 1 }, 'ЭВМ, сети, автоматизация учёта.'],
  ['nuclear', 'Ядерная энергетика', 4, 'econ', 3000, ['electricity', 'chemistry'], { production: 0.20, army: 0.15 }, 'Реакторы и ядерные технологии.'],
  ['genetics', 'Генетика', 4, 'bio', 2800, ['chemistry', 'sanitation'], { growth: 0.10, science: 0.10, stability: 0.03 }, 'Генетика, селекция, биотех.'],
  ['radio', 'Радиосвязь', 4, 'sci', 2300, ['telegraph'], { science: 0.03 }, 'Радио связывает континенты.'],
  ['aviation', 'Авиация', 4, 'mil', 2400, ['steam', 'artillery'], { army: 0.04, income: 0.01 }, 'Самолёты покоряют небо.'],
  ['antibiotics', 'Антибиотики', 4, 'bio', 2450, ['bacteriology'], { growth: 0.02 }, 'Лекарства против инфекций.'],
  ['rocketry', 'Ракетостроение', 4, 'space', 2500, ['artillery', 'chemistry'], { army: 0.03, science: 0.02 }, 'Ракеты и первые шаги к орбите.'],
  ['satellites', 'Спутники', 4, 'space', 2600, ['orbital', 'radio'], { science: 0.03, income: 0.02 }, 'Искусственные спутники Земли.'],
  ['internet', 'Сети и интернет', 4, 'sci', 2700, ['computers', 'radio'], { science: 0.05, income: 0.02 }, 'Связанные сети и данные.'],
  ['automation', 'Автоматизация', 4, 'econ', 2650, ['computers', 'steel'], { production: 0.05, income: 0.02 }, 'Роботы и автоматические линии.'],
  ['biotech', 'Биотехнологии', 4, 'bio', 2750, ['antibiotics', 'genetics'], { growth: 0.02, science: 0.03 }, 'Клетки и гены на службе людей.'],
  ['ecology', 'Экология', 4, 'bio', 2400, ['bacteriology', 'sanitation'], { food: 0.02 }, 'Забота о среде и урожаях.'],
  ['economics', 'Экономическая теория', 4, 'soc', 2350, ['guilds', 'banking'], { income: 0.03 }, 'Рынки, деньги и прогнозы.'],
  ['welfare', 'Социальное государство', 4, 'soc', 2500, ['publicSchools', 'economics'], { growth: 0.01 }, 'Поддержка слабых и право на труд.'],
  ['tanks', 'Бронетанковые войска', 4, 'mil', 2550, ['aviation', 'steel'], { army: 0.05 }, 'Танки меняют войну на земле.'],
  ['navy', 'Флот', 4, 'mil', 2500, ['shipyards', 'steam'], { army: 0.04, income: 0.01 }, 'Броненосцы и дальние эскадры.'],
  ['lasers', 'Лазеры', 4, 'sci', 2600, ['electricity', 'chemistry'], { science: 0.03, army: 0.02 }, 'Сфокусированный свет в науке и оружии.'],
  ['robotics', 'Робототехника', 4, 'econ', 2700, ['automation', 'computers'], { production: 0.04, army: 0.02 }, 'Машины заменяют руки людей.'],
  ['materials', 'Композитные материалы', 4, 'econ', 2600, ['chemistry', 'steel'], { production: 0.04, army: 0.02 }, 'Лёгкие и прочные сплавы.'],
  ['vaccines', 'Вакцины', 4, 'bio', 2500, ['bacteriology'], { growth: 0.02 }, 'Прививки побеждают эпидемии.'],
  ['sociology', 'Социология', 4, 'soc', 2400, ['philosophy', 'publicSchools'], { science: 0.01 }, 'Наука об обществе и людях.'],
  ['logistics', 'Логистика', 4, 'econ', 2400, ['railways', 'telegraph'], { income: 0.03, army: 0.01 }, 'Склады, маршруты и снабжение.'],
  ['hydroponics', 'Гидропоника', 4, 'bio', 2550, ['ecology', 'chemistry'], { food: 0.02 }, 'Овощи и злаки без почвы.'],
  ['grid', 'Единая энергосеть', 4, 'econ', 2500, ['electricity'], { production: 0.03, income: 0.02 }, 'Электричество приходит везде.'],
  ['stations', 'Орбитальные станции', 4, 'space', 2800, ['orbital', 'materials'], { science: 0.03, army: 0.02 }, 'Долгие экспедиции на орбите.'],
  ['quantum', 'Квантовая теория', 4, 'sci', 2850, ['lasers', 'computers'], { science: 0.04 }, 'Кванты объясняют микромир.'],
  // --- Эпоха 5 (2) ---
  ['fusion', 'Термоядерный синтез', 5, 'econ', 9000, ['nuclear', 'computers'], { production: 0.30, science: 0.10, income: 0.10 }, 'Термоядерные реакторы и двигатели.'],
  ['gravgen', 'Гравитационные генераторы', 5, 'space', 12000, ['fusion', 'orbital'], { income: 0.05, science: 0.10 }, 'Энергия из чёрных дыр, кольцо 3.']
];

// Исходное ядро дерева (30 узлов, этап 1): по нему калибровалась предыстория.
// Новые узлы доступны в живом мире, но в предыстории не исследуются, чтобы
// сохранить откалиброванную динамику 3000 лет.
const CORE_KEYS = new Set(['farming', 'herding', 'weaving', 'writing', 'bronze', 'sailing', 'irrigation', 'trade', 'law',
  'metallurgy', 'mining', 'printing', 'gunpowder', 'banking', 'university', 'navigation', 'medicine',
  'industry', 'electricity', 'chemistry', 'railways', 'sanitation', 'conscription',
  'orbital', 'colony', 'computers', 'nuclear', 'genetics', 'fusion', 'gravgen']);

const NODES = [];
const BY_KEY = Object.create(null);
for (let i = 0; i < RAW.length; i++) {
  const r = RAW[i];
  const node = {
    idx: i, key: r[0], name: r[1], era: r[2], branch: r[3], cost: r[4], reqKeys: r[5], mods: r[6], desc: r[7],
    reqIdx: [], core: CORE_KEYS.has(r[0])
  };
  NODES.push(node);
  BY_KEY[node.key] = node;
}
for (let i = 0; i < NODES.length; i++) {
  const node = NODES[i];
  for (let k = 0; k < node.reqKeys.length; k++) {
    const req = BY_KEY[node.reqKeys[k]];
    if (!req) throw new Error('tech.js: неизвестная предпосылка ' + node.reqKeys[k]);
    node.reqIdx.push(req.idx);
  }
}

const WORDS = Math.ceil(NODES.length / 32) || 1;

const MOD_KEYS = ['food', 'growth', 'production', 'income', 'army', 'admin', 'science', 'stability'];

function zeroMods() {
  const m = {};
  for (let i = 0; i < MOD_KEYS.length; i++) m[MOD_KEYS[i]] = 0;
  return m;
}

function zeroMask() {
  const m = new Array(WORDS);
  for (let i = 0; i < WORDS; i++) m[i] = 0;
  return m;
}

function fromNumber(mask) {
  const out = zeroMask();
  if (typeof mask === 'number' && Number.isFinite(mask)) out[0] = mask >>> 0;
  return out;
}

function cloneMask(mask) {
  if (Array.isArray(mask)) {
    const out = mask.slice();
    while (out.length < WORDS) out.push(0);
    return out;
  }
  return fromNumber(mask);
}

function getBit(mask, idx) {
  const w = idx >>> 5;
  const bit = 1 << (idx & 31);
  if (Array.isArray(mask)) return ((mask[w] || 0) & bit) !== 0;
  if (typeof mask === 'number') return w === 0 && ((mask & bit) !== 0);
  return false;
}

/** Сумма эффектов выученных технологий (по маске). */
function modsFor(mask) {
  const m = zeroMods();
  for (let i = 0; i < NODES.length; i++) {
    if (!getBit(mask, i)) continue;
    const add = NODES[i].mods;
    for (let k = 0; k < MOD_KEYS.length; k++) {
      const key = MOD_KEYS[k];
      if (add[key]) m[key] += add[key];
    }
  }
  return m;
}

function has(mask, idx) {
  return getBit(mask, idx);
}

function knows(mask, key) {
  const n = BY_KEY[key];
  return !!n && getBit(mask, n.idx);
}

function prereqMet(mask, idx) {
  const node = NODES[idx];
  if (!node) return false;
  for (let k = 0; k < node.reqIdx.length; k++) {
    if (!getBit(mask, node.reqIdx[k])) return false;
  }
  return true;
}

/** Возвращает новую маску (массив слов) с выученным узлом idx. */
function learn(mask, idx) {
  const out = cloneMask(mask);
  const w = idx >>> 5;
  out[w] = (out[w] | (1 << (idx & 31))) >>> 0;
  return out;
}

/** Доступные для исследования узлы (предпосылки выполнены, ещё не выучены). */
function available(mask) {
  const out = [];
  for (let i = 0; i < NODES.length; i++) {
    if (getBit(mask, i)) continue;
    if (prereqMet(mask, i)) out.push(i);
  }
  return out;
}

/** Маска всех узлов с эпохой <= era. */
function maskUpToEra(era) {
  const mask = zeroMask();
  for (let i = 0; i < NODES.length; i++) {
    if (NODES[i].era <= era) {
      const w = i >>> 5;
      mask[w] = (mask[w] | (1 << (i & 31))) >>> 0;
    }
  }
  return mask;
}

/** Высшая выученная эпоха (для летописей/руин). */
function eraOf(mask) {
  let era = 0;
  for (let i = 0; i < NODES.length; i++) {
    if (getBit(mask, i) && NODES[i].era > era) era = NODES[i].era;
  }
  return era;
}

/** Сколько технологий выучено (для метрик/интерфейса). */
function knownCount(mask) {
  let n = 0;
  for (let i = 0; i < NODES.length; i++) if (getBit(mask, i)) n++;
  return n;
}

module.exports = {
  NODES, BY_KEY, BRANCHES, ERAS, MOD_KEYS, WORDS, CORE_KEYS,
  zeroMods, zeroMask, fromNumber, cloneMask, modsFor, has, knows, prereqMet, learn,
  available, maskUpToEra, eraOf, knownCount
};
