/* ==========================================================================
   Правители и династии (этап 1).

   Сроки из свода v1.3: срок президента/парламента 96 игровых дней,
   поколение 5–8 игр. лет, продолжительность жизни 8–12 игр. лет.
   ========================================================================== */
'use strict';

const names = require('./names.js');

function round2(v) {
  return Math.round(v * 100) / 100;
}

function isElected(government) {
  return government === 'republic' || government === 'freecity';
}

/**
 * @param {Rng} rng
 * @param {Object} species
 * @param {string} government
 * @param {number} day
 * @param {string} [dynasty] если передан — наследник той же династии
 */
function createRuler(rng, species, government, day, dynasty) {
  const elected = isElected(government);
  const dyn = dynasty || names.dynastyName(rng);
  const adult = species.adulthoodYears;
  const lifeSpan = round2(species.lifespanYears + rng.range(-1, 1));
  let age;
  if (elected) {
    age = round2(adult + 0.4 + rng.next() * Math.max(0.5, species.generationYears - 1.5));
  } else if (dynasty) {
    // наследник: молодой взрослый
    age = round2(adult + rng.next() * Math.max(0.4, (lifeSpan - adult) * 0.25));
  } else {
    age = round2(adult + rng.next() * Math.max(0.4, (lifeSpan - adult) * 0.55));
  }
  age = Math.min(age, Math.max(0.5, lifeSpan - 0.7));
  const lifespan = Math.max(lifeSpan, age + 0.6);
  let party = '';
  if (government === 'republic') party = 'Партия «' + names.rootWord(rng) + '»';
  else if (government === 'freecity') party = 'Гильдия «' + names.rootWord(rng) + '»';
  return {
    name: names.personName(rng),
    dynasty: dyn,
    party,
    age,
    lifespan,
    traits: {
      competence: round2(0.35 + rng.next() * 0.6),
      ambition: round2(rng.next()),
      aggression: round2(rng.next()),
      caution: round2(rng.next())
    },
    sinceDay: day,
    termEndDay: elected ? day + 96 : 0
  };
}

module.exports = { createRuler, isElected, round2 };
