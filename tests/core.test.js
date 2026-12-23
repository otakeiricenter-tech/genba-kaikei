import test from 'node:test';
import assert from 'node:assert/strict';
import { TAXES, defaultAccounts, findTax, CAT } from '../js/masters.js';
import * as C from '../js/core.js';
import * as M from '../js/mfcsv.js';

const eq = assert.deepEqual;
const mk = (type = 'corp') => C.indexOffice(C.newOffice({ name: 'テスト', type, start: '2026-04-01' }, defaultAccounts(type)));
const S = (a, v, t = '対象外', o = {}) => ({ a, s: '', dep: '', p: '', t, inv: '', v, ...o });
let no = 0;
const J = (date, lines, o = {}) => ({ id: C.uid(), no: ++no, date, lines: lines.map(([d, c, r = '']) => ({ d, c, r })), memo: '', tags: [], types: [], adj: false, st: 'new', ...o });
const row = (rows, label) => rows.find(r => r.label === label && r.v)?.v;

test('マスタ: 科目の区分と税区分がすべて有効', () => {
  assert.equal(TAXES.length, 151);
  assert.equal(new Set(TAXES.map(t => t.name)).size, TAXES.length);
  for (const ty of ['corp', 'personal']) { const l = defaultAccounts(ty); for (const a of l) { assert.ok(CAT[a.cat], a.name); assert.ok(findTax(a.tax), a.name + a.tax); assert.ok(a.kana, a.name); } assert.equal(new Set(l.map(a => a.name)).size, l.length); }
  assert.equal(findTax('課仕 10%').name, '課税仕入 10%'); assert.equal(findTax('課税仕入　（軽）8％').name, '課税仕入 (軽)8%');
});
test('消費税額: マネーフォワードの実データと同じ端数処理', () => {
  assert.equal(C.calcTax(4200, '課税仕入 10%', '80%控除'), 305);
  assert.equal(C.calcTax(5000, '課税仕入 10%', '適格'), 454);
  assert.equal(C.calcTax(48000, '課税売上 10%', ''), 4363);
  assert.equal(C.calcTax(1080, '課税仕入 (軽)8%', ''), 80);
  assert.equal(C.calcTax(-1100, '課税売上 10%', ''), -100);
  assert.equal(C.calcTax(11000, '課税仕入 10%', '控除なし'), 0);
});
test('試算表: 税込と税抜、貸借一致', () => {
  const o = mk(), p = o.periods[0]; p.openings = [{ a: '普通預金', s: 'A銀行', v: 100000 }, { a: '資本金', s: '', v: 100000 }];
  const js = [J('2026-04-10', [[S('普通預金', 110000, '対象外', { s: 'A銀行' }), S('売上高', 110000, '課税売上 10%')]]),
    J('2026-05-10', [[S('消耗品費', 5500, '課税仕入 10%'), S('普通預金', 7660, '対象外', { s: 'A銀行' })], [S('会議費', 2160, '課税仕入 (軽)8%'), null]])];
  let pl = C.trialBalance(o, js, p, 'PL'), bs = C.trialBalance(o, js, p, 'BS');
  eq(row(pl, '当期純利益')[3], 102340); eq(row(bs, '資産の部合計')[3], 202340); eq(row(bs, '負債・純資産の部合計')[3], 202340);
  o.taxMode = 'excl'; pl = C.trialBalance(o, js, p, 'PL'); bs = C.trialBalance(o, js, p, 'BS');
  eq(row(pl, '売上高')[3], 100000); eq(row(pl, '当期純利益')[3], 93000); eq(row(bs, '仮払消費税')[3], 660); eq(row(bs, '仮受消費税')[3], 10000);
  eq(row(bs, '資産の部合計')[3], row(bs, '負債・純資産の部合計')[3]);
  const tr = C.transition(o, js, p, 'BS'), g = tr.rows.filter(r => r.type === 'grand'); eq(g[0].v, g[1].v); eq(g[0].v[0], 210000);
  const l = C.ledger(o, js, p, '普通預金', { from: '2026-05-01' }); eq([l.open, l.cr, l.close], [210000, 7660, 202340]);
  eq(C.carryForward(o, js, p).find(x => x.a === '繰越利益剰余金').v, 93000); eq(C.openingDiff(o, C.carryForward(o, js, p)), 0);
});
test('個人: 元入金への繰越', () => {
  const o = mk('personal'), p = o.periods[0]; p.openings = [{ a: '現金', s: '', v: 1000 }, { a: '元入金', s: '', v: 1000 }];
  const c = C.carryForward(o, [J('2026-04-01', [[S('現金', 500), S('売上高', 500)]]), J('2026-04-02', [[S('事業主貸', 200), S('現金', 200)]]), J('2026-04-03', [[S('現金', 50), S('事業主借', 50)]])], p);
  eq(c.find(x => x.a === '元入金').v, 1350); eq(C.openingDiff(o, c), 0);
});
test('入力チェック', () => {
  const o = mk(); eq(C.validate(o, J('2026-04-01', [[S('現金', 1), S('売上高', 1)]])), []);
  assert.match(C.validate(o, J('2026-04-01', [[S('現金', 2), S('売上高', 1)]]))[0], /貸借/); assert.match(C.validate(o, J('2025-04-01', [[S('現金', 1), S('売上高', 1)]]))[0], /範囲外/);
  o.lockDate = '2026-04-30'; assert.match(C.validate(o, J('2026-04-30', [[S('現金', 1), S('売上高', 1)]]))[0], /制限/);
  assert.equal(C.parseDate('2026/2/30'), null); assert.equal(C.periodEnd('2027-03-01'), '2028-02-29');
});
test('減価償却', () => {
  const y = n => ({ start: `${n}-04-01`, end: `${n + 1}-03-31` });
  const sl = { cost: 1000000, date: '2026-10-01', life: 5, method: 'sl' }; eq(C.depreciation(sl, y(2026)).dep, 100000); eq(C.depreciation(sl, y(2027)).dep, 200000); eq(C.depreciation(sl, y(2031)), { open: 100000, dep: 99999, close: 1, months: 12 });
  // 国税庁の計算例: 取得価額100万円・10年・200%定率法
  const db = { cost: 1000000, date: '2026-04-01', life: 10, method: 'db' }; eq([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => C.depreciation(db, y(2026 + i)).dep), [200000, 160000, 128000, 102400, 81920, 65536, 65536, 65536, 65536, 65535]);
  const lp = { cost: 100000, date: '2026-12-01', life: 3, method: 'lump' }; eq([0, 1, 2, 3].map(i => C.depreciation(lp, y(2026 + i)).dep), [33333, 33333, 33334, 0]);
});
test('消費税の概算', () => {
  const o = mk(), p = o.periods[0], js = [J('2026-04-10', [[S('現金', 11000000), S('売上高', 11000000, '課税売上 10%')]]), J('2026-04-11', [[S('消耗品費', 5500000, '課税仕入 10%'), S('現金', 5500000)]]), J('2026-04-12', [[S('消耗品費', 1100000, '課税仕入 10%', { inv: '80%控除' }), S('現金', 1100000)]])];
  const e = C.taxEstimate(o, C.taxSummary(o, js, p)); eq([e.std, e.sales, e.credit, e.nat, e.loc], [10000000, 780000, 452400, 327600, 92400]);
  eq(C.taxEstimate(o, C.taxSummary(o, js, p), 'simple').credit, 390000); eq(C.taxEstimate(o, C.taxSummary(o, js, p), 'special2').credit, 624000);
});
test('資金繰り・部門別・前期比較', () => {
  const o = mk(), p = o.periods[0]; o.departments = [{ name: '本店' }];
  const js = [J('2026-04-10', [[S('現金', 1000), S('売上高', 1000, '課税売上 10%', { dep: '本店' })]]), J('2026-05-10', [[S('会議費', 300), S('現金', 300)]])];
  const f = C.cashFlow(o, js, p); eq(f.closes.slice(0, 2), [1000, 700]); eq(f.inn.get('売上高')[0], 1000); eq(f.out.get('会議費')[1], 300);
  eq(row(C.byDepartment(o, js, p).rows, '当期純利益'), [1000, -300, 700]); eq(row(C.compare(o, js, p, 'PL').rows, '当期純利益'), [700, 0, 700]);
});
test('CSV: 27列・文字コード・複合仕訳の往復', () => {
  const j = J('2026-05-10', [[S('消耗品費', 5500, '課税仕入 10%', { inv: '80%控除', dep: '本店', p: '㈱髙橋' }), S('普通預金', 7660, '対象外', { s: 'A銀行' }), '摘要,"引用" ～①'], [S('会議費', 2160, '課税仕入 (軽)8%'), null, '二行目']], { memo: 'メモ', tags: ['a', 'b'], adj: true });
  const csv = M.toCSV(M.exportRows([j])), e = M.encodeSJIS(csv); eq(e.bad, []); assert.equal(csv.split('\r\n')[0], M.COLUMNS.join(',')); assert.equal(M.COLUMNS.length, 27);
  const r = M.readMF(M.decodeBytes(e.bytes)); eq(r.errors, []); eq(M.signature(r.journals[0]), M.signature(j)); eq([r.journals[0].tags, r.journals[0].memo, r.journals[0].adj, r.journals[0].no], [['a', 'b'], 'メモ', true, j.no]);
  eq([...M.encodeSJIS('㈱髙①～').bytes.slice(0, 4)], [0x87, 0x8a, 0xfb, 0xfc]); eq(M.encodeSJIS('😀').bad, ['😀']);
});
test('CSV: 旧19列形式と異常データ', () => {
  const h = '取引No,取引日,借方勘定科目,借方補助科目,借方部門,借方取引先,借方税区分,借方インボイス,借方金額(円),貸方勘定科目,貸方補助科目,貸方部門,貸方取引先,貸方税区分,貸方インボイス,貸方金額(円),摘要,タグ,メモ\n';
  const r = M.readMF(h + '1,2026/9/1,会議費,,,,課仕 10%,,"1,100",現金,,,,対象外,,1100,あ,,めも\n2,2026/9/2,会議費,,,,,,100,現金,,,,,,200,,,\n3,xx,会議費,,,,,,1,現金,,,,,,1,,,\n');
  eq(r.journals.length, 1); eq(r.journals[0].memo, 'めも'); eq(r.journals[0].lines[0].d.v, 1100); eq(r.errors.length, 2);
  assert.throws(() => M.readMF('a,b\n1,2'), /仕訳帳CSV/); assert.throws(() => M.parseCSV('"a'), /引用符/);
});
test('同期取込: 未連携は残し、出力済みは二重にしない', () => {
  const o = mk(), p = o.periods[0], a = (d, v, st, x = {}) => J(d, [[S('会議費', v), S('現金', v)]], { st, ...x });
  const copy = j => ({ ...structuredClone(j), id: C.uid(), no: j.no + 1000, st: 'mf' });
  const mf = a('2026-04-01', 1, 'mf'), gone = a('2026-04-02', 2, 'mf'), sent = a('2026-04-03', 3, 'sent'), lost = a('2026-04-04', 4, 'sent'), nw = a('2026-04-05', 5, 'new');
  const orig = a('2026-04-06', 6, 'mf'), ch = { ...a('2026-04-06', 66, 'changed'), osig: M.signature(orig) }, del = a('2026-04-07', 7, 'mf');
  o.deleted = [{ osig: M.signature(del), date: del.date }]; const added = a('2026-04-08', 8, 'mf');
  const r = M.planImport(o, [mf, gone, sent, lost, nw, ch], [mf, sent, orig, del, added].map(copy), 'sync', p);
  eq(r.put.map(j => j.lines[0].d.v).sort(), [1, 3, 8]); eq(r.remove.map(j => j.id), [gone.id]); eq(r.kept, { new: 1, sent: 1, changed: 1 }); eq(r.suppressed, 1); assert.ok(r.put.some(j => j.id === sent.id && j.st === 'mf'));
  // 同じ内容の新規仕訳が、もともとマネフォにある仕訳と取り違えられない
  const same = { ...structuredClone(mf), id: 'z', st: 'new' }, q = M.planImport(o, [mf, same], [copy(mf)], 'sync', p); eq(q.kept.new, 1);
  const ad = M.planImport(o, [mf], [copy(mf), copy(added)], 'add', p); eq([ad.same, ad.put.length], [1, 1]);
});
test('端末間の統合: 新しい方を採用し、削除と番号重複を処理', () => {
  const o = mk(), a = J('2026-04-01', [[S('現金', 1), S('売上高', 1)]], { no: 1, createdAt: 1, updatedAt: 1 }), b = { ...structuredClone(a), id: 'b', createdAt: 2 }, d = { ...structuredClone(a), id: 'd' };
  const o2 = { ...structuredClone(o), trash: [{ id: 'd', at: 5 }] }; o2.accounts[0].subs.push('本店');
  const r = C.mergeBackup({ office: o, journals: [a, d] }, { office: o2, journals: [{ ...a, memo: 'x', updatedAt: 9 }, b] });
  eq(r.journals.map(j => j.id).sort(), [a.id, 'b'].sort()); eq(r.journals.find(j => j.id === a.id).memo, 'x'); assert.ok(r.office.accounts[0].subs.includes('本店'));
  C.renumber(r.office, r.journals); eq(r.journals.map(j => j.no).sort(), [1, 2]);
});
test('CSV: 番号だけの空行は無視', () => { const r = M.readMF('取引No,取引日,借方勘定科目,借方金額(円),貸方勘定科目,貸方金額(円)\n1,2026/9/1,会議費,1,現金,1\n2,,,,,\n'); eq([r.journals.length, r.errors.length], [1, 0]); });

test('元帳からの入力と修正: 貸借の向き、複合仕訳の1行、税額指定の扱い', () => {
  const o = mk(), p = o.periods[0], e = (own, opp, x) => ({ date: '2026-05-01', own, opp, r: 'メモ', dr: 0, cr: 0, ...x });
  const a = C.ledgerJournal(null, undefined, undefined, e(S('現金', 0), S('消耗品費', 0, '課税仕入 10%'), { cr: 1100 }));
  assert.equal(a.lines[0].d.a, '消耗品費'); assert.equal(a.lines[0].c.a, '現金'); assert.equal(a.lines[0].d.v, 1100); eq(C.validate(o, a), []);
  // 複合仕訳: 対象の行だけが変わり、元の仕訳は変わらない
  const b = J('2026-04-10', [[S('消耗品費', 1100, '課税仕入 10%', { x: 99 }), S('現金', 1100)], [S('通信費', 500, '課税仕入 10%'), S('現金', 500)]], { memo: '元' }), keep = structuredClone(b), l = b.lines[0];
  const same = C.ledgerJournal(b, 0, 'c', e(l.c, l.d, { cr: 1100 })); assert.equal(same.lines[0].d.x, 99); assert.equal(same.memo, '元'); eq(same.lines[1], b.lines[1]); assert.equal(same.id, b.id);
  const c = C.ledgerJournal(b, 0, 'c', e(l.c, l.d, { cr: 2200 })); assert.equal(c.lines[0].d.x, undefined); assert.equal(c.lines[0].d.v, 2200); eq(C.validate(o, c), []); eq(b, keep);
  // 出金から入金へ直すと借方・貸方が入れ替わる
  const r = C.ledgerJournal(b, 0, 'c', e(l.c, l.d, { dr: 1100 })); assert.equal(r.lines[0].d.a, '現金'); assert.equal(r.lines[0].c.a, '消耗品費');
  assert.equal(C.ledger(o, [r], p, '現金').close, 600);
});
