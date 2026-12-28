// Etiketten als PDF auf A4-Bögen, QR-Codes als Vektorgrafik.
import { host } from './host.js';
// Auf dem eigenen Server liegen die Bausteine daneben, damit keine fremden Dienste nötig sind.
const source = (path) => (host?.server ? 'lib/' + path.split('/').pop() : 'https://cdn.jsdelivr.net/npm/' + path);
const loaded = {};
export const lib = (path) => (loaded[path] ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = source(path); s.onload = ok; s.onerror = () => { delete loaded[path]; no(new Error('Ein Baustein konnte nicht geladen werden. Bitte die Verbindung prüfen.')); }; document.head.append(s); }));
const matrix = async (text) => { await lib('qrcode-generator@1.4.4/qrcode.js'); const q = window.qrcode(0, 'M'); q.addData(text.toUpperCase(), 'Alphanumeric'); q.make(); return q; };
export async function qrSvg(text) {
  const q = await matrix(text), n = q.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-label="QR-Code"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000" shape-rendering="crispEdges"/></svg>`;
}
async function drawQr(pdf, text, x, y, size) {
  const q = await matrix(text), n = q.getModuleCount(), m = size / n;
  pdf.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) { let w = 1; while (c + w < n && q.isDark(r, c + w)) w++; pdf.rect(x + c * m, y + r * m, w * m + 0.01, m + 0.01, 'F'); c += w; }
}
async function sheet(list, { cols, rows, w, h, left, top, gap = 0 }, draw) {
  await lib('jspdf@4.2.1/dist/jspdf.umd.min.js');
  const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
  for (let i = 0; i < list.length; i++) {
    const p = i % (cols * rows); if (i && !p) pdf.addPage();
    await draw(pdf, list[i], left + (p % cols) * (w + gap), top + Math.floor(p / cols) * h);
  }
  return pdf.output('blob');
}
const line = (pdf, t, x, y, size, bold, max) => { pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size); const l = pdf.splitTextToSize(String(t), max); pdf.text(l, x, y, { lineHeightFactor: 1.15 }); return y + l.length * size * 0.3528 * 1.15; };
export const assetSheet = (list) => sheet(list, { cols: 3, rows: 8, w: 70, h: 37, left: 0, top: 0.5 }, async (pdf, a, x, y) => {
  await drawQr(pdf, a.tokens[0], x + 5, y + 5, 26);
  const n = line(pdf, a.no, x + 35, y + 14, 14, true, 32);
  line(pdf, a.typeName, x + 35, n + 1, 8, false, 32);
});
