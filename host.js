// Worauf die Anwendung läuft: als Seite in Claude, auf dem eigenen Server mit Anmeldung oder als Vorschau.
// Der eigene Server wird hier in dieselbe Form gebracht wie die Datenbank in Claude.
import { RuleError } from './core.js';

export let host = null; // { use(name) }, auf dem eigenen Server zusätzlich { server: true, user, setup, … }
export async function findHost() {
  if (window.claude?.use) return (host = window.claude);
  const r = await fetch('/api/me', { cache: 'no-store' }).catch(() => null);
  // Testversion ohne Server. Das wird gemerkt, damit sie auch ohne Internet startet.
  const note = 'rundlauf-ohne-server', alone = r?.status === 404 || (r?.ok && !r.headers.get('content-type')?.includes('json'));
  try { if (alone) localStorage.setItem(note, '1'); else if (r) localStorage.removeItem(note); else if (localStorage.getItem(note)) return null; } catch { /* nicht verfügbar */ }
  if (alone) return null;
  if (!r?.ok) throw new Error('Der Server ist gerade nicht erreichbar. Bitte die Seite neu laden.');
  return (host = { server: true, ...(await r.json()), ...actions, use: async (n) => parts[n] || null, photo: (id) => '/api/photos/' + id });
}

async function call(method, path, data, raw) {
  let r; try { r = await fetch('/api/' + path, { method, cache: 'no-store', body: raw || (data ? JSON.stringify(data) : undefined) }); }
  catch { throw Object.assign(new Error('Keine Verbindung zum Server.'), { code: 'unavailable' }); }
  const x = await r.json().catch(() => ({}));
  if (r.ok) return x;
  if (['signed_out', 'fresh'].includes(x.code)) location.reload(); // Sitzung beendet: zurück zur Anmeldung
  throw Object.assign(new Error(x.message || 'Der Server ist gerade nicht erreichbar.'), { code: x.code || 'unavailable' });
}
// Meldungen des Servers bei Anmeldung und Zugängen direkt anzeigen
const told = (p) => p.catch((e) => { throw new RuleError(e.code, e.message); });
// Das Passwort verlässt das Gerät nie. Verschickt wird nur ein aufwendig daraus berechneter Schlüssel.
async function stretch(login, password) {
  const e = new TextEncoder(), k = await crypto.subtle.importKey('raw', e.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: e.encode('rundlauf:' + login.trim().toLowerCase()), iterations: 600000 }, k, 256);
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const actions = {
  login: async (login, pw) => told(call('POST', 'login', { login, key: await stretch(login, pw) })),
  firstAdmin: async (x, pw) => told(call('POST', 'setup', { ...x, key: await stretch(x.login, pw) })),
  password: async (old, pw) => told(call('POST', 'password', { old: await stretch(host.user.login, old), key: await stretch(host.user.login, pw) })),
  logout: () => told(call('POST', 'logout')),
  users: async () => (await told(call('GET', 'users'))).users,
  saveUser: async (u, pw) => told(call(u.id ? 'PUT' : 'POST', u.id ? 'users/' + u.id : 'users', { ...u, key: pw ? await stretch(u.login, pw) : undefined })),
  dropUser: (id) => told(call('DELETE', 'users/' + id)),
};

// ---- Daten: regelmäßig nachfragen, was sich seit dem letzten Stand geändert hat
const docs = new Map(), subs = []; // Pfad -> { rev, doc }
let since = 0, loaded = false, timer = 0, busy = null, again = false, active = Date.now();
const snap = (path, doc) => ({ id: path.slice(path.indexOf('/') + 1), exists: !!doc, data: () => doc, metadata: { fromCache: false } });
const tell = (s) => s.next({ docs: [...docs].filter(([p, x]) => x.doc && p.startsWith(s.list + '/')).map(([p, x]) => snap(p, x.doc)), metadata: { fromCache: false } });
function take(path, rev, doc) { const x = docs.get(path); if (x && x.rev >= rev) return false; docs.set(path, { rev, doc }); return true; }
async function pull() {
  if (busy) { again = true; return busy; }
  clearTimeout(timer);
  busy = (async () => {
    try {
      const r = await call('GET', 'data?since=' + since), hit = new Set(r.docs.filter((d) => take(d.path, d.rev, d.doc)).map((d) => d.path.split('/')[0]));
      if (r.role !== host.user.role) return location.reload();
      since = r.rev; if (hit.size) active = Date.now();
      for (const s of subs) if (!loaded || hit.has(s.list)) tell(s);
      loaded = true;
    } catch (e) { console.warn(e.message); }
  })();
  await busy; busy = null;
  if (again) { again = false; return pull(); }
  // Solange gearbeitet wird, alle 5 Sekunden, sonst seltener, im Hintergrund gar nicht
  if (!document.hidden) timer = setTimeout(pull, Date.now() - active < 120000 ? 5000 : 30000);
}
function subscribe(list, next) { const s = { list, next }; subs.push(s); if (loaded) tell(s); else pull(); }
const watch = () => { document.addEventListener('visibilitychange', () => { if (!document.hidden) { active = Date.now(); pull(); } }); addEventListener('pointerdown', () => { const idle = Date.now() - active > 120000; active = Date.now(); if (idle) pull(); }); };
let watching = false;
const doc = (path) => {
  let rev; // der gelesene Stand: Der Server lehnt ab, wenn inzwischen jemand anderes geschrieben hat
  return {
    acquire: async () => ({ acquired: true }),
    get: async () => { const r = await call('GET', 'docs/' + path); rev = r.rev; return snap(path, r.doc); },
    set: async (x) => { const r = await call('PUT', 'docs/' + path, { doc: x, rev }); rev = r.rev; take(path, r.rev, r.doc); active = Date.now(); pull(); },
    delete: async () => { await call('DELETE', 'docs/' + path); pull(); },
  };
};
const parts = {
  db: { doc, collection: (n) => ({ onSnapshot: (f) => { if (!watching) { watching = true; watch(); } subscribe(n, f); } }) },
  assets: { upload: (blob) => call('POST', 'photos', null, blob), delete: (id) => call('DELETE', 'photos/' + id) },
  user: { canEdit: async () => host.user.role !== 'fahrer' },
};
