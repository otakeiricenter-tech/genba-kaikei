// マネーフォワード クラウド会計「仕訳帳」CSV の読み書き
import { findTax, findInvoice, INVOICES, norm, TAX } from './masters.js';
import { parseDate, parseAmount, totals, uid, periodOf } from './core.js';

export const COLUMNS = ['取引No', '取引日', '借方勘定科目', '借方補助科目', '借方部門', '借方取引先', '借方税区分', '借方インボイス', '借方金額(円)', '借方税額', '貸方勘定科目', '貸方補助科目', '貸方部門', '貸方取引先', '貸方税区分', '貸方インボイス', '貸方金額(円)', '貸方税額', '摘要', '仕訳メモ', 'タグ', 'MF仕訳タイプ', '決算整理仕訳', '作成日時', '作成者', '最終更新日時', '最終更新者'];
export const MF_TYPES = ['インポート', '決算整理', '未実現', '開始仕訳', '家事按分', '償却', '請求書', '給与', '経費・債務支払', '債務', '記帳シス', 'アプリ', 'マネーフォワードME', 'AI-OCR'];

export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false, i = 0;
  text = text.replace(/^\uFEFF/, '');
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (q) throw new Error('CSVの引用符（"）が閉じられていません。ファイルが途中で切れている可能性があります。');
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x !== ''));
}
const cell = v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCSV = rows => rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';

// ---- Shift_JIS(CP932) 変換。変換表はブラウザの復号器から作る ----
let table = null;
function sjisTable() {
  if (table) return table;
  table = new Map(); const dec = new TextDecoder('shift_jis');
  for (let b = 0xa1; b <= 0xdf; b++) table.set(dec.decode(new Uint8Array([b])), [b]);
  for (let h = 0x81; h <= 0xfc; h++) {
    if (h >= 0xa0 && h <= 0xdf || h === 0xed || h === 0xee || h >= 0xf0 && h <= 0xf9) continue;
    for (let l = 0x40; l <= 0xfc; l++) { if (l === 0x7f) continue; const s = dec.decode(new Uint8Array([h, l])); if ([...s].length === 1 && s !== '\uFFFD' && !table.has(s)) table.set(s, [h, l]); }
  }
  for (const [c, b] of [['\u301c', 0x8160], ['\u2212', 0x817c], ['\u2014', 0x815c], ['\u2016', 0x8161], ['\u00a2', 0x8191], ['\u00a3', 0x8192], ['\u00ac', 0x81ca]]) if (!table.has(c)) table.set(c, [b >> 8, b & 255]);
  table.set('\u00a0', [0x20]); table.set('\u00a5', [0x5c]);
  return table;
}
export function encodeSJIS(text) {
  const t = sjisTable(), out = [], bad = new Set();
  for (const c of text) {
    const n = c.codePointAt(0);
    if (n < 0x80) out.push(n);
    else if (t.has(c)) out.push(...t.get(c));
    else { const k = c.normalize('NFKC'); if (k !== c && [...k].every(x => x.codePointAt(0) < 0x80 || t.has(x))) for (const x of k) x.codePointAt(0) < 0x80 ? out.push(x.codePointAt(0)) : out.push(...t.get(x)); else { bad.add(c); out.push(0x3f); } }
  }
  return { bytes: new Uint8Array(out), bad: [...bad] };
}
export function decodeBytes(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('shift_jis').decode(b); }
}

// ---- 読み込み ----
const hkey = s => norm(s).replace(/\(円\)/, '');
const ALIAS = { 仕訳メモ: ['仕訳メモ', 'メモ'], 取引No: ['取引No', '取引no', '取引NO', '取引番号'] };
export function readMF(text) {
  const rows = parseCSV(text); if (!rows.length) throw new Error('ファイルが空です。');
  const head = rows[0].map(hkey), at = n => (ALIAS[n] || [n]).map(x => head.indexOf(hkey(x))).find(i => i >= 0) ?? -1;
  const need = ['取引日', '借方勘定科目', '借方金額', '貸方勘定科目', '貸方金額'].filter(n => at(n) < 0);
  if (need.length) throw new Error(`仕訳帳CSVとして読み取れません。見出しに「${need.join('」「')}」がありません。`);
  const ix = {}; for (const c of COLUMNS) ix[hkey(c)] = at(c === '取引No' || c === '仕訳メモ' ? c : hkey(c));
  const g = (r, n) => (ix[n] >= 0 ? (r[ix[n]] ?? '').trim() : '');
  const errors = [], groups = new Map(); let seq = 0;
  rows.slice(1).forEach((r, i) => {
    const line = i + 2, date = parseDate(g(r, '取引日')), noRaw = g(r, '取引No').normalize('NFKC');
    if (!r.some((x, k) => k !== ix[hkey('取引No')] && x.trim())) return; // 番号だけの空行
    if (!date) { errors.push({ line, msg: `取引日「${g(r, '取引日')}」を日付として読めません。` }); return; }
    const no = /^\d{1,9}$/.test(noRaw) ? +noRaw : null;
    const side = p => {
      const a = g(r, p + '勘定科目'), v = parseAmount(g(r, p + '金額'));
      if (!a && !v) return null;
      if (Number.isNaN(v)) { errors.push({ line, msg: `${p}金額「${g(r, p + '金額')}」を数値として読めません。` }); return null; }
      const tn = g(r, p + '税区分'), t = findTax(tn), iv = g(r, p + 'インボイス'), inv = findInvoice(iv), x = parseAmount(g(r, p + '税額'));
      if (tn && !t) errors.push({ line, warn: true, msg: `税区分「${tn}」は未対応のため「対象外」にしました。` });
      if (iv && !inv) errors.push({ line, warn: true, msg: `インボイス区分「${iv}」は未対応のため「適格」にしました。` });
      const o = { a, s: g(r, p + '補助科目'), dep: g(r, p + '部門'), p: g(r, p + '取引先'), t: t?.name || (tn ? '対象外' : ''), inv: inv?.name || '', v };
      if (x) o.x = x; // 0・空欄は自動計算
      return o;
    };
    const d = side('借方'), c = side('貸方'), key = no === null ? `x${seq++}` : `${no}|${date}`;
    let j = groups.get(key);
    if (!j) groups.set(key, j = { id: uid(), no, date, lines: [], memo: '', tags: [], types: [], adj: false, st: 'mf', line });
    if (d || c) j.lines.push({ d, c, r: g(r, '摘要') });
    const memo = g(r, '仕訳メモ'); if (memo && !j.memo.split(' / ').includes(memo)) j.memo = j.memo ? `${j.memo} / ${memo}` : memo;
    for (const t of g(r, 'タグ').split('|')) if (t.trim() && !j.tags.includes(t.trim())) j.tags.push(t.trim());
    for (const t of g(r, 'MF仕訳タイプ').split('|')) if (t.trim() && !j.types.includes(t.trim())) j.types.push(t.trim());
    if (g(r, '決算整理仕訳')) j.adj = true;
  });
  const badLines = new Set(errors.filter(e => !e.warn).map(e => e.line)), journals = [];
  for (const j of groups.values()) {
    const t = totals(j);
    if (!j.lines.length) errors.push({ line: j.line, msg: '勘定科目と金額がない仕訳です。' });
    else if (j.lines.some(l => (l.d && !l.d.a) || (l.c && !l.c.a))) errors.push({ line: j.line, msg: `取引No ${j.no ?? '-'}：勘定科目が空の金額があります。` });
    else if (t.d !== t.c) errors.push({ line: j.line, msg: `取引No ${j.no ?? '-'}：貸借が一致しません（借方 ${t.d} / 貸方 ${t.c}）。` });
    else { delete j.line; journals.push(j); }
  }
  return { journals, errors, rows: rows.length - 1, badLines };
}
// 取り込んだ仕訳にあって、マスタにないもの
export function missingMasters(office, journals) {
  const acc = new Map(office.accounts.map(a => [a.name, new Set(a.subs)])), dep = new Set(office.departments.map(d => d.name)), par = new Set(office.partners.map(p => p.name));
  const r = { accounts: new Set(), subs: new Map(), departments: new Set(), partners: new Set() };
  for (const j of journals) for (const l of j.lines) for (const s of [l.d, l.c]) {
    if (!s) continue;
    if (!acc.has(s.a)) r.accounts.add(s.a);
    if (s.s && !acc.get(s.a)?.has(s.s)) { if (!r.subs.has(s.a)) r.subs.set(s.a, new Set()); r.subs.get(s.a).add(s.s); }
    if (s.dep && !dep.has(s.dep)) r.departments.add(s.dep);
    if (s.p && !par.has(s.p)) r.partners.add(s.p);
  }
  return r;
}
// 空欄の税区分は科目の既定値で補う（マネーフォワードの取込と同じ扱い）
export function fillTaxes(office, journals) {
  const m = new Map(office.accounts.map(a => [a.name, a.tax]));
  for (const j of journals) for (const l of j.lines) for (const s of [l.d, l.c]) if (s && !s.t) s.t = m.get(s.a) || '対象外';
}

// ---- 内容による照合 ----
export const signature = j => {
  const f = k => j.lines.filter(l => l[k]).map(l => { const s = l[k]; return [s.a, s.s || '', s.dep || '', s.p || '', s.t || '', s.inv && s.inv !== '適格' ? s.inv : '', s.v].map(norm).join('\t'); }).sort().join('\n');
  return [j.date, f('d'), f('c'), [...new Set(j.lines.map(l => norm(l.r)))].filter(Boolean).sort().join('\t')].join('\u0001');
};
/* st: new=未連携 / sent=CSV出力済み / mf=マネフォ由来 / changed=連携後にこちらで修正（osig=修正前の内容）
   sync: マネフォの仕訳帳を正として置き換え、未連携分・こちらで直した分は残す
   add : 追加のみ。同じ内容の仕訳は飛ばす */
export function planImport(office, existing, incoming, mode, period) {
  const inP = j => j.date >= period.start && j.date <= period.end;
  const outside = incoming.filter(j => !inP(j)), inc = incoming.filter(inP), cur = existing.filter(inP);
  const pool = new Map(); for (const j of inc) { const s = signature(j); if (!pool.has(s)) pool.set(s, []); pool.get(s).push(j); }
  const take = s => { const l = pool.get(s); return l?.length ? l.shift() : null; };
  const r = { put: [], remove: [], outside, same: 0, kept: { new: 0, sent: 0, changed: 0 }, missingSent: [], suppressed: 0, conflicts: [] };
  const adopt = (old, j) => r.put.push({ ...j, id: old.id, files: old.files, createdAt: old.createdAt, updatedAt: Date.now() });
  if (mode === 'add') {
    for (const j of cur) if (take(signature(j))) r.same++;
    for (const l of pool.values()) for (const j of l) r.put.push(j);
    return r;
  }
  // 先にマネフォ由来 → 出力済み → 修正済み → 未連携 の順で突き合わせる
  const by = s => cur.filter(j => j.st === s);
  for (const j of by('mf')) { const m = take(signature(j)); if (m) { adopt(j, m); r.same++; } else r.remove.push(j); }
  for (const j of by('sent')) { const m = take(signature(j)); if (m) { adopt(j, m); r.same++; } else { r.missingSent.push(j); r.kept.sent++; } }
  for (const j of by('changed')) {
    const done = take(signature(j));
    if (done) { adopt(j, done); if (j.osig && take(j.osig)) r.conflicts.push(j); continue; }
    if (j.osig) take(j.osig); r.kept.changed++;
  }
  for (const d of office.deleted || []) if (d.date >= period.start && d.date <= period.end && take(d.osig)) r.suppressed++;
  for (const j of by('new')) { const m = take(signature(j)); if (m) { adopt(j, m); r.same++; } else r.kept.new++; }
  for (const l of pool.values()) for (const j of l) r.put.push(j);
  return r;
}

// ---- 書き出し ----
export function exportRows(journals) {
  const rows = [COLUMNS];
  for (const j of journals) {
    const types = j.types.filter(t => MF_TYPES.includes(t)).join('|');
    for (const l of j.lines) {
      const s = x => (x ? [x.a, x.s || '', x.dep || '', x.p || '', x.t || '対象外', x.inv || '', x.v, ''] : Array(8).fill(''));
      rows.push([j.no ?? '', j.date.replaceAll('-', '/'), ...s(l.d), ...s(l.c), l.r || '', j.memo || '', j.tags.join('|'), types, j.adj ? '1' : '', '', '', '', '']);
    }
  }
  return rows;
}
export function checkExport(office, journals) {
  const out = [], len = s => [...String(s || '')].length;
  const add = (j, msg, stop = false) => out.push({ j, msg, stop });
  for (const j of journals) {
    const t = totals(j), p = periodOf(office, j.date);
    if (t.d !== t.c) add(j, '貸借が一致していません', true);
    if (j.no > 999999999) add(j, '取引Noが9桁を超えています', true);
    if (!p) add(j, '会計年度の範囲外です', true);
    else if (j.adj && j.date !== p.end) add(j, '決算整理仕訳は、マネーフォワード側で期末日の日付になります');
    if (len(j.memo) > 200) add(j, '仕訳メモが200文字を超えています', true);
    for (const l of j.lines) {
      if (len(l.r) > 200) add(j, '摘要が200文字を超えています', true);
      for (const s of [l.d, l.c]) {
        if (!s) continue;
        if (len(s.a) > 30 || len(s.s) > 30) add(j, '勘定科目・補助科目が30文字を超えています', true);
        if (len(s.dep) > 20) add(j, '部門名が20文字を超えています', true);
        if (len(s.p) > 255) add(j, '取引先名が255文字を超えています', true);
        const i = INVOICES.find(x => x.name === s.inv); if (i?.from && j.date < i.from) add(j, `「${s.inv}」はこの取引日では使えません`, true);
        if (s.x != null) add(j, '手入力の税額はCSVに載らず、マネーフォワード側で再計算されます');
        if (s.t === '不明' || (s.t && !TAX[s.t])) add(j, '税区分が未確定です');
      }
    }
  }
  return out;
}
