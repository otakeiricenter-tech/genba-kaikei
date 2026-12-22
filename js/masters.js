// 税区分・勘定科目などの標準マスタ（名称はマネーフォワード クラウド会計の正式名称に合わせている）

// kind: 集計上の性質 / alloc: 仕入の用途区分 T=課税対応 C=共通対応 N=非課税対応
function buildTaxes() {
  const out = [];
  const add = (name, short, rate, kind, o = {}) => out.push({ name, short, rate, kind, on: true, ...o });
  const RATES = [['10%', 0.1], ['(軽)8%', 0.08], ['8%', 0.08], ['5%', 0.05]];
  const BIZ = ['一種', '二種', '三種', '四種', '五種', '六種'];
  const opt = r => ({ red: r === '(軽)8%', on: r !== '5%' });
  add('不明', '不明', 0, 'none');
  add('対象外', '対象外', 0, 'none');
  for (const [ln, sn, kind] of [['課税売上', '課売', 'sale'], ['課税売上-返還等', '課売-返還', 'sale_ret']]) {
    for (const [r, v] of RATES) {
      add(`${ln} ${r}`, `${sn} ${r}`, v, kind, opt(r));
      BIZ.forEach((b, i) => add(`${ln} ${r} ${b}`, `${sn} ${r} ${b}`, v, kind, { ...opt(r), biz: i + 1, on: r === '10%' || r === '(軽)8%' }));
    }
    if (kind === 'sale') {
      add('輸出売上 0%', '輸売 0%', 0, 'export');
      add('非課税売上', '非売', 0, 'exempt');
      add('非課税売上-有価証券譲渡', '非売-有証', 0, 'exempt_sec');
      add('非課税資産輸出', '非輸', 0, 'nonexp');
      add('対象外売上', '対象外売', 0, 'none');
    } else {
      add('輸出売上-返還等 0%', '輸売-返還 0%', 0, 'export_ret');
      add('非課税売上-返還等', '非売-返還', 0, 'exempt_ret');
      add('非課税資産輸出-返還等', '非輸-返還', 0, 'nonexp_ret');
    }
  }
  for (const [r, v] of RATES) add(`課税売上-貸倒 ${r}`, `課売-貸倒 ${r}`, v, 'bad', opt(r));
  add('輸出売上-貸倒 0%', '輸売-貸倒 0%', 0, 'none');
  add('非課税売上-貸倒', '非売-貸倒', 0, 'none');
  add('非課税資産輸出-貸倒', '非輸-貸倒', 0, 'none');
  for (const [r, v] of RATES) add(`課税売上-貸倒回収 ${r}`, `課売-回収 ${r}`, v, 'recover', opt(r));
  const AL = [['課税仕入', '課仕', 'T'], ['共通課税仕入', '共-課仕', 'C'], ['非課税対応仕入', '非-課仕', 'N']];
  for (const [r, v] of RATES) for (const [l, s, a] of AL) add(`${l} ${r}`, `${s} ${r}`, v, 'buy', { ...opt(r), alloc: a });
  const IMP = [['10%', '7.8%', '2.2%'], ['(軽)8%', '(軽)6.24%', '(軽)1.76%'], ['8%', '6.3%', '1.7%'], ['5%', '4%', '1%']];
  for (const [r, n, l] of IMP) {
    for (const [ln, sn, a] of [['輸入仕入', '輸仕', 'T'], ['共通輸入仕入', '共-輸仕', 'C'], ['非課税対応輸入', '非-輸仕', 'N']]) {
      const p = x => parseFloat(x.replace('(軽)', '')) / 100, o = { ...opt(r), alloc: a };
      add(`${ln}-本体 ${r}`, `${a === 'T' ? '輸仕-本体' : sn} ${r}`, p(r), 'imp_body', o);
      add(`${ln}-消費税額 ${n}`, `${sn}-消税 ${n}`, p(n), 'imp_nat', o);
      add(`${ln}-地方消費税額 ${l}`, `${sn}-地税 ${l}`, p(l), 'imp_loc', o);
    }
  }
  const SP = [['特定課税仕入', '特定課仕', 'T'], ['共通特定課税仕入', '共-特定課仕', 'C'], ['非課税対応特定課税仕入', '非-特定課仕', 'N']];
  for (const [r, v] of [['10%', 0.1], ['8%', 0.08]]) for (const [l, s, a] of SP) add(`${l} ${r}`, `${s} ${r}`, v, 'spec', { alloc: a, on: false });
  add('非課税仕入', '非仕', 0, 'exempt_buy');
  add('対象外仕入', '対象外仕', 0, 'none');
  for (const [r, v] of RATES) for (const [l, s, a] of AL) add(`${l}-返還等 ${r}`, `${s}-返還 ${r}`, v, 'buy_ret', { ...opt(r), alloc: a });
  for (const [r, v] of [['10%', 0.1], ['8%', 0.08]]) for (const [l, s, a] of SP) add(`${l}-返還等 ${r}`, `${s}-返還 ${r}`, v, 'spec', { alloc: a, on: false });
  return out;
}
export const TAXES = buildTaxes();
export const norm = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').trim();
const taxIndex = new Map();
for (const t of TAXES) { taxIndex.set(norm(t.name), t); if (!taxIndex.has(norm(t.short))) taxIndex.set(norm(t.short), t); }
export const TAX = Object.fromEntries(TAXES.map(t => [t.name, t]));
export const findTax = s => taxIndex.get(norm(s)) || null;

// インボイス区分（CSVでの表記, 控除割合, 使用開始日）
export const INVOICES = [
  { name: '適格', ratio: 100, from: '' },
  { name: '80%控除', ratio: 80, from: '2023-10-01' },
  { name: '70%控除', ratio: 70, from: '2026-10-01' },
  { name: '50%控除', ratio: 50, from: '2028-10-01' },
  { name: '30%控除', ratio: 30, from: '2030-10-01' },
  { name: '控除なし', ratio: 0, from: '2031-10-01' },
];
export const findInvoice = s => INVOICES.find(i => norm(i.name) === norm(s)) || null;
export const invoiceRatio = s => (findInvoice(s) || INVOICES[0]).ratio;
// 免税事業者等からの仕入に、その日付で適用される経過措置
export const transitional = date => [...INVOICES].reverse().find(i => i.from && date >= i.from)?.name || '適格';

// 区分: st=BS/PL, side=通常残高の貸借
export const CATS = [
  ['cash', '現金及び預金', 'BS', 'D'], ['receivable', '売上債権', 'BS', 'D'], ['securities', '有価証券', 'BS', 'D'],
  ['inventory', '棚卸資産', 'BS', 'D'], ['otherCA', '他流動資産', 'BS', 'D'],
  ['ppe', '有形固定資産', 'BS', 'D'], ['intangible', '無形固定資産', 'BS', 'D'], ['investment', '投資その他の資産', 'BS', 'D'],
  ['deferred', '繰延資産', 'BS', 'D'], ['sundry', '諸口', 'BS', 'D'], ['ownerDraw', '事業主貸', 'BS', 'D'],
  ['payable', '仕入債務', 'BS', 'C'], ['otherCL', '他流動負債', 'BS', 'C'], ['longL', '固定負債', 'BS', 'C'], ['ownerLoan', '事業主借', 'BS', 'C'],
  ['capital', '資本金・元入金', 'BS', 'C'], ['capSurplus', '資本剰余金', 'BS', 'C'], ['retained', '利益剰余金', 'BS', 'C'],
  ['treasury', '自己株式', 'BS', 'C'], ['otherEq', 'その他純資産', 'BS', 'C'],
  ['sales', '売上高', 'PL', 'C'],
  ['invBegin', '期首商品棚卸高', 'PL', 'D'], ['purchase', '当期商品仕入高', 'PL', 'D'],
  ['mfgMaterial', '製造原価（材料費）', 'PL', 'D'], ['mfgLabor', '製造原価（労務費）', 'PL', 'D'], ['mfgOutsource', '製造原価（外注費）', 'PL', 'D'], ['mfgExpense', '製造原価（経費）', 'PL', 'D'],
  ['wipBegin', '期首仕掛品棚卸高', 'PL', 'D'], ['wipEnd', '期末仕掛品棚卸高', 'PL', 'C'],
  ['transfer', '他勘定振替高', 'PL', 'C'], ['invEnd', '期末商品棚卸高', 'PL', 'C'],
  ['sga', '販売管理費', 'PL', 'D'], ['nonOpInc', '営業外収益', 'PL', 'C'], ['nonOpExp', '営業外費用', 'PL', 'D'],
  ['extraInc', '特別利益', 'PL', 'C'], ['extraLoss', '特別損失', 'PL', 'D'], ['incomeTax', '法人税等', 'PL', 'D'],
].map(([id, label, st, side]) => ({ id, label, st, side }));
export const CAT = Object.fromEntries(CATS.map(c => [c.id, c]));

const OUT = '対象外', S10 = '課税売上 10%', B10 = '課税仕入 10%';
// 名称|よみ の並び。@以降は既定と違う税区分
const DEF = {
  cash: [OUT, '現金|げんきん 小口現金|こぐちげんきん 当座預金|とうざよきん 普通預金|ふつうよきん 定期預金|ていきよきん 通知預金|つうちよきん その他の預金|そのたのよきん'],
  receivable: [OUT, '受取手形|うけとりてがた 売掛金|うりかけきん 電子記録債権|でんしきろくさいけん 貸倒引当金|かしだおれひきあてきん'],
  securities: [OUT, '有価証券|ゆうかしょうけん'],
  inventory: [OUT, '商品|しょうひん 製品|せいひん 材料|ざいりょう 仕掛品|しかかりひん 貯蔵品|ちょぞうひん'],
  otherCA: [OUT, '前渡金|まえわたしきん 立替金|たてかえきん 前払金|まえばらいきん 前払費用|まえばらいひよう 短期貸付金|たんきかしつけきん 未収入金|みしゅうにゅうきん 仮払金|かりばらいきん 仮払消費税|かりばらいしょうひぜい 未収消費税等|みしゅうしょうひぜい 仮払法人税等|かりばらいほうじんぜい'],
  ppe: [B10, '建物|たてもの 附属設備|ふぞくせつび 構築物|こうちくぶつ 機械装置|きかいそうち 車両運搬具|しゃりょううんぱんぐ 工具器具備品|こうぐきぐびひん リース資産|りーすしさん 一括償却資産|いっかつしょうきゃくしさん 土地|とち@非課税仕入 建設仮勘定|けんせつかりかんじょう@対象外 減価償却累計額|げんかしょうきゃくるいけいがく@対象外'],
  intangible: [B10, '電話加入権|でんわかにゅうけん ソフトウェア|そふとうぇあ 借地権|しゃくちけん@対象外'],
  investment: [OUT, '投資有価証券|とうしゆうかしょうけん 出資金|しゅっしきん 長期貸付金|ちょうきかしつけきん 長期前払費用|ちょうきまえばらいひよう 敷金|しききん 差入保証金|さしいれほしょうきん 預託金|よたくきん 保険積立金|ほけんつみたてきん'],
  deferred: [OUT, '創立費|そうりつひ 開業費|かいぎょうひ'],
  sundry: [OUT, '諸口|しょくち 未確定勘定|みかくていかんじょう'],
  payable: [OUT, '支払手形|しはらいてがた 買掛金|かいかけきん 電子記録債務|でんしきろくさいむ'],
  otherCL: [OUT, '短期借入金|たんきかりいれきん 未払金|みばらいきん 未払費用|みばらいひよう 前受金|まえうけきん 預り金|あずかりきん 仮受金|かりうけきん 仮受消費税|かりうけしょうひぜい 未払消費税|みばらいしょうひぜい 未払法人税等|みばらいほうじんぜい 前受収益|まえうけしゅうえき'],
  longL: [OUT, '長期借入金|ちょうきかりいれきん 役員借入金|やくいんかりいれきん リース債務|りーすさいむ 長期未払金|ちょうきみばらいきん'],
  sales: [S10, '売上高|うりあげだか 売上値引・返品|うりあげねびき@課税売上-返還等 10%'],
  invBegin: [OUT, '期首商品棚卸高|きしゅしょうひん'],
  purchase: [B10, '仕入高|しいれだか 仕入値引・返品|しいれねびき@課税仕入-返還等 10%'],
  transfer: [OUT, '他勘定振替高|たかんじょうふりかえ'],
  invEnd: [OUT, '期末商品棚卸高|きまつしょうひん'],
  sga: [B10, '役員報酬|やくいんほうしゅう@対象外 給料賃金|きゅうりょうちんぎん@対象外 賞与|しょうよ@対象外 雑給|ざっきゅう@対象外 退職給与|たいしょくきゅうよ@対象外 法定福利費|ほうていふくりひ@対象外 福利厚生費|ふくりこうせいひ 外注費|がいちゅうひ 業務委託料|ぎょうむいたくりょう 荷造運賃|にづくりうんちん 広告宣伝費|こうこくせんでんひ 接待交際費|せったいこうさいひ 会議費|かいぎひ 旅費交通費|りょひこうつうひ 通信費|つうしんひ 水道光熱費|すいどうこうねつひ 修繕費|しゅうぜんひ 消耗品費|しょうもうひんひ 事務用品費|じむようひんひ 備品・消耗品費|びひんしょうもうひんひ 車両費|しゃりょうひ リース料|りーすりょう 地代家賃|ちだいやちん 保険料|ほけんりょう@非課税仕入 租税公課|そぜいこうか@対象外 支払手数料|しはらいてすうりょう 支払報酬|しはらいほうしゅう 新聞図書費|しんぶんとしょひ 研修採用費|けんしゅうさいようひ 諸会費|しょかいひ@対象外 寄付金|きふきん@対象外 減価償却費|げんかしょうきゃくひ@対象外 少額償却|しょうがくしょうきゃく 繰延資産償却|くりのべしさんしょうきゃく@対象外 貸倒引当金繰入額|かしだおれひきあてきんくりいれ@対象外 貸倒損失|かしだおれそんしつ@課税売上-貸倒 10% 雑費|ざっぴ'],
  nonOpInc: [OUT, '受取利息|うけとりりそく@非課税売上 受取配当金|うけとりはいとうきん 貸倒引当金戻入額|かしだおれひきあてきんもどしいれ 仕入割引|しいれわりびき@課税仕入-返還等 10% 雑収入|ざつしゅうにゅう'],
  nonOpExp: [OUT, '支払利息|しはらいりそく@非課税仕入 売上割引|うりあげわりびき@課税売上-返還等 10% 雑損失|ざっそんしつ'],
};
const CORP = {
  capital: [OUT, '資本金|しほんきん'], capSurplus: [OUT, '資本準備金|しほんじゅんびきん その他の資本剰余金|そのたのしほんじょうよきん'],
  retained: [OUT, '利益準備金|りえきじゅんびきん 別途積立金|べっとつみたてきん 繰越利益剰余金|くりこしりえきじょうよきん'],
  treasury: [OUT, '自己株式|じこかぶしき'],
  extraInc: [OUT, '固定資産売却益|こていしさんばいきゃくえき 前期損益修正益|ぜんきそんえきしゅうせいえき'],
  extraLoss: [OUT, '固定資産売却損|こていしさんばいきゃくそん 固定資産除却損|こていしさんじょきゃくそん 前期損益修正損|ぜんきそんえきしゅうせいそん'],
  incomeTax: [OUT, '法人税等|ほうじんぜいとう 法人税等調整額|ほうじんぜいとうちょうせいがく'],
};
const PERSONAL = {
  ownerDraw: [OUT, '事業主貸|じぎょうぬしかし'], ownerLoan: [OUT, '事業主借|じぎょうぬしかり'], capital: [OUT, '元入金|もといれきん'],
  sga: [OUT, '専従者給与|せんじゅうしゃきゅうよ'],
};
export function defaultAccounts(type) {
  const out = [];
  for (const set of [DEF, type === 'personal' ? PERSONAL : CORP])
    for (const [cat, [tax, list]] of Object.entries(set))
      // 税区分名に半角空白が入るため「 名称|よみ」の境目だけで区切る
      for (const item of list.split(/ (?=[^ |]+\|)/)) {
        const [nm, rest] = item.split('|'), [kana, t] = rest.split('@');
        out.push({ name: nm, kana, cat, tax: t || tax, subs: [], on: true });
      }
  return sortAccounts(out);
}
const catOrder = Object.fromEntries(CATS.map((c, i) => [c.id, i]));
export const sortAccounts = list => list.map((a, i) => [a, i]).sort((x, y) => catOrder[x[0].cat] - catOrder[y[0].cat] || x[1] - y[1]).map(x => x[0]);

// 取り込んだCSVにある未登録科目の区分を推定する（画面で確認・変更できる）
export function guessAccount(name, type = 'corp') {
  const known = [...defaultAccounts('corp'), ...defaultAccounts('personal')].find(a => norm(a.name) === norm(name));
  if (known) return { cat: known.cat, tax: known.tax, sure: true };
  const R = [
    [/仮払消費税/, 'otherCA'], [/仮受消費税/, 'otherCL'], [/(売上|売).*(返品|値引|返還)/, 'sales', '課税売上-返還等 10%'],
    [/売掛|受取手形/, 'receivable'], [/買掛|支払手形/, 'payable'], [/資産売却益|修正益/, 'extraInc'], [/売却損|除却損|修正損/, 'extraLoss'],
    [/借入金/, 'longL'], [/貸付金|敷金|保証金|積立金/, 'investment'], [/未払|前受|預り|仮受/, 'otherCL'], [/未収|前払|前渡|立替|仮払|本部勘定/, 'otherCA'],
    [/受取(利息|配当)/, 'nonOpInc'], [/雑収入|助成金|補助金/, 'nonOpInc'], [/支払利息|雑損/, 'nonOpExp'],
    [/売上|収入|月謝|完成工事高/, 'sales', S10], [/仕入/, 'purchase', B10], [/預金|銀行|信金|現金|信用金庫/, 'cash'],
    [/期首.*棚卸/, 'invBegin'], [/期末.*棚卸/, 'invEnd'], [/給|賞与|報酬/, 'sga', OUT],
  ];
  for (const [re, cat, tax] of R) if (re.test(name)) return { cat, tax: tax || OUT, sure: false };
  return { cat: 'sga', tax: B10, sure: false };
}
