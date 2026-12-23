// 画面共通部品と状態
import * as db from './db.js';
import * as C from './core.js';
import { TAXES, TAX, norm } from './masters.js';
import { signature } from './mfcsv.js';

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const val = v => (v === null || v === undefined || v === false || v === true ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : esc(v));
export const h = (s, ...v) => new Raw(s.reduce((a, x, i) => a + x + (i < v.length ? val(v[i]) : ''), ''));
export const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
export const jd = d => (d || '').replaceAll('-', '/');
export const num = n => (n < 0 ? h`<span class="neg">-${C.yen(-n)}</span>` : h`${C.yen(n || 0)}`);
export const S = { offices: [], office: null, period: null, journals: [], meta: {} };
export const acts = {}, views = {};
export const ST = { new: ['未連携', 'warn'], sent: ['CSV出力済', 'info'], mf: ['マネフォ', 'ok'], changed: ['連携後に修正', 'bad'] };
export const badge = st => h`<span class="badge ${ST[st][1]}">${ST[st][0]}</span>`;

export async function load() {
  S.offices = (await db.all('offices')).sort((a, b) => (a.name < b.name ? -1 : 1));
  const id = await db.meta('office'); S.meta.backup = (await db.meta('backup')) || {};
  S.office = S.offices.find(o => o.id === id) || S.offices[0] || null;
  if (!S.office) { S.period = null; S.journals = []; return; }
  C.indexOffice(S.office);
  const ps = await db.meta('period:' + S.office.id), t = C.today();
  S.period = S.office.periods.find(p => p.start === ps) || C.periodOf(S.office, t) || S.office.periods.at(-1);
  S.journals = sortJ(await db.byOffice('journals', S.office.id));
}
const sortJ = l => l.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.no || 0) - (b.no || 0)));
export const inPeriod = () => S.journals.filter(j => j.date >= S.period.start && j.date <= S.period.end);
export async function saveOffice() { S.office.updatedAt = Date.now(); C.indexOffice(S.office); await db.tx(['offices'], s => s('offices').put(S.office)); }
export async function saveJournals(put, remove = [], files = [], delFiles = []) {
  const now = Date.now();
  for (const j of put) { j.office = S.office.id; j.createdAt ??= now; j.updatedAt = now; }
  S.office.updatedAt = now;
  await db.tx(['offices', 'journals', 'files'], s => { s('offices').put(S.office); put.forEach(j => s('journals').put(j)); remove.forEach(j => s('journals').delete(j.id)); files.forEach(f => s('files').put(f)); delFiles.forEach(f => s('files').delete(f)); });
  const gone = new Set([...put, ...remove].map(j => j.id)); S.journals = sortJ([...S.journals.filter(j => !gone.has(j.id)), ...put]);
}
// 連携済みの仕訳を直した／消したことを、マネーフォワード側の手作業リストに残す
export const markEdited = (old, j) => { if (!old || old.st === 'new') { j.st = 'new'; return; } if (signature(old) === signature(j) && old.memo === j.memo) { j.st = old.st; j.osig = old.osig; return; } j.st = 'changed'; j.osig = old.osig || signature(old); j.ono = old.ono ?? old.no; };
export async function deleteJournals(list) {
  const o = S.office, at = Date.now(); o.trash ||= [];
  for (const j of list) { o.trash.push({ id: j.id, at }); if (j.st !== 'new') { const t = C.totals(j), l = j.lines[0]; o.deleted.push({ id: C.uid(), osig: j.osig || signature(j), no: j.ono ?? j.no, date: j.date, text: `${l.d?.a || '諸口'} / ${l.c?.a || '諸口'}　${l.r || ''}`, v: t.d, at }); } }
  await saveJournals([], list, [], list.flatMap(j => j.files || []));
}

// ---- 画面切替・通知 ----
export const go = p => { if (location.hash === '#/' + p) render(); else location.hash = '#/' + p; };
export let route = { name: 'home', args: [], q: {} };
export async function render() {
  const [p, q] = location.hash.replace(/^#\//, '').split('?'), [name, ...args] = p.split('/').map(decodeURIComponent);
  route = { name: views[name] ? name : 'home', args, q: Object.fromEntries(new URLSearchParams(q || '')) };
  if (!S.office && !['welcome', 'backup'].includes(route.name)) route.name = 'welcome';
  const v = views[route.name]; closeCombo();
  try { const html = await v.view(route); $('#app').innerHTML = shell(v, html); v.after?.(route); }
  catch (e) { console.error(e); $('#app').innerHTML = shell(v, h`<div class="card"><b>表示できませんでした</b><p>${e.message}</p></div>`); }
}
const NAV = [['日々の入力', [['home', 'ホーム'], ['entry', '仕訳入力'], ['journal', '仕訳帳'], ['bank', '明細取込']]], ['帳簿', [['ledger', '出納帳・元帳'], ['tb', '残高試算表'], ['trend', '推移表'], ['compare', '前期比較'], ['dept', '部門別集計'], ['cash', '資金繰り'], ['partner', '取引先別集計']]], ['決算', [['assets', '固定資産台帳'], ['tax', '消費税集計'], ['fs', '決算書']]], ['連携・設定', [['mf', 'マネフォ連携'], ['backup', 'バックアップ'], ['settings', '設定']]]];
views.menu = { title: 'メニュー', view: () => h`<div class="menu">${NAV.map(([g, l]) => h`<h3>${g}</h3><div class="tiles">${l.map(([k, t]) => h`<a href="#/${k}">${t}</a>`)}</div>`)}</div>` };
const cntNew = () => S.journals.filter(j => j.st === 'new' || j.st === 'changed').length;
function shell(v, html) {
  if (!S.office) return h`<main class="solo">${html}</main>`.s;
  const cur = k => (route.name === k ? 'on' : ''), n = cntNew();
  return h`<aside class="side"><div class="brand">現場会計</div>${NAV.map(([g, l]) => h`<h4>${g}</h4>${l.map(([k, t]) => h`<a class="${cur(k)}" href="#/${k}">${t}${k === 'mf' && n ? h`<i class="cnt">${n}</i>` : ''}</a>`)}`)}</aside>
  <div class="body"><header><select aria-label="事業者" data-on="office">${S.offices.map(o => h`<option value="${o.id}" ${o === S.office ? new Raw('selected') : ''}>${o.name}</option>`)}<option value="+">＋ 事業者を追加</option></select>
  <select aria-label="会計年度" data-on="period">${[...S.office.periods].reverse().map(p => h`<option value="${p.start}" ${p === S.period ? new Raw('selected') : ''}>${jd(p.start).slice(0, 7)}〜${jd(p.end).slice(0, 7)}</option>`)}</select>
  <span class="net ${navigator.onLine ? '' : 'off'}">${navigator.onLine ? 'オンライン' : 'オフライン（入力できます）'}</span></header>
  <main><div class="title"><h1>${v.title}</h1><div class="tools">${v.tools?.(route)}</div></div>${html}</main></div>
  <nav class="tabs">${[['home', 'ホーム'], ['journal', '仕訳帳'], ['entry', '入力'], ['tb', '試算表'], ['menu', 'メニュー']].map(([k, t]) => h`<a class="${cur(k)} ${k === 'entry' ? 'main' : ''}" href="#/${k}">${t}</a>`)}</nav>`.s;
}
let tt; export function toast(m, bad) { const t = $('#toast'); t.textContent = m; t.className = 'show' + (bad ? ' bad' : ''); clearTimeout(tt); tt = setTimeout(() => (t.className = ''), bad ? 6000 : 2600); }
export function dialog(title, body, buttons = [['ok', '閉じる']]) {
  return new Promise(ok => {
    const d = $('#dlg'); d.innerHTML = h`<form method="dialog"><h2>${title}</h2><div class="dbody">${body}</div><div class="row end">${buttons.map(([v, t, c]) => h`<button value="${v}" class="${c || ''}">${t}</button>`)}</div></form>`.s;
    d.onclose = () => ok(d.returnValue || ''); d.returnValue = ''; d.showModal();
  });
}
export const confirmDlg = async (t, m, yes = '実行する', bad) => (await dialog(t, h`<p>${m}</p>`, [['', 'やめる'], ['y', yes, bad ? 'danger' : 'primary']])) === 'y';
export const opt = (list, cur) => list.map(x => { const [v, t] = Array.isArray(x) ? x : [x, x]; return h`<option value="${v}" ${String(v) === String(cur ?? '') ? new Raw('selected') : ''}>${t}</option>`; });
export const checked = b => (b ? new Raw('checked') : '');

// ---- ファイルの受け渡し ----
export async function saveFile(name, data, type) {
  const f = new File([data], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); return true;
}
export const stamp = () => { const d = new Date(); return C.iso(d).replaceAll('-', '') + '_' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0'); };
export const safe = s => s.replace(/[\\/:*?"<>|]/g, '_');

// ---- 候補つき入力（科目・補助・部門・取引先・税区分） ----
const kata = s => norm(s).toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));
export function choices(kind, acc) {
  const o = S.office;
  if (kind === 'acc') return o.accounts.filter(a => a.on !== false).map(a => ({ v: a.name, k: a.kana }));
  if (kind === 'sub') return (o._acc.get(acc)?.subs || []).map(v => ({ v }));
  if (kind === 'dep') return o.departments.map(d => ({ v: d.name }));
  if (kind === 'par') return o.partners.map(d => ({ v: d.name, k: d.kana }));
  return TAXES.filter(t => o.taxes[t.name] ?? t.on).map(t => ({ v: t.name, k: t.short }));
}
let box, boxFor, idx = 0, items = [];
export function closeCombo() { box?.remove(); box = boxFor = null; }
function openCombo(el, all) {
  const kind = el.dataset.combo, q = all ? '' : kata(el.value), src = choices(kind, el.dataset.acc);
  let l = src.map(c => { const a = kata(c.v), b = kata(c.k || ''); return { ...c, r: !q ? 0 : a.startsWith(q) || b.startsWith(q) ? 0 : a.includes(q) || b.includes(q) ? 1 : 9 }; }).filter(c => c.r < 9);
  if (q) l.sort((a, b) => a.r - b.r); items = l.slice(0, 80); idx = q ? 0 : -1;
  closeCombo(); if (!items.length) return;
  box = document.createElement('div'); box.className = 'combo'; boxFor = el;
  box.innerHTML = items.map((c, i) => h`<div data-i="${i}" class="${i === idx ? 'on' : ''}">${c.v}</div>`.s).join('');
  document.body.append(box); const r = el.getBoundingClientRect(), below = innerHeight - r.bottom;
  Object.assign(box.style, { left: Math.min(r.left, innerWidth - Math.max(r.width, 200) - 8) + scrollX + 'px', minWidth: Math.max(r.width, 200) + 'px', ...(below < 200 && r.top > below ? { top: r.top + scrollY - Math.min(260, box.offsetHeight) - 2 + 'px' } : { top: r.bottom + scrollY + 2 + 'px' }) });
  box.onpointerdown = e => { const i = e.target.dataset.i; if (e.pointerType === 'mouse') { e.preventDefault(); if (i) pick(+i); } };
  box.onclick = e => { const i = e.target.dataset.i; if (box && i) pick(+i); };
}
function pick(i) { const el = boxFor; el.value = items[i].v; closeCombo(); el.dispatchEvent(new Event('change', { bubbles: true })); }
document.addEventListener('focusin', e => { if (e.target.dataset?.combo) { e.target.select(); openCombo(e.target, true); } else if (!e.target.closest?.('.combo')) closeCombo(); });
document.addEventListener('input', e => { if (e.target.dataset?.combo && e.isTrusted) openCombo(e.target); });
document.addEventListener('pointerdown', e => { if (box && !e.target.closest('.combo') && e.target !== boxFor) closeCombo(); });
document.addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (box && e.target === boxFor) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, Math.min(items.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1))); $$('div', box).forEach((d, i) => { d.className = i === idx ? 'on' : ''; if (i === idx) d.scrollIntoView({ block: 'nearest' }); }); return; }
    if (e.key === 'Escape') { closeCombo(); return; }
    if ((e.key === 'Enter' || e.key === 'Tab') && idx >= 0) { if (e.key === 'Enter') e.preventDefault(); pick(idx); if (e.key === 'Enter') nextField(e.target); return; }
  }
  if (e.key === 'Enter' && !e.ctrlKey && e.target.matches?.('.entry input:not([type=file]):not([type=checkbox])')) { e.preventDefault(); nextField(e.target); }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && route.name === 'entry') { e.preventDefault(); e.target.blur(); setTimeout(() => acts.saveEntry?.()); }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id?.startsWith('led-')) { e.preventDefault(); const w = e.target.id[4]; e.target.blur(); setTimeout(() => acts.ledSave?.(w)); }
});
function nextField(el) { const id = el.id; setTimeout(() => { const l = $$('.entry input:not([type=file]):not([type=checkbox]), .entry select, .entry button.primary').filter(x => x.offsetParent && (x === el || (id && x.id === id) || !x.dataset.skip)), i = l.findIndex(x => (id ? x.id === id : x === el)); l[i + 1]?.focus(); }); }
export const combo = (kind, id, value, o = {}) => h`<input id="${id}" data-combo="${kind}" data-acc="${o.acc || ''}" ${new Raw(o.on ? `data-on="${o.on}"` : '')} data-arg="${o.arg || ''}" ${new Raw(o.skip ? 'data-skip="1"' : '')} value="${value || ''}" placeholder="${o.ph || ''}" autocomplete="off" autocapitalize="off" aria-label="${o.label || o.ph || ''}">`;

// ---- イベントの振り分け ----
const run = async (n, arg, el, e) => { try { await acts[n]?.(arg, el, e); } catch (x) { console.error(x); toast(x.message || '処理できませんでした。', true); } };
document.addEventListener('click', e => { const el = e.target.closest?.('[data-act]'); if (el) { e.preventDefault(); run(el.dataset.act, el.dataset.arg, el, e); } });
document.addEventListener('change', e => { const el = e.target.closest?.('[data-on]'); if (el) run(el.dataset.on, el.dataset.arg, el, e); });
document.addEventListener('submit', e => { const f = e.target.dataset?.submit; if (f) { e.preventDefault(); run(f, e.target.dataset.arg, e.target, e); } });
addEventListener('hashchange', () => { scrollTo(0, 0); render(); });
addEventListener('online', () => S.office && toast('オンラインになりました')); addEventListener('online', netMark); addEventListener('offline', netMark);
function netMark() { const n = $('.net'); if (n) { n.className = 'net' + (navigator.onLine ? '' : ' off'); n.textContent = navigator.onLine ? 'オンライン' : 'オフライン（入力できます）'; } }
acts.office = async v => {}; // app.js で定義
export const form = f => Object.fromEntries(new FormData(f));
export const deps = cur => h`<select name="dep" data-on="filter" aria-label="部門">${opt([['*', '全部門'], ...S.office.departments.map(d => [d.name, d.name]), ['', '部門なし']], cur ?? '*')}</select>`;
acts.filter = (_, el) => { const f = el.closest('form'), q = new URLSearchParams([...new FormData(f)].filter(([k, v]) => v !== '' || k === 'dep')); go(`${route.name}?${q}`); };
export { TAX, Raw };
