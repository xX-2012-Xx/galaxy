'use strict';

const assert = require('node:assert');
const { test } = require('./_harness.js');
const { Engine } = require('../engine/engine.js');
const politics = require('../world/politics.js');
const expansion = require('../world/expansion.js');
const wars = require('../world/wars.js');
const tech = require('../world/tech.js');
const diplomacy = require('../world/diplomacy.js');
const economy = require('../world/economy.js');
const events = require('../world/events.js');
const { rngFor } = require('../engine/rng.js');

test('politics: ставка налога в долях — высокая давит на стабильность, низкая бережёт', () => {
  const low = Engine.create({ seed: 'tax-1', polities: 8 });
  const high = Engine.create({ seed: 'tax-1', polities: 8 });
  const pl = low.world.polities[0];
  const ph = high.world.polities[0];
  pl.taxRate = 0.10;
  ph.taxRate = 0.40;
  pl.stability = 0.5;
  ph.stability = 0.5;
  pl.treasury = 50000;
  ph.treasury = 50000;
  politics.updatePolity(low.ctx, low.world, pl, 10, 10 / 365);
  politics.updatePolity(high.ctx, high.world, ph, 10, 10 / 365);
  assert.ok(pl.stability > 0.5, 'низкий налог поднимает стабильность');
  assert.ok(ph.stability < 0.5, 'высокий налог роняет стабильность');
});

test('diplomacy: союз даёт бонус к стабильности, alliancePartners считает и кэширует', () => {
  const a = Engine.create({ seed: 'ally-1', polities: 8 });
  const b = Engine.create({ seed: 'ally-1', polities: 8 });
  const wa = a.world;
  const wb = b.world;
  const pa = wa.polities[0];
  const pb = wb.polities[0];
  const day = events.dayOf(wa);
  assert.strictEqual(day, 0);
  pa.stability = 0.3;
  pb.stability = 0.3;
  pa.crisisCooldownUntilDay = 1000;
  pb.crisisCooldownUntilDay = 1000;
  diplomacy.signTreaty(wa, pa.id, wa.polities[1].id, 'alliance', day, 8);
  assert.strictEqual(diplomacy.alliancePartners(a.ctx, wa, pa.id, day), 1);
  assert.strictEqual(diplomacy.alliancePartners(a.ctx, wa, wa.polities[1].id, day), 1);
  assert.strictEqual(diplomacy.alliancePartners(b.ctx, wb, pb.id, day), 0);
  wa.tickSeq = 1;
  wb.tickSeq = 1;
  politics.updatePolity(a.ctx, wa, pa, 10, 10 / 365);
  politics.updatePolity(b.ctx, wb, pb, 10, 10 / 365);
  assert.ok(pa.stability > pb.stability, 'с союзником стабильность выше: ' + pa.stability + ' vs ' + pb.stability);
  // после истечения союза бонус снимается
  assert.strictEqual(diplomacy.alliancePartners(a.ctx, wa, pa.id, day + 3000), 0);
});

test('diplomacy: кэш договоров видит замену договора при том же их количестве', () => {
  const e = Engine.create({ seed: 'treaty-cache-1', polities: 8 });
  const w = e.world;
  const ctx = e.ctx;
  const day = events.dayOf(w);
  const p = w.polities;
  diplomacy.signTreaty(w, p[0].id, p[1].id, 'trade', day, 2);
  assert.strictEqual(diplomacy.hasTreatyCtx(ctx, w, p[0].id, p[1].id, 'trade', day), true);
  assert.strictEqual(diplomacy.tradePartners(ctx, w, p[0].id, day), 1);
  // убираем договор и добавляем другой в тот же день — количество то же, состав другой
  w.treaties.splice(0, 1);
  diplomacy.signTreaty(w, p[2].id, p[3].id, 'trade', day, 2);
  assert.strictEqual(w.treaties.length, 1);
  assert.strictEqual(diplomacy.hasTreatyCtx(ctx, w, p[0].id, p[1].id, 'trade', day), false, 'старый договор больше не действует');
  assert.strictEqual(diplomacy.hasTreatyCtx(ctx, w, p[2].id, p[3].id, 'trade', day), true, 'новый договор виден сразу');
  assert.strictEqual(diplomacy.tradePartners(ctx, w, p[0].id, day), 0);
  assert.strictEqual(diplomacy.tradePartners(ctx, w, p[2].id, day), 1);
});

test('politics: переворот при заговоре и низкой стабильности меняет правителя', () => {
  const e = Engine.create({ seed: 'coup-1', polities: 8 });
  const w = e.world;
  const p = w.polities[0];
  const oldRuler = p.ruler;
  let found = false;
  for (let i = 1; i <= 600 && !found; i++) {
    p.stability = 0.06;               // порядок на грани
    p.crisisCooldownUntilDay = 0;
    p.legitimacy = 0.3;
    w.tickSeq = i;
    politics.updatePolity(e.ctx, w, p, 10, 10 / 365);
    if ((w.stats.coups || 0) > 0) found = true;
  }
  assert.ok(found, 'за 600 попыток случается переворот');
  assert.notStrictEqual(p.ruler, oldRuler, 'правитель сменился');
  assert.ok(p.ruler && p.ruler.name && p.ruler.age > 0);
  assert.ok(p.legitimacy >= 0 && p.legitimacy <= 1 && p.stability >= 0 && p.stability <= 1);
  assert.ok(w.chronicle.some((ev) => ev.type === 'coup' && ev.sig === 5), 'событие переворота в Хронике');
});

test('crisis: отделение колонии и распад державы с руинами', () => {
  const e = Engine.create({ seed: 'crisis-1', polities: 8 });
  const w = e.world;
  const ctx = e.ctx;
  const p = w.polities[0];
  const cap = p.provinces[0];
  const colony = {
    id: w.nextProvinceId++, name: 'Колония-Тест', planetId: cap.planetId + 1, starIdx: cap.starIdx,
    hex: cap.hex, kind: 'colony', pop: 12000, cap: 500000, foodBase: 1.0, foundedDay: 0
  };
  p.provinces.push(colony);
  const before = w.polities.length;
  const rng = rngFor('crisis-test');
  const np = politics.splinterPolity(ctx, w, p, rng);
  assert.ok(np && np.id > p.id);
  assert.strictEqual(w.polities.length, before + 1);
  assert.strictEqual(p.provinces.length, 1);
  assert.strictEqual(np.provinces.length, 1);
  assert.strictEqual(np.provinces[0].name, 'Колония-Тест');
  assert.strictEqual(np.provinces[0].kind, 'capital');
  assert.strictEqual(w.rel[np.id][p.id], -45);
  assert.ok(ctx.byId.has(np.id));
  assert.ok(w.chronicle.some((ev) => ev.type === 'splinter'));
  assert.strictEqual(w.stats.splinters, 1);

  const victim = w.polities[1];
  const ruinsBefore = w.ruins.length;
  const ok = politics.collapsePolity(ctx, w, victim, rngFor('collapse-test'));
  assert.strictEqual(ok, true);
  assert.ok(!ctx.byId.has(victim.id));
  assert.ok(!w.polities.includes(victim));
  assert.ok(w.ruins.length > ruinsBefore);
  assert.ok(w.chronicle.some((ev) => ev.type === 'collapse'));
  assert.strictEqual(w.stats.collapses, 1);
  for (const q of w.polities) assert.strictEqual(w.rel[q.id][victim.id], undefined);
});

test('expansion: колония основывается при технологии, казне и свободном мире', () => {
  const e = Engine.create({ seed: 'colony-1', polities: 8 });
  const w = e.world;
  const p = w.polities[0];
  p.techMask = tech.maskUpToEra(4);
  p.techMods = tech.modsFor(p.techMask);
  p.treasury = 100000;
  p.lastColonyDay = 0;
  w.t = 200 * 24;
  w.tickSeq = 1;
  const beforeProv = p.provinces.length;
  const beforeTreasury = p.treasury;
  const ok = expansion.tryColonize(e.ctx, w, p);
  assert.strictEqual(ok, true);
  assert.strictEqual(p.provinces.length, beforeProv + 1);
  assert.strictEqual(p.provinces[1].kind, 'colony');
  assert.ok(p.treasury < beforeTreasury);
  assert.strictEqual(w.stats.coloniesFounded, 1);
  assert.ok(w.chronicle.some((ev) => ev.type === 'colony_founded'));
  // вторая колония не раньше чем через 60 дней
  assert.strictEqual(expansion.tryColonize(e.ctx, w, p), false);
});

test('economy: торговый договор даёт бонус к доходу, hasTreatyCtx кэширует и обновляется', () => {
  const e = Engine.create({ seed: 'trade-bonus-1', polities: 8 });
  const w = e.world;
  const ctx = e.ctx;
  const a = w.polities[0];
  const b = w.polities[1];
  economy.computePolity(ctx, w, a, 0, 0);
  const baseIncome = a.summary.incomeYear;
  assert.strictEqual(a.summary.tradePartners, 0);
  const day = events.dayOf(w);
  diplomacy.signTreaty(w, a.id, b.id, 'trade', day, 2);
  assert.strictEqual(diplomacy.hasTreatyCtx(ctx, w, a.id, b.id, 'trade', day), true);
  economy.computePolity(ctx, w, a, 0, 0);
  assert.ok(a.summary.tradePartners >= 1, 'договор учтён');
  assert.ok(a.summary.tradeBonus > 0, 'бонус к доходу положителен');
  assert.ok(a.summary.incomeYear > baseIncome, 'доход с торговым договором выше');
  // тот же кэш на другом дне видит истечение договора
  assert.strictEqual(diplomacy.hasTreatyCtx(ctx, w, a.id, b.id, 'trade', day + 800), false);
  diplomacy.pruneTreaties(w, day + 800);
  economy.computePolity(ctx, w, a, 0, 0);
  assert.strictEqual(a.summary.tradePartners, 0, 'истёкший договор не даёт бонуса');
});

test('economy: дань по мирному договору — плательщик теряет доход, получатель получает', () => {
  const e = Engine.create({ seed: 'tribute-1', polities: 8 });
  const w = e.world;
  const ctx = e.ctx;
  const payer = w.polities[0];
  const receiver = w.polities[1];
  economy.computePolity(ctx, w, payer, 0, 0);
  economy.computePolity(ctx, w, receiver, 0, 0);
  const payerBase = payer.summary.incomeYear;
  const recvBase = receiver.summary.incomeYear;
  const war = wars.declareWar(ctx, w, receiver, payer, 'дань');
  war.scoreA = 60;
  wars.makePeace(ctx, w, war);
  w.wars = w.wars.filter((x) => x.id !== war.id);
  assert.ok(diplomacy.hasTreaty(w, payer.id, receiver.id, 'tribute', 0), 'дань подписана');
  economy.computePolity(ctx, w, payer, 0, 0);
  economy.computePolity(ctx, w, receiver, 0, 0);
  assert.strictEqual(payer.summary.tributeOut, 1);
  assert.strictEqual(receiver.summary.tributeIn, 1);
  assert.ok(payer.summary.incomeYear < payerBase, 'плательщик дани беднее');
  assert.ok(receiver.summary.incomeYear > recvBase, 'получатель дани богаче');
  // через 3 года дань истекает
  w.t = (3 * 365 + 1) * 24;
  economy.computePolity(ctx, w, payer, 0, 0);
  assert.strictEqual(payer.summary.tributeOut, 0);
});

test('wars: объявление войны и мирный договор с последствиями', () => {
  const e = Engine.create({ seed: 'war-1', polities: 8 });
  const w = e.world;
  const ctx = e.ctx;
  const a = w.polities[0];
  const b = w.polities[1];
  const relBefore = diplomacy.getRel(w, a.id, b.id);
  const war = wars.declareWar(ctx, w, a, b, 'спор о границах');
  assert.ok(war && war.id > 0);
  assert.strictEqual(w.wars.length, 1);
  assert.strictEqual(w.stats.warsDeclared, 1);
  assert.ok(diplomacy.getRel(w, a.id, b.id) < relBefore);
  assert.ok(w.chronicle.some((ev) => ev.type === 'war_declared'));
  // решительная победа A
  war.scoreA = 60;
  const beforeProvinces = b.provinces.length;
  const beforeTreasuryA = a.treasury;
  wars.makePeace(ctx, w, war);
  w.wars = w.wars.filter((x) => x.id !== war.id);
  assert.ok(w.chronicle.some((ev) => ev.type === 'war_ended'));
  assert.ok(diplomacy.hasTreaty(w, a.id, b.id, 'peace', 0));
  assert.strictEqual(a.provinces.length + b.provinces.length, beforeProvinces + 1 - 1 + 1);
  assert.ok(a.treasury >= beforeTreasuryA || a.provinces.length >= 2);
});

test('frontier: владелец мира фронтира не отстаёт при отделении, передаче по миру и распаде', () => {
  const e = Engine.create({ seed: 'ft-1', polities: 8 });
  const w = e.world;
  const ctx = e.ctx;
  const p = w.polities[0];
  const q = w.polities[1];

  // 1. Отделение провинции: мир фронтира переходит к новой державе.
  const f1 = w.frontier.find((f) => !f.ownerId);
  assert.ok(f1, 'есть свободный мир фронтира');
  f1.ownerId = p.id;
  p.provinces.push({
    id: w.nextProvinceId++, name: f1.name, planetId: f1.planetId, starIdx: f1.starIdx,
    hex: f1.hex, kind: 'colony', pop: 12000, cap: 500000, foodBase: 1.0, foundedDay: 0
  });
  const np = politics.splinterPolity(ctx, w, p, rngFor('ft-splinter'));
  assert.ok(np);
  assert.strictEqual(f1.ownerId, np.id, 'после отделения владелец — новая держава');

  // 2. Передача провинции по мирному договору: владелец — победитель.
  const f2 = w.frontier.find((f) => !f.ownerId);
  f2.ownerId = q.id;
  q.provinces.push({
    id: w.nextProvinceId++, name: f2.name, planetId: f2.planetId, starIdx: f2.starIdx,
    hex: f2.hex, kind: 'colony', pop: 12000, cap: 500000, foodBase: 1.0, foundedDay: 0
  });
  const war = wars.declareWar(ctx, w, p, q, 'спор о границах');
  war.scoreA = 60;
  wars.makePeace(ctx, w, war);
  w.wars = w.wars.filter((x) => x.id !== war.id);
  assert.strictEqual(f2.ownerId, p.id, 'после мира владелец — победитель');
  assert.ok(p.provinces.some((pr) => pr.planetId === f2.planetId));

  // 3. Распад державы: её миры уходят из фронтира вместе с державой.
  const victim = w.polities.find((x) => x.id !== p.id && x.id !== q.id);
  assert.ok(victim.provinces.length === 1);
  const f3 = w.frontier.find((f) => !f.ownerId);
  f3.ownerId = victim.id;
  victim.provinces.push({
    id: w.nextProvinceId++, name: f3.name, planetId: f3.planetId, starIdx: f3.starIdx,
    hex: f3.hex, kind: 'colony', pop: 12000, cap: 500000, foodBase: 1.0, foundedDay: 0
  });
  politics.collapsePolity(ctx, w, victim, rngFor('ft-collapse'));
  assert.ok(!w.frontier.some((f) => f.planetId === f3.planetId), 'мир распавшейся державы убран из фронтира');
  assert.ok(w.ruins.some((r) => r.planetId === f3.planetId), 'и стал руиной');
});
