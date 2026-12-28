import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../server/worker.js';
import * as C from '../public/core.js';

// D1 mit der eingebauten SQLite von Node nachgebildet
function d1() {
  const s = new DatabaseSync(':memory:');
  const st = (sql, v = []) => ({ sql, v, bind: (...x) => st(sql, x.map((y) => (y instanceof ArrayBuffer ? new Uint8Array(y) : y))),
    all: async () => ({ results: s.prepare(sql).all(...v) }), first: async () => s.prepare(sql).get(...v) || null, run: async () => ({ meta: { changes: Number(s.prepare(sql).run(...v).changes) } }) });
  return { prepare: st, batch: async (l) => { s.exec('BEGIN'); try { const r = l.map((x) => { const p = s.prepare(x.sql); return /^\s*SELECT/i.test(x.sql) ? { results: p.all(...x.v), meta: { changes: 0 } } : { results: [], meta: { changes: Number(p.run(...x.v).changes) } }; }); s.exec('COMMIT'); return r; } catch (e) { s.exec('ROLLBACK'); throw e; } } };
}
const K = (n) => String(n).repeat(64).slice(0, 64), O = 'https://r.example';
function server() {
  const env = { DB: d1(), SETUP_CODE: 'geheim-123' };
  const as = (cookie = '') => async (method, path, data, more = {}) => {
    const r = await worker.fetch(new Request(`${O}/api/${path}`, { method, headers: { origin: O, cookie, ...more }, body: data instanceof Uint8Array ? data : data ? JSON.stringify(data) : undefined }), env);
    const type = r.headers.get('content-type'); return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], raw: r.headers.get('set-cookie'), type, ...(type.includes('json') ? await r.json() : { bytes: new Uint8Array(await r.arrayBuffer()) }) };
  };
  return { env, as };
}
async function team() {
  const { env, as } = server(), none = as();
  const admin = as((await none('POST', 'setup', { name: 'Chefin', login: 'chef', key: K(1), code: 'geheim-123' })).cookie);
  const add = async (name, login, role) => { const { id } = await admin('POST', 'users', { name, login, role, key: K(2) }); const c = as((await none('POST', 'login', { login, key: K(2) })).cookie); assert.equal((await c('GET', 'data')).code, 'fresh'); assert.equal((await c('POST', 'password', { old: K(2), key: K(3) })).status, 200); return [c, id]; };
  const [office, officeId] = await add('Olga', 'olga', 'buero'), [driver, driverId] = await add('Finn', 'finn', 'fahrer');
  return { env, as, none, admin, office, officeId, driver, driverId };
}

test('Einrichtung: nur mit Code, nur einmal', async () => {
  const { env, as } = server(), none = as(), x = { name: 'A', login: 'a.b', key: K(1), code: 'falsch' };
  assert.equal((await none('GET', 'me')).setup, true); assert.equal((await none('POST', 'setup', x)).status, 401);
  assert.equal((await none('POST', 'setup', { ...x, code: 'geheim-123' })).user.role, 'admin'); assert.equal((await none('GET', 'me')).setup, false);
  assert.equal((await none('POST', 'setup', { ...x, login: 'zwei', code: 'geheim-123' })).status, 409);
  const bare = server(); delete bare.env.SETUP_CODE; assert.equal((await bare.as()('POST', 'setup', { ...x, code: '' })).status, 503); void env;
});
test('Ohne Anmeldung gibt es nichts, fremde Seiten werden abgewiesen, Cookie ist geschützt', async () => {
  const { none, admin, as } = await team();
  for (const p of ['data', 'users', 'docs/assets/x', 'photos/x']) assert.equal((await none('GET', p)).status, 401);
  assert.equal((await as('__Host-rundlauf=' + K('a'))('GET', 'data')).status, 401);
  assert.equal((await admin('PUT', 'docs/customers/a', { doc: {} }, { origin: 'https://boese.example' })).status, 403);
  const l = await none('POST', 'login', { login: 'CHEF', key: K(1) }); for (const w of ['HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(l.raw.includes(w));
  assert.ok(!JSON.stringify(l).includes('hash')); assert.ok(!JSON.stringify(await admin('GET', 'users')).match(/hash|salt/));
});
test('Zu viele Fehlversuche sperren, auch mit richtigem Passwort', async () => {
  const { none } = await team(); let r; for (let i = 0; i < 9; i++) r = await none('POST', 'login', { login: 'finn', key: K(9) });
  assert.equal(r.status, 429); assert.equal((await none('POST', 'login', { login: 'finn', key: K(3) })).status, 429);
  assert.equal((await none('POST', 'login', { login: 'finn', key: K(3) }, { 'cf-connecting-ip': '2' })).status, 200);
});
test('Zugänge: nur Admin; Sperren und neues Passwort melden sofort ab; letzter Admin bleibt', async () => {
  const { none, admin, office, driver, driverId, officeId } = await team();
  for (const u of [office, driver]) { assert.equal((await u('GET', 'users')).status, 403); assert.equal((await u('POST', 'users', { name: 'X', login: 'xx', role: 'admin', key: K(1) })).status, 403); }
  assert.equal((await admin('POST', 'users', { name: 'X', login: 'Finn', role: 'buero', key: K(1) })).code, 'taken');
  await admin('PUT', 'users/' + driverId, { name: 'Finn', role: 'fahrer', active: false }); assert.equal((await driver('GET', 'data')).status, 401); assert.equal((await none('POST', 'login', { login: 'finn', key: K(3) })).status, 401);
  await admin('PUT', 'users/' + officeId, { name: 'Olga', role: 'buero', active: true, key: K(5) }); assert.equal((await office('GET', 'data')).status, 401); assert.equal((await none('POST', 'login', { login: 'olga', key: K(5) })).user.fresh, true);
  const { id } = (await admin('GET', 'me')).user; assert.equal((await admin('PUT', 'users/' + id, { name: 'C', role: 'buero', active: true })).code, 'last_admin'); assert.equal((await admin('DELETE', 'users/' + id)).status, 409);
  await admin('PUT', 'users/' + officeId, { name: 'Olga', role: 'admin', active: true }); assert.equal((await admin('PUT', 'users/' + id, { name: 'C', role: 'buero', active: true })).status, 200); assert.equal((await admin('GET', 'users')).status, 403);
});
test('Daten: Stand wird geprüft, Änderungen seit einem Stand, Löschen kommt an', async () => {
  const { office } = await team(), a = await office('PUT', 'docs/customers/k', { doc: { name: 'A' }, rev: 0 }); assert.equal(a.status, 200);
  assert.equal((await office('PUT', 'docs/customers/k', { doc: { name: 'B' }, rev: 0 })).status, 409);
  const b = await office('PUT', 'docs/customers/k', { doc: { name: 'B' }, rev: a.rev }); assert.ok(b.rev > a.rev);
  const d = await office('GET', 'data?since=' + a.rev); assert.equal(d.docs.length, 1); assert.equal(d.docs[0].doc.name, 'B');
  await office('DELETE', 'docs/customers/k'); assert.equal((await office('GET', 'data?since=' + d.rev)).docs[0].doc, null); assert.equal((await office('GET', 'data')).docs.length, 0);
  assert.equal((await office('PUT', 'docs/users/k', { doc: {} })).status, 400);
});
test('Fahrer: laden, zurücknehmen, Schaden, Rückgängig; alles andere lehnt der Server ab', async () => {
  const { office, driver } = await team(), customers = [{ id: 'a', name: 'A' }], P = 'docs/assets/b1', photo = K('a').slice(0, 32);
  const base = C.issue(C.newAsset({ no: 'B-1', typeId: 't', custId: 'a' }), { custId: 'a', customers });
  await office('PUT', P, { doc: base }); await office('PUT', 'docs/customers/a', { doc: customers[0] });
  const get = async () => (await driver('GET', P)).doc, put = (doc) => driver('PUT', P, { doc }), ok = async (f) => { const o = await get(), n = f(o); const r = await put(n); assert.equal(r.status, 200, r.message); return [o, r.doc]; }, not = async (f) => assert.equal((await put(f(structuredClone(await get())))).status, 403);
  const d = () => ({ custId: 'a', date: C.day() });
  const [o1, n1] = await ok((x) => C.loadUp(x, d(), { customers })); assert.equal(n1.log.at(-1).by, 'Finn'); assert.equal(n1.log[0].by, 'Olga');
  await ok((x) => C.undo(x, o1, n1)); await ok((x) => C.loadUp(x, d(), { customers }));
  const [o2, n2] = await ok((x) => C.giveBack(x)); await ok((x) => C.undo(x, o2, n2));
  await not((x) => C.lose(x, 'weg')); await not((x) => C.replaceCode(x, 'neu')); await not((x) => { const n = C.giveBack(x); n.trips[0].custId = 'b'; return n; });
  await not((x) => { const n = C.giveBack(x); n.log[0].what = 'anders'; return n; }); await not((x) => { const n = C.giveBack(x); n.no = 'B-2'; return n; }); await not((x) => x);
  await not((x) => { const n = C.report(x, { text: 'x' }); n.damages[0].at = '"><img src=x>'; return n; }); await not((x) => C.report(x, { photos: ['../x'] }));
  const [, n3] = await ok((x) => C.report(x, { text: 'Riss', photos: [photo] })); assert.equal(n3.state, 'gesperrt');
  await ok((x) => C.report(x, { lid: true })); await not((x) => { const n = C.report(x, { lid: true }); n.damages.at(-1).lid = 'x'; return n; }); await not((x) => C.repair(x, 'geht')); await not((x) => C.retire(x, 'weg')); await not((x) => C.dropReport(x, x.damages[0].at));
  await office('PUT', P, { doc: C.repair(await get(), 'heil') }); await not((x) => C.issue(x, { custId: 'a', customers }));
  await not((x) => { const n = structuredClone(x), t = n.trips[0]; delete t.end; delete t.endAt; n.state = 'kunde'; n.log.push({ at: 1, what: 'x' }); return n; });
  assert.equal((await driver('PUT', 'docs/assets/neu', { doc: C.newAsset({ no: 'B-9', typeId: 't' }) })).status, 403);
  assert.equal((await driver('PUT', 'docs/customers/a', { doc: { name: 'X' } })).status, 403); assert.equal((await driver('PUT', 'docs/settings/app', { doc: {} })).status, 403); assert.equal((await driver('DELETE', P)).status, 403);
});
test('Fotos: nur JPEG, nur angemeldet, löschen nur im Büro', async () => {
  const { none, office, driver } = await team(), jpg = new Uint8Array([0xff, 0xd8, 0xff, 1, 2]), { id } = await driver('POST', 'photos', jpg);
  assert.match(id, /^[0-9a-f]{32}$/); const g = await office('GET', 'photos/' + id); assert.equal(g.type, 'image/jpeg'); assert.deepEqual(g.bytes, jpg);
  assert.equal((await driver('POST', 'photos', new TextEncoder().encode('<svg>'))).status, 415); assert.equal((await none('GET', 'photos/' + id)).status, 401);
  assert.equal((await driver('DELETE', 'photos/' + id)).status, 403); await office('DELETE', 'photos/' + id); assert.equal((await office('GET', 'photos/' + id)).status, 404);
});
