// 出納帳・元帳。表の最下行から入力でき、行をクリックするとその場で直せる
import { S, h, acts, views, $, jd, num, go, render, toast, confirmDlg, opt, checked, deps, combo, deleteJournals, badge, Raw } from './ui.js';
import * as C from './core.js';
import { INVOICES, TAX, norm } from './masters.js';
import { depQ, dates, range, tools, phead, setSheet } from './v-reports.js';
import { commitJournal, lockChk } from './v-entry.js';

const wideQ = matchMedia('(min-width:1200px)'); wideQ.addEventListener('change', () => location.hash.startsWith('#/ledger') && render());
const MAX = 1500;
let cur = { key: '' }, n = null, e = null; // n=新規の行, e=修正中の行
const side = (o = {}) => ({ a: '', s: '', dep: '', p: '', t: '', inv: '', v: 0, ...o });
const taxOf = a => S.office._acc.get(a)?.tax || '対象外';
const freshRow = date => ({ date, own: side({ a: cur.a, s: cur.s ?? '', dep: cur.dep || '', t: taxOf(cur.a) }), opp: side({ dep: cur.dep || '' }), r: '', dr: 0, cr: 0 });
const startDate = r => { const t = C.today(); return t < r.from ? r.from : t > r.to ? r.to : t; };
const ed = w => (w === 'e' ? e : n);
// その場で直せるのは、借方と貸方がそろっていて同額の行だけ（片側だけの行は金額を直すと貸借が崩れるため伝票で開く）
const inline = p => !p.auto && p.l.d && p.l.c && p.l.d.v === p.l.c.v;

// ---- 入力欄 ----
const id = (w, f) => `led-${w}-${f}`;
const invOpts = (s, date) => opt([['', TAX[s.t]?.kind.startsWith('buy') ? '適格' : '—'], ...INVOICES.slice(1).filter(i => i.from <= date || i.name === s.inv).map(i => [i.name, i.name])], s.inv === '適格' ? '' : s.inv);
function F(w, f) {
  const x = ed(w), cash = S.office._acc.get(cur.a).cat === 'cash', o = f[0] === 'o' ? x.own : x.opp, g = f.slice(1);
  const L = { date: '日付', r: '摘要', dr: cash ? '入金（税込）' : '借方（税込）', cr: cash ? '出金（税込）' : '貸方（税込）', oa: '科目', os: `${cur.a}の補助科目`, odep: '部門', op: '取引先', ot: '税区分', oinv: 'インボイス', ca: '相手科目', cs: '相手補助科目', cdep: '相手部門', cp: '相手取引先', ct: '相手税区分', cinv: '相手インボイス' }[f];
  const at = h`id="${id(w, f)}" data-on="ledSet" data-arg="${w}.${f}" aria-label="${L}"`;
  let el;
  if (f === 'date') el = h`<input type="date" ${at} value="${x.date}">`;
  else if (f === 'r') el = h`<input ${at} maxlength="200" value="${x.r}" placeholder="${wideQ.matches ? '摘要' : '支払先・内容'}" autocomplete="off">`;
  else if (f === 'dr' || f === 'cr') el = h`<input ${at} class="n" inputmode="numeric" value="${x[f] ? C.yen(x[f]) : ''}" autocomplete="off" ${f === 'cr' && x.dr ? new Raw('data-skip="1"') : ''}>`;
  else if (g === 'inv') el = h`<select ${at} data-skip="1">${invOpts(o, x.date)}</select>`;
  else el = combo({ a: 'acc', s: 'sub', dep: 'dep', p: 'par', t: 'tax' }[g], id(w, f), o[g], { on: 'ledSet', arg: `${w}.${f}`, acc: o.a, label: L, ph: wideQ.matches ? L.replace('相手', '') : f === 'ca' ? '科目名・よみ' : '', skip: !['ca', 'cs', 'os'].includes(f) });
  return wideQ.matches ? el : h`<label class="${f === 'r' ? 'w2' : ''}">${L}${el}</label>`;
}
const showSub = () => cur.s === undefined && S.office._acc.get(cur.a).subs.length > 0;
const cols = () => (wideQ.matches ? 10 + (showSub() ? 1 : 0) : 6);
function editor(w, p) {
  const x = ed(w), many = w === 'e' && x.old.lines.length > 1;
  const btn = h`<div class="row end">${w === 'e' && h`<span class="mut">${badge(x.old.st)}${x.old.st !== 'new' ? ' マネフォ側の修正も必要です。' : ''}${many ? ` ${x.old.lines.length}行の仕訳の1行です。日付は全行に反映します。` : ''}</span><span class="grow"></span>${!many && h`<button data-act="ledDel" class="danger">削除</button>`}<button data-act="ledSlip">伝票で開く</button><button data-act="ledCancel">やめる</button>`}<button class="primary" data-act="ledSave" data-arg="${w}" title="Ctrl+Enter">${w === 'e' ? '更新する' : '登録する'}</button></div>`;
  if (!wideQ.matches) return h`<tr class="led entry" id="led-${w}"><td colspan="6"><div class="ledf"><b>${w === 'e' ? `No.${x.old.no} を修正` : `${cur.a}に入力`}</b><div class="fields">${['date', 'ca', 'cs', ...(showSub() ? ['os'] : []), 'r', 'dr', 'cr'].map(f => F(w, f))}</div><details ${x.more ? new Raw('open') : ''}><summary>税区分・部門・取引先</summary><div class="fields">${['ct', 'cinv', 'cdep', 'cp', 'ot', 'oinv', 'odep', 'op'].map(f => F(w, f))}</div></details>${btn}</div></td></tr>`;
  const c = (...f) => h`<td>${f.map(k => F(w, k))}</td>`;
  return h`<tr class="led entry" id="led-${w}">${w === 'e' ? h`<td>${F(w, 'date')}<small>No.${x.old.no}</small></td>` : c('date')}${showSub() && c('os')}${c('odep', 'op')}${c('ot', 'oinv')}${c('ca', 'cs')}${c('cdep', 'cp')}${c('ct', 'cinv')}${c('r')}${c('dr')}${c('cr')}<td class="n">${p ? num(p.bal) : ''}</td></tr><tr class="led entry act"><td colspan="${cols()}">${btn}</td></tr>`;
}
const two = (a, b, f) => h`<td data-f="${f}">${a || ''}<small>${b || ''}</small></td>`;
function line(p) {
  const li = p.j.lines.indexOf(p.l); if (e && e.id === p.j.id && e.li === li && e.k === p.k && !p.auto) return editor('e', p);
  const ok = inline(p), s = p.s, c = p.l[p.k === 'd' ? 'c' : 'd'] || {}, tx = p.auto ? '消費税' : s.t, iv = x => (x.inv && x.inv !== '適格' ? x.inv : '');
  const head = h`<td data-f="date">${jd(p.j.date)}<small>No.${p.j.no}${ok ? '' : '　伝票'}</small></td>`, tail = h`<td data-f="dr" class="n">${p.dr ? num(p.dr) : ''}</td><td data-f="cr" class="n">${p.cr ? num(p.cr) : ''}</td><td class="n">${num(p.bal)}</td>`;
  const tr = h`<tr data-act="${ok ? 'ledEdit' : 'go'}" data-arg="${ok ? `${li}.${p.k}.${p.j.id}` : `entry/${p.j.id}`}" title="${ok ? 'クリックして修正' : '複数行の仕訳です。クリックすると伝票を開きます'}">`;
  if (!wideQ.matches) return h`${tr}${head}${two(p.counter, p.csub, 'ca')}<td data-f="r">${p.l.r}<small>${p.auto ? '消費税' : [s.t, c.t].find(t => t && t !== '対象外') || ''}</small></td>${tail}</tr>`;
  return h`${tr}${head}${showSub() && h`<td data-f="os">${p.sub}</td>`}${two(s.dep, s.p, 'odep')}${two(tx, iv(s), 'ot')}${two(p.counter, p.csub, 'ca')}${two(c.dep, c.p, 'cdep')}${two(p.auto ? '' : c.t, iv(c), 'ct')}<td data-f="r">${p.l.r}</td>${tail}</tr>`;
}

views.ledger = { title: '出納帳・元帳', tools: () => h`<button class="primary" data-act="ledJump">＋ 入力する</button>${tools()}`, view: ({ q }) => {
  const o = S.office, a = q.a && o._acc.has(q.a) ? q.a : o.accounts.find(x => x.cat === 'cash')?.name || o.accounts[0].name, r = range(q), subs = [...new Set([...(o._acc.get(a).subs), ''])], bySub = !!q.sub, sub = bySub ? q.s || '' : undefined, dep = depQ(q);
  const L = C.ledger(o, S.journals, S.period, a, { ...r, dep, sub }), name = bySub ? '補助元帳' : o._acc.get(a).cat === 'cash' ? '現預金出納帳' : '総勘定元帳', key = [o.id, S.period.start, a, sub ?? '*', dep ?? '*'].join('\t');
  if (cur.key !== key) { cur = { key, a, s: sub, dep }; n = e = null; } cur.range = r;
  n ||= freshRow(startDate(r));
  if (e && S.journals.find(j => j.id === e.id)?.updatedAt !== e.old.updatedAt) e = null;
  setSheet({ name: `${name}_${a}`, head: ['取引日', '取引No', '相手科目', '相手補助科目', '摘要', '税区分', '借方金額', '貸方金額', '残高'], rows: [['', '', '', '', '繰越', '', '', '', L.open], ...L.rows.map(p => [jd(p.j.date), p.j.no, p.counter, p.csub, p.l.r, p.auto ? '消費税' : p.s.t, p.dr, p.cr, p.bal])] });
  const cash = o._acc.get(a).cat === 'cash', cut = Math.max(0, L.rows.length - MAX), rows = L.rows.slice(cut), w = wideQ.matches, pre = w ? 6 + (showSub() ? 1 : 0) : 2, th = (x, y) => h`<th>${x}${y && h`<br>${y}`}</th>`;
  const sum = (c, t, d, k, b) => h`<tr class="${c}"><td colspan="${pre}"></td><td>${t}</td><td class="n">${d}</td><td class="n">${k}</td><td class="n">${num(b)}</td></tr>`;
  return h`<form class="filter card"><div class="fields"><label>勘定科目<select name="a" data-on="ldAcc">${opt(o.accounts.map(x => x.name), a)}</select></label><label class="chk"><input type="checkbox" name="sub" value="1" ${checked(bySub)} data-on="filter">補助科目で絞る</label>${bySub && h`<label>補助科目<select name="s" data-on="filter">${opt(subs.map(s => [s, s || '補助科目なし']), q.s || '')}</select></label>`}${dates(q)}<label>部門${deps(q.dep)}</label></div></form>
  <div class="card nopad">${phead(`${name}　${a}${bySub ? `（${q.s || '補助科目なし'}）` : ''}`)}${cut > 0 && h`<p class="note">画面には新しい方から${MAX.toLocaleString()}行を表示しています（全${L.rows.length.toLocaleString()}行）。CSVには全行が入ります。</p>`}<div class="scroll"><table class="grid ld ${w ? 'wide' : ''}"><thead><tr>${th('日付', w && '取引No')}${w && h`${showSub() && th('補助科目')}${th('部門', '取引先')}${th('税区分', 'インボイス')}`}${th('相手科目', w && '補助科目')}${w && h`${th('相手部門', '取引先')}${th('相手税区分', 'インボイス')}`}<th>摘要</th><th class="n">${cash ? '入金' : '借方'}</th><th class="n">${cash ? '出金' : '貸方'}</th><th class="n">残高</th></tr></thead><tbody>${sum('total', '繰越', '', '', cut ? L.rows[cut - 1].bal : L.open)}${rows.map(line)}${editor('n')}${sum('grand', '合計', num(L.dr), num(L.cr), L.close)}</tbody></table></div></div>`;
} };
acts.ldAcc = (_, el) => go('ledger?' + new URLSearchParams({ a: el.value, from: el.form.from.value, to: el.form.to.value }));
acts.go = p => go(p);

// ---- 操作 ----
const focus = (w, f = 'date') => { const el = document.getElementById(id(w, f)) || document.getElementById(id(w, 'date')); const tr = el?.closest('tr'); el?.focus({ preventScroll: !!tr }); tr?.scrollIntoView({ block: 'nearest' }); if (wideQ.matches) tr?.nextElementSibling?.scrollIntoView({ block: 'nearest' }); else el?.scrollIntoView({ block: 'nearest' }); };
acts.ledJump = () => focus('n');
acts.ledSet = (arg, el) => {
  const [w, f] = arg.split('.'), x = ed(w), g = f.slice(1), s = f[0] === 'o' ? x.own : x.opp, E = k => document.getElementById(id(w, k)); let v = el.value.trim();
  x.dirty = true;
  const invs = () => { for (const k of ['o', 'c']) E(k + 'inv').innerHTML = invOpts(k === 'o' ? x.own : x.opp, x.date).s; };
  if (f === 'date') { x.date = v; invs(); return; }
  if (f === 'r') { x.r = v; return; }
  if (f === 'dr' || f === 'cr') {
    const m = C.parseAmount(v), y = f === 'dr' ? 'cr' : 'dr'; if (Number.isNaN(m)) { toast('金額は整数で入力してください。', true); el.value = x[f] ? C.yen(x[f]) : ''; return; }
    x[f] = m; el.value = m ? C.yen(m) : ''; if (m) { x[y] = 0; E(y).value = ''; } return;
  }
  if (g === 'a' || g === 't') { const m = (g === 'a' ? S.office.accounts.map(a => a.name) : Object.keys(TAX)).find(k => norm(k) === norm(v)); if (m) v = m; else if (v) { toast(g === 'a' ? `勘定科目「${v}」は登録されていません。設定から追加できます。` : `税区分「${v}」はありません。`, true); el.value = s[g]; return; } }
  if (g === 'a' && v !== s.a) { s.s = ''; s.t = v ? taxOf(v) : ''; s.inv = ''; E('cs').value = ''; E('cs').dataset.acc = v; E('ct').value = s.t; }
  s[g] = v; el.value = v; if (g === 't' && !TAX[v]?.kind.startsWith('buy')) s.inv = ''; if (g === 'a' || g === 't') invs();
};
const leave = async () => !e?.dirty || confirmDlg('修正の取りやめ', `No.${e.old.no} の修正はまだ保存していません。破棄しますか？`, '破棄する', true);
acts.ledEdit = async (arg, el, ev) => {
  const [li, k, ...rest] = arg.split('.'), jid = rest.join('.'), f = ev.target.closest('td')?.dataset.f; if (!await leave()) return;
  const old = S.journals.find(j => j.id === jid), l = old.lines[+li], o = k === 'd' ? 'c' : 'd';
  e = { id: jid, li: +li, k, old, date: old.date, own: structuredClone(l[k]), opp: structuredClone(l[o]), r: l.r || '', dr: k === 'd' ? l.d.v : 0, cr: k === 'c' ? l.c.v : 0 };
  await render(); focus('e', f);
};
acts.ledCancel = async () => { if (!await leave()) return; e = null; await render(); };
acts.ledSlip = async () => { if (!await leave()) return; const i = e.id; e = null; go('entry/' + i); };
acts.ledDel = async () => { const old = e.old; lockChk([old]); if (!await confirmDlg('仕訳の削除', `No.${old.no} を削除します。元に戻せません。${old.st !== 'new' ? 'マネフォ側の仕訳は自動では消えません。' : ''}`, '削除する', true)) return; await deleteJournals([old]); e = null; await render(); toast('削除しました'); };
let busy = false;
acts.ledSave = async w => {
  if (busy) return; const x = ed(w); if (!x) return;
  if (!x.opp.a) { toast('相手科目を入力してください。', true); return focus(w, 'ca'); }
  if (!x.dr && !x.cr) { toast('金額を入力してください。', true); return focus(w, 'dr'); }
  busy = true;
  try {
    const j = C.ledgerJournal(x.old || null, x.li, x.k, x), err = await commitJournal(j, x.old || null);
    if (err.length) return toast(err.join(' '), true);
    const out = j.date < cur.range.from || j.date > cur.range.to;
    if (w === 'e') e = null; else n = freshRow(x.date);
    await render(); toast((w === 'e' ? `No.${j.no} を更新しました` : `No.${j.no} を登録しました`) + (out ? '（表示期間の外の日付です）' : '')); if (w === 'n') focus('n');
  } finally { busy = false; }
};
// 借方に金額が入ったら、Enterでは貸方を飛ばす
document.addEventListener('input', ev => { const m = /^led-(.)-(dr|cr)$/.exec(ev.target.id || ''); if (m) { const c = document.getElementById(id(m[1], 'cr')); if (m[2] === 'dr') ev.target.value.trim() ? (c.dataset.skip = '1') : delete c.dataset.skip; } });
document.addEventListener('toggle', ev => { const w = ev.target.closest?.('.led')?.id.slice(4); if (w && ed(w)) ed(w).more = ev.target.open; }, true);
