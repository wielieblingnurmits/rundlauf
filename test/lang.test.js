// Jede Sprache muss jeden Text der Oberfläche, der Fachregeln und des Servers kennen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PATTERNS, LANGS } from '../public/i18n.js';
import { STATES } from '../public/core.js';
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const slots = (s) => [...new Set(s.match(/\{\d\}/g) || [])].sort().join();

function used() {
  const app = read('public/app.js'), keys = new Set([...PATTERNS, ...Object.values(STATES), 'einem anderen Kunden', 'Beim Scannen gemeldet']);
  for (const m of app.matchAll(/\bT\('((?:[^'\\]|\\.)+)'\)/g)) keys.add(m[1].replaceAll("\\'", "'"));
  for (let i = -1; (i = app.indexOf('T`', i + 1)) >= 0;) { // T`…` mit Platzhaltern, auch verschachtelt
    let key = '', n = 0, j = i + 2;
    for (; app[j] !== '`'; j++) {
      if (app.slice(j, j + 2) !== '${') { key += app[j]; continue; }
      let depth = 1; j += 2; for (let tick = 0; depth; j++) { if (app[j] === '`') tick ^= 1; if (app[j] === '{') depth++; if (app[j] === '}') depth--; }
      j--; key += `{${n++}}`;
    }
    keys.add(key);
  }
  for (const f of ['public/core.js', 'public/store.js', 'public/host.js', 'public/labels.js', 'server/worker.js'])
    for (const line of read(f).split('\n').filter((l) => !l.trim().startsWith('//')))
      for (const m of line.matchAll(/'([A-ZÄÖÜ][^']*[a-zäöüß][^']*[.])'/g)) if (!/SELECT|INSERT|jsdelivr/.test(m[1]) && !/^[A-Z]\.$/.test(m[1])) keys.add(m[1]);
  for (const m of read('public/core.js').matchAll(/(?:what: |\? |what = |'(?:frei|gesperrt|kunde|verloren|aussortiert)', |: )'([A-ZÄÖÜ][a-zäöüß]+[^'.]*)'/g)) keys.add(m[1]);
  return keys;
}
for (const l of Object.keys(LANGS).filter((x) => x !== 'de')) test('Sprache ' + l + ' ist vollständig', async () => {
  const words = (await import(`../public/lang/${l}.js`)).default, keys = used();
  assert.deepEqual([...keys].filter((k) => !words[k]), [], 'fehlende Übersetzungen');
  assert.deepEqual(Object.keys(words).filter((k) => !keys.has(k)), [], 'nicht mehr benutzte Übersetzungen');
  assert.deepEqual(Object.entries(words).filter(([k, v]) => slots(k) !== slots(v)).map((x) => x[0]), [], 'Platzhalter passen nicht');
});
