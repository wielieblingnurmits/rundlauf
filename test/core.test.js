import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../public/core.js';
import { sampleData } from '../public/sample.js';

const type = { id: 't', name: 'GN 1/1', returnDays: 5 };
const customers = [{ id: 'a', name: 'Kita A' }, { id: 'a1', name: 'Kita A, Haus 2', parentId: 'a' }, { id: 'b', name: 'Heim B' }];
const asset = (no = 'B-1', custId = 'a') => ({ id: no, ...C.newAsset({ no, typeId: 't', custId }) });
const give = (a, more = {}) => ({ id: a.id, ...C.issue(a, { custId: 'a', customers, type, settings: {}, ...more }) });
const code = (c) => (e) => e.code === c;
const DAY = 24 * 3600e3;

test('Referenzszenario: 16 ausgegeben, 12 zurück, 4 fehlen, dann vollständig', () => {
  let as = Array.from({ length: 16 }, (_, i) => give(asset('B-' + i)));
  let [d, ...rest] = C.deliveries(as); assert.equal(rest.length, 0); assert.equal(d.out, 16); assert.equal(d.open.length, 16);
  as = as.map((a, i) => (i < 12 ? C.giveBack(a, { custIds: ['a'] }) : a)); [d] = C.deliveries(as);
  assert.equal(d.back, 12); assert.equal(d.open.length, 4); assert.equal(C.account(as, ['a']).quote, 0.75);
  as = as.map((a, i) => (i < 12 ? a : C.giveBack(a))); [d] = C.deliveries(as); assert.equal(d.back, d.out); assert.equal(d.due, null);
});
test('Lieferungen trennen nach Kunde und Tag; die Rücknahme zählt zur richtigen', () => {
  const now = Date.now(), old = give(asset('B-1'), { now: now - 3 * DAY }), neu = give(asset('B-2'), { now }), other = give(asset('B-3', null), { custId: 'b', now });
  assert.equal(C.deliveries([old, neu, other]).length, 3);
  const d = C.deliveries([C.giveBack(old), neu, other]); assert.equal(d.at(-1).back, 1); assert.equal(d.filter((x) => x.back).length, 1);
});
test('Zweiter Scan beim Ausgeben bucht nicht doppelt; bei anderem Kunden erst zurück', () => {
  const a = give(asset('B-1', null)); assert.throws(() => give(a), code('SCHON_DA')); assert.throws(() => give(a, { custId: 'b' }), code('OFFENER_UMLAUF'));
  assert.throws(() => give(asset(), { custId: 'weg' }), code('PFLICHT'));
});
test('Rücknahme nur beim richtigen Kunden, Untereinheit zählt dazu', () => {
  const a = give(asset('B-1', null), { custId: 'b' }); assert.throws(() => C.giveBack(a, { custIds: C.family(customers, 'a') }), code('ANDERER_KUNDE'));
  assert.equal(C.giveBack(give(asset('B-2', null), { custId: 'a1' }), { custIds: C.family(customers, 'a') }).state, 'frei');
  assert.throws(() => C.giveBack(asset(), { custIds: ['a'] }), code('SCHON_ZURUECK'));
});
test('Fremder Kunde gesperrt, nur mit Grund erlaubt; Untereinheit zählt als eigen', () => {
  assert.throws(() => give(asset('X', 'b')), code('FREMDER_KUNDE'));
  const x = give(asset('X', 'b'), { exception: 'Engpass' }); assert.equal(x.custId, 'b'); assert.equal(x.log.at(-1).reason, 'Engpass');
  assert.equal(give(asset('X', 'a1')).state, 'kunde'); assert.equal(give(asset('X', null)).state, 'kunde');
});
test('Vorrang der Fristen: Kunde, Typ, Standard', () => {
  const d = (c, t) => C.dueDate('2026-12-30', { custId: 'a', customers: c, type: t, settings: { returnDays: 9 } });
  assert.equal(d([{ id: 'a', returnDays: 0 }], type), '2026-12-30'); assert.equal(d([{ id: 'a', returnDays: null }], type), '2027-01-04'); assert.equal(d([], {}), '2027-01-08');
});
test('Zweite Rücknahme bucht nicht; beschädigt zählt als zurück und bleibt gesperrt', () => {
  const a = give(asset()); assert.throws(() => C.giveBack(C.giveBack(a)), code('SCHON_ZURUECK'));
  const d = C.giveBack(a, { damaged: true }); assert.equal(C.deliveries([d])[0].back, 1); assert.equal(d.state, 'gesperrt');
});
test('Überfällig bucht keinen Verlust; Verlust und Wiederfund verfälschen die Quote nicht', () => {
  const a = give(asset()); assert.ok(C.isOverdue(a, '2099-01-01')); assert.equal(a.state, 'kunde'); assert.ok(!C.isOverdue(a, C.trip(a).due));
  const l = C.lose(a, 'weg'); assert.equal(C.deliveries([l])[0].lost, 1); assert.equal(C.account([l], ['a']).open.length, 0);
  const f = C.recover(l, 'gefunden'); assert.equal(C.account([f], ['a']).lost, 1); assert.equal(f.state, 'frei');
});
test('Neuzuordnung im Umlauf blockiert; Ersatzcode sperrt den alten', () => {
  assert.throws(() => C.assign(give(asset()), 'b', 'B', 'x'), code('OFFENER_UMLAUF')); assert.equal(C.assign(asset(), 'b', 'B', 'x').custId, 'b');
  const a = asset(), n = C.replaceCode(a, 'verkratzt'); assert.throws(() => C.findAsset([n], a.tokens[0]), code('CODE_GESPERRT')); assert.equal(C.findAsset([n], n.tokens[0]).no, 'B-1');
});
test('100 Kennungen eindeutig; CSV schützt vor Formeln', () => {
  assert.equal(new Set(Array.from({ length: 100 }, C.assetToken)).size, 100); assert.ok(C.csv([['=1+1']]).includes("'=1+1"));
});
test('Kundenzyklus hängt nicht', () => { const c = [{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }]; C.rootId(c, 'x'); assert.equal(C.family(c, 'x').length, 2); });
test('Beispieldaten: 4 von 16 fehlen bei der Kita, 2 davon überfällig', () => {
  const s = sampleData(), v = C.overview(s.assets), kita = C.deliveries(s.assets).find((d) => d.custId === 'bsp-k1');
  assert.equal(kita.out, 16); assert.equal(kita.open.length, 4); assert.equal(v.overdue.length, 2); assert.equal(Object.keys(C.STATES).reduce((n, k) => n + v[k], 0), v.total);
});
test('Rückgängig stellt den Stand wieder her und verweigert sich nach weiteren Buchungen', () => {
  const f = asset(), a = give(f), b = C.giveBack(a), u = C.undo(b, a, b); assert.ok(C.openTrip(u)); assert.equal(u.log.length, b.log.length + 1);
  assert.throws(() => C.undo(give(b), a, b), code('ZU_SPAET')); const w = C.undo(a, f, a); assert.equal(C.deliveries([w]).length, 0); assert.equal(give(w).state, 'kunde');
});
test('Nach der Rücknahme sofort wieder im Lager und neu ausgebbar; Beschädigtes nicht', () => {
  const now = Date.now(), a = { id: 'B-1', ...C.giveBack(give(asset(), { now: now - 2 * DAY }), { now: now - DAY }) }; assert.equal(a.state, 'frei'); assert.equal(a.custId, 'a');
  const b = C.giveBack(give(a)); assert.equal(b.trips.length, 2); assert.equal(b.trips[0].endAt, now - DAY); assert.equal(C.deliveries([b]).length, 2);
  assert.throws(() => give(C.giveBack(give(asset()), { damaged: true })), code('STATUS'));
});
test('Scan ohne Kunde nimmt zurück; Sperre schützt frisch Ausgegebenes', () => {
  const T = Date.now() + 60000, a = give(asset()); assert.throws(() => C.scanBack(a), code('GERADE_GEBUCHT')); assert.equal(C.scanBack(a, { now: T }).state, 'frei');
  assert.equal(C.scanBack(a, { damaged: true, now: T }).state, 'gesperrt'); assert.equal(C.scanBack(asset(), { damaged: true, now: T }).state, 'gesperrt');
});
test('Frühere Zustände werden übersetzt', () => {
  const m = (state, trips = []) => C.modern({ ...asset(), state, trips }), o = { custId: 'a', outAt: 1, due: '2026-01-01' };
  for (const x of ['zurueck', 'reinigung']) assert.equal(m(x, [{ ...o, end: 'zurueck' }]).state, 'frei');
  const p = m('gepackt', [{ custId: 'a', packedAt: 1 }]); assert.equal(p.trips.length, 0); assert.equal(give(p).state, 'kunde');
  for (const x of ['unterwegs', 'rueckweg']) { const y = m(x, [o]); assert.equal(y.state, 'kunde'); assert.equal(C.giveBack(y).state, 'frei'); }
});
test('Schaden: Text oder Foto nötig, sperrt, nimmt vom Kunden zurück, ergänzbar, nach Reparatur behoben', () => {
  assert.throws(() => C.report(asset(), { text: '  ' }), code('PFLICHT'));
  const k = C.report(give(asset()), { text: 'Riss', photos: ['p1'] }); assert.equal(k.state, 'gesperrt'); assert.equal(C.trip(k).end, 'zurueck'); assert.equal(k.damages[0].custId, 'a'); assert.equal(k.log.at(-1).reason, 'Riss');
  assert.equal(C.report(asset(), { photos: ['p1'] }).state, 'gesperrt');
  const m = C.report(k, { text: 'Deckel fehlt', now: Date.now() + 5 }); assert.equal(m.damages.length, 2); assert.equal(m.trips.length, 1);
  const r = C.repair(m, 'neu'); assert.equal(r.state, 'frei'); assert.ok(r.damages.every((d) => d.doneAt));
  const d = C.dropReport(m, m.damages[0].at); assert.deepEqual(d.damages.map((x) => x.text), ['Deckel fehlt']); assert.equal(d.state, 'gesperrt'); assert.ok(!JSON.stringify(d).includes('Riss'));
  // Deckel fehlt: gesperrt, aber nicht als beschädigt gezeigt
  const lid = C.report(give(asset()), { lid: true }); assert.equal(lid.state, 'gesperrt'); assert.equal(C.trip(lid).end, 'zurueck'); assert.equal(C.statusOf(lid), 'Deckel fehlt'); assert.equal(lid.log.at(-1).what, 'Ohne Deckel zurückgenommen');
  assert.equal(C.statusOf(C.report(lid, { text: 'Riss' })), 'Beschädigt'); assert.equal(C.statusOf(C.repair(lid, 'neuer Deckel')), 'Im Lager');
  assert.throws(() => C.report(C.lose(give(asset()), 'weg'), { text: 'x' }), code('STATUS'));
});
test('Beladen: zählt auf Vollständigkeit, nichts doppelt, nichts Fremdes', () => {
  const now = Date.now(); let as = ['B-1', 'B-2', 'B-3'].map((n) => give(asset(n), { now })); const D = () => C.deliveries(as)[0], put = (i) => { as[i] = { id: as[i].id, ...C.loadUp(as[i], D(), { customers }) }; };
  assert.equal(C.toLoad(D()).length, 3); put(0); put(1); assert.equal(D().loaded, 2); assert.equal(C.toLoad(D()).length, 1);
  assert.throws(() => put(0), code('SCHON_GELADEN')); assert.throws(() => C.loadUp(asset('B-9'), D(), { customers }), code('NICHT_DABEI'));
  assert.throws(() => C.loadUp(give(asset('B-8', null), { custId: 'b' }), D(), { customers }), code('NICHT_DABEI'));
  assert.equal(C.delivered(D()).out, 2); as[0] = C.giveBack(as[0]); as[1] = C.giveBack(as[1]); const x = C.delivered(D()); assert.equal(x.back, 2); assert.equal(x.open.length, 0); assert.equal(D().open.length, 1);
});
test('Ohne Beladescan zählt bei der Abholung alles; Altes steht nicht mehr zum Beladen an', () => {
  // Vor dem Laden zurückgenommen: zählt beim Laden nicht mit; erneut ausgegeben wieder schon
  const two = ['L-1', 'L-2'].map((n) => give(asset(n))); two[0] = { id: 'L-1', ...C.loadUp(two[0], C.deliveries(two)[0], { customers }) }; two[1] = { id: 'L-2', ...C.giveBack(two[1]) };
  let g = C.deliveries(two)[0]; assert.deepEqual([g.out, g.loaded, g.tour, g.gone.map((a) => a.no).join()], [2, 1, 1, 'L-2']); assert.equal(C.toLoad(g).length, 0);
  two[1] = give(two[1]); g = C.deliveries(two)[0]; assert.deepEqual([g.loaded, g.tour, g.gone.length, C.toLoad(g).length], [1, 2, 0, 1]);
  const old = C.deliveries([give(asset(), { now: Date.now() - 5 * DAY })])[0]; assert.equal(C.toLoad(old).length, 0); assert.equal(C.delivered(old).out, 1);
});
