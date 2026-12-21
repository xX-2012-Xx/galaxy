/* ==========================================================================
   Runtime-контекст мира: всё, что не сериализуется в снапшот.
   География (galaxy, ленивые планеты) и быстрые индексы пересоздаются из
   seed при restore. Состояние мира остаётся чистым JSON-подобным объектом.
   ========================================================================== */
'use strict';

const { createGeo } = require('./geo.js');

function createContext(world, geo) {
  const ctx = {
    geo: geo || createGeo(world.seed),
    speciesById: new Map(),
    byId: new Map()
  };
  for (let i = 0; i < world.species.length; i++) ctx.speciesById.set(world.species[i].id, world.species[i]);
  for (let i = 0; i < world.polities.length; i++) ctx.byId.set(world.polities[i].id, world.polities[i]);
  return ctx;
}

function speciesOf(ctx, polity) {
  return ctx.speciesById.get(polity.speciesId);
}

function addPolity(ctx, world, polity) {
  world.polities.push(polity);
  ctx.byId.set(polity.id, polity);
  if (!world.rel[polity.id]) world.rel[polity.id] = {};
  return polity;
}

/** Удаляет державу и все ссылки на неё (войны, договоры, отношения). */
function removePolity(ctx, world, id) {
  for (let i = world.wars.length - 1; i >= 0; i--) {
    const w = world.wars[i];
    if (w.a === id || w.b === id) world.wars.splice(i, 1);
  }
  for (let i = world.treaties.length - 1; i >= 0; i--) {
    const tr = world.treaties[i];
    if (tr.a === id || tr.b === id) world.treaties.splice(i, 1);
  }
  delete world.rel[id];
  for (const key in world.rel) {
    const row = world.rel[key];
    if (row && Object.prototype.hasOwnProperty.call(row, id)) delete row[id];
  }
  ctx.byId.delete(id);
  for (let i = world.polities.length - 1; i >= 0; i--) {
    if (world.polities[i].id === id) world.polities.splice(i, 1);
  }
}

module.exports = { createContext, speciesOf, addPolity, removePolity };
