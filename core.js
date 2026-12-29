// Fachregeln ohne Oberfläche und ohne Datenbank.
// Jeder Behälter trägt seine Umläufe (trips) selbst. Eine Lieferung ist alles, was ein Kunde
// an einem Tag bekommen hat, und wird daraus berechnet. So ist jede Buchung ein Schreibvorgang.

export const STATES = { frei: 'Im Lager', kunde: 'Beim Kunden', gesperrt: 'Beschädigt', verloren: 'Verloren', aussortiert: 'Aussortiert' };
// Einträge aus früheren Fassungen (Packen, Transport, Reinigung) auf die heutigen Zustände bringen.
export const modern = (a) => (STATES[a.state] ? a : { ...a, state: ['unterwegs', 'rueckweg'].includes(a.state) ? 'kunde' : 'frei', trips: a.trips.filter((t) => t.outAt) });

export class RuleError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new RuleError(code, message); };
const need = (reason) => (reason || '').trim() || fail('GRUND_FEHLT', 'Bitte einen Grund angeben.');
const copy = (x) => JSON.parse(JSON.stringify(x));

// ---- Kennungen und Datum
export const uid = () => crypto.randomUUID().replaceAll('-', '');
export const assetToken = () => 'A.' + uid();
export const norm = (code) => String(code || '').trim().toUpperCase();
export const day = (d = new Date()) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
export const addDays = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); return day(new Date(y, m - 1, d + n)); };
export const nextNo = (list, prefix, width = 4) =>
  prefix + String(1 + Math.max(0, ...list.filter((x) => x.no?.startsWith(prefix)).map((x) => parseInt(x.no.slice(prefix.length), 10) || 0))).padStart(width, '0');

// ---- Behälter
export const newAsset = ({ no, typeId, custId = null, alias = [], now = Date.now() }) => ({
  no, typeId, custId, alias: alias.map(norm).filter(Boolean), tokens: [assetToken()], revoked: [],
  state: 'frei', note: '', trips: [],
  log: [{ at: now, what: 'Registriert' }],
});
export const trip = (a) => a.trips.at(-1);
export const openTrip = (a) => { const t = trip(a); return t && t.outAt && !t.end ? t : null; };
export const isOverdue = (a, today = day()) => { const t = openTrip(a); return !!t && t.due < today; };

export function findAsset(assets, code) {
  const c = norm(code);
  if (!c) return null;
  const hit = assets.find((a) => norm(a.no) === c || a.alias.includes(c) || a.tokens.some((t) => norm(t) === c));
  if (hit) return hit;
  if (assets.some((a) => a.revoked.some((t) => norm(t) === c))) fail('CODE_GESPERRT', 'Dieser Aufkleber wurde ersetzt und ist gesperrt.');
  return null;
}
export const codeTaken = (assets, code) => {
  const c = norm(code);
  return assets.some((a) => [a.no, ...a.alias, ...a.tokens, ...a.revoked].some((x) => norm(x) === c));
};

export const rootId = (customers, id) => {
  const seen = new Set();
  for (let c = customers.find((x) => x.id === id); c?.parentId && !seen.has(c.id); c = customers.find((x) => x.id === c.parentId)) { seen.add(c.id); id = c.parentId; }
  return id;
};
export const family = (customers, id) => customers.filter((c) => { // Kunde samt Untereinheiten
  const seen = new Set();
  for (let x = c; x && !seen.has(x.id); x = customers.find((y) => y.id === x.parentId)) { if (x.id === id) return true; seen.add(x.id); }
  return false;
}).map((c) => c.id);

function step(a, from, to, what, extra = {}, now = Date.now()) {
  if (!from.includes(a.state)) fail('STATUS', `${a.no} ist gerade „${STATES[a.state]}“. Das geht hier nicht.`);
  const n = copy(a);
  n.state = to;
  n.log.push({ at: now, what, ...extra });
  return n;
}

const nameOf = (customers, id) => customers.find((x) => x.id === id)?.name || 'einem anderen Kunden';
// Behälter an einen Kunden ausgeben. Damit gehört er zur heutigen Lieferung dieses Kunden.
export function issue(a, { custId, customers, type, settings, exception, now = Date.now() }) {
  const to = customers.find((x) => x.id === custId) || fail('PFLICHT', 'Bitte zuerst einen Kunden wählen.');
  const t = openTrip(a);
  if (t?.custId === custId) fail('SCHON_DA', `${a.no} ist schon bei ${to.name} eingetragen. Es ist nichts doppelt passiert.`);
  if (t) fail('OFFENER_UMLAUF', `${a.no} ist noch bei ${nameOf(customers, t.custId)} eingetragen. Bitte zuerst zurücknehmen.`);
  const own = !a.custId || rootId(customers, a.custId) === rootId(customers, custId), why = (exception || '').trim();
  if (!own && !why) fail('FREMDER_KUNDE', `${a.no} gehört fest zu ${nameOf(customers, a.custId)}.`);
  const n = step(a, ['frei'], 'kunde', `Ausgegeben an ${to.name}`, own ? {} : { reason: why }, now);
  n.trips.push({ custId, outAt: now, due: dueDate(day(now), { custId, customers, type, settings }) });
  return n;
}
export function dueDate(date, { custId, customers, type, settings }) { // Kunde > Typ > Standard
  const c = customers.find((x) => x.id === custId);
  return addDays(date, [c?.returnDays, type?.returnDays, settings?.returnDays, 3].find((x) => Number.isInteger(x)));
}
// custIds: nur annehmen, wenn der Behälter bei einem dieser Kunden eingetragen ist.
export function giveBack(a, { damaged = false, custIds, now = Date.now() } = {}) {
  if (a.state === 'frei') fail('SCHON_ZURUECK', `${a.no} ist schon im Lager.`);
  if (a.state !== 'kunde') fail('KEIN_UMLAUF', `${a.no} ist bei keinem Kunden eingetragen (${STATES[a.state]}).`);
  if (custIds && !custIds.includes(trip(a).custId)) fail('ANDERER_KUNDE', `${a.no} ist bei einem anderen Kunden eingetragen.`);
  const n = step(a, ['kunde'], damaged ? 'gesperrt' : 'frei', damaged ? 'Beschädigt zurückgenommen' : 'Zurückgenommen', {}, now);
  Object.assign(trip(n), { end: 'zurueck', endAt: now });
  return n;
}
// Der Fahrer prüft beim Beladen, ob alles dabei ist, was der Kunde bekommt. d: die Lieferung
export function loadUp(a, d, { customers, now = Date.now() }) {
  const t = openTrip(a);
  if (!t) fail('NICHT_DABEI', `${a.no} gehört nicht zu dieser Lieferung. Bitte im Betrieb nachfragen.`);
  if (t.custId !== d.custId || day(t.outAt) !== d.date) fail('NICHT_DABEI', `${a.no} gehört nicht zu dieser Lieferung, sondern zu ${nameOf(customers, t.custId)}.`);
  if (t.loadedAt) fail('SCHON_GELADEN', `${a.no} ist schon geladen. Es ist nichts doppelt passiert.`);
  const n = step(a, ['kunde'], 'kunde', 'Vom Fahrer geladen', {}, now);
  trip(n).loadedAt = now;
  return n;
}
export const damage = (a, reason, now) => step(a, ['frei'], 'gesperrt', 'Als beschädigt gesperrt', { reason: need(reason) }, now);
export function repair(a, reason, now = Date.now()) {
  const n = step(a, ['gesperrt'], 'frei', 'Wieder freigegeben', { reason: need(reason) }, now);
  if (n.damages) n.damages = n.damages.map((d) => (d.doneAt ? d : { ...d, doneAt: now }));
  return n;
}
// Schaden mit Text und Fotos festhalten. Ein noch nutzbarer Behälter wird dabei gesperrt,
// einer beim Kunden zugleich zurückgenommen.
export function report(a, { text = '', photos = [], lid = false, now = Date.now() }) { // lid: Deckel fehlt
  text = text.trim();
  if (!text && !photos.length && !lid) fail('PFLICHT', 'Bitte ein Foto machen oder den Schaden kurz beschreiben.');
  const what = 'Schaden festgehalten', n = a.state === 'kunde' ? giveBack(a, { damaged: true, now }) : a.state === 'frei' ? step(a, ['frei'], 'gesperrt', 'Als beschädigt gesperrt', {}, now) : step(a, ['gesperrt'], 'gesperrt', what, {}, now);
  if (lid && !text && !photos.length) n.log.at(-1).what = a.state === 'kunde' ? 'Ohne Deckel zurückgenommen' : 'Deckel fehlt, gesperrt';
  if (text) n.log.at(-1).reason = text;
  n.damages = [...(n.damages || []), { at: now, text, photos, custId: trip(n)?.custId || null, ...(lid ? { lid: true } : {}) }];
  return n;
}
export const openReports = (a) => (a.damages || []).filter((d) => !d.doneAt);
// Fehlt nur der Deckel, soll der Behälter nicht als beschädigt erscheinen.
export function statusOf(a) {
  const l = openReports(a);
  return a.state === 'gesperrt' && l.length && l.every((d) => d.lid && !d.text && !d.photos.length) ? 'Deckel fehlt' : STATES[a.state];
}
export function dropReport(a, at, now = Date.now()) {
  const n = copy(a);
  n.damages = (n.damages || []).filter((d) => d.at !== at);
  for (const e of n.log) if (e.at === at) delete e.reason; // der Text soll auch im Verlauf weg sein
  n.log.push({ at: now, what: 'Schadenseintrag entfernt' });
  return n;
}
export const retire = (a, reason, now) => step(a, ['frei', 'gesperrt'], 'aussortiert', 'Aussortiert', { reason: need(reason) }, now);
// Scan ohne Kunde: Was draußen ist, kommt zurück. Die Sperre schützt frisch Ausgegebenes vor einem Doppelscan.
export const LOCK_MS = 10000;
export function scanBack(a, { damaged = false, now = Date.now() } = {}) {
  if (Math.abs(now - a.log.at(-1).at) < LOCK_MS) fail('GERADE_GEBUCHT', `${a.no} wurde gerade erst gebucht. Es ist nichts doppelt passiert.`);
  if (damaged && a.state === 'frei') return damage(a, 'Beim Scannen gemeldet', now);
  if (a.state === 'verloren') fail('STATUS', `${a.no} ist als verloren gebucht. Öffne den Behälter und wähle „Wiedergefunden“.`);
  return giveBack(a, { damaged, now });
}
// Macht genau die letzte Buchung rückgängig. Beide Einträge bleiben im Verlauf stehen.
export function undo(a, before, after, now = Date.now()) {
  const last = after.log.at(-1), cur = a.log.at(-1);
  if (a.log.length !== after.log.length || cur.at !== last.at || cur.what !== last.what) fail('ZU_SPAET', `${a.no} wurde inzwischen weiter gebucht. Rückgängig geht nicht mehr.`);
  return { ...copy(before), log: [...copy(a.log), { at: now, what: `Rückgängig gemacht: ${last.what}` }] };
}
export function lose(a, reason, now = Date.now()) {
  const n = step(a, ['kunde'], 'verloren', 'Verlust bestätigt', { reason: need(reason) }, now);
  Object.assign(trip(n), { end: 'verloren', endAt: now });
  return n;
}
export function recover(a, reason, now = Date.now()) {
  const n = step(a, ['verloren'], 'frei', 'Wiedergefunden', { reason: need(reason) }, now);
  trip(n).foundAt = now;
  return n;
}
export function assign(a, custId, customerName, reason, now = Date.now()) {
  if (openTrip(a)) fail('OFFENER_UMLAUF', `${a.no} ist gerade im Umlauf und kann nicht neu zugeordnet werden.`);
  const n = copy(a);
  n.custId = custId || null;
  n.log.push({ at: now, what: custId ? `Fest zugeordnet: ${customerName}` : 'Dem Lager zugeordnet', reason: need(reason) });
  return n;
}
export function replaceCode(a, reason, now = Date.now()) {
  const n = copy(a);
  n.revoked.push(...n.tokens);
  n.tokens = [assetToken()];
  n.log.push({ at: now, what: 'Aufkleber ersetzt, alter Code gesperrt', reason: need(reason) });
  return n;
}

// ---- Lieferungen: gleicher Kunde, gleicher Tag
const tally = (d) => {
  const open = d.items.filter((x) => !x.t.end), back = d.items.filter((x) => x.t.end === 'zurueck');
  // gone: vor dem Laden zurückgenommen oder verloren, zählt beim Laden nicht mit
  const tour = d.items.filter((x) => x.t.loadedAt || !x.t.end);
  return { ...d, out: d.items.length, open: open.map((x) => x.a), back: back.length, lost: d.items.length - open.length - back.length, loaded: d.items.filter((x) => x.t.loadedAt).length,
    tour: tour.length, gone: [...new Set(d.items.map((x) => x.a))].filter((a) => !tour.some((x) => x.a === a)), due: open.map((x) => x.t.due).sort()[0] || null };
};
// Noch zu beladen: offene, ungeladene Behälter aus Lieferungen von heute oder gestern.
export const toLoad = (d, today = day()) => (d.date >= addDays(today, -1) ? d.items.filter((x) => !x.t.end && !x.t.loadedAt).map((x) => x.a) : []);
// Was beim Kunden wirklich angekommen ist: Wurde beim Beladen gescannt, zählt nur das Geladene.
export const delivered = (d) => (d.loaded ? tally({ ...d, items: d.items.filter((x) => x.t.loadedAt || x.t.end) }) : d);
export function deliveries(assets) {
  const map = new Map();
  for (const a of assets) for (const t of a.trips) {
    if (!t.outAt) continue;
    const date = day(t.outAt), id = `${t.custId}_${date}`;
    if (!map.has(id)) map.set(id, { id, custId: t.custId, date, items: [] });
    map.get(id).items.push({ a, t });
  }
  return [...map.values()].map(tally).sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? 1 : -1));
}

// ---- Auswertung
export function overview(assets, today = day()) {
  const n = Object.fromEntries(Object.keys(STATES).map((s) => [s, 0]));
  for (const a of assets) n[a.state]++;
  const open = assets.filter(openTrip);
  return { ...n, total: assets.length, open, overdue: open.filter((a) => isOverdue(a, today)) };
}
export function account(assets, custIds) { // Rückgabekonto
  const trips = assets.flatMap((a) => a.trips.filter((t) => t.outAt && custIds.includes(t.custId)).map((t) => ({ a, t })));
  const back = trips.filter((x) => x.t.end === 'zurueck').length;
  return { out: trips.length, back, lost: trips.filter((x) => x.t.end === 'verloren').length, open: trips.filter((x) => !x.t.end).map((x) => x.a), quote: trips.length ? back / trips.length : null };
}
export const csv = (rows) => '\ufeff' + rows.map((r) => r.map((v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keine Formeln in Excel
  return /[";\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}).join(';')).join('\r\n');
