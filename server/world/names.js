/* ==========================================================================
   Генерация имён (детерминированно от переданного Rng).
   ========================================================================== */
'use strict';

const ROOTS = [
  'Вел', 'Дор', 'Тал', 'Нис', 'Кас', 'Эль', 'Юр', 'Зен', 'Мир', 'Кел', 'Тар', 'Фен',
  'Лир', 'Сад', 'Рун', 'Вей', 'Кри', 'Соль', 'Тен', 'Ур', 'Хаш', 'Аэр', 'Бел', 'Гал',
  'Ор', 'Пел', 'Рус', 'Сар', 'Шад', 'Цир', 'Мор', 'Нур', 'Тир', 'Хал', 'Энн', 'Яр'
];
const ENDS = [
  'дар', 'тар', 'нис', 'рон', 'лия', 'тор', 'нир', 'вей', 'лас', 'мир', 'гон', 'рит',
  'сар', 'тис', 'нус', 'вар', 'лин', 'дор', 'рия', 'кет', 'ан', 'эль', 'ор', 'ум'
];
const SPECIES_SUFFIX = ['ийцы', 'ане', 'оры', 'иды', 'аты', 'оны', 'ери', 'ины', 'ары', 'илы', 'цы', 'уны'];
const CITY_SUFFIX = ['град', 'поль', 'бург', 'дол', 'стан', 'хейм', 'рион', 'кар'];
const SPLINTER_PREFIX = ['Вольный город ', 'Республика ', 'Княжество ', 'Торговая лига ', 'Директория '];
const COLONY_ROMAN = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function rootWord(rng) {
  return cap(rng.pick(ROOTS) + rng.pick(ENDS));
}

function speciesName(rng, used) {
  let name = '';
  for (let tries = 0; tries < 24; tries++) {
    name = rootWord(rng) + rng.pick(SPECIES_SUFFIX);
    if (!used || !used[name]) break;
  }
  if (used) used[name] = true;
  return name;
}

function personName(rng) {
  const first = rootWord(rng);
  if (rng.chance(0.35)) return first + '-' + cap(rng.pick(ROOTS));
  return first;
}

function dynastyName(rng) {
  return rootWord(rng);
}

function cityName(rng) {
  // Для колоний обычно используется имя планеты; это — для «столиц-оснований».
  return cap(rng.pick(ROOTS).toLowerCase() + rng.pick(CITY_SUFFIX));
}

function polityName(rng, government, species, dynasty) {
  // Названия государств образуются от корня (земля/народ/дом), без падежных
  // проблем с названием вида; вид указывается отдельно в летописи.
  switch (government) {
    case 'monarchy':
      return (rng.chance(0.25) ? 'Империя ' : 'Королевство ') + rootWord(rng);
    case 'republic':
      return 'Республика ' + rootWord(rng);
    case 'theocracy':
      return 'Теократия ' + rootWord(rng);
    case 'junta':
      return 'Хунта ' + rootWord(rng);
    case 'tribe':
      return 'Племя ' + rootWord(rng);
    case 'corporate':
      return 'Корпорация «' + rootWord(rng) + '»';
    case 'freecity':
      return 'Вольный город ' + cityName(rng);
    default:
      return 'Держава ' + (dynasty || species);
  }
}

function splinterName(rng, provinceName) {
  if (rng.chance(0.3)) return rng.pick(SPLINTER_PREFIX) + provinceName;
  return rng.pick(SPLINTER_PREFIX) + rootWord(rng);
}

function colonyName(planetName, index) {
  return planetName + ' (' + COLONY_ROMAN[Math.min(index, COLONY_ROMAN.length - 1)] + ')';
}

module.exports = {
  cap, rootWord, speciesName, personName, dynastyName, cityName,
  polityName, splinterName, colonyName
};
