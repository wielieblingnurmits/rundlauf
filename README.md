# Rundlauf (Arbeitstitel)

Mehrwegbehälter an Kunden ausgeben, in gleicher Menge zurücknehmen und wiederfinden.

Ablauf: Behälter anlegen, etikettieren, Kunden wählen, scannen. Zurückgenommenes ist sofort wieder im Lager. Alles, was ein Kunde an einem Tag
bekommt, ist eine Lieferung. Beim Zurücknehmen zählt die App gegen diese Menge. Schäden lassen sich mit Fotos und
kurzem Text festhalten, direkt bei der Rücknahme oder später.

Fahreransicht: beladen und auf Vollständigkeit prüfen, abholen, Schäden festhalten.

## Eigener Server mit Anmeldung

Läuft als Cloudflare Worker mit D1-Datenbank. Admins verwalten die Zugänge in den Einstellungen:

| Rolle | Darf |
| --- | --- |
| Admin | alles, auch Zugänge anlegen, sperren, löschen und Passwörter zurücksetzen |
| Büro | alles außer Zugänge |
| Fahrer | nur beladen, abholen, Schäden eintragen; der Server prüft jede Buchung |

Einrichten:

1. In Cloudflare unter „Workers & Pages“ dieses Repository importieren. `wrangler.jsonc` enthält alle Angaben,
   die Datenbank wird beim ersten Bereitstellen angelegt. Jeder Stand auf `main` geht danach automatisch online.
2. Beim Worker unter „Settings“, „Variables and Secrets“ ein Secret `SETUP_CODE` mit mindestens 8 Zeichen anlegen.
3. Die Adresse öffnen und mit diesem Code den ersten Admin anlegen. Danach wird der Code nicht mehr gebraucht.

Passwörter verlassen das Gerät nicht: Es schickt nur einen daraus berechneten Schlüssel (PBKDF2, 600.000 Runden),
den der Server gesalzen als Hash speichert. Nach 8 Fehlversuchen ist 15 Minuten Pause.

## Aufbau

- `public/core.js`: Fachregeln, ohne Oberfläche und Datenbank
- `public/store.js`: Speichern, Schutz gegen gleichzeitige Buchungen
- `public/host.js`: Anbindung an den eigenen Server, an Claude oder Vorschau ohne Server
- `public/app.js`, `style.css`, `index.html`: Oberfläche
- `public/labels.js`: QR-Codes und Behälteretiketten als PDF (A4: 3 × 8 zu 70 × 37 mm)
- `public/sample.js`: fiktive Beispieldaten
- `public/lib`, `public/fonts`: jsQR, qrcode-generator, jsPDF und Nunito, unverändert übernommen
- `server/worker.js`: Anmeldung, Zugänge, Daten, Fotos

Tests: `npm test`. Oberfläche ohne Server ansehen: `python3 -m http.server` in `public` starten.
Mit Server: `npx wrangler dev --var SETUP_CODE:einrichten`.

Noch nicht enthalten: mehrere Betriebe, Buchen ohne Netz, native Apps, Import, Vorlagen-Editor.
