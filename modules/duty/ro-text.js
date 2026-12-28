// 按不到「重新核定」的人看到的指示句（2026-12-28 主管定）。原句（kuangzhi-text.js、reopen-text.js、伺服器 duty-redo.js、approve.js）一字不動，
// 只在畫面上用完整原句比對替換；比對不到＝原樣顯示。核得了的人不經過替換（how＝''）。
// how：'view'＝只能看、不能核（改寫請誰做）；'left'＝離職隔天起的列，連店長都不能重核（拿掉指示句，只留事實）。純函式，node 測試直接載入。
const WHO = '請店長或有核定權的主管';
//      原句                                                                        只能看                                                                             離職列
const LINES = [
  ['之後補了單，請重新核定這天。', '之後補了單，' + WHO + '重新核定這天。', ''],
  ['請確認同仁有沒有上班；有上班請按「手動修改」重新核定這天，沒有重新核定曠職會照扣。', '請確認同仁有沒有上班；有上班' + WHO + '按「手動修改」重新核定這天，沒有重新核定曠職會照扣。', ''],
  ['請確認同仁實際情況；需要改請按「手動修改」重新核定這天，沒有重新核定曠職會照扣。', '請確認同仁實際情況；需要改' + WHO + '按「手動修改」重新核定這天，沒有重新核定曠職會照扣。', ''],
  ['請核對後重新送出核定，送出就結案。', WHO + '核對後重新送出核定。', ''],
  ['請把重疊的時段扣掉後重新送出核定。', WHO + '把重疊的時段扣掉後重新送出核定。', ''],
  ['，請照實際重新核定。', '，' + WHO + '照實際重新核定。', '。'],
];
export function roText(text, how) {
  if (how !== 'view' && how !== 'left') return text;
  return LINES.reduce((s, [from, view, left]) => s.split(from).join(how === 'view' ? view : left), String(text == null ? '' : text));
}
/** 上方彙總框（人資退回、補單後打回、要重核）的標題與說明：整頁沒有任何一列是他能核的（can＝false）才改寫請誰做、請誰送 */
export const panelSub = (text, can) => (can ? text : String(text).replace('重新送出核定就結案', WHO + '重新送出核定'));
export const panelHead = (text, can) => (can ? text : String(text).replace(/^((?:補單後打回|人資退回) \d+ 筆，)請重新核定$/, '$1' + WHO + '重新核定'));
