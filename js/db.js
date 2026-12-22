// 端末内保存（IndexedDB）
let dbp;
const open = () => dbp ??= new Promise((ok, ng) => {
  const r = indexedDB.open('offline-kaikei', 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('meta'); d.createObjectStore('offices', { keyPath: 'id' }); d.createObjectStore('journals', { keyPath: 'id' }).createIndex('office', 'office'); d.createObjectStore('files', { keyPath: 'id' }).createIndex('office', 'office'); };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = () => ng(r.error); r.onblocked = () => ng(new Error('別のタブを閉じてから開き直してください。'));
});
const wait = r => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
export async function tx(stores, fn) {
  const d = await open(), t = d.transaction(stores, 'readwrite');
  const done = new Promise((ok, ng) => { t.oncomplete = () => ok(); t.onabort = t.onerror = () => ng(t.error || new Error('保存できませんでした。')); });
  fn(n => t.objectStore(n)); await done; chan?.postMessage('changed');
}
const get = async (s, f) => f((await open()).transaction(s).objectStore(s));
export const all = s => get(s, o => wait(o.getAll()));
export const byOffice = (s, id) => get(s, o => wait(o.index('office').getAll(id)));
export const one = (s, id) => get(s, o => wait(o.get(id)));
export const meta = k => get('meta', o => wait(o.get(k)));
export const setMeta = (k, v) => tx(['meta'], s => s('meta').put(v, k));
export const chan = 'BroadcastChannel' in globalThis ? new BroadcastChannel('offline-kaikei') : null;
export async function removeOffice(id) {
  const [j, f] = [await byOffice('journals', id), await byOffice('files', id)];
  await tx(['offices', 'journals', 'files'], s => { s('offices').delete(id); j.forEach(x => s('journals').delete(x.id)); f.forEach(x => s('files').delete(x.id)); });
}
