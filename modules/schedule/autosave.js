// 下拉「選了就存」（排班批次 1・S13，2026-12-02 主管「全部照建議」）。
//  ‧沒有第二班、沒有支援站／出差要另外選時，下拉一改就存；有那些選項要選時保留「套用」鈕（按鈕一直都在）。
//  ‧用鍵盤上下鍵在關著的選單上逐項切換時，每動一格都會觸發 change——那種不算「選好了」，不自動存（按套用）。滑鼠、觸控、選單打開後按 Enter 都照常。
export const KEY_MS = 150;
/** sel 選了就呼叫 fn（fn 自己判斷還有沒有別的要選）；之後再補的 change 監聽排在原本的 onchange 後面，所以 fn 看到的是同步完的畫面 */
export function onPick(sel, fn) {
  if (!sel) return;
  let kb = 0;
  sel.addEventListener('keydown', (e) => { if (/^(Arrow|Page|Home$|End$)/.test(e.key) || e.key.length === 1) kb = Date.now(); });
  sel.addEventListener('change', () => { if (Date.now() - kb < KEY_MS) return; fn(); });
}

/** 存檔提示（選了就存連點時，前一格失敗的訊息不被下一格成功的「已存」蓋掉；2026-12-02 驗收員建議）。
 *  begin()＝送出一筆（排隊中沒有別筆時，上一輪的失敗紀錄清掉＝使用者已經看過、開始新一輪操作）；fail(key, label, msg)＝記一筆失敗（key＝'emp|date'，畫面上那格標紅框）；
 *  end()＝這筆結束；text()＝累積的失敗說明（成功時若有就照樣顯示失敗，不顯示「已存」）；failed(key)＝這格還在失敗名單。失敗的格子畫面維持原值（伺服器沒收、前端沒換資料）。 */
export function saveNotice() {
  let pending = 0, errs = [], keys = new Set();
  return {
    begin() { if (pending === 0) { errs = []; keys = new Set(); } pending++; },
    end() { if (pending > 0) pending--; },
    fail(key, label, msg) { if (key) keys.add(key); errs.push('沒存成' + (label ? '（' + label + '）' : '') + '：' + msg); },
    text() { return errs.join('；'); },
    has() { return errs.length > 0; },
    failed(key) { return keys.has(key); },
    keys() { return [...keys]; },
  };
}
/** 重畫後把失敗的格子標起來（class save-fail）；sel(key)＝回傳那格的 CSS 選擇器 */
export function markFails(el, notice, sel) {
  for (const k of notice.keys()) { const c = el.querySelector(sel(k)); if (c) { c.classList.add('save-fail'); c.title = '這格沒存成，還是原本的值'; } }
}
