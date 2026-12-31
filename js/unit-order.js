// 單位選單的共用順序（2026-12-31 Eason）：總部 → 品牌辦公室放一起 → 中央工廠 → 門市照品牌（墨竹亭、小辛辣、一悟），同品牌由北到南。
// 只排「畫面選項」：預設值、匯出、存檔照原陣列。新開店＝照北到南插一列；沒列到的排最後、不會不見。
// 同一份：dzy/modules/staff-shared/unit-order.js、mala-store-ops/web/js/unit-order.js；後端 Staff.gs STF_UNIT_ORDER 只放第一欄。
// 每列：[org 代碼, 其他系統的代碼（空白分隔）, 名稱比對]
export const UNIT_ORDER = [
  ['dzy-hq', 'HQ S10 HQ-DZY DZYHQ', /^鼎兆元|^總部/],
  ['mzt-hq', 'S20', /墨竹亭.*(辦公室|總部)/],
  ['mala-hq', 'SSLHQ S30', /小辛辣.*(辦公室|總部)/],
  ['yiwu-hq', '', /一悟.*(辦公室|總部)/],
  ['ck', 'CF S11', /中央工廠|中央廚房|央廚/],
  ['mzt-rg', 'ST-05 S26 M06', /墨竹亭.*瑞光/],
  ['mzt-xtg', 'M04', /墨竹亭.*行天宮/],
  ['mzt-lzl', 'S23 M03', /墨竹亭.*六張犁/],
  ['mzt-gf', 'S22 M02', /墨竹亭.*光復/],
  ['mzt-js', 'MZTZS S21 M01', /墨竹亭.*金山/],
  ['mzt-wx', 'ST-03 S25 M05', /墨竹亭.*文心/],
  ['mzt-mc', 'ST-02 S24 M07', /墨竹亭.*美村/],
  ['mala-gf', 'MDGF SSLGF SXL-GF S01', /小辛辣.*光復/],
  ['mala-mc', '', /小辛辣.*美村/],
  ['mala-nc', '', /小辛辣.*南昌/],
  ['yiwu-wx', 'Y02', /一悟.*(文興|竹北)/],
  ['yiwu-js', 'Y01', /一悟.*金山/]
];
const norm = (s) => String(s === null || s === undefined ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const CODE = {};
UNIT_ORDER.forEach(([code, alias], i) => [code].concat(alias.split(' ')).forEach((c) => { if (c) CODE[norm(c)] = i; }));

/** 代碼或名稱 → 名次；不認得＝最後。沒寫品牌的店名（送件人單位名）當墨竹亭。 */
export function unitRank(key) {
  const s = String(key === null || key === undefined ? '' : key).trim();
  if (s === 'ALL') return -1;   // 損益「全部門市」固定第一
  if (!s) return UNIT_ORDER.length;
  if (/^[\w.-]+$/.test(s)) { const r = CODE[norm(s)]; return r === undefined ? UNIT_ORDER.length : r; }
  let i = UNIT_ORDER.findIndex((r) => r[2].test(s));
  if (i < 0) i = UNIT_ORDER.findIndex((r) => r[2].test('墨竹亭' + s));
  return i < 0 ? UNIT_ORDER.length : i;
}
/** 回傳排好的新陣列（不動原陣列）；同名次照原順序。 */
export function sortUnits(list, keyOf = (x) => x) { return (list || []).slice().sort((a, b) => unitRank(keyOf(a)) - unitRank(keyOf(b))); }
