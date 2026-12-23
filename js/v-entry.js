// ホーム・仕訳入力・仕訳帳・明細取込
import { S, h, acts, views, $, $$, jd, num, badge, go, render, toast, confirmDlg, dialog, opt, checked, combo, saveJournals, saveOffice, markEdited, deleteJournals, inPeriod, form, route, ST, saveFile, stamp, safe } from './ui.js';
import * as C from './core.js';
import * as db from './db.js';
import { INVOICES, TAX, invoiceRatio, norm, transitional } from './masters.js';
import { parseCSV, decodeBytes, toCSV, exportRows, encodeSJIS } from './mfcsv.js';

views.home = { title: 'ホーム', view: () => {
  const o = S.office, p = S.period, js = S.journals, t = C.today(), to = t < p.start ? p.start : t > p.end ? p.end : t;
  const pl = C.trialBalance(o, js, p, 'PL'), g = l => pl.find(r => r.label === l && r.v)?.v[3] || 0, n = js.filter(j => j.st === 'new').length, ch = js.filter(j => j.st === 'changed').length + o.deleted.length;
  const cash = o.accounts.filter(a => a.cat === 'cash'), b = C.balances(o, js, p, { to }), last = S.meta.backup[o.id], tr = C.transition(o, js, p, 'PL'), rows = ['売上高合計', '販売管理費計', '経常利益'].map(l => tr.rows.find(r => r.label === l && r.v)).filter(Boolean);
  const cashRows = cash.map(a => [a.name, b.get(a.name)?.close || 0]).filter(x => x[1]);
  const old = js.length && (!last || Date.now() - last > 7 * 864e5);
  return h`${old && h`<div class="note warn">この端末のデータは${last ? `${Math.floor((Date.now() - last) / 864e5)}日間` : 'まだ一度も'}バックアップされていません。<a href="#/backup">バックアップする</a></div>`}
  <div class="stats"><a href="#/mf"><small>マネフォ未連携</small><b>${n}件</b>${ch ? h`<em>修正・削除の反映待ち ${ch}件</em>` : ''}</a><a href="#/tb?st=BS"><small>現預金残高（${jd(to)}）</small><b>${num(cashRows.reduce((a, x) => a + x[1], 0))}</b></a><a href="#/tb?st=PL"><small>売上高（年度累計）</small><b>${num(g('売上高合計'))}</b></a><a href="#/tb?st=PL"><small>当期純利益（年度累計）</small><b>${num(g('当期純利益'))}</b></a></div>
  <div class="cols"><section class="card"><h2>最近入力した仕訳</h2>${[...js].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8).map(jcard)}${!js.length && h`<p class="mut">まだ仕訳がありません。<a href="#/mf">マネフォの仕訳帳を取り込む</a>か、<a href="#/entry">仕訳を入力</a>してください。</p>`}</section>
  <section class="card"><h2>現預金の内訳</h2><table class="list"><tbody>${cashRows.map(([a, v]) => h`<tr><td><a href="#/ledger?a=${encodeURIComponent(a)}">${a}</a></td><td class="n">${num(v)}</td></tr>`)}</tbody></table>${!cashRows.length && h`<p class="mut">残高のある現預金はありません。</p>`}</section></div>
  <section class="card"><h2>月次の推移</h2><div class="scroll"><table class="grid"><thead><tr><th></th>${tr.cols.map(c => h`<th class="n">${c}</th>`)}</tr></thead><tbody>${rows.map(r => h`<tr><th>${r.label}</th>${r.v.map(v => h`<td class="n">${num(v)}</td>`)}</tr>`)}</tbody></table></div></section>`;
} };
const jcard = j => { const l = j.lines[0], t = C.totals(j), more = j.lines.length > 1; return h`<a class="jc" href="#/entry/${j.id}"><span><small>${jd(j.date)}　No.${j.no}</small>${l.d?.a || '諸口'} / ${l.c?.a || '諸口'}${more ? ` ほか${j.lines.length - 1}行` : ''}<small>${l.r}</small></span><span class="n">${num(t.d)}<br>${badge(j.st)}</span></a>`; };

// ---- 仕訳入力 ----
let ed = null;
const blank = () => ({ a: '', s: '', dep: '', p: '', t: '', inv: '', v: 0 });
const fresh = date => ({ id: null, no: null, date: date || (() => { const t = C.today(); return t < S.period.start || t > S.period.end ? S.period.end : t; })(), lines: [{ d: blank(), c: blank(), r: '' }], memo: '', tags: [], types: [], adj: false, files: [] });
const canSimple = j => j.lines.length === 1 && j.lines[0].d && j.lines[0].c;
function kindOf(l) { const cash = s => ['cash'].includes(S.office._acc.get(s?.a)?.cat); return cash(l.d) && cash(l.c) ? 'move' : cash(l.d) ? 'in' : 'out'; }
export function startEntry(j, o = {}) { ed = { j, old: o.old || null, mode: o.mode || (canSimple(j) ? (localStorage.kaikeiMode || 'simple') : 'slip'), kind: o.kind || (j.lines[0].d?.a ? kindOf(j.lines[0]) : 'out'), addFiles: [], delFiles: [] }; }
views.entry = {
  title: '仕訳入力',
  view: async r => {
    const id = r.args[0];
    if (id) { if (ed?.old?.id !== id) { const old = S.journals.find(j => j.id === id); if (!old) return h`<div class="card">この仕訳は見つかりません。<a href="#/journal">仕訳帳へ</a></div>`; startEntry(structuredClone(old), { old }); ed.j.lines.forEach(l => { l.d ||= blank(); l.c ||= blank(); }); } }
    else if (!ed || ed.old) startEntry(fresh());
    if (ed.j.lines.length > 1) ed.mode = 'slip';
    const j = ed.j, files = [...(await Promise.all((j.files || []).map(f => db.one('files', f)))).filter(Boolean), ...ed.addFiles];
    return h`<div class="entry card"><div class="row"><div class="seg">${[['simple', '簡単入力'], ['slip', '振替伝票']].map(([k, t]) => h`<button data-act="edMode" data-arg="${k}" class="${ed.mode === k ? 'on' : ''}">${t}</button>`)}</div>
    ${ed.old && h`<span class="mut">No.${j.no} を編集中 ${badge(ed.old.st)}</span>`}<span class="grow"></span><button data-act="tplPick">仕訳辞書</button></div>
    ${ed.old && ed.old.st !== 'new' && h`<p class="note">この仕訳はマネフォにもあります。直した場合は、マネフォ側の修正も必要です（「マネフォ連携」に一覧が出ます）。</p>`}
    <div class="fields"><label>取引日<input type="date" id="e-date" value="${j.date}" data-on="edSet" data-arg="date"></label>${ed.mode === 'slip' && h`<label class="chk"><input type="checkbox" ${checked(j.adj)} data-on="edSet" data-arg="adj">決算整理仕訳</label>`}</div>
    ${ed.mode === 'simple' ? simple(j) : slip(j)}
    <div class="fields wide"><label>タグ（複数は | で区切る）<input id="e-tags" value="${j.tags.join('|')}" data-on="edSet" data-arg="tags"></label><label>仕訳メモ<input id="e-memo" maxlength="200" value="${j.memo}" data-on="edSet" data-arg="memo"></label></div>
    <div class="files">${files.map(f => h`<span><button data-act="fileOpen" data-arg="${f.id}">${f.name}</button><button data-act="fileDel" data-arg="${f.id}" aria-label="${f.name}を外す">×</button></span>`)}<label class="btn">証憑を添付・撮影<input type="file" accept="image/*,application/pdf" multiple hidden data-on="fileAdd"></label></div>
    <div id="e-err" class="err"></div>
    <div class="row end sticky">${ed.old && h`<button class="danger" data-act="delOne">削除</button><button data-act="dupOne">複製</button>`}<button data-act="tplSave">辞書に登録</button><button data-act="edClear">${ed.old ? '編集をやめる' : 'クリア'}</button><button class="primary" data-act="saveEntry" title="Ctrl+Enter">${ed.old ? '更新する' : '登録する'}</button></div></div>
    ${!ed.old && h`<section class="card"><h2>直近の入力</h2>${[...S.journals].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5).map(jcard)}</section>`}`;
  },
  after: () => { showTax(); const d = $('#e-more'); if (d) d.ontoggle = () => { localStorage.kaikeiDetail = d.open ? '1' : '0'; }; },
};
const inv = (s, k) => h`<select id="e-${k}-inv" data-on="edSide" data-arg="${k}.inv" aria-label="インボイス区分">${opt([['', TAX[s.t]?.kind.startsWith('buy') ? '適格' : '—'], ...INVOICES.slice(1).filter(i => i.from <= ed.j.date || i.name === s.inv).map(i => [i.name, i.name])], s.inv === '適格' ? '' : s.inv)}</select>`;
const amt = (k, v) => h`<input id="e-${k}-v" class="n" inputmode="numeric" value="${v ? C.yen(v) : ''}" data-on="edSide" data-arg="${k}.v" placeholder="0" aria-label="金額">`;
const full = (s, k) => h`<label>勘定科目${combo('acc', `e-${k}-a`, s.a, { on: 'edSide', arg: k + '.a' })}</label><label>補助科目${combo('sub', `e-${k}-s`, s.s, { on: 'edSide', arg: k + '.s', acc: s.a })}</label><label>金額（税込）${amt(k, s.v)}</label><label>税区分${combo('tax', `e-${k}-t`, s.t, { on: 'edSide', arg: k + '.t' })}</label><label>インボイス${inv(s, k)}</label><label>部門${combo('dep', `e-${k}-dep`, s.dep, { on: 'edSide', arg: k + '.dep' })}</label><label>取引先${combo('par', `e-${k}-p`, s.p, { on: 'edSide', arg: k + '.p' })}</label><label>うち税額<input id="e-${k}-x" class="n" inputmode="numeric" data-on="edSide" data-arg="${k}.x" value="${s.x ?? ''}" data-tax="${k}" aria-label="税額"></label>`;
function simple(j) {
  const l = j.lines[0], K = { out: ['費用・支払の内容', '支払方法', 'd', 'c'], in: ['収入の内容', '入金先', 'c', 'd'], move: ['移動元', '移動先', 'c', 'd'] }[ed.kind], [m, q] = [K[2], K[3]], main = l[m], pay = l[q];
  return h`<div class="seg big">${[['out', '支出'], ['in', '収入'], ['move', '振替']].map(([k, t]) => h`<button data-act="edKind" data-arg="${k}" class="${ed.kind === k ? 'on' : ''}">${t}</button>`)}</div>
  <div class="fields simple"><label class="amt">金額（税込）${amt('0.' + m, main.v)}</label><label>${K[0]}${combo('acc', `e-0.${m}-a`, main.a, { on: 'edSide', arg: `0.${m}.a`, ph: '科目名・よみで検索' })}</label><label>${K[1]}${combo('acc', `e-0.${q}-a`, pay.a, { on: 'edSide', arg: `0.${q}.a`, ph: '現金・普通預金など' })}</label>
  <label class="w2">摘要<input id="e-0-r" maxlength="200" value="${l.r}" data-on="edRemark" data-arg="0" placeholder="支払先・内容"></label></div>
  <details id="e-more" ${localStorage.kaikeiDetail === '1' ? 'open' : ''}><summary>税区分・補助科目・部門・取引先</summary><div class="fields"><label>税区分${combo('tax', `e-0.${m}-t`, main.t, { on: 'edSide', arg: `0.${m}.t` })}</label><label>インボイス${inv(main, '0.' + m)}</label><label>うち税額<input id="e-0.${m}-x" class="n" inputmode="numeric" data-on="edSide" data-arg="0.${m}.x" value="${main.x ?? ''}" data-tax="0.${m}"></label><label>${main.a || K[0]}の補助科目${combo('sub', `e-0.${m}-s`, main.s, { on: 'edSide', arg: `0.${m}.s`, acc: main.a })}</label><label>${pay.a || K[1]}の補助科目${combo('sub', `e-0.${q}-s`, pay.s, { on: 'edSide', arg: `0.${q}.s`, acc: pay.a })}</label><label>部門${combo('dep', `e-0.${m}-dep`, main.dep, { on: 'edSide', arg: `0.${m}.dep` })}</label><label>取引先${combo('par', `e-0.${m}-p`, main.p, { on: 'edSide', arg: `0.${m}.p` })}</label></div></details>`;
}
function slip(j) {
  const t = C.totals(j);
  return h`${j.lines.map((l, i) => h`<fieldset class="line"><legend>${i + 1}行目 ${j.lines.length > 1 && h`<button data-act="lineDel" data-arg="${i}">行を削除</button>`}</legend><div class="dc"><div class="dr"><b>借方</b><div class="fields">${full(l.d, i + '.d')}</div></div><div class="cr"><b>貸方</b><div class="fields">${full(l.c, i + '.c')}</div></div></div><label>摘要<input id="e-${i}-r" maxlength="200" value="${l.r}" data-on="edRemark" data-arg="${i}"></label></fieldset>`)}
  <div class="row"><button data-act="lineAdd">行を追加</button><span class="grow"></span><span id="e-sum" class="sum ${t.d === t.c ? '' : 'bad'}">借方 ${C.yen(t.d)}　貸方 ${C.yen(t.c)}　差額 ${C.yen(t.d - t.c)}</span></div>`;
}
const sideAt = k => { const [i, s] = k.split('.'); return ed.j.lines[i][s]; };
function showTax() { for (const el of $$('[data-tax]')) { const s = sideAt(el.dataset.tax); el.placeholder = C.yen(C.calcTax(s.v, s.t, s.inv, S.office.rounding)) + '（自動）'; } const e = $('#e-sum'); if (e) { const t = C.totals(ed.j); e.className = 'sum' + (t.d === t.c ? '' : ' bad'); e.textContent = `借方 ${C.yen(t.d)}　貸方 ${C.yen(t.c)}　差額 ${C.yen(t.d - t.c)}`; } }
acts.edSet = (k, el) => { const j = ed.j; if (k === 'date') { j.date = el.value; render(); } else if (k === 'adj') { j.adj = el.checked; if (j.adj) { const p = C.periodOf(S.office, j.date); if (p) j.date = p.end; } render(); } else if (k === 'tags') j.tags = [...new Set(el.value.split('|').map(x => x.trim()).filter(Boolean))]; else j[k] = el.value; };
acts.edRemark = (i, el) => { ed.j.lines[i].r = el.value.trim(); };
acts.edSide = (arg, el) => {
  const [i, k, f] = arg.split('.'), l = ed.j.lines[i], s = l[k]; let again = false;
  if (f === 'v') {
    const v = C.parseAmount(el.value); if (Number.isNaN(v)) { toast('金額は整数で入力してください。', true); el.value = s.v || ''; return; }
    const o = l[k === 'd' ? 'c' : 'd']; s.v = v; el.value = v ? C.yen(v) : ''; delete s.x; const x = $(`[data-tax="${i}.${k}"]`); if (x) x.value = '';
    if (ed.mode === 'simple' || (ed.j.lines.length === 1 && !o.v)) { o.v = v; delete o.x; const oe = $(`[id="e-${i}.${k === 'd' ? 'c' : 'd'}-v"]`); if (oe) oe.value = v ? C.yen(v) : ''; }
  } else if (f === 'x') { const v = C.parseAmount(el.value); if (el.value.trim() === '') delete s.x; else if (Number.isNaN(v)) toast('税額は整数で入力してください。', true); else s.x = v; }
  else {
    let v = el.value.trim();
    if (f === 'a' || f === 't') { const list = f === 'a' ? S.office.accounts.map(a => a.name) : Object.keys(TAX), m = list.find(x => norm(x) === norm(v)); if (m) v = m; else if (v) { toast(f === 'a' ? `勘定科目「${v}」は登録されていません。設定から追加できます。` : `税区分「${v}」はありません。`, true); el.value = s[f]; return; } }
    if (f === 'a' && v !== s.a) { s.s = ''; s.t = S.office._acc.get(v)?.tax || '対象外'; s.inv = ''; delete s.x; again = true; }
    if (f === 't') { delete s.x; again = true; if (!TAX[v]?.kind.startsWith('buy')) s.inv = ''; }
    if (f === 'inv') { delete s.x; const x = $(`[data-tax="${i}.${k}"]`); if (x) x.value = ''; }
    s[f] = v;
  }
  if (again) { const id = document.activeElement?.id; render().then(() => id && document.getElementById(id)?.focus()); } else showTax();
};
acts.edMode = m => { if (m === 'simple' && !canSimple(ed.j)) return toast('複数行の仕訳は振替伝票で編集します。', true); ed.mode = m; localStorage.kaikeiMode = m; render(); };
acts.edKind = k => { const was = ed.kind; ed.kind = k; if ((was === 'out') !== (k === 'out')) { const l = ed.j.lines[0]; [l.d, l.c] = [l.c, l.d]; } render(); };
acts.lineAdd = () => { const t = C.totals(ed.j), n = { d: blank(), c: blank(), r: ed.j.lines.at(-1).r }, x = t.d - t.c; if (x > 0) n.c.v = x; if (x < 0) n.d.v = -x; ed.j.lines.push(n); render(); };
acts.lineDel = i => { ed.j.lines.splice(+i, 1); render(); };
acts.edClear = () => { const was = ed.old; ed = null; was ? history.length > 1 ? history.back() : go('journal') : render(); };
const checkJournal = (j, old) => { const o = S.office, err = C.validate(o, j); if (old && o.lockDate && old.date <= o.lockDate) err.push('入力制限中の期間の仕訳は変更できません。'); return err; };
// 検査して保存する。新規は採番し、連携済みの修正は印を付ける。戻り値はエラーの一覧
export async function commitJournal(j, old, addFiles = [], delFiles = []) {
  const o = S.office, err = checkJournal(j, old); if (err.length) return err;
  for (const l of j.lines) for (const s of [l.d, l.c]) { if (!s) continue; const a = o._acc.get(s.a); if (s.s && !a.subs.includes(s.s)) a.subs.push(s.s); if (s.dep && !o.departments.some(d => d.name === s.dep)) o.departments.push({ name: s.dep }); if (s.p && !o.partners.some(d => d.name === s.p)) o.partners.push({ name: s.p, kana: '' }); }
  if (!old) { j.id = C.uid(); j.st = 'new'; } else markEdited(old, j);
  if (!old || C.periodOf(o, old.date) !== C.periodOf(o, j.date)) j.no = C.nextNo(o, S.journals.filter(x => x !== old), j.date);
  j.files = [...(j.files || []).filter(f => !delFiles.includes(f)), ...addFiles.map(f => f.id)];
  await saveJournals([j], [], addFiles.map(f => ({ ...f, office: o.id })), delFiles);
  return [];
}
acts.saveEntry = async () => {
  if (!ed || ed.busy) return; const j = structuredClone(ed.j), filled = s => s && (s.a || s.v);
  j.lines = j.lines.map(l => ({ d: filled(l.d) ? l.d : null, c: filled(l.c) ? l.c : null, r: l.r })).filter(l => l.d || l.c);
  const old = ed.old, err = checkJournal(j, old);
  if (err.length) { $('#e-err').innerHTML = h`${err.map(e => h`<div>${e}</div>`)}`.s; $('#e-err').scrollIntoView({ block: 'nearest' }); return; }
  ed.busy = true;
  try {
    await commitJournal(j, old, ed.addFiles, ed.delFiles);
    toast(old ? '更新しました' : `No.${j.no} を登録しました`);
    if (old) { ed = null; history.length > 1 ? history.back() : go('journal'); }
    else { const kind = ed.kind, keep = j.lines[0], cash = kind === 'out' ? 'c' : 'd'; startEntry(fresh(j.date), { kind }); if (j.lines.length === 1 && keep[cash]) { const s = ed.j.lines[0][cash]; s.a = keep[cash].a; s.s = keep[cash].s; s.t = keep[cash].t; } await render(); $('.entry .amt input, .entry .line input')?.focus(); }
  } finally { if (ed) ed.busy = false; }
};
export const lockChk = l => { if (S.office.lockDate && l.some(j => j.date <= S.office.lockDate)) throw new Error('入力制限中の期間の仕訳は変更できません。'); };
acts.delOne = async () => { const old = ed.old; lockChk([old]); if (!await confirmDlg('仕訳の削除', `No.${old.no} を削除します。元に戻せません。${old.st !== 'new' ? 'マネフォ側の仕訳は自動では消えません。' : ''}`, '削除する', true)) return; await deleteJournals([old]); ed = null; toast('削除しました'); go('journal'); };
acts.dupOne = () => { const j = structuredClone(ed.j); Object.assign(j, { id: null, no: null, files: [], st: undefined, types: [] }); delete j.osig; delete j.ono; delete j.batch; delete j.createdAt; startEntry(j, { mode: ed.mode, kind: ed.kind }); go('entry'); toast('複製しました。内容を確認して登録してください'); };
acts.fileAdd = async (_, el) => {
  for (const f of el.files) {
    let b = f; if (f.type.startsWith('image/')) try { const im = await createImageBitmap(f), k = Math.min(1, 2400 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85)); } catch { b = f; }
    if (b.size > 15e6) { toast(`${f.name} は大きすぎます（上限15MB）。`, true); continue; }
    ed.addFiles.push({ id: C.uid(), name: f.name, type: b.type || f.type, data: await b.arrayBuffer() });
  } render();
};
acts.fileDel = id => { if (ed.addFiles.some(f => f.id === id)) ed.addFiles = ed.addFiles.filter(f => f.id !== id); else { ed.delFiles.push(id); ed.j.files = ed.j.files.filter(f => f !== id); } render(); };
acts.fileOpen = async id => { const f = ed.addFiles.find(x => x.id === id) || await db.one('files', id), type = /^(image\/(jpeg|png|webp|gif|heic)|application\/pdf)$/.test(f.type) ? f.type : 'application/octet-stream', u = URL.createObjectURL(new Blob([f.data], { type })); setTimeout(() => URL.revokeObjectURL(u), 6e5); if (type.startsWith('image/')) dialog(f.name, h`<img class="pv" src="${u}" alt="${f.name}">`); else window.open(u, '_blank'); };
acts.tplSave = async () => { const r = await dialog('仕訳辞書に登録', h`<label>名前<input id="tpl-n" value="${ed.j.lines[0].r}"></label><p class="mut">科目・摘要・金額を呼び出せるようにします。</p>`, [['', 'やめる'], ['y', '登録', 'primary']]); const n = $('#tpl-n').value.trim(); if (r !== 'y') return; if (!n) return toast('名前を入力してください。', true); S.office.templates.push({ id: C.uid(), name: n, lines: structuredClone(ed.j.lines), kind: ed.kind }); await saveOffice(); toast('辞書に登録しました'); };
acts.tplPick = async () => { const t = S.office.templates, r = await dialog('仕訳辞書', t.length ? h`<div class="stack">${t.map(x => h`<button value="${x.id}">${x.name}</button>`)}</div>` : h`<p>登録がありません。仕訳を入力して「辞書に登録」を押してください。</p>`), x = t.find(y => y.id === r); if (!x) return; ed.j.lines = structuredClone(x.lines); ed.kind = x.kind || 'out'; if (!canSimple(ed.j)) ed.mode = 'slip'; render(); };

// ---- 仕訳帳 ----
const match = (j, q) => {
  if (q.from && j.date < q.from || q.to && j.date > q.to) return false; if (q.st && j.st !== q.st) return false; if (q.adj && !j.adj) return false;
  const ss = j.lines.flatMap(l => [l.d, l.c].filter(Boolean)); if (q.a && !ss.some(s => s.a === q.a)) return false; if (q.dep !== undefined && q.dep !== '*' && !ss.some(s => (s.dep || '') === q.dep)) return false;
  if (q.tag && !j.tags.includes(q.tag)) return false;
  if (q.min && !ss.some(s => s.v >= +q.min)) return false; if (q.max && !ss.some(s => s.v <= +q.max)) return false;
  if (q.k) { const t = norm([j.no, j.memo, ...j.tags, ...j.lines.map(l => l.r), ...ss.flatMap(s => [s.a, s.s, s.p, s.dep, s.v])].join(' ')).toLowerCase(); if (!q.k.split(/[\s　]+/).every(w => t.includes(norm(w).toLowerCase()))) return false; } return true;
};
let sel = new Set(); const PAGE = 100;
views.journal = { title: '仕訳帳', tools: () => h`<button data-act="jCsv">この一覧をCSV出力</button><a class="btn primary" href="#/entry">仕訳を入力</a>`, view: r => {
  const q = r.q, list = inPeriod().filter(j => match(j, q)).reverse(), pg = Math.min(+q.pg || 0, Math.max(0, Math.ceil(list.length / PAGE) - 1)), show = list.slice(pg * PAGE, pg * PAGE + PAGE), tags = [...new Set(S.journals.flatMap(j => j.tags))].sort(); sel = new Set();
  const more = q.from || q.to || q.min || q.max || q.tag || q.adj || (q.dep !== undefined && q.dep !== '*');
  return h`<form class="filter card" data-submit="jFilter"><div class="fields"><label>キーワード<input name="k" value="${q.k}" placeholder="摘要・科目・取引先・金額"></label><label>勘定科目<select name="a" data-on="filter"><option value="">すべて</option>${opt(S.office.accounts.map(a => a.name), q.a)}</select></label><label>連携状態<select name="st" data-on="filter"><option value="">すべて</option>${opt(Object.entries(ST).map(([k, v]) => [k, v[0]]), q.st)}</select></label><button class="primary">検索</button></div>
  <details ${more ? 'open' : ''}><summary>詳しい条件</summary><div class="fields"><label>開始日<input type="date" name="from" value="${q.from}"></label><label>終了日<input type="date" name="to" value="${q.to}"></label><label>金額の下限<input name="min" inputmode="numeric" value="${q.min}"></label><label>金額の上限<input name="max" inputmode="numeric" value="${q.max}"></label><label>部門<select name="dep">${opt([['*', '全部門'], ...S.office.departments.map(d => [d.name, d.name]), ['', '部門なし']], q.dep ?? '*')}</select></label><label>タグ<select name="tag"><option value="">すべて</option>${opt(tags, q.tag)}</select></label><label class="chk"><input type="checkbox" name="adj" value="1" ${checked(q.adj)}>決算整理のみ</label></div></details></form>
  <div class="row"><span>${list.length.toLocaleString()}件　合計 ${C.yen(list.reduce((a, j) => a + C.totals(j).d, 0))}円</span><span class="grow"></span><button data-act="selDel" class="danger">選択した仕訳を削除</button></div>
  <div class="card nopad jl"><table class="grid"><thead><tr><th><input type="checkbox" data-on="selAll" aria-label="すべて選択"></th><th>日付 / No</th><th>借方</th><th class="n">金額</th><th>貸方</th><th class="n">金額</th><th>摘要</th><th>状態</th></tr></thead><tbody>${show.map(j => j.lines.map((l, i) => h`<tr class="${i ? 'sub' : 'first'}" data-act="jOpen" data-arg="${j.id}"><td>${!i && h`<input type="checkbox" data-sel="${j.id}" aria-label="No.${j.no}を選択">`}</td><td>${!i && h`${jd(j.date)}<small>No.${j.no}${j.adj ? ' 決算' : ''}${j.files?.length ? ' 証憑あり' : ''}</small>`}</td>${[l.d, l.c].map(s => h`<td>${s && h`${s.a}<small>${[s.s, s.dep, s.p].filter(Boolean).join('・')}</small><small>${s.t !== '対象外' ? s.t : ''} ${s.inv && s.inv !== '適格' ? s.inv : ''}</small>`}</td><td class="n">${s && num(s.v)}</td>`)}<td>${l.r}${!i && h`<small>${j.tags.join('・')}</small>`}</td><td>${!i && badge(j.st)}</td></tr>`))}</tbody></table><div class="cards">${show.map(jcard)}</div>${!show.length && h`<p class="mut pad">条件に合う仕訳はありません。</p>`}</div>
  ${list.length > PAGE && h`<div class="row end"><button data-act="jPage" data-arg="${pg - 1}">前へ</button><span>${pg + 1} / ${Math.ceil(list.length / PAGE)}</span><button data-act="jPage" data-arg="${pg + 1}">次へ</button></div>`}`;
} };
acts.jFilter = (_, f) => go('journal?' + new URLSearchParams([...new FormData(f)].filter(([k, v]) => v !== '' || k === 'dep')));
acts.jPage = p => { if (+p >= 0) go('journal?' + new URLSearchParams({ ...route.q, pg: p })); };
acts.jOpen = (id, el, e) => { if (e.target.closest('input')) { const c = e.target; setTimeout(() => { c.checked = !sel.has(c.dataset.sel); c.checked ? sel.add(c.dataset.sel) : sel.delete(c.dataset.sel); }); return; } go('entry/' + id); };
acts.selAll = (_, el) => $$('[data-sel]').forEach(c => { c.checked = el.checked; el.checked ? sel.add(c.dataset.sel) : sel.delete(c.dataset.sel); });
acts.selDel = async () => { const l = S.journals.filter(j => sel.has(j.id)); if (!l.length) return toast('削除する仕訳を選んでください。', true); lockChk(l); if (!await confirmDlg('仕訳の削除', `${l.length}件を削除します。元に戻せません。`, '削除する', true)) return; await deleteJournals(l); toast(`${l.length}件を削除しました`); render(); };
acts.jCsv = async () => { const l = inPeriod().filter(j => match(j, route.q)); await saveFile(`仕訳帳_${safe(S.office.name)}_${stamp()}.csv`, encodeSJIS(toCSV(exportRows(l))).bytes, 'text/csv'); };

// ---- 明細取込 ----
let bk = null;
views.bank = { title: '明細取込', tools: () => h`<a class="btn" href="#/settings/rules">自動仕訳ルール</a>`, view: () => h`<div class="card"><p>銀行・カードの明細CSVから仕訳の候補を作ります。通信は使いません。</p><div class="fields"><label>対象の口座・カード${combo('acc', 'b-a', bk?.a || '', { on: 'bSet', arg: 'a', ph: '普通預金・未払金など' })}</label><label>補助科目${combo('sub', 'b-s', bk?.s || '', { on: 'bSet', arg: 's', acc: bk?.a })}</label><label class="chk"><input type="checkbox" data-on="bSet" data-arg="card" ${checked(bk?.card)}>カード明細（金額＝利用額）</label><label class="btn primary">明細CSVを選ぶ<input type="file" accept=".csv,text/csv" hidden data-on="bFile"></label></div></div>${bk?.rows && bankTable()}` };
acts.bSet = (k, el) => { bk ||= {}; bk[k] = k === 'card' ? el.checked : el.value; if (k === 'a') bk.s = ''; if (bk.raw) bankParse(); render(); };
acts.bFile = async (_, el) => { bk ||= {}; if (!S.office._acc.has(bk.a)) { el.value = ''; return toast('先に対象の口座・カードを選んでください。', true); } bk.raw = parseCSV(decodeBytes(await el.files[0].arrayBuffer())); bk.map = null; bankParse(); render(); };
function detect(rows) {
  const find = (hd, re, no) => hd.findIndex(x => re.test(x) && !(no && no.test(x)));
  for (let i = 0; i < Math.min(rows.length, 15); i++) { const hd = rows[i].map(norm), d = find(hd, /日付|取引日|利用日|年月日|勘定日|操作日/); if (d < 0) continue; const m = { head: i, d, t: find(hd, /摘要|内容|利用店|利用先|店名|お取引|備考|明細/, /日|区分/), o: find(hd, /出金|支払|引出|お引出し/, /回|方法|区分|日|月/), i: find(hd, /入金|預入|預り|お預入れ/, /日/), v: find(hd, /金額|利用額/, /出金|入金|支払|預/) }; if (m.o >= 0 || m.i >= 0 || m.v >= 0) return m; }
  return { head: -1, d: 0, t: 1, o: 2, i: 3, v: -1 };
}
function bankParse() {
  const m = bk.map ||= detect(bk.raw), seen = new Map(), n = i => { const v = C.parseAmount(i); return Number.isNaN(v) ? 0 : v; };
  for (const j of S.journals) for (const l of j.lines) for (const [k, s] of [['d', l.d], ['c', l.c]]) if (s?.a === bk.a) { const x = `${j.date}|${k}|${s.v}`; seen.set(x, (seen.get(x) || 0) + 1); }
  bk.rows = bk.raw.slice(m.head + 1).map(r => {
    const date = C.parseDate(r[m.d]); let out = m.o >= 0 ? n(r[m.o]) : 0, inn = m.i >= 0 ? n(r[m.i]) : 0; if (!out && !inn && m.v >= 0) { const v = n(r[m.v]); if (bk.card ? v > 0 : v < 0) out = Math.abs(v); else inn = Math.abs(v); } if (bk.card && inn && !out && m.i < 0 && n(r[m.v]) > 0) { out = inn; inn = 0; }
    if (!date || (!out && !inn)) return null; const text = (r[m.t] || '').trim(), dir = out ? 'out' : 'in', v = out || inn, rule = S.office.rules.find(x => (x.dir === 'any' || x.dir === dir) && norm(text).toLowerCase().includes(norm(x.kw).toLowerCase()));
    const key = `${date}|${dir === 'out' ? 'c' : 'd'}|${v}`, dup = (seen.get(key) || 0) > 0; if (dup) seen.set(key, seen.get(key) - 1);
    return { date, text, dir, v, a: rule?.a || '', s: rule?.s || '', t: rule?.t || '', inv: rule?.inv || '', dep: rule?.dep || '', p: rule?.p || '', r: rule?.r || text, dup, on: !dup && !!rule && !!C.periodOf(S.office, date), rule: !!rule };
  }).filter(Boolean);
}
const bankTable = () => { const cols = [...Array(Math.max(...bk.raw.slice(0, 30).map(r => r.length))).keys()].map(i => [i, `${i + 1}列目 ${bk.map.head >= 0 ? bk.raw[bk.map.head][i] || '' : ''}`]); return h`<div class="card"><details><summary>列の割り当て（読み取りが違うとき）</summary><div class="fields">${[['d', '日付'], ['t', '摘要'], ['o', '出金'], ['i', '入金'], ['v', '金額']].map(([k, t]) => h`<label>${t}<select data-on="bMap" data-arg="${k}">${opt([[-1, 'なし'], ...cols], bk.map[k])}</select></label>`)}</div></details><p>${bk.rows.length}件を読み取り、${bk.rows.filter(r => r.dup).length}件は登録済みの可能性があるため外しています。</p><div class="scroll"><table class="grid bank"><thead><tr><th>登録</th><th>日付</th><th>明細</th><th class="n">出金</th><th class="n">入金</th><th>相手科目</th><th>税区分</th><th>ルール化</th></tr></thead><tbody>${bk.rows.map((r, i) => h`<tr class="${r.dup ? 'mut' : ''}"><td><input type="checkbox" ${checked(r.on)} data-on="bOn" data-arg="${i}" aria-label="登録する"></td><td>${jd(r.date)}</td><td>${r.text}${r.dup && h`<small>登録済みの可能性</small>`}${!C.periodOf(S.office, r.date) && h`<small>年度の範囲外</small>`}</td><td class="n">${r.dir === 'out' && num(r.v)}</td><td class="n">${r.dir === 'in' && num(r.v)}</td><td>${combo('acc', `b${i}a`, r.a, { on: 'bRow', arg: i + '.a', label: '相手科目' })}</td><td>${combo('tax', `b${i}t`, r.t, { on: 'bRow', arg: i + '.t', label: '税区分' })}</td><td><input type="checkbox" ${checked(r.learn)} data-on="bLearn" data-arg="${i}" aria-label="ルールに追加"></td></tr>`)}</tbody></table></div><div class="row end"><button class="primary" data-act="bSave">チェックした明細を登録</button></div></div>`; };
acts.bMap = (k, el) => { bk.map[k] = +el.value; bankParse(); render(); };
acts.bOn = (i, el) => { bk.rows[i].on = el.checked; }; acts.bLearn = (i, el) => { bk.rows[i].learn = el.checked; };
acts.bRow = (arg, el) => { const [i, f] = arg.split('.'), r = bk.rows[i]; if (f === 'a') { const a = S.office._acc.get(el.value); if (!a && el.value) { el.value = r.a; return toast('登録されていない科目です。', true); } r.a = el.value; r.t = a?.tax || ''; $(`#b${i}t`).value = r.t; if (r.a && !r.dup) { r.on = true; $(`[data-on=bOn][data-arg="${i}"]`).checked = true; } } else { if (el.value && !TAX[el.value]) { el.value = r.t; return toast('税区分の名称を候補から選んでください。', true); } r.t = el.value; } };
acts.bSave = async () => {
  const l = bk.rows.filter(r => r.on), o = S.office; if (!l.length) return toast('登録する明細にチェックを付けてください。', true); if (l.some(r => !r.a)) return toast('相手科目が空の明細があります。', true);
  const js = [], added = []; for (const r of l) { const side = { a: r.a, s: r.s, dep: r.dep, p: r.p, t: r.t || o._acc.get(r.a)?.tax || '対象外', inv: r.inv, v: r.v }, bank = { a: bk.a, s: bk.s || '', dep: '', p: '', t: '対象外', inv: '', v: r.v }; const j = { id: C.uid(), no: C.nextNo(o, [...S.journals, ...js], r.date), date: r.date, lines: [{ d: r.dir === 'out' ? side : bank, c: r.dir === 'out' ? bank : side, r: [...r.r].slice(0, 200).join('') }], memo: '', tags: [], types: [], adj: false, st: 'new', files: [] }, e = C.validate(o, j); if (e.length) throw new Error(`${jd(r.date)} ${r.text}：${e[0]}`); js.push(j); if (r.learn) added.push({ id: C.uid(), kw: r.text, dir: r.dir, a: r.a, s: r.s, dep: '', p: '', t: side.t, inv: r.inv, r: '' }); }
  if (bk.s) { const a = o._acc.get(bk.a); if (!a.subs.includes(bk.s)) a.subs.push(bk.s); } o.rules.push(...added); await saveJournals(js); bk = null; toast(`${js.length}件を登録しました`); go('journal?st=new');
};
