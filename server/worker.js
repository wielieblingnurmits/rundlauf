// Eigener Server: Anmeldung, Zugänge, Daten und Fotos. Läuft als Cloudflare Worker mit D1-Datenbank.
import { modern } from '../public/core.js';

const LISTS = ['types', 'customers', 'meals', 'assets', 'orders', 'settings'], ROLES = ['admin', 'buero', 'fahrer'];
const COOKIE = '__Host-rundlauf', DAYS = 30, DAY = 86400000, PHOTO_MAX = 1.6e6, DOC_MAX = 400000;
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL)',
  'INSERT OR IGNORE INTO meta (id, rev) VALUES (1, 0)',
  'CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, rev INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (col, id))',
  'CREATE INDEX IF NOT EXISTS docs_rev ON docs (rev)',
  'CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, fresh INTEGER NOT NULL DEFAULT 1, seen INTEGER)',
  'CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL, until INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS tries (key TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, user TEXT NOT NULL, at INTEGER NOT NULL, data BLOB NOT NULL)',
];

class Refuse extends Error { constructor(status, code, message) { super(message); Object.assign(this, { status, code }); } }
const no = (status, code, message) => { throw new Refuse(status, code, message); };
const bad = (message = 'Diese Eingabe ist ungültig.') => no(400, 'invalid_argument', message);
const forbidden = () => no(403, 'forbidden', 'Dafür fehlt dir die Berechtigung.');
const reply = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const random = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const enc = (s) => new TextEncoder().encode(s);
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', enc(s)));
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };
// Das Gerät streckt das Passwort (600.000 Runden) und schickt nur das Ergebnis. Hier kommt ein zufälliges Salz dazu.
const seal = (salt, key) => sha(`${salt}:${key}`);

const prepared = new WeakMap();
const prepare = (db) => { if (!prepared.has(db)) prepared.set(db, db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { prepared.delete(db); throw e; })); return prepared.get(db); };
const one = (db, sql, ...v) => db.prepare(sql).bind(...v).first();
const all = async (db, sql, ...v) => (await db.prepare(sql).bind(...v).all()).results;
const run = async (db, sql, ...v) => (await db.prepare(sql).bind(...v).run()).meta.changes;

async function body(req, max = DOC_MAX) {
  const t = await req.text(); if (t.length > max) no(413, 'too_large', 'Das ist zu groß.');
  let x; try { x = JSON.parse(t); } catch { bad(); }
  return x && typeof x === 'object' && !Array.isArray(x) ? x : bad();
}
const text = (v, label, max = 80) => { const s = typeof v === 'string' ? v.trim() : ''; if (!s || s.length > max) bad(`Bitte ausfüllen: ${label}.`); return s; };
const loginName = (v) => { const s = String(v ?? '').trim().toLowerCase(); if (!/^[a-z0-9._-]{2,40}$/.test(s)) bad('Der Benutzername braucht 2 bis 40 Zeichen: a–z, Ziffern, Punkt, Binde- oder Unterstrich.'); return s; };
const keyOf = (v) => (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : bad());
const roleOf = (v) => (ROLES.includes(v) ? v : bad());
const shown = (u) => ({ id: u.id, login: u.login, name: u.name, role: u.role, active: !!u.active, fresh: !!u.fresh, seen: u.seen || null });

// ---- Schutz gegen Durchprobieren: 8 Fehler je Gerät und Name, 60 je Name, dann 15 Minuten Pause
async function guarded(db, limits, check) {
  const now = Date.now(), full = async (more) => { for (const [key, max] of limits) { const t = await one(db, 'SELECT n, until FROM tries WHERE key = ?', key); if (t && t.until > now && t.n >= max + more) no(429, 'locked', 'Zu viele Fehlversuche. Bitte in 15 Minuten noch einmal versuchen.'); } };
  await full(0);
  // erst zählen, dann prüfen: gleichzeitige Versuche rutschen so nicht durch
  await db.batch(limits.map(([key]) => db.prepare('INSERT INTO tries (key, n, until) VALUES (?1, 1, ?2) ON CONFLICT (key) DO UPDATE SET n = CASE WHEN until > ?3 THEN n + 1 ELSE 1 END, until = ?2').bind(key, now + 900000, now)));
  await full(1);
  const r = await check(); if (!r) return null;
  await db.batch([...limits.map(([key]) => db.prepare('DELETE FROM tries WHERE key = ?').bind(key)), db.prepare('DELETE FROM tries WHERE until < ?').bind(now), db.prepare('DELETE FROM sessions WHERE until < ?').bind(now)]);
  return r;
}
async function open(db, user) { // neue Sitzung
  const token = random();
  await db.batch([db.prepare('INSERT INTO sessions (hash, user, until) VALUES (?, ?, ?)').bind(await sha(token), user.id, Date.now() + DAYS * DAY), db.prepare('UPDATE users SET seen = ? WHERE id = ?').bind(Date.now(), user.id)]);
  return reply({ user: shown(user) }, 200, { 'set-cookie': `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${DAYS * 86400}` });
}
const tokenOf = (req) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
async function whoami(db, req) {
  const token = tokenOf(req); if (!token) return null;
  return one(db, 'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ? AND s.until > ? AND u.active = 1', await sha(token), Date.now());
}

// ---- Was ein Fahrer an einem Behälter ändern darf: laden, zurücknehmen, Schaden eintragen, eigene letzte Buchung zurücknehmen
const flat = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const equal = (a, b) => flat(a) === flat(b), time = (v) => Number.isSafeInteger(v) && v > 0, words = (v, max) => typeof v === 'string' && v.length <= max;
const without = (o, keys) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !keys.includes(k)));
const only = (o, keys) => !!o && typeof o === 'object' && Object.keys(o).every((k) => keys.includes(k));
export function driverMay(old, next, who) {
  const free = ['state', 'trips', 'log', 'damages'];
  if (!equal(without(old, free), without(next, free))) return false;
  if (![next.trips, next.log].every(Array.isArray)) return false;
  // Verlauf: genau ein neuer Eintrag, alles Bisherige unverändert
  const e = next.log.at(-1);
  if (next.log.length !== old.log.length + 1 || !equal(next.log.slice(0, -1), old.log) || !only(e, ['at', 'what', 'reason', 'by']) || !time(e.at) || !words(e.what, 200) || (e.reason !== undefined && !words(e.reason, 500))) return false;
  // Schäden: höchstens ein neuer Eintrag
  const was = old.damages || [], now = next.damages || [], d = now.length > was.length ? now.at(-1) : null;
  if (!Array.isArray(now) || now.length > was.length + 1 || !equal(now.slice(0, was.length), was) || now.length < was.length) return false;
  if (d && !(only(d, ['at', 'text', 'photos', 'custId', 'lid']) && (d.lid === undefined || d.lid === true) && time(d.at) && words(d.text, 500) && Array.isArray(d.photos) && d.photos.length <= 6 && d.photos.every((p) => /^[0-9a-f]{32}$/.test(p)) && (d.custId ?? null) === (old.trips.at(-1)?.custId ?? null) && next.state === 'gesperrt')) return false;
  // Umläufe: keine neuen, nur Laden und Rückgabe am letzten
  if (next.trips.length !== old.trips.length || !equal(next.trips.slice(0, -1), old.trips.slice(0, -1))) return false;
  const a = old.trips.at(-1), b = next.trips.at(-1), marks = ['loadedAt', 'end', 'endAt'];
  if (a && (!equal(without(a, marks), without(b, marks)) || (b.loadedAt !== undefined && !time(b.loadedAt)) || (b.endAt !== undefined && !time(b.endAt)))) return false;
  const undo = old.log.at(-1)?.by === who, trip = equal(a, b);
  if (old.state === 'kunde' && next.state === 'kunde') return !a.end && !b.end && (a.loadedAt ? undo && !b.loadedAt : !!b.loadedAt);
  if (old.state === 'kunde') return ['frei', 'gesperrt'].includes(next.state) && b.end === 'zurueck' && time(b.endAt) && b.loadedAt === a.loadedAt;
  if (['frei', 'gesperrt'].includes(old.state) && next.state === 'kunde') return undo && a?.end === 'zurueck' && !b.end && !b.endAt && b.loadedAt === a.loadedAt;
  return ['frei', 'gesperrt'].includes(old.state) && next.state === 'gesperrt' && trip && !!d;
}
// Wer gebucht hat, trägt der Server ein, nicht das Gerät.
function sign(old, next, who) {
  if (!Array.isArray(next.log)) bad();
  const n = old?.log.length || 0;
  next.log = next.log.map((e, i) => ({ ...without(e, ['by']), ...(i < n ? (old.log[i].by ? { by: old.log[i].by } : {}) : { by: who }) }));
  return next;
}

async function api(req, env, path) {
  const db = env.DB, m = req.method, ip = req.headers.get('cf-connecting-ip') || 'lokal', url = new URL(req.url), now = Date.now();
  if (m !== 'GET' && req.headers.get('origin') !== url.origin) no(403, 'forbidden', 'Diese Anfrage kam von einer fremden Seite.');
  await prepare(db);
  const at = `${m} ${path}`;

  if (at === 'POST setup') {
    const b = await body(req), code = env.SETUP_CODE || '';
    if (code.length < 8) no(503, 'no_code', 'Auf dem Server ist noch kein Einrichtungscode hinterlegt.');
    const user = { id: random(16), login: loginName(b.login), name: text(b.name, 'Name'), role: 'admin', active: 1, fresh: 0 }, salt = random(16), hash = await seal(salt, keyOf(b.key));
    if (!(await guarded(db, [['setup|' + ip, 8]], async () => same(await sha(String(b.code ?? '').trim()), await sha(code))))) no(401, 'wrong', 'Der Einrichtungscode stimmt nicht.');
    if (!(await run(db, "INSERT INTO users (id, login, name, role, salt, hash, active, fresh) SELECT ?, ?, ?, 'admin', ?, ?, 1, 0 WHERE NOT EXISTS (SELECT 1 FROM users)", user.id, user.login, user.name, salt, hash))) no(409, 'done', 'Rundlauf ist schon eingerichtet. Bitte anmelden.');
    return open(db, user);
  }
  if (at === 'POST login') {
    const b = await body(req), login = String(b.login ?? '').trim().toLowerCase().slice(0, 60), key = keyOf(b.key);
    const user = await guarded(db, [[`login|${login}|${ip}`, 8], [`login|${login}`, 60]], async () => { const u = await one(db, 'SELECT * FROM users WHERE login = ?', login), ok = same(await seal(u?.salt || 'niemand', key), u?.hash || ''); return ok && u.active ? u : null; });
    return user ? open(db, user) : no(401, 'wrong', 'Benutzername oder Passwort stimmt nicht.');
  }
  const me = await whoami(db, req);
  if (at === 'GET me') return reply({ user: me ? shown(me) : null, setup: !me && !(await one(db, 'SELECT 1 AS x FROM users LIMIT 1')) });
  if (at === 'POST logout') { await run(db, 'DELETE FROM sessions WHERE hash = ?', await sha(tokenOf(req))); return reply({}, 200, { 'set-cookie': `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` }); }
  if (!me) no(401, 'signed_out', 'Bitte neu anmelden.');
  if (at === 'POST password') {
    const b = await body(req), old = keyOf(b.old), key = keyOf(b.key);
    if (!(await guarded(db, [['pw|' + me.id, 8]], async () => same(await seal(me.salt, old), me.hash)))) no(403, 'wrong', 'Das bisherige Passwort stimmt nicht.');
    if (old === key) bad('Bitte ein anderes Passwort als bisher wählen.');
    const salt = random(16);
    await db.batch([db.prepare('UPDATE users SET salt = ?, hash = ?, fresh = 0 WHERE id = ?').bind(salt, await seal(salt, key), me.id), db.prepare('DELETE FROM sessions WHERE user = ? AND hash <> ?').bind(me.id, await sha(tokenOf(req)))]);
    return reply({});
  }
  if (me.fresh) no(403, 'fresh', 'Bitte zuerst ein eigenes Passwort wählen.');
  const office = me.role !== 'fahrer', [top, a, b] = path.split('/');

  // ---- Zugänge: nur Admins
  if (top === 'users') {
    if (me.role !== 'admin') forbidden();
    if (m === 'GET' && !a) return reply({ users: (await all(db, 'SELECT * FROM users ORDER BY name COLLATE NOCASE')).map(shown) });
    if (m === 'POST' && !a) {
      const x = await body(req), salt = random(16), id = random(16);
      const ok = await run(db, 'INSERT OR IGNORE INTO users (id, login, name, role, salt, hash) VALUES (?, ?, ?, ?, ?, ?)', id, loginName(x.login), text(x.name, 'Name'), roleOf(x.role), salt, await seal(salt, keyOf(x.key)));
      if (!ok) no(409, 'taken', 'Diesen Benutzernamen gibt es schon.');
      return reply({ id }, 201);
    }
    const u = a && (await one(db, 'SELECT * FROM users WHERE id = ?', a)); if (!u) no(404, 'not_found', 'Diesen Zugang gibt es nicht mehr.');
    const other = "EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND active = 1 AND id <> ?)", last = () => no(409, 'last_admin', 'Mindestens ein aktiver Admin muss bleiben.');
    if (m === 'PUT') {
      const x = await body(req), role = roleOf(x.role), active = x.active ? 1 : 0;
      if (!(await run(db, `UPDATE users SET name = ?, role = ?, active = ? WHERE id = ? AND (${role === 'admin' && active ? '1 OR ' : "role <> 'admin' OR active = 0 OR "}${other})`, text(x.name, 'Name'), role, active, a, a))) last();
      if (x.key) { const salt = random(16); await run(db, 'UPDATE users SET salt = ?, hash = ?, fresh = ? WHERE id = ?', salt, await seal(salt, keyOf(x.key)), a === me.id ? 0 : 1, a); }
      if (x.key || !active) await run(db, 'DELETE FROM sessions WHERE user = ? AND hash <> ?', a, a === me.id && active ? await sha(tokenOf(req)) : '');
      return reply({});
    }
    if (m === 'DELETE') { if (a === me.id) no(409, 'self', 'Den eigenen Zugang kannst du nicht löschen.'); if (!(await run(db, `DELETE FROM users WHERE id = ? AND (role <> 'admin' OR active = 0 OR ${other})`, a, a))) last(); await run(db, 'DELETE FROM sessions WHERE user = ?', a); return reply({}); }
  }

  // ---- Daten: alles seit einem Stand, einzelne Einträge lesen und schreiben
  if (at === 'GET data') {
    const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
    const [rows, meta] = await db.batch([db.prepare(`SELECT col, id, json, rev, gone FROM docs WHERE rev > ?${since ? '' : ' AND gone = 0'}`).bind(since), db.prepare('SELECT rev FROM meta')]);
    return reply({ rev: meta.results[0].rev, role: me.role, docs: rows.results.map((r) => ({ path: `${r.col}/${r.id}`, rev: r.rev, doc: r.gone ? null : JSON.parse(r.json) })) });
  }
  if (top === 'docs') {
    if (!LISTS.includes(a) || !/^[\w-]{1,80}$/.test(b || '')) bad();
    const row = await one(db, 'SELECT json, rev, gone FROM docs WHERE col = ? AND id = ?', a, b), old = row && !row.gone ? JSON.parse(row.json) : null;
    if (m === 'GET') return reply({ doc: old, rev: row?.rev || 0 });
    if (!office && (a !== 'assets' || m !== 'PUT' || !old)) forbidden();
    const clash = () => no(409, 'conflict', 'Dieser Eintrag wurde gerade auf einem anderen Gerät geändert.');
    // Geschrieben wird nur, wenn der Eintrag noch auf dem gelesenen Stand ist.
    const write = async (json, gone, rev) => {
      const next = '(SELECT rev FROM meta)', r = await db.batch([db.prepare('UPDATE meta SET rev = rev + 1'), row ? db.prepare(`UPDATE docs SET json = ?, gone = ?, rev = ${next} WHERE col = ? AND id = ? AND rev = ?`).bind(json, gone, a, b, rev) : db.prepare(`INSERT OR IGNORE INTO docs (json, gone, rev, col, id) VALUES (?, ?, ${next}, ?, ?)`).bind(json, gone, a, b), db.prepare('SELECT rev FROM meta')]);
      return r[1].meta.changes ? r[2].results[0].rev : clash();
    };
    if (m === 'PUT') {
      const x = await body(req); if (x.rev !== undefined && x.rev !== (row?.rev || 0)) clash();
      let doc = x.doc; if (!doc || typeof doc !== 'object' || Array.isArray(doc)) bad();
      if (a === 'assets') { const was = old && modern(old); doc = sign(was, doc, me.name); if (!office && !driverMay(was, doc, me.name)) forbidden(); }
      return reply({ rev: await write(JSON.stringify(doc), 0, row?.rev), doc });
    }
    if (m === 'DELETE') { if (old) await write('null', 1, row.rev); return reply({}); }
  }

  // ---- Fotos: verkleinerte JPEGs direkt in der Datenbank
  if (at === 'POST photos') {
    if (Number(req.headers.get('content-length')) > PHOTO_MAX) no(413, 'too_large', 'Das Foto ist zu groß.');
    const data = await req.arrayBuffer(), v = new Uint8Array(data); if (v.length > PHOTO_MAX) no(413, 'too_large', 'Das Foto ist zu groß.');
    if (v[0] !== 0xff || v[1] !== 0xd8 || v[2] !== 0xff) no(415, 'unsupported_type', 'Dieses Bildformat geht nicht.');
    const id = random(16); await run(db, 'INSERT INTO photos (id, user, at, data) VALUES (?, ?, ?, ?)', id, me.id, now, data); return reply({ id }, 201);
  }
  if (top === 'photos' && a) {
    if (m === 'DELETE') { if (!office) forbidden(); await run(db, 'DELETE FROM photos WHERE id = ?', a); return reply({}); }
    const p = m === 'GET' && (await one(db, 'SELECT data FROM photos WHERE id = ?', a)); if (!p) no(404, 'not_found', 'Dieses Foto gibt es nicht mehr.');
    return new Response(new Uint8Array(p.data), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'" } });
  }
  no(404, 'not_found', 'Das gibt es hier nicht.');
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env, path.slice(5)); }
    catch (e) { if (e instanceof Refuse) return reply({ code: e.code, message: e.message }, e.status); console.error(e); return reply({ code: 'unavailable', message: 'Der Server ist gerade nicht erreichbar.' }, 500); }
  },
};
