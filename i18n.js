// Sprachen. Der deutsche Text ist zugleich der Schlüssel; lang/<kürzel>.js enthält die Übersetzungen.
// T`${n} von ${m} zurück` sucht den Schlüssel "{0} von {1} zurück".
export const LANGS = { de: 'Deutsch', en: 'English', tr: 'Türkçe', pl: 'Polski', ro: 'Română', uk: 'Українська', ar: 'العربية' };
const stored = () => { try { return localStorage.getItem('sprache'); } catch { return null; } };
const wish = [stored(), ...(globalThis.navigator?.languages || []).map((l) => l.slice(0, 2))].find((l) => LANGS[l]) || 'de';
let words = null;
if (wish !== 'de') try { words = (await import(`./lang/${wish}.js`)).default; } catch (e) { console.warn('Sprache nicht ladbar', e.message); }
export const lang = words ? wish : 'de', rtl = lang === 'ar';
export const locale = { de: 'de-DE', en: 'en-GB', tr: 'tr-TR', pl: 'pl-PL', ro: 'ro-RO', uk: 'uk-UA', ar: 'ar-u-nu-latn-ca-gregory' }[lang];
if (globalThis.document) { document.documentElement.lang = lang; document.documentElement.dir = rtl ? 'rtl' : 'ltr'; }
export function setLang(l) { try { localStorage.setItem('sprache', l); } catch { /* nicht verfügbar */ } location.reload(); }

// Namen und Nummern im arabischen Satz abgrenzen, damit die Reihenfolge stimmt
const fill = (text, v) => text.replace(/\{(\d)\}/g, (_, i) => (rtl ? `\u2068${v[i]}\u2069` : v[i]));
export function T(s, ...v) {
  const key = typeof s === 'string' ? s : s.reduce((a, x, i) => a + (i ? `{${i - 1}}` : '') + x, '');
  return fill(words?.[key] ?? key, v);
}
// Fertige deutsche Sätze aus den Fachregeln, dem Verlauf und vom Server. Unbekanntes bleibt, wie es ist.
export const PATTERNS = ['{0} ist gerade „{1}“. Das geht hier nicht.', '{0} ist schon bei {1} eingetragen. Es ist nichts doppelt passiert.', '{0} ist noch bei {1} eingetragen. Bitte zuerst zurücknehmen.', '{0} gehört fest zu {1}.', '{0} ist schon im Lager.', '{0} ist bei keinem Kunden eingetragen ({1}).', '{0} ist bei einem anderen Kunden eingetragen.', '{0} gehört nicht zu dieser Lieferung. Bitte im Betrieb nachfragen.', '{0} gehört nicht zu dieser Lieferung, sondern zu {1}.', '{0} ist schon geladen. Es ist nichts doppelt passiert.', '{0} wurde gerade erst gebucht. Es ist nichts doppelt passiert.', '{0} ist als verloren gebucht. Öffne den Behälter und wähle „Wiedergefunden“.', '{0} wurde inzwischen weiter gebucht. Rückgängig geht nicht mehr.', '{0} ist gerade im Umlauf und kann nicht neu zugeordnet werden.', 'Ausgegeben an {0}', 'Rückgängig gemacht: {0}', 'Fest zugeordnet: {0}', 'Code verknüpft: {0}', 'Bitte ausfüllen: {0}.'];
const match = PATTERNS.map((key) => [key, new RegExp('^' + key.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '(.+)') + '$', 's')]);
const INNER = ['Im Lager', 'Beim Kunden', 'Beschädigt', 'Verloren', 'Aussortiert', 'einem anderen Kunden', 'Name'];
export function say(text) {
  if (text === 'In den gemeinsamen Bestand gelegt') text = 'Dem Lager zugeordnet'; // frühere Bezeichnung in alten Einträgen
  if (!words || !text) return text;
  if (words[text]) return words[text];
  for (const [key, re] of match) { const m = re.exec(text); if (m) return T(key, ...m.slice(1).map((v) => (key.startsWith('Rückgängig') ? say(v) : INNER.includes(v) ? words[v] || v : v))); }
  return text;
}
