// 会計計算（画面・保存先に依存しない純粋な処理）
import { TAX, CAT, CATS, invoiceRatio, norm } from './masters.js';

export const uid = () => (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
export const yen = n => (n === null || n === undefined || n === '' ? '' : Math.round(n).toLocaleString('ja-JP'));
const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => iso(new Date());
export function parseDate(s) {
  const m = String(s ?? '').normalize('NFKC').trim().match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/) || String(s ?? '').trim().match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  const d = new Date(+m[1], m[2] - 1, +m[3]);
  return d.getMonth() === m[2] - 1 && d.getDate() === +m[3] ? iso(d) : null;
}
export const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + n)); };
export const addMonths = (s, n) => { const [y, m, d] = s.split('-').map(Number); const last = new Date(y, m - 1 + n + 1, 0).getDate(); return iso(new Date(y, m - 1 + n, Math.min(d, last))); };
export const periodEnd = start => addDays(addMonths(start, 12), -1);
export const periodOf = (office, date) => office.periods.find(p => p.start <= date && date <= p.end) || null;
export function parseAmount(s) {
  const t = String(s ?? '').normalize('NFKC').replace(/[,¥\\円\s]/g, '').replace(/^[△▲]/, '-');
  if (t === '') return 0;
  return /^-?\d+(\.0+)?$/.test(t) ? Math.trunc(Number(t)) : NaN;
}

// ---- 消費税額（内税）。税込×税率/(1+税率)×控除割合 を最後に1回だけ端数処理 ----
const TAXED = new Set(['sale', 'sale_ret', 'bad', 'recover', 'buy', 'buy_ret']);
const BUYS = new Set(['buy', 'buy_ret']);
export function calcTax(amount, taxName, invoice, rounding = 'down') {
  const t = TAX[taxName];
  if (!t || !TAXED.has(t.kind) || !amount) return 0;
  const r = Math.round(t.rate * 100), ratio = BUYS.has(t.kind) ? invoiceRatio(invoice) : 100;
  const num = Math.abs(amount) * r * ratio, den = (100 + r) * 100;
  const v = rounding === 'up' ? Math.ceil(num / den) : rounding === 'round' ? Math.floor((num * 2 + den) / (den * 2)) : Math.floor(num / den);
  return amount < 0 ? -v : v;
}
export const sideTax = (s, office) => s.x ?? calcTax(s.v, s.t, s.inv, office.rounding);

export const totals = j => j.lines.reduce((a, l) => { a.d += l.d?.v || 0; a.c += l.c?.v || 0; return a; }, { d: 0, c: 0 });

export function validate(office, j) {
  const e = [];
  if (!parseDate(j.date)) e.push('取引日を入力してください。');
  else {
    const p = periodOf(office, j.date);
    if (!p) e.push('取引日が登録済みの会計年度の範囲外です。');
    if (office.lockDate && j.date <= office.lockDate) e.push(`${office.lockDate.replaceAll('-', '/')} までは入力制限中です。`);
  }
  const names = new Set(office.accounts.map(a => a.name));
  let n = 0;
  for (const l of j.lines) for (const s of [l.d, l.c]) {
    if (!s) continue;
    n++;
    if (!s.a) e.push('勘定科目が空の行があります。');
    else if (!names.has(s.a)) e.push(`勘定科目「${s.a}」は登録されていません。`);
    if (!Number.isSafeInteger(s.v)) e.push('金額は整数で入力してください。');
    else if (s.v === 0) e.push('金額が0円の行があります。');
  }
  if (!n) e.push('仕訳の行がありません。');
  const t = totals(j);
  if (t.d !== t.c) e.push(`貸借が一致していません（差額 ${yen(t.d - t.c)}円）。`);
  return [...new Set(e)];
}

export const nextNo = (office, journals, date) => {
  const p = periodOf(office, date); let m = 0;
  for (const j of journals) if (!p || (j.date >= p.start && j.date <= p.end)) m = Math.max(m, j.no || 0);
  return m + 1;
};

// ---- 転記。税抜経理では消費税を仮払/仮受消費税へ分けて流す ----
const PAID = '仮払消費税', RECV = '仮受消費税';
export function* postings(office, journals, o = {}) {
  const split = (o.excl ?? office.taxMode === 'excl');
  for (const j of journals) {
    if (o.from && j.date < o.from || o.to && j.date > o.to) continue;
    if (o.adj === false && j.adj) continue;
    if (o.onlyAdj && !j.adj) continue;
    for (const l of j.lines) for (const k of ['d', 'c']) {
      const s = l[k];
      if (!s) continue;
      if (o.dep !== undefined && o.dep !== null && (s.dep || '') !== o.dep) continue;
      const other = l[k === 'd' ? 'c' : 'd'];
      const base = { j, l, s, k, dep: s.dep || '', p: s.p || '', counter: other?.a || '諸口', csub: other?.s || '' };
      const tax = split && s.a !== PAID && s.a !== RECV ? sideTax(s, office) : 0;
      yield { ...base, a: s.a, sub: s.s || '', dr: k === 'd' ? s.v - tax : 0, cr: k === 'c' ? s.v - tax : 0, tax };
      if (tax) yield { ...base, a: BUYS.has(TAX[s.t]?.kind) ? PAID : RECV, sub: '', counter: s.a, dr: k === 'd' ? tax : 0, cr: k === 'c' ? tax : 0, tax: 0, auto: true };
    }
  }
}

const isBS = (office, name) => CAT[office._acc?.get(name)?.cat || office.accounts.find(a => a.name === name)?.cat]?.st !== 'PL';
export function indexOffice(office) {
  Object.defineProperty(office, '_acc', { value: new Map(office.accounts.map(a => [a.name, a])), configurable: true, enumerable: false, writable: true });
  return office;
}
export const accOf = (office, name) => office._acc?.get(name) || { name, cat: 'sundry', tax: '対象外', subs: [] };
export const sideOf = (office, name) => CAT[accOf(office, name).cat].side;

// 残高: 戻り値は 科目→{open,dr,cr,close,subs}。open/close は借方プラスの符号付き
export function balances(office, journals, period, o = {}) {
  const from = o.from || period.start, to = o.to || period.end, map = new Map();
  const get = a => { let r = map.get(a); if (!r) map.set(a, r = { a, open: 0, dr: 0, cr: 0, close: 0, subs: new Map() }); return r; };
  const sub = (r, s) => { let x = r.subs.get(s); if (!x) r.subs.set(s, x = { s, open: 0, dr: 0, cr: 0, close: 0 }); return x; };
  if (o.dep === undefined || o.dep === null) for (const b of period.openings || []) {
    const r = get(b.a), v = sideOf(office, b.a) === 'D' ? b.v : -b.v;
    r.open += v; sub(r, b.s || '').open += v;
  }
  for (const p of postings(office, journals, { ...o, from: period.start, to })) {
    const r = get(p.a), x = sub(r, p.sub);
    if (p.j.date < from) { r.open += p.dr - p.cr; x.open += p.dr - p.cr; }
    else { r.dr += p.dr; r.cr += p.cr; x.dr += p.dr; x.cr += p.cr; }
  }
  for (const r of map.values()) { r.close = r.open + r.dr - r.cr; for (const x of r.subs.values()) x.close = x.open + x.dr - x.cr; }
  return map;
}

// ---- 財務諸表の並び。calc は貸方プラスで積み上げる ----
const PL_LAYOUT = [
  { cats: ['sales'], total: '売上高合計' },
  { cats: ['invBegin', 'purchase', 'mfgMaterial', 'mfgLabor', 'mfgOutsource', 'mfgExpense', 'wipBegin', 'wipEnd', 'transfer', 'invEnd'], total: '売上原価', side: 'D' },
  { result: '売上総利益' }, { cats: ['sga'], total: '販売管理費計', side: 'D' }, { result: '営業利益' },
  { cats: ['nonOpInc'], total: '営業外収益合計' }, { cats: ['nonOpExp'], total: '営業外費用合計', side: 'D' }, { result: '経常利益' },
  { cats: ['extraInc'], total: '特別利益合計' }, { cats: ['extraLoss'], total: '特別損失合計', side: 'D' }, { result: '税引前当期純利益' },
  { cats: ['incomeTax'], total: '法人税等合計', side: 'D' }, { result: '当期純利益' },
];
const BS_LAYOUT = [
  { cats: ['cash', 'receivable', 'securities', 'inventory', 'otherCA'], total: '流動資産合計', side: 'D' },
  { cats: ['ppe', 'intangible', 'investment'], total: '固定資産合計', side: 'D' },
  { cats: ['deferred'], total: '繰延資産合計', side: 'D' }, { cats: ['sundry', 'ownerDraw'], total: '諸口・事業主貸合計', side: 'D' },
  { grand: '資産の部合計', side: 'D' },
  { cats: ['payable', 'otherCL'], total: '流動負債合計' }, { cats: ['longL'], total: '固定負債合計' }, { cats: ['ownerLoan'], total: '事業主借合計' }, { sum: '負債の部合計' },
  { cats: ['capital', 'capSurplus', 'retained', 'treasury', 'otherEq'], total: '純資産の部合計', income: true },
  { grand: '負債・純資産の部合計' },
];
// cols(name) は 借方プラスの数値配列を返す関数。n は列数。汎用の表に使う
// flow=true の列（借方/貸方の発生額）は raw にして符号変換しない
export function statement(office, st, vecs, n, o = {}) {
  const rows = [], zero = () => Array(n).fill(0), raw = o.raw || [];
  const present = (v, side) => v.map((x, i) => (raw[i] ? x : side === 'D' ? x : -x) || 0);
  const add = (t, v) => v.forEach((x, i) => { t[i] += x; });
  const byCat = new Map();
  for (const a of office.accounts) { if (!byCat.has(a.cat)) byCat.set(a.cat, []); byCat.get(a.cat).push(a); }
  // 当期損益（借方プラス）
  const income = zero();
  for (const a of office.accounts) if (CAT[a.cat].st === 'PL' && vecs.has(a.name)) add(income, vecs.get(a.name).v);
  let run = zero(), block = zero();
  for (const L of st === 'BS' ? BS_LAYOUT : PL_LAYOUT) {
    if (L.result) { rows.push({ type: 'result', label: L.result, v: present(run, 'C') }); continue; }
    if (L.sum) { rows.push({ type: 'result', label: L.sum, v: present(block, 'C') }); continue; }
    if (L.grand) { rows.push({ type: 'grand', label: L.grand, v: present(block, L.side || 'C') }); block = zero(); continue; }
    const tot = zero(); let any = false;
    for (const c of L.cats) {
      const list = (byCat.get(c) || []).filter(a => vecs.has(a.name) && (o.zero || vecs.get(a.name).v.some(x => x)));
      const ct = zero();
      if (list.length) rows.push({ type: 'cat', label: CAT[c].label });
      for (const a of list) {
        const x = vecs.get(a.name); add(ct, x.v); any = true;
        rows.push({ type: 'acc', label: a.name, a: a.name, v: present(x.v, CAT[c].side) });
        if (o.subs && x.subs) for (const [s, sv] of x.subs) if (sv.some(y => y) && !(x.subs.size === 1 && s === '')) rows.push({ type: 'sub', label: s || '補助科目なし', a: a.name, s, v: present(sv, CAT[c].side) });
      }
      if (list.length && L.cats.length > 1) rows.push({ type: 'cattotal', label: CAT[c].label + ' 計', v: present(ct, CAT[c].side) });
      add(tot, ct);
    }
    if (L.income) { rows.push({ type: 'acc', label: '当期純損益金額', v: present(income, 'C') }); add(tot, income); any = true; }
    if (any || o.zero) rows.push({ type: 'total', label: L.total, v: present(tot, L.side || 'C') });
    add(run, tot); add(block, tot);
  }
  return rows;
}
export function trialBalance(office, journals, period, st, o = {}) {
  const b = balances(office, journals, period, o), vecs = new Map();
  const f = r => [r.open, r.dr, r.cr, r.close];
  for (const r of b.values()) vecs.set(r.a, { v: f(r), subs: new Map([...r.subs.values()].map(x => [x.s, f(x)])) });
  return statement(office, st, vecs, 4, { ...o, raw: [false, true, true, false] });
}
export function monthsOf(period) {
  const out = []; let s = period.start;
  while (s <= period.end) { const n = addDays(addMonths(s.slice(0, 8) + '01', 1), -1); const e = n < period.end ? n : period.end; out.push({ from: s, to: e, label: `${+s.slice(5, 7)}月` }); s = addDays(e, 1); }
  return out;
}
export function transition(office, journals, period, st, o = {}) {
  const ms = monthsOf(period), n = ms.length + 1, vecs = new Map();
  const get = (a, s) => { let r = vecs.get(a); if (!r) vecs.set(a, r = { v: Array(n).fill(0), subs: new Map() }); if (!r.subs.has(s)) r.subs.set(s, Array(n).fill(0)); return [r.v, r.subs.get(s)]; };
  if (o.dep === undefined || o.dep === null) for (const b of period.openings || []) {
    const v = sideOf(office, b.a) === 'D' ? b.v : -b.v;
    for (const t of get(b.a, b.s || '')) t[0] += v;
  }
  for (const p of postings(office, journals, { ...o, from: period.start, to: period.end })) {
    const i = ms.findIndex(m => p.j.date <= m.to);
    for (const t of get(p.a, p.sub)) t[i] += p.dr - p.cr;
  }
  // 貸借は累計残高、損益は当月発生＋合計。貸借表の「当期純損益」も累計になるよう全科目を同じ規則で積む
  for (const r of vecs.values()) for (const v of [r.v, ...r.subs.values()]) {
    if (st === 'BS') { for (let i = 1; i < n - 1; i++) v[i] += v[i - 1]; v[n - 1] = v[n - 2]; }
    else v[n - 1] = v.slice(0, n - 1).reduce((x, y) => x + y, 0);
  }
  return { cols: [...ms.map(m => m.label), st === 'BS' ? '期末' : '合計'], rows: statement(office, st, vecs, n, o) };
}
export function byDepartment(office, journals, period, o = {}) {
  const deps = [...office.departments.map(d => d.name), ''], vecs = new Map(), n = deps.length + 1;
  for (const p of postings(office, journals, { from: o.from || period.start, to: o.to || period.end })) {
    if (isBS(office, p.a)) continue;
    let r = vecs.get(p.a); if (!r) vecs.set(p.a, r = { v: Array(n).fill(0) });
    let i = deps.indexOf(p.dep); if (i < 0) i = deps.length - 1;
    r.v[i] += p.dr - p.cr; r.v[n - 1] += p.dr - p.cr;
  }
  return { cols: [...deps.slice(0, -1), '部門なし', '合計'], rows: statement(office, 'PL', vecs, n) };
}
export function compare(office, journals, period, st, o = {}) {
  const prev = office.periods.find(p => addDays(p.end, 1) === period.start), vecs = new Map();
  const put = (b, i) => { for (const r of b.values()) { let x = vecs.get(r.a); if (!x) vecs.set(r.a, x = { v: [0, 0, 0] }); x.v[i] += r.close; } };
  put(balances(office, journals, period, { to: o.to }), 0);
  if (prev) put(balances(office, journals, prev, { to: o.to ? (o.to >= period.end ? prev.end : addMonths(o.to, -12)) : undefined }), 1);
  for (const x of vecs.values()) x.v[2] = x.v[0] - x.v[1];
  return { cols: ['当期', '前期', '増減'], rows: statement(office, st, vecs, 3), prev };
}

// 元帳の1行の入力から仕訳を作る。base があればその li 行目（自科目が k 側）を置き換える
export function ledgerJournal(base, li, k, x) {
  const j = base ? structuredClone(base) : { id: null, no: null, lines: [], memo: '', tags: [], types: [], adj: false, files: [] };
  const v = x.dr || x.cr, was = base?.lines[li], put = (s, o) => { const r = { ...s, v }; if (!o || o.v !== v || o.t !== r.t || (o.inv || '') !== (r.inv || '') || o.a !== r.a) delete r.x; return r; };
  const own = put(x.own, was?.[k]), opp = put(x.opp, was?.[k === 'd' ? 'c' : 'd']);
  j.date = x.date; j.lines[base ? li : 0] = x.dr ? { d: own, c: opp, r: x.r } : { d: opp, c: own, r: x.r };
  return j;
}
export function ledger(office, journals, period, a, o = {}) {
  const from = o.from || period.start, to = o.to || period.end, sg = sideOf(office, a) === 'D' ? 1 : -1;
  let bal = 0; const rows = [];
  if (o.dep === undefined || o.dep === null) for (const b of period.openings || []) if (b.a === a && (o.sub === undefined || (b.s || '') === o.sub)) bal += b.v;
  const list = [...postings(office, journals, { from: period.start, to, dep: o.dep })].filter(p => p.a === a && (o.sub === undefined || p.sub === o.sub));
  list.sort((x, y) => (x.j.date < y.j.date ? -1 : x.j.date > y.j.date ? 1 : (x.j.adj ? 1 : 0) - (y.j.adj ? 1 : 0) || (x.j.no || 0) - (y.j.no || 0)));
  let open = bal, dr = 0, cr = 0;
  for (const p of list) {
    bal += sg * (p.dr - p.cr);
    if (p.j.date < from) { open = bal; continue; }
    dr += p.dr; cr += p.cr; rows.push({ ...p, bal });
  }
  return { open, rows, dr, cr, close: bal };
}
export function cashFlow(office, journals, period) {
  const ms = monthsOf(period), n = ms.length, inn = new Map(), out = new Map(), net = Array(n).fill(0);
  const cash = new Set(office.accounts.filter(a => a.cat === 'cash').map(a => a.name));
  let open = 0;
  for (const b of period.openings || []) if (cash.has(b.a)) open += b.v;
  for (const j of journals) {
    if (j.date < period.start || j.date > period.end) continue;
    let c = 0; const other = [];
    for (const l of j.lines) for (const [s, g] of [[l.d, 1], [l.c, -1]]) { if (!s) continue; if (cash.has(s.a)) c += g * s.v; else other.push([s.a, -g * s.v]); }
    if (!other.length || !other.some(([, v]) => v) || !j.lines.some(l => cash.has(l.d?.a) || cash.has(l.c?.a))) continue;
    const i = ms.findIndex(m => j.date <= m.to); net[i] += c;
    // 相手科目ごとに入金(+)/出金(-)へ
    for (const [a, v] of other) { const m = v > 0 ? inn : out; if (!m.has(a)) m.set(a, Array(n).fill(0)); m.get(a)[i] += Math.abs(v); }
  }
  const opens = [], closes = []; let b = open;
  for (let i = 0; i < n; i++) { opens.push(b); b += net[i]; closes.push(b); }
  return { cols: ms.map(m => m.label), inn, out, net, opens, closes };
}
export function byPartner(office, journals, period, kind, o = {}) {
  const cats = kind === 'sales' ? ['sales'] : ['purchase', 'sga', 'mfgMaterial', 'mfgOutsource', 'mfgExpense'], m = new Map();
  for (const p of postings(office, journals, { from: o.from || period.start, to: o.to || period.end })) {
    if (!cats.includes(accOf(office, p.a).cat)) continue;
    const v = kind === 'sales' ? p.cr - p.dr : p.dr - p.cr; m.set(p.p, (m.get(p.p) || 0) + v);
  }
  return [...m].sort((x, y) => y[1] - x[1]);
}

// ---- 翌期への繰越 ----
export function carryForward(office, journals, period) {
  const out = []; let income = 0, draw = 0, loan = 0;
  for (const r of balances(office, journals, period).values()) {
    const acc = accOf(office, r.a), c = CAT[acc.cat];
    if (c.st === 'PL') { income -= r.close; continue; }
    if (acc.cat === 'ownerDraw') { draw += r.close; continue; }
    if (acc.cat === 'ownerLoan') { loan -= r.close; continue; }
    for (const x of r.subs.values()) if (x.close) out.push({ a: r.a, s: x.s, v: c.side === 'D' ? x.close : -x.close });
  }
  const eq = office.type === 'personal' ? '元入金' : '繰越利益剰余金', add = income + loan - draw;
  if (add) { const e = out.find(x => x.a === eq && !x.s); if (e) e.v += add; else out.push({ a: eq, s: '', v: add }); }
  return out;
}
export const openingDiff = (office, openings) => openings.reduce((t, b) => t + (sideOf(office, b.a) === 'D' ? b.v : -b.v), 0);

// ---- 消費税集計と概算 ----
export function taxSummary(office, journals, period, o = {}) {
  const m = new Map();
  for (const j of journals) {
    if (j.date < (o.from || period.start) || j.date > (o.to || period.end)) continue;
    for (const l of j.lines) for (const k of ['d', 'c']) {
      const s = l[k]; if (!s) continue;
      const t = TAX[s.t]; if (!t || t.kind === 'none') continue;
      const plus = ['sale', 'export', 'exempt', 'exempt_sec', 'nonexp', 'buy_ret', 'recover'].includes(t.kind) ? 'c' : 'd';
      const g = k === plus ? 1 : -1, inv = BUYS.has(t.kind) ? (invoiceRatio(s.inv) === 100 ? '適格' : s.inv) : '';
      const key = t.name + '|' + inv; let r = m.get(key);
      if (!r) m.set(key, r = { tax: t, inv, gross: 0, tax_: 0, count: 0 });
      r.gross += g * s.v; r.tax_ += g * sideTax(s, office); r.count++;
    }
  }
  return [...m.values()];
}
const NAT = t => (t.red ? 624 : t.rate === 0.1 ? 780 : t.rate === 0.08 ? 630 : 400);      // 国税分（万分率）
const ntax = (gross, t) => gross * NAT(t) / (10000 + Math.round(t.rate * 10000));
const DEEM = { 1: 90, 2: 80, 3: 70, 4: 60, 5: 50, 6: 40 };
export function taxEstimate(office, rows, method = office.taxMethod || 'full') {
  const pick = (...k) => rows.filter(r => k.includes(r.tax.kind));
  const sum = (rs, f) => rs.reduce((a, r) => a + f(r), 0), fl = Math.floor;
  // 税率ごとに課税標準額を千円未満切捨て
  const base = new Map();
  for (const r of pick('sale')) { const k = `${r.tax.rate}${r.tax.red ? 'r' : ''}`; const b = base.get(k) || { t: r.tax, g: 0 }; b.g += r.gross; base.set(k, b); }
  let sales = 0, std = 0;
  for (const b of base.values()) { const x = fl(fl(b.g * 100 / (100 + Math.round(b.t.rate * 100))) / 1000) * 1000; std += x; sales += fl(x * NAT(b.t) / 10000); }
  const recover = fl(sum(pick('recover'), r => ntax(r.gross, r.tax)));
  const ret = fl(sum(pick('sale_ret'), r => ntax(r.gross, r.tax))), bad = fl(sum(pick('bad'), r => ntax(r.gross, r.tax)));
  const net = r => r.gross * 100 / (100 + Math.round(r.tax.rate * 100));
  const taxable = sum(pick('sale'), net) - sum(pick('sale_ret'), net) + sum(pick('export', 'nonexp'), r => r.gross) - sum(pick('export_ret', 'nonexp_ret'), r => r.gross);
  const exempt = sum(pick('exempt'), r => r.gross) - sum(pick('exempt_ret'), r => r.gross) + sum(pick('exempt_sec'), r => r.gross) * 0.05;
  const ratio = taxable + exempt > 0 ? taxable / (taxable + exempt) : 0, notes = [];
  const inTax = a => {
    const f = r => ntax(r.gross, r.tax) * invoiceRatio(r.inv) / 100;
    return sum(pick('buy').filter(r => r.tax.alloc === a), f) - sum(pick('buy_ret').filter(r => r.tax.alloc === a), f) + sum(pick('imp_nat').filter(r => r.tax.alloc === a), r => r.gross);
  };
  const T = inTax('T'), C = inTax('C'), N = inTax('N'); let credit = 0;
  if (method === 'simple' || method === 'special2') {
    const b = Math.max(0, sales + recover - ret);
    if (method === 'special2') credit = fl(b * 0.8);
    else {
      const bz = new Map(); let tot = 0, missing = false;
      for (const r of pick('sale', 'sale_ret')) { const g = (r.tax.kind === 'sale' ? 1 : -1) * ntax(r.gross, r.tax); if (!r.tax.biz) missing = true; const k = r.tax.biz || office.bizType || 5; bz.set(k, (bz.get(k) || 0) + g); tot += g; }
      const deemed = tot > 0 ? [...bz].reduce((a, [k, v]) => a + v * DEEM[k], 0) / tot : 0;
      credit = fl(b * deemed / 100);
      if (missing) notes.push(`事業区分のない課税売上は第${office.bizType || 5}種として計算しています。`);
      if (bz.size > 1) notes.push('75%ルールの特例は適用していません。');
    }
  } else {
    const small = taxable <= 5e8 && ratio >= 0.95;
    if (method === 'full' || small) { credit = fl(T + C + N); if (!small && taxable > 0) notes.push('課税売上高5億円超または課税売上割合95%未満のため、全額控除は使えない可能性があります。'); if (small && method !== 'full') notes.push('課税売上高5億円以下かつ課税売上割合95%以上のため、全額控除で計算しています。'); }
    else if (method === 'indiv') credit = fl(T + C * ratio);
    else credit = fl((T + C + N) * ratio);
  }
  if (pick('spec').length) notes.push('特定課税仕入は概算に含めていません。');
  if (rows.some(r => r.tax.rate === 0.05 && r.gross)) notes.push('旧税率5%分は国4%・地方1%ですが、地方税額は22/78で概算しています。');
  if (rows.some(r => r.tax.rate === 0.08 && !r.tax.red && r.gross)) notes.push('旧税率8%分も地方税額を22/78で概算しています。');
  const diff = sales + recover - ret - bad - credit;
  const nat = diff > 0 ? fl(diff / 100) * 100 : diff, loc = nat > 0 ? fl(nat * 22 / 78 / 100) * 100 : -fl(-nat * 22 / 78);
  return { std, sales, recover, ret, bad, credit, ratio, taxable, nat, loc, total: nat + loc, notes };
}

// ---- 減価償却（平成24年4月1日以後取得の200%定率法・平成19年4月1日以後の定額法） ----
const DB200 = { 2: [1000], 3: [667, 1000, 11089], 4: [500, 1000, 12499], 5: [400, 500, 10800], 6: [333, 334, 9911], 7: [286, 334, 8680], 8: [250, 334, 7909], 9: [222, 250, 7126], 10: [200, 250, 6552], 11: [182, 200, 5992], 12: [167, 200, 5566], 13: [154, 167, 5180], 14: [143, 167, 4854], 15: [133, 143, 4565], 16: [125, 143, 4294], 17: [118, 125, 4038], 18: [111, 112, 3884], 19: [105, 112, 3693], 20: [100, 112, 3486] };
export const DEP_METHODS = { sl: '定額法', db: '200%定率法', lump: '一括償却（3年均等）', now: '即時償却（少額減価償却資産）', none: '償却しない' };
const monthsBetween = (a, b) => (b.slice(0, 4) - a.slice(0, 4)) * 12 + (b.slice(5, 7) - a.slice(5, 7)) + 1;
// 指定年度の {open, dep, close}。期首簿価(bookAt/bookDate)があればその年度から計算する
export function depreciation(x, period) {
  if (x.date > period.end) return { open: 0, dep: 0, close: 0 };
  if (x.method === 'db' && !DB200[x.life]) throw new Error('定率法は耐用年数2〜20年に対応しています。');
  // period から取得年度まで12か月ずつさかのぼる
  const ps = [{ start: period.start, end: period.end }], begin = x.bookDate || x.date;
  while (ps[0].start > begin) ps.unshift({ start: addMonths(ps[0].start, -12), end: addDays(ps[0].start, -1) });
  let book = x.bookDate ? x.bookAt : x.cost, revised = null, r = null;
  for (const p of ps) {
    const s = x.date > p.start ? x.date : p.start, e = x.sold && x.sold < p.end ? x.sold : p.end;
    if (x.sold && x.sold < p.start) return { open: 0, dep: 0, close: 0, sold: true };
    const m = Math.min(12, monthsBetween(s, e)), open = book; let d = 0;
    if (x.method === 'sl') d = Math.min(Math.floor(x.cost * Math.ceil(1000 / x.life) * m / 12000), Math.max(0, book - 1));
    else if (x.method === 'db') {
      const [rate, rev, g] = DB200[x.life];
      if (revised === null && rev && Math.floor(book * rate / 1000) < Math.floor(x.cost * g / 100000)) revised = book;
      d = Math.min(Math.floor((revised !== null ? revised * rev : book * rate) * m / 12000), Math.max(0, book - 1));
    } else if (x.method === 'lump') { const yr = Math.floor(x.cost / 3); d = book - yr < yr ? book : yr; if (book < yr) d = book; }
    else if (x.method === 'now') d = book;
    book -= d; r = { open: p.start <= x.date && !x.bookDate ? 0 : open, dep: d, close: book, months: m };
  }
  return r;
}

export function newOffice({ name, type = 'corp', start }, accounts) {
  return { id: uid(), name, type, taxMode: 'incl', taxMethod: 'full', bizType: 5, rounding: 'down', lockDate: '', accounts, departments: [], partners: [], taxes: {},
    periods: [{ start, end: periodEnd(start), openings: [] }], templates: [], rules: [], assets: [], exports: [], deleted: [], updatedAt: Date.now() };
}
export { norm, CATS };

// 同じ年度内で取引Noが重複した未連携仕訳を振り直す（重複したまま出力すると、マネーフォワードで1つの複合仕訳にまとまる恐れがある）
export function renumber(office, journals) {
  const changed = [];
  for (const p of office.periods) {
    const list = journals.filter(j => j.date >= p.start && j.date <= p.end), used = new Set(list.filter(j => j.st !== 'new').map(j => j.no));
    let max = list.reduce((m, j) => Math.max(m, j.no || 0), 0);
    for (const j of list.filter(j => j.st === 'new').sort((a, b) => a.createdAt - b.createdAt)) {
      if (!j.no || used.has(j.no)) { j.no = ++max; changed.push(j); }
      used.add(j.no);
    }
  }
  return changed;
}
// 別端末のバックアップとの統合。仕訳は更新が新しい方、マスタは和集合
export function mergeBackup(cur, inc) {
  const newer = (inc.office.updatedAt || 0) > (cur.office.updatedAt || 0), a = newer ? inc.office : cur.office, b = newer ? cur.office : inc.office;
  const office = structuredClone(a), uni = (k, key) => { const m = new Set(office[k].map(x => x[key])); for (const x of b[k] || []) if (!m.has(x[key])) office[k].push(structuredClone(x)); };
  uni('accounts', 'name'); uni('departments', 'name'); uni('partners', 'name'); uni('periods', 'start'); uni('templates', 'id'); uni('rules', 'id'); uni('assets', 'id'); uni('exports', 'id'); uni('deleted', 'id');
  office.periods.sort((x, y) => (x.start < y.start ? -1 : 1));
  for (const x of b.accounts) { const t = office.accounts.find(y => y.name === x.name); for (const s of x.subs) if (!t.subs.includes(s)) t.subs.push(s); }
  const trash = new Map(); for (const t of [...(cur.office.trash || []), ...(inc.office.trash || [])]) trash.set(t.id, Math.max(t.at, trash.get(t.id) || 0));
  office.trash = [...trash].map(([id, at]) => ({ id, at }));
  const m = new Map(cur.journals.map(j => [j.id, j])); let added = 0, updated = 0, removed = 0;
  for (const j of inc.journals) { const o = m.get(j.id); if (!o) { if (!(trash.get(j.id) >= j.updatedAt)) { m.set(j.id, j); added++; } } else if (j.updatedAt > o.updatedAt) { m.set(j.id, j); updated++; } }
  for (const [id, j] of m) if (trash.get(id) >= j.updatedAt) { m.delete(id); removed++; }
  office.updatedAt = Date.now();
  return { office, journals: [...m.values()], added, updated, removed };
}
