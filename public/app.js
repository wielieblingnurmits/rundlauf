import * as C from './core.js';
import * as S from './store.js';
import { host, findHost } from './host.js';
import * as device from './device.js';
import { lib, qrSvg, assetSheet } from './labels.js';
import { sampleData } from './sample.js';
import { T, say, LANGS, lang, locale, setLang } from './i18n.js';

const D = S.data, $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const date = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }); };
const when = (t) => new Date(t).toLocaleString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const name = (list, id, none = '–') => S.by(list, id)?.name || none;
const still = (n) => (n === 1 ? T`${n} Behälter fehlt noch` : T`${n} Behälter fehlen noch`);
const langBox = () => `<label style="display:block;margin-bottom:22px">${T('Sprache')}${lang === 'en' ? '' : ' (Language)'}<select id="lang" autocomplete="off">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" lang="${k}"${k === lang ? ' selected' : ''}>${v}</option>`).join('')}</select></label>`;
const byNo = (l) => [...l].sort((a, b) => (a.no || a.name).localeCompare(b.no || b.name, locale, { numeric: true }));
const opts = (list, sel, none) => (none === undefined ? '' : `<option value="">${esc(none)}</option>`) + list.map((x) => `<option value="${esc(x.id)}"${x.id === sel ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
const pairs = (o) => Object.entries(o).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
const activeCustomers = () => [...D.customers].filter((c) => c.active !== false).sort((a, b) => a.name.localeCompare(b.name, locale));
const chip = (a) => `<a href="#behaelter-${esc(a.id)}"${C.isOverdue(a) ? ' class="late"' : ''}>${esc(a.no)}</a>`;
const chips = (l) => `<div class="chips">${byNo(l).map(chip).join('')}</div>`;
let downloads = null;
const GROUP = { frei: 'frei', kunde: 'draussen', gesperrt: 'aus', verloren: 'aus', aussortiert: 'aus' };
const pillOf = (a) => (C.isOverdue(a) || a.state === 'gesperrt' ? 'late' : GROUP[a.state]);
const TINTS = ['#fdebd3', '#def2e7', '#e4e9fd', '#fde4df', '#eee5f8', '#dff1f6'];
const svg = (p) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const tint = (id) => TINTS[[...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];
const avatar = (id, n) => `<span class="ava" style="--a:${tint(id)}" aria-hidden="true">${esc(n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase())}</span>`;
const custAvatar = (id) => avatar(id, name('customers', id));
const boxIcon = (a) => `<span class="ava" style="--a:color-mix(in srgb,var(--c-${GROUP[a.state]}) 45%,#fff)">${svg(ICON.behaelter)}</span>`;
const mini = (n, of, c) => `<span class="mini" style="--p:${of ? (n / of) * 100 : 0};--c:var(--c-${c})" aria-hidden="true">${n}</span>`;

// ---- Rolle: Wer die Anwendung bearbeiten darf, arbeitet im Büro. Alle anderen sind Fahrer.
const kept = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* nicht verfügbar */ } };
const role = { known: false, office: false, asDriver: kept('ansicht') === 'fahrer' };
const driver = () => !role.office || role.asDriver;
async function findRole() {
  let done = false; const set = (office) => { role.office = office; role.known = true; route(); };
  if (!host) return set(true); // Vorschau
  const late = setTimeout(() => { if (!done) set(false); }, 10000);
  const user = await host.use('user').catch(() => null), office = (await user?.canEdit().catch(() => false)) ?? false;
  done = true; clearTimeout(late); set(office);
}

// ---- Hinweise
let toastTimer;
function toast(text) { const p = document.createElement('p'); p.textContent = text; $('#toast').replaceChildren(p); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').replaceChildren(), 5000); }
const message = (e) => { if (e instanceof C.RuleError) return say(e.message); console.error(e); return ({ forbidden: T('Dafür fehlt dir die Berechtigung.'), conflict: T('Dieser Eintrag wurde gerade auf einem anderen Gerät geändert. Bitte noch einmal versuchen.'), invalid_argument: T('Das konnte nicht gespeichert werden. Möglicherweise fehlt hier das Schreibrecht.'), quota_exceeded: T('Der Speicherplatz ist voll. Es wurde nichts gespeichert.'), revoked: T('Die Verbindung zu den Daten wurde beendet. Bitte die Seite neu laden.') })[e.code] || (e.code ? T('Gerade nicht erreichbar. Bitte noch einmal versuchen.') : say(e.message) || T('Das hat nicht geklappt.')); };
async function guard(fn, done) { try { const r = await fn(); if (done) toast(done); return r; } catch (e) { toast(message(e)); } }
const summary = (r, text) => toast(text + (r.errors.length ? ' ' + T`${r.errors.length} nicht: ${message(r.errors[0])}` : ''));

// ---- Anmeldung und Zugänge (nur auf dem eigenen Server)
const ROLES = { admin: T('Admin'), buero: T('Büro'), fahrer: T('Fahrer') }, MIN = 8;
let users = [];
const openSettings = async () => { if (!driver() && host?.user?.role === 'admin') users = await host.users(); openForm(driver() ? 'driver' : 'settings'); };
const newPassword = (fd) => { const p = String(fd.get('password') || ''); if (p.length < MIN) throw new C.RuleError('KURZ', T`Das Passwort braucht mindestens ${MIN} Zeichen.`); if (fd.has('repeat') && p !== fd.get('repeat')) throw new C.RuleError('UNGLEICH', T('Die beiden Passwörter sind nicht gleich.')); return p; };
const suggest = () => { const l = 'abcdefghjkmnpqrstuvwxyz23456789', v = crypto.getRandomValues(new Uint32Array(12)); return [...v].map((x) => l[x % l.length]).join('').replace(/(.{4})(?=.)/g, '$1-'); };
const pw = (n, label, auto) => L(label, `<input name="${n}" type="password" autocomplete="${auto}" maxlength="200">`);
const nameField = (v = '', more = '') => L(T('Benutzername'), `<input name="login" value="${esc(v)}" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="40" ${more}>`);
const accountBox = () => (host?.server ? `<h3 style="margin:22px 0 4px">${T('Dein Zugang')}</h3><p class="sub" style="margin-bottom:10px">${T`Angemeldet als ${esc(host.user.name)} (${ROLES[host.user.role]})`}</p><div class="acts"><button type="button" data-act="form" data-form="password">${T('Passwort ändern')}</button><button type="button" data-act="logout">${T('Abmelden')}</button></div>` : '');
const usersBox = () => (host?.user?.role === 'admin' ? `<h3 style="margin:22px 0 4px">${T('Zugänge')}</h3><ul class="rows users">${users.map((u) => `<li><button type="button" class="row" data-act="form" data-form="user" data-arg="${esc(u.id)}"><span class="grow"><b>${esc(u.name)}</b><span class="sub">${esc(u.login)}, ${u.seen ? T`zuletzt angemeldet ${when(u.seen)}` : T('noch nie angemeldet')}</span></span><span class="pill ${u.active ? (u.role === 'fahrer' ? 'draussen' : 'frei') : ''}">${u.active ? ROLES[u.role] : T('Gesperrt')}</span></button></li>`).join('')}</ul><button type="button" data-act="form" data-form="user">${T('Neuer Zugang')}</button>` : '');
function gate() { // Anmelden, Ersteinrichtung oder eigenes Passwort wählen
  const u = host.user, kind = u ? 'fresh' : host.setup ? 'setup' : 'login';
  const [title, sub, fields, label] = {
    login: [T('Anmelden'), '', nameField() + pw('password', T('Passwort'), 'current-password'), T('Anmelden')],
    setup: [T('Rundlauf einrichten'), T('Lege den ersten Zugang an. Damit steuerst du später alle anderen.'), L(T('Dein Name'), '<input name="name" autocomplete="name" maxlength="80">') + nameField() + pw('password', `${T('Passwort')} <small>${T`(mindestens ${MIN} Zeichen)`}</small>`, 'new-password') + pw('repeat', T('Passwort wiederholen'), 'new-password') + L(T('Einrichtungscode'), '<input name="code" type="password" autocomplete="off">'), T('Einrichten')],
    fresh: [T`Hallo ${esc(u?.name)}`, T('Bitte wähle jetzt dein eigenes Passwort.'), pw('old', T('Startpasswort'), 'current-password') + pw('password', `${T('Neues Passwort')} <small>${T`(mindestens ${MIN} Zeichen)`}</small>`, 'new-password') + pw('repeat', T('Neues Passwort wiederholen'), 'new-password'), T('Weiter')],
  }[kind];
  document.body.classList.add('gate'); $('#notice').hidden = true;
  $('#main').innerHTML = `<form id="gate" class="panel" novalidate><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}${fields}<p class="err" role="alert" hidden></p><button class="main">${label}</button>${u ? `<button type="button" data-act="logout">${T('Abmelden')}</button>` : ''}<div style="margin-top:26px">${langBox()}</div></form>`;
  const f = $('#gate'); $('input', f).focus({ preventScroll: true });
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const b = $$('button', f), err = $('.err', f), fd = new FormData(f); if (b[0].disabled) return;
    b.forEach((x) => (x.disabled = true)); err.hidden = true;
    try {
      if (kind === 'login') await host.login(must(fd, 'login', T('Benutzername')), String(fd.get('password')) || must(fd, 'password', T('Passwort')));
      if (kind === 'setup') await host.firstAdmin({ name: must(fd, 'name', T('Dein Name')), login: must(fd, 'login', T('Benutzername')), code: must(fd, 'code', T('Einrichtungscode')) }, newPassword(fd));
      if (kind === 'fresh') await host.password(String(fd.get('old')), newPassword(fd));
      location.reload();
    } catch (x) { err.textContent = message(x); err.hidden = false; b.forEach((y) => (y.disabled = false)); }
  });
}

// ---- Dialoge
let form = null; // { key, arg, submit }
function openForm(key, arg, restore) {
  if (driver() && !['damage', 'picture', 'driver', 'password'].includes(key)) return;
  const f = FORMS[key](arg);
  if (!f) return;
  form = { key, arg, submit: f.submit };
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog" novalidate><h2 id="dlg-title">${esc(f.title)}</h2>${f.body}<p class="err" role="alert" hidden></p><div class="foot">${f.extra || ''}<button type="button" data-act="close">${f.cancel || T('Abbrechen')}</button>${f.label ? `<button class="main" type="submit">${esc(f.label)}</button>` : ''}</div></form>`;
  f.ready?.(d, restore);
  if (restore) for (const [k, v] of restore) { const e = d.querySelector(`[name="${CSS.escape(k)}"]`); if (e) e.type === 'checkbox' ? (e.checked = true) : (e.value = v); }
  d.className = ['reason', 'confirm', 'alias', 'type', 'assign', 'move', 'damage', 'driver', 'password', 'user'].includes(key) ? 'small' : '';
  if (!d.open) d.showModal();
  // Am Handy würde ein angewähltes Feld sofort die Tastatur oder die Auswahlliste öffnen.
  if (touch || ['settings', 'driver'].includes(key)) { $('#dlg-title').tabIndex = -1; $('#dlg-title').focus({ preventScroll: true }); }
}
const closeForm = () => { form = null; $('#dlg').close(); };
$('#dlg').addEventListener('close', () => { form = null; autoCamera(); });
$('#dlg').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!form || form.busy) return;
  const mine = form, err = $('.err', e.target), btns = $$('.foot button', e.target);
  mine.busy = true; btns.forEach((b) => (b.disabled = true)); err.hidden = true;
  try { await mine.submit(new FormData(e.target), e.submitter?.value); if (form === mine) closeForm(); }
  catch (x) { err.textContent = message(x); err.hidden = false; err.scrollIntoView({ block: 'nearest' }); }
  finally { mine.busy = false; btns.forEach((b) => (b.disabled = false)); }
});
const txt = (fd, k) => String(fd.get(k) || '').trim();
const must = (fd, k, label) => { const v = txt(fd, k); if (!v) throw new C.RuleError('PFLICHT', T`Bitte ausfüllen: ${label}.`); return v; };
const whole = (fd, k, label, min = 0, max = 365) => { const v = txt(fd, k); if (!v) return null; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new C.RuleError('PFLICHT', T`${label}: bitte eine ganze Zahl von ${min} bis ${max}.`); return n; };
const L = (label, control, cls = '') => `<label class="${cls}">${label}${control}</label>`;


const FORMS = {
  password: () => ({ title: T('Passwort ändern'), label: T('Speichern'), body: pw('old', T('Bisheriges Passwort'), 'current-password') + pw('password', `${T('Neues Passwort')} <small>${T`(mindestens ${MIN} Zeichen)`}</small>`, 'new-password') + pw('repeat', T('Neues Passwort wiederholen'), 'new-password'), submit: async (fd) => { await host.password(String(fd.get('old')), newPassword(fd)); toast(T('Passwort geändert. Andere Geräte sind jetzt abgemeldet.')); } }),
  user: (id) => { const u = users.find((x) => x.id === id), self = u && u.id === host.user.id;
    return { title: u ? u.name : T('Neuer Zugang'), label: u ? T('Speichern') : T('Anlegen'), extra: u && !self ? `<button type="button" class="danger" data-act="user-drop" data-id="${esc(u.id)}">${T('Löschen')}</button>` : '', body: `<div class="f">${L(T('Name'), `<input name="name" value="${esc(u?.name)}" autocomplete="off" maxlength="80">`, 'w')}
      <div class="w">${nameField(u?.login, u ? 'readonly' : '').replace('autocomplete="username"', 'autocomplete="off"')}</div>
      ${L(T('Rolle'), `<select name="role">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}"${k === (u?.role || 'fahrer') ? ' selected' : ''}>${v}</option>`).join('')}</select>`, 'w')}
      <p class="sub w">${T('Fahrer: nur Beladen, Abholen und Schäden. Büro: alles außer Zugänge. Admin: alles.')}</p>
      ${self ? '' : L(u ? `${T('Neues Startpasswort')} <small>${T('(leer lassen, wenn es bleiben soll)')}</small>` : T('Startpasswort'), `<input name="password" value="${u ? '' : suggest()}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="200">`, 'w')}
      ${self ? '' : `<p class="sub w">${T('Gib es persönlich weiter. Beim ersten Anmelden wird ein eigenes Passwort gewählt.')}</p>`}
      ${u && !self ? `<label class="w" style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="active"${u.active ? ' checked' : ''} style="margin:0">${T('Darf sich anmelden')}</label>` : ''}</div>`,
      submit: async (fd) => { const p = fd.get('password'); await host.saveUser({ id: u?.id, login: u?.login || must(fd, 'login', T('Benutzername')), name: must(fd, 'name', T('Name')), role: fd.get('role'), active: !u || self || fd.has('active') }, u && !p ? '' : newPassword(fd)); if (self) return location.reload(); await openSettings(); toast(u ? T('Zugang gespeichert.') : T('Zugang angelegt.')); } }; },
  driver: () => ({ title: T('Einstellungen'), label: T('Speichern'), body: `${langBox()}<label style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="sound"${sound ? ' checked' : ''} style="margin:0">${T('Ton und Vibration beim Scannen')}</label>${role.office ? `<div class="acts" style="margin-top:20px"><button type="button" data-act="view" data-to="buero">${T('Fahreransicht verlassen')}</button></div>` : ''}${accountBox()}`, submit: (fd) => setSound(fd.has('sound')) }),
  reason: ({ title, text = '', label = T('Bestätigen'), run }) => run && ({ title, label, body: `${text ? `<p style="margin-bottom:16px">${esc(text)}</p>` : ''}${L(T('Grund'), '<input name="reason" maxlength="300" autocomplete="off">')}`, submit: (fd) => run(must(fd, 'reason', T('Grund'))) }),
  damage: (id) => { const a = S.by('assets', id); if (!a) return null; shots.forEach((s) => URL.revokeObjectURL(s.url)); shots = [];
    const can = pictures || S.status.mode === 'vorschau', pick = (n, attrs, l) => `<label class="btn">${l}<input type="file" id="${n}" accept="image/*" ${attrs} hidden></label>`;
    return { title: T`Schaden an ${a.no}`, label: T('Speichern'), cancel: a.state === 'gesperrt' ? T('Später') : T('Abbrechen'), body: `${{ frei: `<p class="sub gap">${T('Der Behälter wird dabei gesperrt.')}</p>`, kunde: `<p class="sub gap">${T('Der Behälter wird dabei zurückgenommen und gesperrt.')}</p>` }[a.state] || ''}
      ${can ? `<div class="acts">${pick('shot', 'capture="environment"', T('Foto aufnehmen'))}${pick('shots', 'multiple', T('Bild auswählen'))}</div><div class="shots" id="shots-list"></div>` : `<p class="sub gap">${T('Fotos sind mit diesem Zugang gerade nicht möglich. Der Text reicht aus.')}</p>`}
      <label style="display:flex;gap:10px;align-items:center;margin-bottom:16px"><input type="checkbox" name="lid" style="margin:0">${T('Deckel fehlt')}</label>
      ${L(T('Was ist beschädigt?'), `<textarea name="text" maxlength="500" placeholder="${T('z. B. Ecke eingedrückt, Deckel fehlt')}"></textarea>`)}`,
      submit: async (fd) => {
        const text = txt(fd, 'text'), lid = fd.has('lid'), mine = shots; if (!text && !lid && !mine.length) C.report(a, { text }); // meldet, was fehlt
        for (const s of mine) s.id ||= await storeShot(s);
        await S.change('assets', id, (x) => C.report(x, { text, lid, photos: mine.map((s) => s.id) })); toast(T('Schaden festgehalten.'));
      } }; },
  picture: (src) => ({ title: T('Foto'), cancel: T('Schließen'), body: `<img class="full" src="${esc(src)}" alt="${T('Foto des Schadens')}">` }),
  confirm: ({ title, text, label, run }) => run && ({ title, label, body: `<p>${esc(text)}</p>`, submit: () => run() }),
  customer: (id) => {
    const c = S.by('customers', id) || {}, below = id ? C.family(D.customers, id) : [];
    return { title: id ? T('Kunde bearbeiten') : T('Neuer Kunde'), label: T('Speichern'), body: `<div class="f">${L(T('Name'), `<input name="name" value="${esc(c.name)}">`, 'w')}
      ${L(T('Art'), `<input name="kind" list="kinds" value="${esc(c.kind)}"><datalist id="kinds">${[...new Set([T('Kita'), T('Schule'), T('Klinik'), T('Pflege'), T('Gastronomie'), T('Unternehmen'), T('Catering'), T('Privat'), T('Intern'), ...D.customers.map((x) => x.kind).filter(Boolean)])].map((k) => `<option>${esc(k)}</option>`).join('')}</datalist>`)}
      ${L(T('Tour'), `<input name="tour" value="${esc(c.tour)}">`)}${L(T('Lieferadresse'), `<input name="address" value="${esc(c.address)}">`, 'w')}${L(T('Ansprechperson'), `<input name="contact" value="${esc(c.contact)}">`)}${L(T('Telefon'), `<input name="phone" type="tel" value="${esc(c.phone)}">`)}
      ${L(`${T('Gehört zu')} <small>${T('(z. B. Träger)')}</small>`, `<select name="parentId">${opts(activeCustomers().filter((x) => !below.includes(x.id)), c.parentId, T('Eigenständig'))}</select>`)}${L(T('Rückgabe nach Tagen'), `<input name="returnDays" inputmode="numeric" placeholder="${T('Standard')}" value="${esc(c.returnDays)}">`)}
      ${L(T('Hinweise'), `<textarea name="notes">${esc(c.notes)}</textarea>`, 'w')}${id ? `<label class="w" style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="active"${c.active !== false ? ' checked' : ''} style="margin:0">${T('Aktiver Kunde')}</label>` : ''}</div>`,
      submit: async (fd) => {
        const key = id || C.uid(), v = { ...c, no: c.no || C.nextNo(D.customers, 'K-', 3), name: must(fd, 'name', T('Name')), active: id ? fd.has('active') : true, returnDays: whole(fd, 'returnDays', T('Rückgabe nach Tagen')) };
        for (const k of ['kind', 'tour', 'address', 'contact', 'phone', 'parentId', 'notes']) v[k] = txt(fd, k);
        await S.save('customers', key, v); location.hash = 'kunde-' + key; toast(T('Kunde gespeichert.'));
      } };
  },
  assets: (custId) => ({ title: T('Behälter anlegen'), label: T('Anlegen'), body: `<div class="f">${L(T('Behältertyp'), `<select name="typeId">${opts(D.types, '', T('Neuen Typ eingeben'))}</select>`)}${L(T('Neuer Typ'), `<input name="newType" placeholder="${T('z. B. GN 1/1, 65 mm')}">`)}
      ${L(T('Gehört fest zu'), `<select name="custId">${opts(activeCustomers(), custId, T('Lager'))}</select>`)}${L(T('Anzahl'), '<input name="count" inputmode="numeric" value="10">')}
      ${L(`${T('Vorhandene Codes übernehmen')} <small>${T('(optional, ein Code je Zeile; ersetzt die Anzahl)')}</small>`, '<textarea name="codes"></textarea>', 'w')}</div>`,
    submit: async (fd) => {
      const codes = txt(fd, 'codes').split('\n').map(C.norm).filter(Boolean);
      if (new Set(codes).size !== codes.length) throw new C.RuleError('DOPPELT', T('Ein Code steht mehrfach in der Liste.'));
      const taken = codes.find((c) => C.codeTaken(D.assets, c)); if (taken) throw new C.RuleError('DOPPELT', T`Der Code ${taken} gehört schon zu einem Behälter.`);
      const n = codes.length || whole(fd, 'count', T('Anzahl'), 1, 200); if (!n || n > 200) throw new C.RuleError('PFLICHT', T('Bitte eine Anzahl von 1 bis 200 angeben.'));
      let typeId = txt(fd, 'typeId');
      if (!typeId) { const nm = must(fd, 'newType', T('Behältertyp')); typeId = D.types.find((t) => t.name.toLowerCase() === nm.toLowerCase())?.id; if (!typeId) { typeId = C.uid(); await S.save('types', typeId, { name: nm, returnDays: null }); } }
      const first = parseInt(C.nextNo(D.assets, 'B-').slice(2), 10), cust = txt(fd, 'custId') || null;
      const r = await S.each(Array.from({ length: n }, (_, i) => i), (i) => S.save('assets', C.uid(), C.newAsset({ no: 'B-' + String(first + i).padStart(4, '0'), typeId, custId: cust, alias: codes[i] ? [codes[i]] : [] })));
      summary(r, T`${r.done} Behälter angelegt.`);
    } }),
  assign: (ids) => { const l = ids.map((i) => S.by('assets', i)).filter(Boolean), of = new Map(); for (const a of l) { const n = a.custId ? name('customers', a.custId) : T('Lager'); of.set(n, (of.get(n) || 0) + 1); }
    return { title: l.length === 1 ? T`${l[0].no} zuordnen` : T`${l.length} Behälter zuordnen`, label: T('Zuordnen'), body: `${l.length > 1 ? `<p class="sub gap">${T('Bisher zugeordnet')}: ${[...of].map(([n, c]) => `<bdi>${esc(n)} (${c})</bdi>`).join(', ')}</p>` : ''}<div class="f">${L(T('Gehört fest zu'), `<select name="custId">${opts(activeCustomers(), l[0]?.custId, T('Lager'))}</select>`, 'w')}${L(T('Grund'), '<input name="reason">', 'w')}</div>`,
    submit: async (fd) => { const c = txt(fd, 'custId'), why = must(fd, 'reason', T('Grund')); const r = await S.each(l, (a) => S.change('assets', a.id, (x) => C.assign(x, c, name('customers', c), why))); if (!r.done) throw r.errors[0]; summary(r, T`${r.done} Behälter zugeordnet.`); } }; },
  // Alle festen Behälter eines Kunden auf einmal umhängen, zum Beispiel wenn er nicht mehr beliefert wird
  move: (id) => {
    const c = S.by('customers', id); if (!c) return null;
    const fam = C.family(D.customers, id), own = D.assets.filter((a) => fam.includes(a.custId) && a.state !== 'aussortiert'), out = own.filter((a) => C.openTrip(a)), l = own.filter((a) => !C.openTrip(a));
    return { title: T('Alle Behälter umhängen'), label: l.length ? T('Umhängen') : '', cancel: l.length ? T('Abbrechen') : T('Schließen'), body: `<p class="sub gap">${T`Kunde: ${esc(c.name)}`}<br>${T`Werden umgehängt: ${l.length}`}</p>${out.length ? `<p class="gap">${T`Noch draußen: ${out.length}. Diese bleiben zugeordnet, bis sie zurück sind.`}</p>` : ''}
      ${l.length ? `<div class="f">${L(T('Neu zuordnen zu'), `<select name="custId">${opts(activeCustomers().filter((x) => !fam.includes(x.id)), '', T('Lager'))}</select>`, 'w')}${L(T('Grund'), '<input name="reason" maxlength="300" autocomplete="off">', 'w')}${c.active === false ? '' : `<label class="w" style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="stop" style="margin:0">${T('Kunde wird nicht mehr beliefert')}</label>`}</div>` : ''}`,
      submit: async (fd) => {
        const to = txt(fd, 'custId'), why = must(fd, 'reason', T('Grund')), r = await S.each(l, (a) => S.change('assets', a.id, (x) => C.assign(x, to, name('customers', to), why))); if (!r.done) throw r.errors[0];
        if (fd.has('stop')) await S.change('customers', id, (x) => ({ ...x, active: false }));
        summary(r, T`${r.done} Behälter umgehängt.`);
      } };
  },
  alias: (id) => ({ title: T('Weiteren Code verknüpfen'), label: T('Verknüpfen'), body: L(T('Code des Herstellers'), '<input name="code" autocomplete="off">'), submit: async (fd) => { const c = C.norm(must(fd, 'code', T('Code'))); if (C.codeTaken(D.assets, c)) throw new C.RuleError('DOPPELT', T('Dieser Code gehört schon zu einem Behälter.')); await S.change('assets', id, (a) => ({ ...a, alias: [...a.alias, c], log: [...a.log, { at: Date.now(), what: `Code verknüpft: ${c}` }] })); } }),
  type: (id) => { const t = S.by('types', id) || {}; return { title: T('Behältertyp'), label: T('Speichern'), body: `<div class="f">${L(T('Name'), `<input name="name" value="${esc(t.name)}">`)}${L(T('Rückgabe nach Tagen'), `<input name="returnDays" inputmode="numeric" placeholder="${T('Standard')}" value="${esc(t.returnDays)}">`)}</div>`, submit: async (fd) => { await S.save('types', id || C.uid(), { ...t, name: must(fd, 'name', T('Name')), returnDays: whole(fd, 'returnDays', T('Rückgabe nach Tagen')) }); toast(T('Behältertyp gespeichert.')); } }; },
  settings: () => { const demo = Object.values(D).flat().some((x) => x.id.startsWith('bsp-')); return { title: T('Einstellungen'), label: T('Speichern'), body: `${langBox()}${usersBox()}${accountBox()}${host?.server ? `<h3 style="margin:22px 0 8px">${T('Allgemein')}</h3>` : ''}<div class="f">${L(`${T('Rückgabe nach Tagen')} <small>${T('(wenn nichts anderes festgelegt ist)')}</small>`, `<input name="returnDays" inputmode="numeric" value="${esc(S.settings().returnDays)}">`, 'w')}<label class="w" style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="sound"${sound ? ' checked' : ''} style="margin:0">${T('Ton und Vibration beim Scannen')}</label></div>
      <h3 style="margin:22px 0 0">${T('Behältertypen')}</h3><div class="chips">${D.types.map((t) => `<button type="button" data-act="form" data-form="type" data-arg="${esc(t.id)}">${esc(t.name)}</button>`).join('')}<button type="button" data-act="form" data-form="type">${T('Neuer Typ')}</button></div>
      <h3 style="margin:22px 0 4px">${T('Fahreransicht')}</h3><p class="sub" style="margin-bottom:10px">${T('Nur Beladen, Abholen und Schäden. Gilt für dieses Gerät.')}</p><button type="button" data-act="view" data-to="fahrer">${T('Zur Fahreransicht wechseln')}</button>
      <h3 style="margin:22px 0 8px">${T('Beispieldaten')}</h3>${demo ? `<button type="button" class="danger" data-act="sample-clear">${T('Beispieldaten entfernen')}</button>` : `<button type="button" data-act="sample-load">${T('Beispieldaten laden')}</button>`}`,
    submit: async (fd) => { const n = whole(fd, 'returnDays', T('Rückgabe nach Tagen')); if (n === null) throw new C.RuleError('PFLICHT', T('Bitte eine Zahl angeben.')); setSound(fd.has('sound')); if (n !== S.settings().returnDays) await S.save('settings', 'app', { returnDays: n }); } }; },
};

// ---- Fotos: verkleinert als eigene Datei gespeichert, im Behälter steht nur die Kennung
let pictures = null, shots = []; // shots: ausgewählte Fotos im offenen Formular { blob, url, id }
const MAX_SHOTS = 6;
const picSrc = (id) => (device.photos.get(id) || (/^[\w-]{8,80}$/.test(id) ? (host?.photo?.(id) || '/_blob/' + id) : String(id).startsWith('blob:') ? id : ''));
const drawShots = () => { const l = $('#shots-list'); if (l) l.innerHTML = shots.map((s, i) => `<span><img src="${esc(s.url)}" alt="${T`Foto ${i + 1}`}"><button type="button" data-act="shot-del" data-i="${i}" aria-label="${T`Foto ${i + 1} entfernen`}">✕</button></span>`).join(''); };
const formError = (t) => { const e = $('#dlg .err'); if (e) { e.textContent = t; e.hidden = !t; } };
async function addShots(files) {
  const into = shots; formError('');
  for (const f of files) {
    if (into.length >= MAX_SHOTS) { formError(T`Mehr als ${MAX_SHOTS} Fotos gehen nicht auf einmal.`); break; }
    try {
      const img = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img.close();
      const shrink = (q) => new Promise((ok) => c.toBlob(ok, 'image/jpeg', q)); let blob = await shrink(0.82); if (blob?.size > 1.5e6) blob = await shrink(0.5); if (!blob) throw new Error('leer');
      if (into !== shots || form?.key !== 'damage') return; // Formular wurde inzwischen geschlossen
      into.push({ blob, url: URL.createObjectURL(blob) }); drawShots();
    } catch { formError(T('Dieses Bild lässt sich nicht lesen. Bitte ein anderes wählen.')); }
  }
}
async function storeShot(s) {
  if (!pictures) return device.keepPhoto(s.blob);
  for (let i = 0; ; i++) {
    try { return (await pictures.upload(s.blob, { type: 'image/jpeg' })).id; }
    catch (e) {
      if (e.code === 'store_unavailable' && !i) { await new Promise((r) => setTimeout(r, 800)); continue; }
      console.error(e); throw new C.RuleError('FOTO', e.code === 'quota_or_state' ? T('Der Speicherplatz für Fotos ist voll. Der Schaden wurde noch nicht gespeichert.') : T('Das Foto konnte nicht gespeichert werden. Bitte noch einmal versuchen oder ohne Foto speichern.'));
    }
  }
}
const damageList = (a) => (a.damages?.length ? `<section class="sec"><h2>${T('Schäden')}</h2><ul class="rows">${[...a.damages].reverse().map((d) => `<li class="miss"><div class="t"><b>${when(d.at)}</b>${d.doneAt ? `<span class="pill frei">${T('Behoben')}</span>` : `<span class="pill late">${T('Offen')}</span>`}</div>${d.lid ? `<p class="note"><b>${T('Deckel fehlt')}</b></p>` : ''}${d.text ? `<p class="note"><bdi>${esc(d.text)}</bdi></p>` : ''}${d.custId ? `<p class="sub">${T`Zuletzt bei ${esc(name('customers', d.custId))}`}</p>` : ''}${d.photos.length ? `<div class="shots">${d.photos.map((p, i) => `<button data-act="picture" data-src="${esc(picSrc(p))}" aria-label="${T`Foto ${i + 1} vergrößern`}"><img src="${esc(picSrc(p))}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}${btn('damage-del', T('Eintrag löschen'), `data-id="${esc(a.id)}" data-at="${d.at}"`, 'link')}</li>`).join('')}</ul></section>` : '');
const ask = (o) => openForm('reason', o), confirmBox = (o) => openForm('confirm', o);

// ---- Seiten: head bleibt beim Aktualisieren stehen (Suchfelder), body wird neu gezeichnet
const delRow = (d, who = true) => { const late = d.open.filter((a) => C.isOverdue(a)).length, done = d.out - d.open.length;
  return `<li><a class="row" href="#lieferung-${esc(d.id)}">${mini(done, d.out, 'frei')}<span class="grow"><b>${who ? esc(name('customers', d.custId)) : date(d.date)}</b><span class="sub">${who ? `${date(d.date)}, ` : ''}${T`${d.back} von ${d.out} zurück`}${d.lost ? ', ' + T`${d.lost} verloren` : ''}</span></span>${late ? `<span class="pill late">${T`${late} überfällig`}</span>` : d.open.length ? `<span class="pill draussen">${T`${d.open.length} draußen`}</span>` : `<span class="pill frei">${T('Vollständig')}</span>`}</a></li>`; };
const empty = (t, p, b = '') => `<div class="empty"><h2>${t}</h2><p class="sub">${p}</p><div class="acts">${b}</div></div>`;
const btn = (act, label, attrs = '', cls = '') => `<button class="${cls}" data-act="${act}" ${attrs}>${label}</button>`;
const newBtn = (f, label, arg = '') => btn('form', label, `data-form="${f}" data-arg="${esc(arg)}"`, 'main');

// Was Aufmerksamkeit braucht: beschädigt zurück, Deckel fehlt, nur ein Teil einer Lieferung zurück
function todoBox() {
  const blocked = D.assets.filter((a) => a.state === 'gesperrt').map((a) => ({ a, d: C.openReports(a).at(-1), at: C.openReports(a).at(-1)?.at || a.log.at(-1).at })).sort((x, y) => y.at - x.at);
  const short = new Map();
  for (const d of C.deliveries(D.assets).map(C.delivered)) if (d.open.length && (d.back || d.open.some((a) => C.isOverdue(a)))) short.set(d.custId, [...(short.get(d.custId) || []), ...d.open]);
  if (!blocked.length && !short.size) return '';
  const rows = blocked.slice(0, 5).map(({ a, d, at }) => { const s = C.statusOf(a), more = [d?.lid && s !== 'Deckel fehlt' && T('Deckel fehlt'), d?.text].filter(Boolean).join(', '); return `<li><a class="row" href="#behaelter-${esc(a.id)}">${d?.photos.length ? `<img class="ava" style="object-fit:cover" src="${esc(picSrc(d.photos[0]))}" alt="${T('Foto des Schadens')}">` : boxIcon(a)}<span class="grow"><b>${esc(a.no)}</b>${more ? `<span class="sub"><bdi>${esc(more)}</bdi></span>` : ''}<span class="sub">${d?.custId ? T`Zuletzt bei ${esc(name('customers', d.custId))}` + ', ' : ''}${date(C.day(at))}</span></span><span class="pill late">${T(s)}</span></a></li>`; });
  for (const [id, l] of [...short].sort((x, y) => y[1].filter((a) => C.isOverdue(a)).length - x[1].filter((a) => C.isOverdue(a)).length)) { const late = l.some((a) => C.isOverdue(a)); rows.push(`<li><a class="row" href="#kunde-${esc(id)}">${custAvatar(id)}<span class="grow"><b>${esc(name('customers', id))}</b><span class="sub">${still(l.length)}</span></span><span class="pill ${late ? 'late' : 'draussen'}">${late ? T('Überfällig') : T('Unvollständig')}</span></a></li>`); }
  return `<section style="margin-top:26px"><div class="head"><h2>${T('Zu klären')}</h2>${blocked.length > 5 ? btn('filter', T('Alle anzeigen'), 'data-state="gesperrt"') : ''}</div><ul class="rows">${rows.join('')}</ul></section>`;
}
const PAGES = {
  uebersicht: () => ({ body: () => {
    const v = C.overview(D.assets), out = v.kunde, off = v.gesperrt + v.verloren + v.aussortiert;
    if (!v.total) return `<section class="hero"><h1>${T('Willkommen bei Rundlauf')}</h1><p class="say">${T('Leg deine ersten Behälter und Kunden an. Oder sieh dir die Anwendung erst mit Beispieldaten an, die du jederzeit wieder entfernen kannst.')}</p><div class="acts" style="margin-top:22px">${newBtn('assets', T('Behälter anlegen'))}${btn('sample-load', T('Mit Beispieldaten ansehen'))}</div></section>`;
    const parts = [['frei', v.frei, T('Im Lager')], ['draussen', out, T('Beim Kunden')], ['aus', off, T('Nicht nutzbar')]];
    let at = 0; const live = parts.filter((x) => x[1]);
    const ring = live.map(([k, n]) => { const w = (n / v.total) * 100, gap = live.length > 1 ? 2.6 : 0, seg = `<circle cx="60" cy="60" r="50" fill="none" stroke="var(--c-${k})" stroke-width="12" stroke-linecap="${gap && w > 6 ? 'round' : 'butt'}" pathLength="100" stroke-dasharray="${Math.max(w - (w > 6 ? gap + 4.4 : gap), 1.4)} 100" stroke-dashoffset="${-(at + (w > 6 ? gap / 2 + 2.2 : gap / 2))}"/>`; at += w; return seg; }).join('');
    const q = (attrs, l, c, i, sub = '') => `<button ${attrs} style="--q:${c}">${svg(i)}<span>${l}${sub && `<small>${sub}</small>`}</span></button>`;
    const groups = Map.groupBy ? Map.groupBy(v.open, (a) => C.openTrip(a).custId) : v.open.reduce((m, a) => { const k = C.openTrip(a).custId; return m.set(k, [...(m.get(k) || []), a]); }, new Map());
    const miss = [...groups].map(([id, l]) => ({ id, l, late: l.filter((a) => C.isOverdue(a)).length, due: l.map((a) => C.openTrip(a).due).sort()[0] })).sort((a, b) => (a.due < b.due ? -1 : 1));
    const recent = C.deliveries(D.assets).slice(0, 6);
    return `<section class="hero"><h1>${v.overdue.length ? (v.overdue.length === 1 ? T`${1} Behälter ist überfällig` : T`${v.overdue.length} Behälter sind überfällig`) : out ? T('Alle Behälter im Zeitplan') : T('Alle Behälter im Haus')}</h1><p class="say">${new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p></section>
      <div class="wrap"><div class="grid"><section class="card board"><div class="ring"><svg viewBox="0 0 120 120" role="img" aria-label="${parts.map((x) => `${x[2]}: ${x[1]}`).join(', ')}">${ring}</svg><div><b>${v.total}</b>${T('Behälter')}</div></div>
        <div class="flow">${parts.map(([k, n, l]) => `<a href="#behaelter" data-act="filter" data-state="${k}" style="--c:var(--c-${k})"><i></i><span>${l}${k === 'draussen' && v.overdue.length ? `<small>${T`${v.overdue.length} überfällig`}</small>` : ''}${k === 'aus' && v.gesperrt ? `<small>${T`${v.gesperrt} zu klären`}</small>` : ''}</span><b>${n}</b></a>`).join('')}</div></section>
        <section class="quick" aria-label="${T('Schnellstart')}">${q('data-act="go" data-to="waehlen-ausgeben"', T('Ausgeben'), '#ffe9ab', ICON.raus)}${q('data-act="go" data-to="waehlen-zuruecknehmen"', T('Zurücknehmen'), '#dbe2fd', ICON.rein)}${q('data-act="form" data-form="assets"', T('Behälter anlegen'), '#def2e7', ICON.behaelter)}${q('data-act="form" data-form="customer"', T('Neuer Kunde'), '#ebe1f7', ICON.kunden)}</section></div>
      ${todoBox()}<div class="two" style="margin-top:18px"><section><div class="head"><h2>${T('Noch draußen')}</h2></div>${miss.length ? `<ul class="rows">${miss.map((m) => `<li class="miss"><div class="t"><a href="#kunde-${esc(m.id)}">${custAvatar(m.id)}<b>${esc(name('customers', m.id))}</b></a><span class="${m.late ? 'pill late' : 'sub'}">${m.late ? T`${m.late} überfällig` : T`bis ${date(m.due)}`}</span></div>${chips(m.l)}</li>`).join('')}</ul>` : `<p class="sub">${T('Alle ausgelieferten Behälter sind zurück.')}</p>`}</section>
      <section><div class="head"><h2>${T('Letzte Lieferungen')}</h2></div>${recent.length ? `<ul class="rows">${recent.map((d) => delRow(d)).join('')}</ul>` : `<p class="sub">${T('Noch nichts ausgegeben.')}</p>`}</section></div></div>`;
  } }),

  lieferungen: () => ({ head: `<div class="head"><h1>${T('Lieferungen')}</h1><a class="btn main" href="#waehlen-ausgeben">${T('Ausgeben')}</a></div><div class="search two-up"><input type="search" id="q" placeholder="${T('Kunde oder Behälternummer')}" aria-label="${T('Lieferungen suchen')}"><select id="s" aria-label="${T('Status')}"><option value="">${T('Alle')}</option><option value="offen">${T('Noch nicht vollständig')}</option><option value="spaet">${T('Überfällig')}</option><option value="fertig">${T('Vollständig zurück')}</option></select></div>`, body: () => {
    const q = val('#q').toLowerCase(), s = val('#s'), all = C.deliveries(D.assets);
    const l = all.filter((d) => (!q || [name('customers', d.custId), ...d.items.map((x) => x.a.no)].join(' ').toLowerCase().includes(q)) && (!s || (s === 'offen' ? d.open.length : s === 'spaet' ? d.open.some((a) => C.isOverdue(a)) : !d.open.length)));
    return l.length ? `<ul class="rows">${l.slice(0, 200).map((d) => delRow(d)).join('')}</ul>` : empty(all.length ? T('Nichts gefunden') : T('Noch keine Lieferungen'), all.length ? T('Bitte anders suchen.') : T('Wähle einen Kunden und scanne die Behälter, die er bekommt. Daraus entsteht die Lieferung von selbst.'));
  } }),
  lieferung: (id) => ({ body: () => {
    const d = C.deliveries(D.assets).find((x) => x.id === id); if (!d) return gone();
    return `<div class="head"><h1>${esc(name('customers', d.custId))}</h1><div class="acts">${d.open.length ? `<a class="btn main" href="#zuruecknehmen-${esc(d.custId)}">${T('Zurücknehmen')}</a>` : `<span class="pill frei">${T('Vollständig zurück')}</span>`}</div></div>
      <p class="sub" style="margin:-12px 0 20px">${d.due ? T`Lieferung vom ${date(d.date)}, zurück bis ${date(d.due)}` : T`Lieferung vom ${date(d.date)}`}</p>
      <div class="bar" role="img" aria-label="${T`${d.back} von ${d.out} zurück`}"><i class="z" style="width:${(d.back / d.out) * 100}%"></i></div>
      <dl class="facts" style="margin-top:20px"><div><dt>${T('Ausgegeben')}</dt><dd class="big">${d.out}</dd></div><div><dt>${T('Zurück')}</dt><dd class="big">${d.back}</dd></div><div><dt>${T('Fehlen noch')}</dt><dd class="big">${d.open.length}</dd></div>${d.loaded ? `<div><dt>${T('Vom Fahrer geladen')}</dt><dd class="big">${d.loaded}</dd></div>` : ''}${d.lost ? `<div><dt>${T('Verloren')}</dt><dd class="big">${d.lost}</dd></div>` : ''}</dl>
      ${d.loaded && d.open.some((a) => !C.openTrip(a).loadedAt) ? `<section class="sec"><h2>${T('Nicht mitgenommen')}</h2>${chips(d.open.filter((a) => !C.openTrip(a).loadedAt))}</section>` : ''}${d.open.length ? `<section class="sec"><h2>${T('Fehlen noch')}</h2>${chips(d.open)}</section>` : ''}
      ${d.back ? `<section class="sec"><h2>${T('Schon zurück')}</h2>${chips(d.items.filter((x) => x.t.end === 'zurueck').map((x) => x.a))}</section>` : ''}`;
  } }),

  behaelter: (id) => id ? { body: () => {
    const a = S.by('assets', id); if (!a) return gone();
    const t = C.openTrip(a), d = `data-id="${esc(id)}"`, b = (k, l, c) => btn('asset', l, `${d} data-op="${k}"`, c);
    const A = { frei: [btn('issue-one', T('Ausgeben'), d, 'main'), b('damage', T('Schaden melden')), btn('lid', T('Deckel fehlt'), d), b('retire', T('Aussortieren'), 'danger')], kunde: [b('back', T('Zurücknehmen'), 'main')], gesperrt: [b('repair', T('Wieder freigeben'), 'main'), b('damage', T('Schaden dokumentieren')), b('retire', T('Aussortieren'), 'danger')], verloren: [b('recover', T('Wiedergefunden'), 'main')], aussortiert: [] }[a.state];
    if (t) A.push(b('backDamaged', T('Beschädigt zurück')), btn('lid', T('Ohne Deckel zurück'), d), b('lose', T('Verlust bestätigen'), 'danger'));
    return `<div class="head"><h1>${esc(a.no)}</h1><span class="pill ${pillOf(a)}">${C.isOverdue(a) ? T('Überfällig') : T(C.statusOf(a))}</span></div>
      <dl class="facts three"><div><dt>${T('Typ')}</dt><dd>${esc(name('types', a.typeId))}</dd></div><div><dt>${T('Gehört fest zu')}</dt><dd>${esc(a.custId ? name('customers', a.custId) : T('Lager'))}</dd></div>${t ? `<div><dt>${T('Gerade bei')}</dt><dd><a href="#lieferung-${esc(t.custId)}_${C.day(t.outAt)}">${esc(name('customers', t.custId))}</a></dd></div><div><dt>${T('Zurück bis')}</dt><dd>${date(t.due)}</dd></div>` : ''}<div><dt>${T('Umläufe')}</dt><dd>${a.trips.filter((x) => x.outAt).length}</dd></div>${a.alias.length ? `<div><dt>${T('Weitere Codes')}</dt><dd>${esc(a.alias.join(', '))}</dd></div>` : ''}</dl>
      <div class="acts">${A.join('')}</div>
      ${damageList(a)}
      <div class="two sec"><section><h2>${T('Verlauf')}</h2><ul class="rows">${[...a.log].reverse().slice(0, 60).map((e) => `<li class="row"><span class="grow"><b>${esc(say(e.what))}</b>${e.reason ? `<span class="sub"><bdi>${esc(e.reason === 'Beim Scannen gemeldet' ? T('Beim Scannen gemeldet') : e.reason)}</bdi></span>` : ''}<span class="sub">${when(e.at)}${e.by ? `, ${esc(e.by)}` : ''}</span></span></li>`).join('')}</ul></section>
      <section><h2>${T('Aufkleber')}</h2><div class="qr" data-qr="${esc(a.tokens[0])}"></div><div class="acts" style="margin-top:14px">${btn('asset-labels', T('Etikett als PDF'), `data-ids="${esc(id)}"`)}${b('code', T('Aufkleber ersetzen'))}${btn('form', T('Code verknüpfen'), `data-form="alias" data-arg="${esc(id)}"`)}${t ? '' : btn('assign', T('Neu zuordnen'), `data-ids="${esc(id)}"`)}</div></section></div>`;
  } } : { head: `<div class="head"><h1>${T('Behälter')}</h1>${newBtn('assets', T('Behälter anlegen'))}</div><div class="search"><input type="search" id="q" placeholder="${T('Nummer oder Code')}" aria-label="${T('Behälter suchen')}"><select id="s" aria-label="${T('Status')}"><option value="">${T('Jeder Status')}</option><option value="spaet">${T('Überfällig')}</option><option value="aus">${T('Nicht nutzbar')}</option>${pairs(Object.fromEntries(Object.entries(C.STATES).map(([k, v]) => [k, T(v)])))}</select><select id="k" aria-label="${T('Kunde')}"><option value="">${T('Alle Kunden')}</option>${opts(activeCustomers())}</select></div>`,
    ready: () => { $('#s').value = { draussen: 'kunde' }[wantState] || wantState; wantState = ''; }, body: () => {
      const l = assetFilter(), show = l.slice(0, 200);
      if (!D.assets.length) return empty(T('Noch keine Behälter'), T('Jeder Behälter bekommt eine Nummer und einen dauerhaften QR-Code.'));
      return `<div class="head"><p class="sub">${T`${l.length} Behälter`}${l.length > show.length ? ', ' + T('die ersten 200 werden gezeigt') : ''}</p><div class="acts">${l.length ? btn('list-labels', T('Etiketten')) + btn('list-assign', T('Alle zuordnen')) + btn('list-csv', T('Liste exportieren')) : ''}</div></div><ul class="rows">${show.map((a) => { const late = C.isOverdue(a), t = C.openTrip(a); return `<li><a class="row" href="#behaelter-${esc(a.id)}">${boxIcon(a)}<span class="grow"><b>${esc(a.no)}</b><span class="sub">${esc([name('types', a.typeId), t ? T`bei ${name('customers', t.custId)}` : a.custId ? name('customers', a.custId) : T('Lager')].join(', '))}</span></span><span class="pill ${pillOf(a)}">${late ? T('Überfällig') : T(C.statusOf(a))}</span></a></li>`; }).join('')}</ul>`;
    } },

  kunden: () => ({ head: `<div class="head"><h1>${T('Kunden')}</h1>${newBtn('customer', T('Neuer Kunde'))}</div><div class="search"><input type="search" id="q" placeholder="${T('Name, Art oder Tour')}" aria-label="${T('Kunden suchen')}"></div>`, body: () => {
    const q = val('#q').toLowerCase(), l = [...D.customers].filter((c) => !q || [c.no, c.name, c.kind, c.tour].join(' ').toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, locale));
    return l.length ? `<ul class="rows">${l.map((c) => { const acc = C.account(D.assets, C.family(D.customers, c.id)), late = acc.open.filter((a) => C.isOverdue(a)).length; return `<li><a class="row" href="#kunde-${esc(c.id)}">${custAvatar(c.id)}<span class="grow"><b>${esc(c.name)}</b><span class="sub">${esc([c.kind, c.tour, c.parentId && T`gehört zu ${name('customers', c.parentId)}`, c.active === false && T('inaktiv')].filter(Boolean).join(', '))}</span></span>${late ? `<span class="pill late">${T`${late} überfällig`}</span>` : `<span class="pill">${T`${acc.open.length} draußen`}</span>`}</a></li>`; }).join('')}</ul>` : empty(D.customers.length ? T('Nichts gefunden') : T('Noch keine Kunden'), D.customers.length ? T('Bitte anders suchen.') : T('Lege den ersten Empfänger an. Die Art kannst du frei benennen.'));
  } }),
  kunde: (id) => ({ body: () => {
    const c = S.by('customers', id); if (!c) return gone();
    const fam = C.family(D.customers, id), acc = C.account(D.assets, fam), own = D.assets.filter((a) => fam.includes(a.custId)), kids = D.customers.filter((x) => x.parentId === id), dels = C.deliveries(D.assets).filter((d) => fam.includes(d.custId));
    return `<div class="head"><h1>${esc(c.name)}</h1><div class="acts">${btn('form', T('Bearbeiten'), `data-form="customer" data-arg="${esc(id)}"`)}${btn('form', T('Behälter anlegen'), `data-form="assets" data-arg="${esc(id)}"`)}</div></div><p class="sub" style="margin:-12px 0 22px">${esc([c.no, c.kind, c.address, c.contact, c.phone, c.tour].filter(Boolean).join(', '))}${c.active === false ? ', ' + T('inaktiv') : ''}</p>
      <div class="duo">${c.active === false ? '' : `<a href="#ausgeben-${esc(id)}" style="--q:#ffe9ab">${svg(ICON.raus)}<span>${T('Ausgeben')}<small>${T('Behälter für diesen Kunden scannen')}</small></span></a>`}<a href="#zuruecknehmen-${esc(id)}" style="--q:#dbe2fd">${svg(ICON.rein)}<span>${T('Zurücknehmen')}<small>${acc.open.length ? still(acc.open.length) : T('Gerade ist nichts draußen')}</small></span></a></div>
      <dl class="facts"><div><dt>${T('Ausgegeben')}</dt><dd class="big">${acc.out}</dd></div><div><dt>${T('Zurück')}</dt><dd class="big">${acc.back}</dd></div><div><dt>${T('Noch draußen')}</dt><dd class="big">${acc.open.length}</dd></div><div><dt>${T('Rückgabequote')}</dt><dd class="big">${acc.quote === null ? '–' : (acc.quote).toLocaleString(locale, { style: 'percent', maximumFractionDigits: 0 })}</dd></div>${acc.lost ? `<div><dt>${T('Verloren')}</dt><dd class="big">${acc.lost}</dd></div>` : ''}</dl>
      ${c.notes ? `<p><bdi>${esc(c.notes)}</bdi></p>` : ''}${acc.open.length ? `<section class="sec"><h2>${T('Noch draußen')}</h2>${chips(acc.open)}</section>` : ''}${kids.length ? `<section class="sec"><h2>${T('Dazu gehören')}</h2><div class="chips">${kids.map((k) => `<a href="#kunde-${esc(k.id)}">${esc(k.name)}</a>`).join('')}</div></section>` : ''}
      <section class="sec"><h2>${T('Lieferungen')}</h2>${dels.length ? `<ul class="rows">${dels.slice(0, 20).map((d) => delRow(d, d.custId !== id)).join('')}</ul>` : `<p class="sub">${T('Noch keine Lieferungen.')}</p>`}</section>${own.length ? `<section class="sec"><div class="head"><h2>${T('Feste Behälter')}</h2>${btn('form', T('Alle umhängen'), `data-form="move" data-arg="${esc(id)}"`)}</div>${chips(own)}</section>` : ''}`;
  } }),

  // Auswahl des Kunden, danach geht es direkt zum Scannen
  waehlen: (how) => ({ head: `<div class="head"><h1>${how === 'zuruecknehmen' ? T('Von wem kommt etwas zurück?') : T('Wer bekommt Behälter?')}</h1>${how === 'zuruecknehmen' ? '' : newBtn('customer', T('Neuer Kunde'))}</div><div class="search one"><input type="search" id="q" placeholder="${T('Kunde suchen')}" aria-label="${T('Kunde suchen')}"></div>`, body: () => {
    const back = how === 'zuruecknehmen', q = val('#q').toLowerCase(), l = (back ? byNo(D.customers.map((c) => ({ ...c, no: '' }))) : activeCustomers()).map((c) => ({ c, open: openOf(c.id) })).filter((x) => (!back || x.open.length) && x.c.name.toLowerCase().includes(q));
    return l.length ? `<ul class="rows">${l.map(({ c, open }) => `<li><a class="row" href="#${back ? 'zuruecknehmen' : 'ausgeben'}-${esc(c.id)}">${custAvatar(c.id)}<span class="grow"><b>${esc(c.name)}</b><span class="sub">${esc([c.kind, c.tour].filter(Boolean).join(', '))}</span></span><span class="pill ${open.some((a) => C.isOverdue(a)) ? 'late' : open.length ? 'draussen' : ''}">${T`${open.length} draußen`}</span></a></li>`).join('')}</ul>` : back && !q ? empty(T('Alles zurück'), T('Gerade ist kein Behälter bei einem Kunden.')) : empty(q ? T('Nichts gefunden') : T('Noch keine Kunden'), q ? T('Bitte anders suchen.') : T('Lege zuerst einen Kunden an.'));
  } }),
  // ---- Fahrer
  fahrer: () => ({ body: () => {
    const today = C.day(), tours = [...new Set(D.customers.filter((c) => c.active !== false).map((c) => c.tour).filter(Boolean))].sort((a, b) => a.localeCompare(b, locale, { numeric: true })); if (!tours.includes(tour)) tour = '';
    const mine = (id) => !tour || S.by('customers', id)?.tour === tour, all = C.deliveries(D.assets).filter((d) => mine(d.custId)), load = all.filter((d) => C.toLoad(d, today).length).reverse();
    const pick = new Map(); for (const d of all.map(arrived).filter(Boolean)) if (d.open.length) pick.set(d.custId, [...(pick.get(d.custId) || []), ...d.open]);
    const place = (id) => esc([S.by('customers', id)?.address, S.by('customers', id)?.tour].filter(Boolean).join(', '));
    return `<div class="head"><div><h1>${T('Deine Tour')}</h1><p class="sub">${new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p></div></div>
      ${tours.length > 1 ? `<div class="seg tours">${['', ...tours].map((t) => `<button data-act="tour" data-tour="${esc(t)}"${t === tour ? ' aria-pressed="true"' : ''}>${esc(t || T('Alle'))}</button>`).join('')}</div>` : ''}
      <section class="sec"><h2>${T('Beladen')}</h2>${load.length ? `<ul class="rows">${load.map((d) => `<li><a class="row" href="#laden-${esc(d.id)}">${mini(d.loaded, d.tour, 'frei')}<span class="grow"><b>${esc(name('customers', d.custId))}</b><span class="sub">${place(d.custId)}</span><span class="sub">${d.date === today ? '' : `${date(d.date)}, `}${T`${d.loaded} von ${d.tour} geladen`}</span></span><span class="pill draussen">${T('Prüfen')}</span></a></li>`).join('')}</ul>` : `<p class="sub">${T('Alles geladen. Es steht nichts mehr bereit.')}</p>`}</section>
      <section class="sec"><h2>${T('Abholen')}</h2>${pick.size ? `<ul class="rows">${[...pick].sort((a, b) => name('customers', a[0]).localeCompare(name('customers', b[0]), locale)).map(([id, l]) => `<li><a class="row" href="#abholen-${esc(id)}">${custAvatar(id)}<span class="grow"><b>${esc(name('customers', id))}</b><span class="sub">${place(id)}</span></span><span class="pill ${l.some((a) => C.isOverdue(a)) ? 'late' : 'draussen'}">${T`${l.length} abholen`}</span></a></li>`).join('')}</ul>` : `<p class="sub">${T('Gerade ist bei keinem Kunden etwas abzuholen.')}</p>`}</section>`;
  } }),
  laden: (id) => scanPage('laden', id), abholen: (id) => scanPage('ein', id),
  scannen: () => scanPage('', ''), ausgeben: (id) => scanPage('aus', id), zuruecknehmen: (id) => scanPage('ein', id),
};
const openOf = (id) => C.account(D.assets, C.family(D.customers, id)).open;
let tour = kept('tour');
// Lieferung aus Sicht der Abholung, ohne das, was noch zum Beladen bereitsteht
const arrived = (d) => { const x = C.delivered(d); return !d.loaded && C.toLoad(d).length ? null : x; };
const returns = (id) => { const fam = driver() ? [id] : C.family(D.customers, id), l = C.deliveries(D.assets).filter((d) => fam.includes(d.custId)); return driver() ? l.map(arrived).filter(Boolean) : l; };
const missing = (id) => (driver() ? returns(id).reduce((n, d) => n + d.open.length, 0) : openOf(id).length);
const loadOf = (id) => C.deliveries(D.assets).find((d) => d.id === id);
function scanPage(mode, custId) {
  if (scan.mode !== mode || scan.cust !== custId) { if (!scan.keep) scan.res = null; Object.assign(scan, { mode, cust: custId, asset: null, last: '', since: Date.now() }); }
  scan.keep = false;
  const c = custId && S.by('customers', mode === 'laden' ? loadOf(custId)?.custId : custId); if (mode && !c) return { body: gone };
  const tab = (m, h, l) => `<a href="#${h}-${esc(custId)}"${m === mode ? ' aria-current="page"' : ''}>${l}</a>`;
  const top = driver() ? `<a class="back" href="#fahrer">${T('Zurück zur Tour')}</a><h1 style="margin:6px 0 ${c.address ? 2 : 20}px">${esc(c.name)}</h1>${c.address ? `<p class="sub" style="margin-bottom:20px">${esc(c.address)}</p>` : ''}${c.notes ? `<p class="hint"><bdi>${esc(c.notes)}</bdi></p>` : ''}` : '';
  return { head: `${top || `<div class="head"><h1>${mode ? `<a href="#kunde-${esc(custId)}">${esc(c.name)}</a>` : T('Scannen')}</h1>${mode ? `<div class="seg">${tab('aus', 'ausgeben', T('Ausgeben'))}${tab('ein', 'zuruecknehmen', T('Zurücknehmen'))}</div>` : ''}</div>`}
    <div class="scan"><section class="box"><h2 id="scan-hint">${{ aus: T('Behälter ausgeben'), ein: driver() ? T('Behälter abholen') : T('Behälter zurücknehmen'), laden: T('Behälter laden') }[mode] || T('Behälter scannen')}</h2><form id="scan-form"><input id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done" placeholder="${T('Nummer eintippen')}" aria-label="${T('Code oder Nummer')}"><button>${T('Buchen')}</button></form><div id="hits"></div><div class="acts">${btn('camera', T('Kamera'))}<label class="btn light">${T('Foto aufnehmen')}<input type="file" id="photo" accept="image/*" capture="environment" hidden></label></div>
      ${['aus', 'laden'].includes(mode) ? '' : `<label class="chk"><input type="checkbox" id="dmg">${T('Behälter ist beschädigt')}</label>`}
      <div class="cam" hidden><video id="video" playsinline muted hidden></video></div><div id="res" aria-live="assertive"></div></section><section id="body"></section></div>`,
    ready: () => { drawScan(); focusCode(); autoCamera(); }, body: scanSide };
}
const gone = () => empty(T('Nicht gefunden'), T('Dieser Eintrag ist nicht vorhanden oder wurde entfernt.'), `<a class="btn" href="#${driver() ? 'fahrer' : 'uebersicht'}">${driver() ? T('Zur Tour') : T('Zur Übersicht')}</a>`);
const val = (q) => $(q)?.value || '';
let wantState = '';
function assetFilter() {
  const q = C.norm(val('#q')), s = val('#s'), k = val('#k'), fam = k && C.family(D.customers, k);
  const G = { aus: ['gesperrt', 'verloren', 'aussortiert'] };
  return byNo(D.assets.filter((a) => (!q || [a.no, ...a.alias, ...a.tokens].some((x) => C.norm(x).includes(q)) || C.norm(name('types', a.typeId)).includes(q)) && (!s || (s === 'spaet' ? C.isOverdue(a) : (G[s] || [s]).includes(a.state))) && (!k || fam.includes(a.custId) || fam.includes(C.openTrip(a)?.custId))));
}

// ---- Scannen
// mode: 'aus' ausgeben, 'ein' zurücknehmen, '' ohne Kunde.
const scan = { mode: null, cust: '', asset: null, last: '', since: 0, keep: false, done: [], res: null };
let sound = true; try { sound = kept('ton') !== '0'; } catch { /* nicht verfügbar */ }
const setSound = (on) => { sound = on; keep('ton', on ? '1' : '0'); };
let audio;
function signal(ok) {
  if (!sound) return;
  try { navigator.vibrate?.(ok ? 60 : [120, 60, 120]); audio ||= new AudioContext(); const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = ok ? 880 : 220; o.type = ok ? 'sine' : 'square'; g.gain.setValueAtTime(0.12, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + (ok ? 0.15 : 0.4)); o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.4); } catch { /* ohne Ton weiter */ }
}
function drawScan() {
  if (!$('#res')) return;
  const r = scan.res; $('#res').innerHTML = r ? `<div class="res ${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓ ' : '✕ '}${esc(r.title)}${r.text ? `<span>${esc(r.text)}</span>` : ''}${r.html || ''}${r.undo ? btn('undo-scan', T('Rückgängig'), `data-n="${r.undo}"`) : ''}${r.harm ? btn('damage', T('Schaden melden'), `data-id="${esc(r.harm)}"`) + btn('lid', T('Deckel fehlt'), `data-id="${esc(r.harm)}"`) : ''}${scan.asset ? btn('drop', T('Abbrechen')) : ''}</div>` : '';
}
const fits = (a, custId) => !a.custId || C.rootId(D.customers, a.custId) === C.rootId(D.customers, custId);
const picks = (l) => `<div class="chips">${byNo(l).map((a) => `<button data-act="pick" data-code="${esc(a.no)}"${C.isOverdue(a) ? ' class="late"' : ''}>${esc(a.no)}</button>`).join('')}</div>`;
const some = (l, n = 16) => picks(byNo(l).slice(0, n)) + (l.length > n ? `<p class="sub" style="margin-top:8px">${T`und ${l.length - n} weitere`}</p>` : '');
// Beim Eintippen passende Nummern anbieten, falls das Etikett nicht mehr lesbar ist
function drawHits() {
  const box = $('#hits'); if (!box) return;
  const q = C.norm($('#code').value), c = scan.cust;
  const l = !q ? [] : ({ aus: () => D.assets.filter((a) => a.state === 'frei' && fits(a, c)), laden: () => { const d = loadOf(c); return d ? C.toLoad(d) : []; }, ein: () => (driver() ? returns(c).flatMap((d) => d.open) : openOf(c)) }[scan.mode] || (() => D.assets.filter((a) => ['frei', 'kunde'].includes(a.state))))().filter((a) => [a.no, ...a.alias].some((x) => C.norm(x).includes(q)));
  box.innerHTML = l.length ? some(l, 8) : '';
}
function issuePanel(id) {
  const today = C.day(), d = C.deliveries(D.assets).find((x) => x.custId === id && x.date === today);
  const free = byNo(D.assets.filter((a) => a.state === 'frei' && fits(a, id))).sort((a, b) => !a.custId - !b.custId);
  return `<div class="panel"><p class="tally">${T`${`<b>${d?.out || 0}</b>`} heute ausgegeben`}</p>${d ? `${chips(d.items.map((x) => x.a))}<div class="acts" style="margin-top:18px"><a class="btn main" href="#lieferung-${esc(d.id)}">${T('Fertig')}</a></div>` : `<p class="sub">${T('Scanne nacheinander alle Behälter, die dieser Kunde bekommt.')}</p>`}</div>
    <div class="panel"><h3>${T('Oder antippen')}</h3>${free.length ? picks(free.slice(0, 16)) + (free.length > 16 ? `<p class="sub" style="margin-top:8px">${T`und ${free.length - 16} weitere im Lager`}</p>` : '') : `<p class="sub">${T('Keine passenden Behälter im Lager.')}</p>`}</div>`;
}
function loadPanel(id) {
  const d = loadOf(id); if (!d) return '';
  const left = C.toLoad(d);
  return `<div class="panel"><p class="tally">${T`${`<b>${d.loaded}`} von ${`${d.tour}</b>`} geladen`}</p><div class="bar"><i style="width:${(d.tour ? d.loaded / d.tour : 1) * 100}%"></i></div><p class="say ${left.length ? '' : 'good'}">${left.length ? still(left.length) : T('Alles dabei')}</p>${d.gone.length ? `<p class="sub gap">${T`Zählt nicht mehr mit, weil schon zurückgenommen oder verloren: ${`<bdi>${esc(d.gone.map((a) => a.no).join(', '))}</bdi>`}`}</p>` : ''}${left.length ? picks(left) : ''}<div class="acts" style="margin-top:20px"><a class="btn ${left.length ? '' : 'main'}" href="#fahrer">${left.length ? T('Später weitermachen') : T('Fertig')}</a></div></div>`;
}
function returnPanel(id) { // zählt gegen genau die Menge, die ausgegeben wurde
  const l = returns(id).filter((d) => (d.open.length || d.items.some((x) => x.t.endAt >= scan.since))).reverse();
  if (!l.length) return `<div class="panel"><h2>${T('Nichts offen')}</h2><p class="sub">${T('Dieser Kunde hat gerade keine Behälter von euch.')}</p></div>`;
  const sum = (k) => l.reduce((n, d) => n + d[k], 0), out = sum('out'), back = sum('back'), lost = sum('lost'), open = out - back - lost;
  return `<div class="panel"><p class="tally">${T`${`<b>${back}`} von ${`${out}</b>`} zurück`}</p><div class="bar"><i class="z" style="width:${(back / out) * 100}%"></i></div><p class="say ${open ? '' : 'good'}">${open ? still(open) : lost ? T('Nichts mehr offen') : T('Alle Behälter sind zurück')}${lost ? ', ' + T`${lost} verloren` : ''}</p>${l.map((d) => `<div class="part"><div class="t">${driver() ? `<b>${date(d.date)}</b>` : `<a href="#lieferung-${esc(d.id)}"><b>${date(d.date)}</b></a>`}<span class="sub">${d.custId === id ? '' : `${esc(name('customers', d.custId))}, `}${T`${d.back} von ${d.out}`}</span></div>${d.open.length ? picks(d.open) : ''}</div>`).join('')}<div class="acts" style="margin-top:20px"><a class="btn ${open ? '' : 'main'}" href="#${driver() ? 'fahrer' : `kunde-${esc(id)}`}">${open ? T('Später weitermachen') : T('Fertig')}</a></div></div>`;
}
function scanSide() {
  const mine = scan.done.filter((x) => x.mode === scan.mode && x.cust === scan.cust).slice(0, 12);
  const done = mine.length ? `<div class="panel"><h2>${T('Gerade gebucht')}</h2><ul class="rows">${mine.map((x) => `<li class="row"><span class="grow">${driver() ? `<b>${esc(x.no)}</b>` : `<a href="#behaelter-${esc(x.id)}"><b>${esc(x.no)}</b></a>`}<span class="sub">${esc(x.text)}</span></span>${x.undone ? `<span class="pill">${T('Rückgängig gemacht')}</span>` : btn('undo-scan', T('Rückgängig'), `data-n="${x.n}" aria-label="${T`${esc(x.no)} rückgängig machen`}"`)}</li>`).join('')}</ul></div>` : '';
  if (scan.mode === 'aus') return issuePanel(scan.cust) + done;
  if (scan.mode === 'laden') return loadPanel(scan.cust) + done;
  if (scan.mode === 'ein') return returnPanel(scan.cust) + done;
  if (scan.asset) { const l = activeCustomers().sort((a, b) => (b.id === scan.asset.custId) - (a.id === scan.asset.custId)); return `<div class="panel"><h2>${T`Wer bekommt ${esc(scan.asset.no)}?`}</h2><ul class="rows">${l.map((c) => `<li><button class="row pickc" data-act="give" data-id="${esc(c.id)}">${custAvatar(c.id)}<span class="grow"><b>${esc(c.name)}</b>${c.id === scan.asset.custId ? `<span class="sub">${T('Behälter gehört fest dazu')}</span>` : ''}</span></button></li>`).join('')}</ul></div>`; }
  if (scan.last) return returnPanel(scan.last) + done;
  return `<div class="panel"><h2>${T('Mit einem Kunden anfangen')}</h2><div class="acts" style="margin-top:14px"><a class="btn main" href="#waehlen-ausgeben">${T('Ausgeben')}</a><a class="btn" href="#waehlen-zuruecknehmen">${T('Zurücknehmen')}</a></div><p class="sub" style="margin-top:18px">${T('Oder scanne einfach einen Behälter. Rundlauf erkennt, ob er zurückkommt oder ausgegeben wird.')}</p></div>${done}`;
}
// Bei jedem Scan sofort sichtbar: wem der Behälter gehört und wo er zuletzt war.
const about = (a) => { const t = C.openTrip(a); return `<span>${T`Gehört zu: ${esc(a.custId ? name('customers', a.custId) : T('Lager'))}`}</span>${t ? `<span>${T`Gerade bei: ${esc(name('customers', t.custId))}`}</span>` : ''}${driver() ? '' : `<span><a href="#behaelter-${esc(a.id)}">${T('Behälter öffnen')}</a></span>`}`; };
let serial = 0;
function booked(before, after, text) { const n = ++serial; scan.done.unshift({ n, id: after.id, no: after.no, text, before, after, mode: scan.mode, cust: scan.cust }); scan.res = { ok: true, title: after.no, text, html: about(after), undo: n }; }
let busyScan = Promise.resolve();
const queueScan = (fn) => (busyScan = busyScan.then(async () => {
  const slow = setTimeout(() => { const r = $('#res'); if (r) r.innerHTML = `<div class="res">${T('Wird gebucht …')}</div>`; }, 250), ctx = {};
  try { if (S.status.mode === 'laden') throw new C.RuleError('LADEN', T('Die Daten werden noch geladen.')); await fn(ctx); signal(scan.res?.ok !== false); }
  catch (e) { scan.res = { ok: false, title: message(e), html: (e.read ? `<span style="overflow-wrap:anywhere">${T`Gelesen: ${`<bdi>${esc(e.read)}</bdi>`}`}</span>${btn('scan-new', T('Neu scannen'))}` : '') + (ctx.asset ? about(ctx.asset) : '') + (e.code === 'FREMDER_KUNDE' ? btn('foreign', T('Ausnahmsweise erlauben')) : e.code === 'ANDERER_KUNDE' ? btn('return-other', T('Dort zurücknehmen')) : '') }; if (ctx.asset) scan.retry = { asset: ctx.asset, cust: ctx.cust }; scan.asset = null; signal(false); }
  finally { clearTimeout(slow); }
  drawScan(); refresh();
}));
const onScan = (raw) => { const code = C.norm(raw); if (code && !$('#dlg').open) return queueScan((ctx) => handleScan(code, ctx)); };
async function handleScan(code, ctx) {
  const asset = C.findAsset(D.assets, code) || (/^\d{1,6}$/.test(code) && C.findAsset(D.assets, 'B-' + code.replace(/^0+(?=\d)/, '').padStart(4, '0'))); // „22“ meint B-0022
  if (!asset) throw Object.assign(new C.RuleError('UNBEKANNT', /^A\.\w{8}/.test(code) ? T('Dieser Behälter ist auf diesem Gerät nicht angelegt. Es wurde nichts gebucht.') : T('Dieser Code ist nicht bekannt. Es wurde nichts gebucht.')), { read: code.length > 60 ? code.slice(0, 60) + '…' : code });
  ctx.asset = asset;
  if (scan.mode === 'laden') return loadScan(asset);
  if (scan.mode === 'aus') return issue(asset, scan.cust, ctx);
  const damaged = !!$('#dmg')?.checked;
  if (!scan.mode && asset.state === 'frei' && !damaged) { scan.last = ''; scan.asset = asset; scan.res = { ok: true, title: T`${asset.no} ist im Lager`, text: T('Wähle, wer ihn bekommt.'), html: about(asset) }; return; }
  await takeBack(asset, scan.mode ? { damaged, custIds: C.family(D.customers, scan.cust) } : { damaged });
}
async function issue(a, custId, ctx, exception) {
  ctx.cust = custId;
  let before; const after = await S.change('assets', a.id, (x) => { before = x; return C.issue(x, { custId, customers: D.customers, type: S.by('types', x.typeId), settings: S.settings(), exception }); });
  booked(before, after, T`Ausgegeben an ${name('customers', custId)}`);
}
async function loadScan(a) {
  const d = loadOf(scan.cust); if (!d) throw new C.RuleError('WEG', T('Diese Lieferung gibt es nicht mehr.'));
  let before; const after = await S.change('assets', a.id, (x) => { before = x; return C.loadUp(x, d, { customers: D.customers }); });
  const left = C.toLoad(loadOf(d.id)).length;
  booked(before, after, left ? T`Geladen. Noch offen: ${left}.` : T('Geladen. Jetzt ist alles dabei.'));
}
async function takeBack(a, o) {
  let before; const after = await S.change('assets', a.id, (x) => { before = x; return scan.mode ? C.giveBack(x, o) : C.scanBack(x, o); });
  if ($('#dmg')) $('#dmg').checked = false;
  const who = C.openTrip(before)?.custId; scan.last = who || '';
  booked(before, after, who ? `${o.damaged ? T`Zurück von ${name('customers', who)}, beschädigt und gesperrt.` : T`Zurück von ${name('customers', who)}.`} ${missing(who) ? T`Dort noch offen: ${missing(who)}.` : T('Dort ist jetzt nichts mehr offen.')}` : T('Als beschädigt gesperrt'));
  if (who) scan.res.harm = after.id;
  if (after.state === 'gesperrt') openForm('damage', after.id);
}

// Kamera und Foto
let stream = null, lastCode = '', lastAt = 0;
let starting = false, cameraOff = false; // cameraOff: selbst ausgeschaltet oder nicht erlaubt, dann nicht von allein wieder starten
// Frisch anfangen: Meldung weg, Kamera an. Nach einem Fehler darf auch derselbe Code sofort noch einmal gelesen werden,
// nach einer Buchung nicht, sonst würde sie gleich wieder umgedreht.
function clearScan() { if (scan.res && !scan.res.ok) lastCode = ''; else lastAt = Date.now(); Object.assign(scan, { res: null, asset: null, retry: null, last: '' }); }
function newScan() { clearScan(); cameraOff = false; $('#code').value = ''; if ($('#dmg')) $('#dmg').checked = false; drawHits(); drawScan(); refresh(); scrollTo(0, 0); autoCamera(); focusCode(); }
const touch = matchMedia('(pointer: coarse)').matches;
const focusCode = () => { if (!touch) $('#code')?.focus({ preventScroll: true }); }; // am Handy würde sonst die Tastatur aufgehen
function showCamera(on) { const v = $('#video'); if (!v) return; v.hidden = v.parentNode.hidden = !on; v.closest('.box').classList.toggle('live', on); $('[data-act=camera]').textContent = on ? T('Kamera aus') : T('Kamera'); }
function stopCamera() { stream?.getTracks().forEach((t) => t.stop()); stream = null; if ($('#video')) $('#video').srcObject = null; showCamera(false); }
// Am Handy geht die Kamera beim Öffnen einer Scan-Seite von allein an.
const autoCamera = () => { if ((touch || stream) && !cameraOff && $('#video') && !document.hidden && !$('#dlg').open) startCamera(); };
function decode(src, w, h) { const k = Math.min(1, 900 / Math.max(w, h)), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, c.width, c.height); const i = x.getImageData(0, 0, c.width, c.height); return window.jsQR(i.data, c.width, c.height)?.data; }
function camera() { if (stream || starting) { cameraOff = true; return stopCamera(); } cameraOff = false; return startCamera(); }
async function startCamera() {
  showCamera(true);
  if (starting) return;
  try {
    if (!stream) {
      starting = true;
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('none');
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      try { await lib('jsqr@1.4.0/dist/jsQR.js'); } catch (e) { s.getTracks().forEach((t) => t.stop()); throw e; }
      if (!$('#video') || document.hidden || cameraOff) { s.getTracks().forEach((t) => t.stop()); return; } // inzwischen woanders
      stream = s; s.getVideoTracks()[0].onended = () => { if (stream === s) stopCamera(); };
    }
    // Beim Wechsel zwischen Scan-Seiten läuft dieselbe Kamera weiter, ohne neu zu fragen.
    const s = stream, v = $('#video'); v.srcObject = s; showCamera(true);
    await v.play().catch((e) => { if (v.isConnected && stream === s) throw e; });
    const loop = () => { if (stream !== s || !v.isConnected) return; if (v.videoWidth && !$('#dlg').open) { const c = decode(v, v.videoWidth, v.videoHeight); if (c) { const now = Date.now(); if (c !== lastCode || now - lastAt > 4000) onScan(c); lastCode = c; lastAt = now; } } setTimeout(loop, 160); };
    loop();
  } catch (e) { cameraOff = true; stopCamera(); toast(e.name === 'NotFoundError' ? T('Keine Kamera gefunden. Du kannst die Nummer eintippen.') : e.name === 'NotAllowedError' ? T('Die Kamera ist nicht freigegeben. Erlaube sie in den Einstellungen deines Handys oder tippe die Nummer ein.') : T('Die Kamera ist hier nicht verfügbar. Nimm stattdessen ein Foto auf oder tippe die Nummer ein.')); }
  finally { starting = false; }
}
async function photo(file) { if (!file) return; await guard(async () => { await lib('jsqr@1.4.0/dist/jsQR.js'); const img = await createImageBitmap(file), c = decode(img, img.width, img.height); if (!c) throw new C.RuleError('FOTO', T('Auf dem Foto wurde kein QR-Code erkannt. Bitte näher heran und gerade halten.')); await onScan(c); }); }

// ---- Aktionen
async function offer(filename, make) {
  if (!downloads && S.status.mode !== 'vorschau') return toast(T('Speichern ist in dieser Ansicht nicht möglich. Bitte im Browser öffnen.'));
  toast(T('Datei wird vorbereitet …'));
  try { const blob = await make(); if (downloads) await downloads.save({ filename, data: blob }); else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); } toast(T('Datei bereit.')); return true; }
  catch (e) { toast(e.code === 'declined' ? T('Speichern abgebrochen.') : e.code ? T('Die Datei konnte nicht gespeichert werden. Bitte im Browser öffnen.') : message(e)); }
}
const labelAssets = (ids) => offer('Behaelter-Etiketten.pdf', () => assetSheet(ids.map((i) => S.by('assets', i)).map((a) => ({ ...a, typeName: name('types', a.typeId) }))));
const simple = (id, fn, done) => guard(() => S.change('assets', id, fn), done);
const withReason = (id, title, fn, done, text) => ask({ title, text, run: async (r) => { await S.change('assets', id, (a) => fn(a, r)); toast(done); } });

const ACTS = {
  close: closeForm, settings: () => guard(openSettings), logout: () => guard(async () => { await host.logout(); location.reload(); }),
  'user-drop': (d) => { const u = users.find((x) => x.id === d.id); if (u) confirmBox({ title: T`${u.name} löschen?`, text: T('Der Zugang wird gelöscht. Bisherige Buchungen bleiben mit Namen im Verlauf stehen.'), label: T('Löschen'), run: async () => { await host.dropUser(u.id); await openSettings(); toast(T('Zugang gelöscht.')); } }); }, form: (d) => openForm(d.form, d.arg || undefined),
  view: (d) => { role.asDriver = d.to === 'fahrer'; keep('ansicht', role.asDriver ? 'fahrer' : ''); closeForm(); const to = role.asDriver ? 'fahrer' : 'uebersicht'; if (location.hash === '#' + to) route(); else location.hash = to; },
  tour: (d) => { tour = d.tour; keep('tour', tour); refresh(); },
  go: (d) => { location.hash = d.to; },
  filter: (d) => { wantState = d.state; if (location.hash === '#behaelter') route(); else location.hash = 'behaelter'; },
  drop: () => { scan.asset = null; scan.res = null; drawScan(); refresh(); focusCode(); },
  'scan-new': () => newScan(),
  'undo-scan': (d) => { const x = scan.done.find((y) => y.n === Number(d.n)); if (x && !x.undone) queueScan(async (ctx) => { ctx.asset = S.by('assets', x.id); const a = await S.change('assets', x.id, (y) => C.undo(y, x.before, x.after)); x.undone = true; scan.asset = null; scan.res = { ok: true, title: a.no, text: T`Rückgängig gemacht. Jetzt wieder: ${T(C.statusOf(a))}.` }; }); },
  pick: (d) => { $('#code').value = ''; drawHits(); onScan(d.code); }, camera,
  foreign: () => { const f = scan.retry; if (f) ask({ title: T`${f.asset.no} trotzdem ausgeben`, text: T`Er geht an ${name('customers', f.cust)}. Die feste Zuordnung bleibt bestehen.`, label: T('Ausgeben'), run: (reason) => queueScan((ctx) => { ctx.asset = f.asset; return issue(f.asset, f.cust, ctx, reason); }) }); },
  'return-other': () => { const f = scan.retry; if (f) queueScan((ctx) => { ctx.asset = f.asset; return takeBack(f.asset, {}); }); },
  // Behälter war zuerst da, jetzt kommt der Kunde dazu. Weiter geht es bei diesem Kunden.
  give: (d) => { const a = scan.asset; if (!a) return; scan.asset = null; Object.assign(scan, { mode: 'aus', cust: d.id, since: Date.now() }); location.hash = 'ausgeben-' + d.id; queueScan((ctx) => { ctx.asset = a; return issue(a, d.id, ctx); }); },
  lid: (d) => guard(async () => { await S.change('assets', d.id, (x) => C.report(x, { lid: true })); if (scan.res?.harm === d.id) { scan.res.harm = null; scan.res.undo = null; scan.res.text += ' ' + T('Deckel fehlt') + '.'; } drawScan(); refresh(); }, T('Deckel fehlt. Der Behälter ist gesperrt, bis er wieder freigegeben wird.')),
  damage: (d) => openForm('damage', d.id), picture: (d) => openForm('picture', d.src),
  'shot-del': (d) => { const [s] = shots.splice(Number(d.i), 1); if (s) URL.revokeObjectURL(s.url); drawShots(); },
  'damage-del': (d) => { const at = Number(d.at), x = S.by('assets', d.id)?.damages?.find((y) => y.at === at); if (x) confirmBox({ title: T('Schadenseintrag löschen?'), text: x.photos.length ? T('Text und Fotos werden endgültig gelöscht.') : T('Der Text wird endgültig gelöscht.'), label: T('Löschen'), run: async () => { await S.change('assets', d.id, (a) => C.dropReport(a, at)); toast(T('Eintrag gelöscht.')); for (const p of x.photos) (pictures || { delete: device.dropPhoto }).delete(p).catch((e) => console.warn('Foto nicht gelöscht', e.code)); } }); },
  'issue-one': (d) => { const a = S.by('assets', d.id); location.hash = 'scannen'; setTimeout(() => onScan(a.no)); },
  assign: (d) => openForm('assign', d.ids.split(',')), 'asset-labels': (d) => labelAssets(d.ids.split(',')),
  'list-labels': () => labelAssets(assetFilter().map((a) => a.id)), 'list-assign': () => openForm('assign', assetFilter().map((a) => a.id)),
  'list-csv': () => offer('Behaelter.csv', async () => new Blob([C.csv([[T('Nummer'), T('Typ'), T('Status'), T('Überfällig'), T('Fester Kunde'), T('Zuletzt bei'), T('Ausgeliefert'), T('Zurück bis'), T('Umläufe')], ...assetFilter().map((a) => { const t = C.openTrip(a); return [a.no, name('types', a.typeId), T(C.statusOf(a)), C.isOverdue(a) ? T('ja') : T('nein'), a.custId ? name('customers', a.custId) : T('Lager'), t && name('customers', t.custId), t && when(t.outAt), t?.due, a.trips.filter((x) => x.outAt).length]; })])], { type: 'text/csv' })),
  asset: ({ id, op }) => {
    const n = S.by('assets', id)?.no;
    ({ back: () => simple(id, (a) => C.giveBack(a), T('Zurückgenommen.')), backDamaged: () => openForm('damage', id), 
      damage: () => openForm('damage', id), repair: () => withReason(id, T`${n} wieder freigeben`, C.repair, T('Wieder im Lager.')), retire: () => withReason(id, T`${n} aussortieren`, C.retire, T('Aussortiert.'), T('Der Behälter kann danach nicht mehr benutzt werden. Sein Verlauf bleibt erhalten.')), lose: () => withReason(id, T('Verlust bestätigen'), C.lose, T('Verlust gebucht.')), recover: () => withReason(id, T`${n} wiedergefunden`, C.recover, T('Zurückgebucht.')), code: () => withReason(id, T('Aufkleber ersetzen'), C.replaceCode, T('Neuer Code ist aktiv.'), T('Der alte Aufkleber funktioniert danach nicht mehr. Der Verlauf bleibt erhalten.')) })[op]();
  },
  'sample-load': () => guard(async () => { if (D.assets.some((a) => !a.id.startsWith('bsp-'))) throw new C.RuleError('VORHANDEN', T('Beispieldaten lassen sich nur laden, solange noch keine eigenen Behälter angelegt sind.')); toast(T('Beispieldaten werden geladen …')); if (form) closeForm(); const r = await S.loadSample(sampleData()); if (r.errors.length) throw r.errors[0]; toast(T('Beispieldaten sind geladen.')); }),
  'sample-clear': () => confirmBox({ title: T('Beispieldaten entfernen?'), text: T('Alle mitgelieferten Kunden und Behälter werden gelöscht, samt ihrer Lieferungen. Selbst angelegte Einträge bleiben.'), label: T('Entfernen'), run: async () => { const r = await S.clearSample(); if (r.errors.length) throw r.errors[0]; toast(T('Beispieldaten entfernt.')); } }),
};
const DRIVER_ACTS = ['close', 'logout', 'form', 'settings', 'view', 'tour', 'camera', 'pick', 'scan-new', 'undo-scan', 'return-other', 'damage', 'lid', 'shot-del', 'picture'];
document.addEventListener('click', (e) => { const el = e.target.closest('[data-act]'); if (!el || (driver() && !DRIVER_ACTS.includes(el.dataset.act))) return; if (el.tagName === 'A') e.preventDefault(); ACTS[el.dataset.act]?.(el.dataset, el); });
document.addEventListener('input', (e) => { if (e.target.id === 'code') drawHits(); if (['q', 's', 'k'].includes(e.target.id)) refresh(); });
document.addEventListener('change', (e) => { if (e.target.id === 'lang') setLang(e.target.value); if (['shot', 'shots'].includes(e.target.id)) { addShots([...e.target.files]); e.target.value = ''; } if (e.target.id === 'photo') { photo(e.target.files[0]); e.target.value = ''; } });
document.addEventListener('submit', (e) => { if (e.target.id !== 'scan-form') return; e.preventDefault(); const c = $('#code').value; $('#code').value = ''; if (touch) $('#code').blur(); else focusCode(); drawHits(); onScan(c); });

// ---- Navigation und Zeichnen
const ICON = { uebersicht: '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z"/>', lieferungen: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4"/>', raus: '<path d="M12 15V4M7 9l5-5 5 5M5 14v6h14v-6"/>', rein: '<path d="M12 4v11M7 10l5 5 5-5M5 14v6h14v-6"/>', scannen: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16"/>', behaelter: '<path d="M5 9h14l-1.5 11h-11zM3 5h18v4H3z"/>', kunden: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 4a4 4 0 0 1 0 8M19 15c2 1 3 3 3 6"/>' };
const NAV = [['uebersicht', T('Übersicht')], ['kunden', T('Kunden')], ['scannen', T('Scannen')], ['behaelter', T('Behälter')], ['lieferungen', T('Lieferungen')]];
let page = null, key = '', last = '', from = '';
function route() {
  const h = decodeURIComponent(location.hash.slice(1)) || (driver() ? 'fahrer' : 'uebersicht'), i = h.indexOf('-'), id = i < 0 ? '' : h.slice(i + 1); key = i < 0 ? h : h.slice(0, i);
  if (!PAGES[key]) key = 'uebersicht';
  const out = driver(); if (out !== ['fahrer', 'laden', 'abholen'].includes(key)) key = out ? 'fahrer' : 'uebersicht';
  const wait = S.status.mode === 'laden' || !role.known; document.body.classList.toggle('driver', out && role.known);
  if (from !== location.hash) { from = location.hash; clearScan(); }
  page = wait ? null : PAGES[key](id); last = ''; if (page?.body !== scanSide) stopCamera();
  const at = { lieferung: 'lieferungen', kunde: 'kunden', ausgeben: 'scannen', zuruecknehmen: 'scannen', waehlen: 'scannen' }[key] || key;
  $('#nav').innerHTML = (out ? [] : NAV).map(([k, n, c = '']) => `<a class="${c}" href="#${k}"${k === at ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ''}</svg>${n}</a>`).join('');
  $('#main').innerHTML = wait ? `<p class="wait">${T('Daten werden geladen …')}</p>` : key === 'uebersicht' ? '<div id="body"></div>' : page.body === scanSide ? `<div class="wrap">${page.head}</div>` : `<div class="wrap">${page.head || ''}<div id="body"></div></div>`;
  if (!wait) { page.ready?.(); refresh(); if (pending) { const p = pending; pending = null; openForm(p.key, p.arg, p.values); } }
  scrollTo(0, 0);
}
function refresh() {
  const b = $('#body'); if (!b || !page) return;
  const html = page.body(); if (html === last) return; // nur zeichnen, wenn sich etwas geändert hat
  const f = b.contains(document.activeElement) ? [...b.querySelectorAll('a,button,select')].indexOf(document.activeElement) : -1;
  last = html; b.innerHTML = html;
  if (f >= 0) b.querySelectorAll('a,button,select')[f]?.focus({ preventScroll: true });
  const q = $('[data-qr]', b); if (q) qrSvg(q.dataset.qr).then((s) => { q.innerHTML = s; }, () => { q.textContent = T('QR-Code gerade nicht ladbar'); q.style.padding = '16px'; });
}
let mode = '', queued = false;
function onData() {
  if (queued) return; queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const n = $('#notice'), t = say(S.status.message) || (S.status.mode === 'vorschau' ? device.works() ? T('Testversion. Deine Eingaben bleiben nur auf diesem Gerät.') : T('Vorschau mit Beispieldaten. Änderungen werden hier nicht gespeichert.') : Object.values(D).flat().some((x) => x.id.startsWith('bsp-')) ? (driver() ? T('Du siehst Beispieldaten.') : T('Du siehst Beispieldaten. Entfernen kannst du sie in den Einstellungen.')) : '');
    n.textContent = t; n.hidden = !t; n.className = S.status.message ? '' : 'quiet';
    if (mode !== S.status.mode) { mode = S.status.mode; route(); } else refresh();
  });
}
// „Scannen“ noch einmal antippen, während die Seite schon offen ist: neuer Scan
$('#nav').addEventListener('click', (e) => { const a = e.target.closest('a'); if (a && a.getAttribute('href') === '#scannen' && location.hash === '#scannen' && $('#code')) { e.preventDefault(); newScan(); } });
addEventListener('hashchange', () => { if (!document.body.classList.contains('gate')) route(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); else { refresh(); autoCamera(); } });

let pending = null;
$('#nav').ariaLabel = T('Bereiche'); $('.tools .icon').ariaLabel = T('Einstellungen'); $('.wait').textContent = T('Daten werden geladen …');
async function boot(state = {}) {
  try { await findHost(); } catch (e) { $('#main').innerHTML = `<p class="wait">${esc(say(e.message))}</p>`; return; }
  if (host?.server) { document.body.classList.add('server'); if (!host.user || host.user.fresh) return gate(); }
  if (state.scan) Object.assign(scan, { mode: state.scan.mode ?? null, cust: state.scan.cust || '', since: Date.now() });
  pending = state.form || null;
  route(); findRole(); S.start(onData, sampleData).catch((e) => { S.status.message = message(e); onData(); });
  host?.use('assets').then((a) => { pictures = a; });
  host?.use('downloads').then((d) => { downloads = d; });
}
window.claude?.hot?.snapshot?.(() => ({ scan: { mode: scan.mode, cust: scan.cust }, form: form && !['reason', 'confirm', 'picture', 'password', 'user'].includes(form.key) ? { key: form.key, arg: form.arg, values: [...new FormData($('#dlg form'))] } : null }));
// Als App auf dem Handy: startet auch ohne Internet
if (!window.claude && isSecureContext) navigator.serviceWorker?.register('sw.js').catch((e) => console.warn(e.message));
// Neuer Stand: beim Zurückkehren in die App nachsehen und neu laden, solange nichts offen oder halb eingegeben ist
if (!window.claude) {
  const files = ['./', 'app.js', 'core.js', 'store.js', 'i18n.js', 'style.css', ...(lang === 'de' ? [] : [`lang/${lang}.js`])];
  const state = async () => { const l = await Promise.all(files.map((f) => fetch(f, { cache: 'no-cache' }))); if (l.some((x) => !x.ok)) throw new Error('nicht erreichbar'); return (await Promise.all(l.map((x) => x.text()))).join('\n'); };
  let first = state().catch(() => null), checking = false;
  const look = async () => {
    if (document.hidden || checking) return; checking = true;
    try { const was = await first, now = await state(); if (!was) first = Promise.resolve(now); else if (now !== was && !document.hidden && !$('#dlg').open && !$('#gate') && !val('#code')) { await busyScan; location.reload(); } } catch { /* ohne Internet später */ }
    checking = false;
  };
  document.addEventListener('visibilitychange', look); setInterval(look, 300000);
}
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});
