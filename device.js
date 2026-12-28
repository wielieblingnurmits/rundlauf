// Testversion ohne Server: Daten und Fotos liegen im Speicher dieses Geräts (IndexedDB).
let db = null;
export const photos = new Map(); // Kennung -> Adresse zum Anzeigen
export const works = () => !!db;
const wrap = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const write = (store, fn) => new Promise((ok, no) => { const t = db.transaction(store, 'readwrite'); fn(t.objectStore(store)); t.oncomplete = ok; t.onerror = t.onabort = () => no(Object.assign(new Error('voll'), { code: 'quota_exceeded' })); });

export async function open() { // liefert die gemerkten Daten oder null beim ersten Start
  try {
    const r = indexedDB.open('rundlauf-test', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('daten'); r.result.createObjectStore('fotos'); };
    db = await wrap(r);
    const get = db.transaction(['daten', 'fotos']), [data, ids, blobs] = await Promise.all([wrap(get.objectStore('daten').get('alles')), wrap(get.objectStore('fotos').getAllKeys()), wrap(get.objectStore('fotos').getAll())]);
    ids.forEach((id, i) => photos.set(id, URL.createObjectURL(new Blob([blobs[i]], { type: 'image/jpeg' }))));
    navigator.storage?.persist?.().catch(() => {});
    return data || null;
  } catch (e) { console.warn('Speicher auf diesem Gerät nicht verfügbar', e); db = null; return null; }
}
export const keep = async (data) => { if (db) await write('daten', (s) => s.put(JSON.parse(JSON.stringify(data)), 'alles')); };
export async function keepPhoto(blob) {
  const id = crypto.randomUUID().replaceAll('-', '');
  if (db) { const raw = await blob.arrayBuffer(); await write('fotos', (s) => s.put(raw, id)); }
  photos.set(id, URL.createObjectURL(blob));
  return id;
}
export async function dropPhoto(id) { if (db) await write('fotos', (s) => s.delete(id)); URL.revokeObjectURL(photos.get(id)); photos.delete(id); }
