import './v-entry.js'; import './v-reports.js'; import './v-ledger.js'; import './v-settings.js';
import { load, render, $, S, toast } from './ui.js';
import { chan } from './db.js';
let stale = false;
const refresh = async () => { if (!stale || document.hidden || document.activeElement?.closest?.('.entry, dialog')) return; stale = false; await load(); render(); };
if (chan) chan.onmessage = () => { stale = true; refresh(); };
document.addEventListener('visibilitychange', refresh); addEventListener('focus', refresh); addEventListener('hashchange', () => setTimeout(refresh));
load().then(render).catch(e => { $('#app').textContent = 'データを開けませんでした：' + e.message; });
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('./sw.js').then(r => {
    const ask = () => { const w = r.waiting; if (w && navigator.serviceWorker.controller) { const u = $('#upd'); u.hidden = false; u.onclick = () => w.postMessage('activate'); } };
    ask(); r.addEventListener('updatefound', () => r.installing?.addEventListener('statechange', ask));
  }).catch(e => { console.error(e); toast('オフライン用の準備ができませんでした。', true); });
  let had = !!navigator.serviceWorker.controller; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); had = true; });
}
