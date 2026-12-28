# Rundlauf (Arbeitstitel)

Mehrwegbehälter an Kunden ausgeben, in gleicher Menge zurücknehmen und wiederfinden.

Ablauf: Behälter anlegen, etikettieren, Kunden wählen, scannen. Zurückgenommenes ist sofort wieder im Lager. Alles, was ein Kunde an einem Tag
bekommt, ist eine Lieferung. Beim Zurücknehmen zählt die App gegen diese Menge. Schäden lassen sich mit Fotos und
kurzem Text festhalten, direkt bei der Rücknahme oder später.

Fahreransicht: beladen und auf Vollständigkeit prüfen, abholen, Schäden festhalten. Wer die Seite nicht bearbeiten
darf, bekommt nur diese Ansicht. Kunden, Typen und Einstellungen sind für Fahrer auch in der Datenbank gesperrt.

- `core.js`: Fachregeln, ohne Oberfläche und Datenbank. Tests: `npm test`
- `store.js`: Speichern, Sperren gegen gleichzeitige Buchungen, Vorschau ohne Datenbank
- `app.js`, `style.css`, `index.html`: Oberfläche
- `labels.js`: QR-Codes und Behälteretiketten als PDF (A4: 3 × 8 zu 70 × 37 mm)
- `sample.js`: fiktive Beispieldaten

Lokal ansehen (Daten nur im Arbeitsspeicher): `python3 -m http.server` im Ordner starten.

Noch nicht enthalten: Benutzerkonten mit Rollen, mehrere Betriebe, Buchen ohne Netz,
eigener Server mit API, native Apps, Import, Vorlagen-Editor.
