/* ==========================================================================
   События и Хроника (сжатая версия этапа 1).

   Событие — типизированная запись: id, игровое время, день, год, тип,
   значимость (1..5), участники, место, текст, доп. данные. Тексты создаются
   только в момент события (не в горячем цикле симуляции).
   ========================================================================== */
'use strict';

const HOURS_PER_DAY = 24;
const DAYS_PER_YEAR = 365;
// Хроника хранит последние события: длинные прогоны не должны раздувать снапшот.
// При переполнении сбрасываем пачку старых записей (амортизированно, без shift на каждом).
const CHRONICLE_MAX = 5000;
// Важные события (sig >= 4) при сворачивании Хроники не теряются: их тексты
// сохраняются в архиве (до CHRONICLE_IMPORTANT_MAX последних), остальные
// учитываются только счётчиками archive.events / byType.
const CHRONICLE_IMPORTANT_MAX = 2000;

function dayOf(world) {
  return Math.floor(world.t / HOURS_PER_DAY);
}

function yearOf(world) {
  return Math.floor(world.t / HOURS_PER_DAY / DAYS_PER_YEAR) + 1;
}

/**
 * @param {Object} world
 * @param {string} type
 * @param {{sig?:number, actors?:number[]|null, place?:string|null, text?:string, extra?:Object|null}} data
 */
function emit(world, type, data) {
  const d = data || {};
  const ev = {
    id: world.nextEventId++,
    t: world.t,
    day: dayOf(world),
    year: yearOf(world),
    type,
    sig: d.sig || 2,
    actors: d.actors || null,
    place: d.place || null,
    text: d.text || '',
    extra: d.extra || null
  };
  world.chronicle.push(ev);
  if (world.chronicle.length > CHRONICLE_MAX + 500) {
    // Старые события не пропадают бесследно: важные сохраняем текстом,
    // остальные сворачиваем в счётчики архива.
    const drop = world.chronicle.length - CHRONICLE_MAX;
    if (!world.archive || typeof world.archive !== 'object') world.archive = { events: 0, byType: {} };
    if (!world.archive.byType) world.archive.byType = {};
    if (!Array.isArray(world.archive.important)) world.archive.important = [];
    if (!Number.isFinite(world.archive.importantTotal)) world.archive.importantTotal = 0;
    for (let i = 0; i < drop; i++) {
      const old = world.chronicle[i];
      world.archive.events = (world.archive.events || 0) + 1;
      world.archive.byType[old.type] = (world.archive.byType[old.type] || 0) + 1;
      if ((old.sig || 0) >= 4) {
        world.archive.importantTotal++;
        world.archive.important.push(old);
      }
    }
    if (world.archive.important.length > CHRONICLE_IMPORTANT_MAX) {
      world.archive.important.splice(0, world.archive.important.length - CHRONICLE_IMPORTANT_MAX);
    }
    world.chronicle.splice(0, drop);
  }
  world.lastEvents.push(ev);
  if (world.lastEvents.length > 64) world.lastEvents.shift();
  world.stats.eventsTotal++;
  return ev;
}

/** Текст эпохи (сезон/год) для интерфейса. */
function calendar(world) {
  const dayAbs = dayOf(world);
  const year = Math.floor(dayAbs / DAYS_PER_YEAR) + 1;
  const doy = dayAbs % DAYS_PER_YEAR + 1;
  const season = doy <= 91 ? 'весна' : doy <= 182 ? 'лето' : doy <= 274 ? 'осень' : 'зима';
  return {
    day: dayAbs,
    year,
    dayOfYear: doy,
    season,
    hour: Math.floor((world.t % HOURS_PER_DAY) * 100) / 100
  };
}

module.exports = { emit, dayOf, yearOf, calendar, CHRONICLE_MAX, CHRONICLE_IMPORTANT_MAX };
