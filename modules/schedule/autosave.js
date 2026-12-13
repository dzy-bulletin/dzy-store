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
//  第 1 輪補修（2026-12-03）：ack()＝主管已在鎖定／自動排班／清空前看過這些失敗（board.js settle 擋一次、再按一次才做）；有新的失敗、開始新一輪就重來。
export function saveNotice() {
  let pending = 0, errs = [], keys = new Set(), seen = false;
  return {
    begin() { if (pending === 0) { errs = []; keys = new Set(); seen = false; } pending++; },
    end() { if (pending > 0) pending--; },
    fail(key, label, msg) { if (key) keys.add(key); errs.push('沒存成' + (label ? '（' + label + '）' : '') + '：' + msg); seen = false; },
    ack() { seen = true; },
    acked() { return seen; },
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

// 門市格子樂觀更新（排班批次 2・B1，2026-12-02 主管「全部照建議」）：存一格時本機先把格子改掉、立刻重畫，寫入照批次 1 的排隊在背景依序送；
//  回來後換成伺服器那一包（含最新的版本與規則檢查結果，所以提醒清單晚約 1 秒才更新）；沒存成就把那一格退回伺服器的值（並由 saveNotice 顯示原因、標紅框）。
//  做法：待存的格子記在這裡（期別｜員編｜日期 → 本機格子），畫面用的資料＝伺服器那一包疊上還沒回來的格子（apply）；伺服器那一包本身不改（快取裡放的是原樣）。
//  同一格連改兩次：以最後一次為準（前一筆回來不會把後一筆的畫面拿掉）。
export function pendingCells() {
  const m = new Map(); let seq = 0;
  const key = (p, e, d) => p + '|' + e + '|' + d;
  return {
    /** 記一格待存；cell＝本機要先畫的格子（null＝清空）；回傳這一筆的編號（done 用） */
    put(period, emp, date, cell) { const id = ++seq; m.set(key(period, emp, date), { id, cell }); return id; },
    /** 這一筆結束（成功或失敗）：還是同一筆才拿掉（之後又改過同一格就留著後面那筆） */
    done(period, emp, date, id) { const k = key(period, emp, date), x = m.get(k); if (x && x.id === id) m.delete(k); },
    size() { return m.size; },
    clear() { m.clear(); },
    /** 伺服器那一包疊上這一期還沒回來的格子：有疊就回新物件（days 只複製用到的人），原物件不動；沒有就原樣回傳 */
    apply(D) {
      if (!D || !D.days || !m.size) return D;
      let days = null;
      for (const [k, x] of m) {
        const [p, e, d] = k.split('|');
        if (p !== D.period) continue;
        if (!days) days = Object.assign({}, D.days);
        days[e] = Object.assign({}, days[e] || {});
        if (x.cell) days[e][d] = x.cell; else delete days[e][d];
      }
      return days ? Object.assign({}, D, { days }) : D;
    },
  };
}
/** 存格子送出的內容（saveDays 一格）→ 本機先畫的格子（pending:true＝畫面標「存檔中」）。站別：同一個班沿用原本的站，換了班先空著（伺服器回來再換成真的） */
//  guoDay＝這格是計時國定日（開關開的門市，load 的 ptGuoDays）：選休／例（沒排班）先畫成國定假日假，跟伺服器存完的一樣，不會先閃「休」（design-v2 R19）
export function optimisticCell(cell, prev, guoDay) {
  if (!cell || cell.clear) return null;
  prev = prev || {};
  if (guoDay && !cell.shift_id && !cell.shift2_id && (cell.day_type === 'R' || cell.day_type === 'H')) return { day_type: 'L', shift_id: null, leave: '國', source: 'manual', station_id: null, pending: true };
  const out = { day_type: cell.day_type, shift_id: cell.shift_id || null, leave: cell.leave || null, source: 'manual', station_id: null, pending: true };
  if (out.shift_id) out.station_id = prev.shift_id === out.shift_id ? prev.station_id || null : cell.xst || null;
  if (out.shift_id && cell.shift2_id) { out.shift2_id = cell.shift2_id; out.station2_id = prev.shift2_id === cell.shift2_id ? prev.station2_id || null : cell.xst2 || null; }
  return out;
}
