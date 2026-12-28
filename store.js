// Daten: gemeinsame Datenbank oder, ohne Server, nur auf diesem Gerät (Testversion).
import { RuleError, modern } from './core.js';
import { host } from './host.js';
import * as device from './device.js';
// meals und orders stammen aus früheren Fassungen und werden nicht mehr angezeigt oder angelegt.
const NAMES = ['types', 'customers', 'meals', 'assets', 'orders', 'settings'];
export const data = Object.fromEntries(NAMES.map((n) => [n, []]));
export const status = { mode: 'laden', message: '' };
let db = null, changed = () => {};
const me = crypto.randomUUID(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const settings = () => data.settings.find((s) => s.id === 'app') || { returnDays: 3 };
export const by = (list, id) => data[list].find((x) => x.id === id);

export async function start(onChange, sample) {
  changed = onChange;
  db = host ? await host.use('db') : null;
  if (!db) { const kept = await device.open(); Object.assign(data, kept || sample()); status.mode = 'vorschau'; if (!kept) await device.keep(data); return changed(); }
  const ready = new Set(), late = setTimeout(() => { status.message = 'Die Daten sind gerade nicht erreichbar. Es wird weiter versucht.'; changed(); }, 10000);
  for (const n of NAMES) {
    db.collection(n).onSnapshot((s) => {
      data[n] = s.docs.map((d) => up(n, { ...d.data(), id: d.id }));
      if (!s.metadata.fromCache) ready.add(n);
      if (ready.size === NAMES.length && status.mode !== 'bereit') { clearTimeout(late); status.mode = 'bereit'; status.message = ''; }
      changed();
    }, (e) => { clearTimeout(late); status.message = 'Die Verbindung zu den Daten wurde beendet. Bitte die Seite neu laden.'; console.error(e); changed(); });
  }
}
const up = (n, x) => (n === 'assets' ? modern(x) : x); // alte Zustände schon beim Lesen übersetzen
const strip = ({ id, ...rest }) => rest;
async function again(fn) { // vorübergehende Störung: mit wachsendem Abstand erneut versuchen
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i > 3 || !['unavailable', 'resource_exhausted'].includes(e.code)) throw e; await wait(500 * 2 ** i * (0.6 + Math.random() * 0.8)); }
  }
}
function local(n, id, doc) { const l = data[n].filter((x) => x.id !== id); data[n] = doc ? [...l, { ...doc, id }].sort((a, b) => (a.id < b.id ? -1 : 1)) : l; }
const mustBeReady = () => { if (status.mode === 'laden') throw new RuleError('LADEN', 'Die Daten werden noch geladen.'); };

export async function save(n, id, doc) {
  mustBeReady();
  if (db) await again(() => db.doc(`${n}/${id}`).set(strip(doc)));
  local(n, id, strip(doc)); if (!db) await device.keep(data); changed();
}
export async function remove(n, id) { mustBeReady(); if (db) await again(() => db.doc(`${n}/${id}`).delete()); local(n, id, null); if (!db) await device.keep(data); changed(); }

// Wer warten muss, prüft dabei die Regel schon am aktuellen Stand und bekommt eine Absage sofort.
async function lock(path, probe) {
  for (let i = 0; i < 16; i++) {
    if ((await again(() => db.doc(path).acquire({ holder: me, ttlMs: 6000 }))).acquired) return;
    await wait(500); await probe?.();
  }
  throw new RuleError('BELEGT', 'Dieser Eintrag wird gerade auf einem anderen Gerät gebucht. Bitte noch einmal versuchen.');
}
async function fresh(ref) {
  for (let i = 0; i < 4; i++) { const s = await again(() => ref.get()); if (!s.metadata.fromCache) return s.exists ? JSON.parse(JSON.stringify(s.data())) : null; await wait(400); }
  throw new RuleError('OFFLINE', 'Keine Verbindung. Es wurde nichts gebucht.');
}
async function write(ref, doc) { // Kurze Störung: denselben Stand noch einmal schreiben, aber nur solange die Sperre sicher hält.
  for (const began = Date.now(); ;) { try { return await ref.set(doc); } catch (e) { if (!['unavailable', 'resource_exhausted'].includes(e.code) || Date.now() - began > 1500) throw e; await wait(400); } }
}
// Buchung: Eintrag sperren, frisch lesen, Regel anwenden, einmal schreiben.
const queues = new Map();
export function change(n, id, fn) {
  const key = n + '/' + id, run = async () => {
    mustBeReady();
    if (!db) { const next = await fn(by(n, id)); local(n, id, strip(next)); await device.keep(data); changed(); return next; }
    const ref = db.doc(key), read = async () => { const now = await fresh(ref); if (!now) throw new RuleError('WEG', 'Dieser Eintrag ist nicht mehr vorhanden.'); return up(n, now); };
    await lock(key, async () => { await fn({ ...(await read()), id }); });
    // Hat jemand anderes dazwischen geschrieben, wird frisch gelesen und die Regel neu geprüft.
    let next;
    for (let i = 0; ; i++) {
      next = await fn({ ...(await read()), id });
      try { await write(ref, strip(next)); break; } catch (e) { if (e.code !== 'conflict' || i > 5) throw e; await wait(100 + Math.random() * 300); }
    }
    local(n, id, strip(next)); changed();
    return next;
  };
  const p = (queues.get(key) || Promise.resolve()).catch(() => {}).then(run);
  queues.set(key, p);
  return p;
}
export async function each(list, fn, width = 4) { // mehrere Buchungen, jede für sich gültig
  const errors = []; let done = 0; const q = [...list];
  await Promise.all(Array.from({ length: width }, async () => { while (q.length) { const x = q.shift(); try { await fn(x); done++; } catch (e) { errors.push(e); } } }));
  return { done, errors };
}
export async function loadSample(s) { const jobs = []; for (const n of Object.keys(s)) for (const x of s[n]) jobs.push([n, x]); return each(jobs, ([n, x]) => save(n, x.id, x)); }
export async function clearSample() { const jobs = NAMES.flatMap((n) => data[n].filter((x) => x.id.startsWith('bsp-')).map((x) => [n, x.id])); return each(jobs, ([n, id]) => remove(n, id)); }
