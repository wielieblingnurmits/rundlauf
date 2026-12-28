// Fiktive Beispieldaten. Entstehen über dieselben Buchungen wie im Betrieb.
import * as C from './core.js';
const H = 3600e3, D = 24 * H;
export function sampleData(now = Date.now()) {
  const id = (p, n) => `bsp-${p}${n}`;
  const types = [['GN 1/1, 100 mm', 3], ['GN 1/2, 100 mm', 3], ['GN 1/3, 100 mm', 3], ['Dessertbox', 7]].map(([name, returnDays], i) => ({ id: id('t', i + 1), name, returnDays }));
  const customers = [
    ['Kita Sonnenschein', 'Kita', 'Tour 1', 'Ahornweg 4'], ['Seniorenhaus Am Park', 'Pflege', 'Tour 2', 'Parkstraße 18'], ['Grundschule Lindental', 'Schule', 'Tour 1', 'Schulgasse 2'],
  ].map(([name, kind, tour, address], i) => ({ id: id('k', i + 1), no: `K-${101 + i}`, name, kind, tour, address, contact: '', phone: '', notes: '', parentId: '', returnDays: null, active: true }));
  let assets = [], c = 0;
  const add = (type, cust, count) => { for (let i = 0; i < count; i++) assets.push({ id: id('b', ++c), ...C.newAsset({ no: 'B-' + String(c).padStart(4, '0'), typeId: id('t', type), custId: cust ? id('k', cust) : null, now: now - 40 * D }), tokens: [`A.BEISPIEL${c}`] }); }; // feste Codes: auf jedem Gerät gleich
  for (const k of [1, 2, 3]) { add(1, k, 10); add(2, k, 7); add(3, k, 4); add(4, k, 7); }
  add(1, 0, 4);
  const settings = { returnDays: 3 };
  const put = (a, f) => { const i = assets.findIndex((x) => x.id === a.id); assets[i] = { ...f(assets[i]), id: a.id }; };
  const send = (cust, plan, at) => { // plan: [Behältertyp, Anzahl]
    for (const [ty, n] of plan) for (const a of assets.filter((x) => x.state === 'frei' && x.typeId === id('t', ty) && x.custId === id('k', cust)).slice(0, n)) put(a, (x) => C.issue(x, { custId: id('k', cust), customers, type: types[ty - 1], settings, now: at }));
  };
  const at = (cust) => assets.filter((a) => C.openTrip(a)?.custId === id('k', cust));
  send(1, [[1, 6], [2, 4], [3, 2], [4, 4]], now - 5 * D);
  const out = at(1), stay = [...out.filter((a) => a.typeId === id('t', 1)).slice(0, 2), ...out.filter((a) => a.typeId === id('t', 4)).slice(0, 2)];
  out.filter((a) => !stay.includes(a)).forEach((a, i) => put(a, (x) => (i ? C.giveBack(x, { now: now - 3 * D }) : C.report(x, { text: 'Ecke eingedrückt, Deckel schließt nicht mehr dicht.', now: now - 3 * D }))));
  send(2, [[1, 5], [2, 3], [3, 2]], now - D);
  at(2).forEach((a) => put(a, (x) => C.loadUp(x, { custId: id('k', 2), date: C.day(now - D) }, { customers, now: now - D + H })));
  at(2).slice(0, 3).forEach((a) => put(a, (x) => C.giveBack(x, { now: now - 2 * H })));
  send(3, [[1, 7]], now - 60e3);
  return { types, customers, assets };
}
