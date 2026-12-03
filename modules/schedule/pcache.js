// 排班頁的期別快取（排班批次 1・S14，2026-12-02 主管「全部照建議」）：切期別不用每次重讀。
//  ‧依期別存整包讀回的班表；讀到後背景預讀前後各一期（切過去 0 等待、沒有請求）。
//  ‧任何寫入（不在 READ_ACTIONS 裡的動作）一送出，所有期別的快取一律作廢——不只那一期：相鄰期的連續上班、換班間隔檢查會看到這一期的格子，留著舊的會顯示過時的提醒。
//    寫入送出時背景預讀也一併作廢（gen），不會把寫入前讀到的舊資料放回來。
//  ‧別人改過：快取只管「看」，存檔仍帶版本號，伺服器版本不同照舊回 CONFLICT、前端重讀（也會清掉快取）；另外每筆最多留 TTL，過了就當沒有。
//  ‧換登入／換店（reset）整個清掉。
export const TTL = 3 * 60 * 1000;
/** 讀取動作（不會改資料）：其餘一律當寫入、作廢快取。預設當寫入＝新增動作忘了登記時最多多讀一次，不會看到過時資料 */
export const READ_ACTIONS = new Set(['load', 'annual', 'lockLog', 'dayPlan', 'selfLoad', 'fixedLoad', 'selfStaffList', 'shiftUses']);
const all = new Set();
export function createPeriodCache() { const c = { m: new Map(), gen: 0 }; all.add(c); return c; }
export function cacheGet(c, period) {
  const e = c.m.get(period);
  if (!e) return null;
  if (Date.now() - e.at > TTL) { c.m.delete(period); return null; }
  return e.d;
}
/** gen：呼叫端在發出請求「之後」立刻讀的 c.gen；之間有寫入就不放（回來的是寫入前的資料） */
export function cachePut(c, period, d, gen) {
  if (!d || (gen !== undefined && gen !== c.gen)) return false;
  c.m.set(period, { d, at: Date.now() });
  return true;
}
export function cacheClear(c) { c.m.clear(); c.gen++; }
export function invalidateAll() { for (const c of all) cacheClear(c); }
/** 這個動作送出前呼叫：是寫入就把所有快取作廢 */
export function noteAction(action) { if (!READ_ACTIONS.has(action)) invalidateAll(); }

/** 背景預讀：missing＝要預讀的期別（照順序一個一個讀，不同時打）；fetcher(period)→Promise；alive()＝畫面還在同一個登入／店 */
export function prefetch(c, periods, fetcher, alive, delay) {
  const todo = periods.filter((p) => !cacheGet(c, p));
  if (!todo.length) return;
  const g = c.gen;
  setTimeout(async () => {
    for (const p of todo) {
      if (c.gen !== g || (alive && !alive()) || cacheGet(c, p)) continue;
      try { const d = await fetcher(p); if (c.gen === g && (!alive || alive())) cachePut(c, p, d, g); } catch (e) { /* 預讀失敗不打擾：真的切過去時再正常讀 */ }
    }
  }, delay === undefined ? 400 : delay);      // 先讓這一期畫完、不跟它搶；寫入之後等久一點（連續存格時前一輪預讀會被下一筆寫入作廢，不白打）
}

/** 寫入排隊（排班批次 1・S12/S13，2026-12-02）：一次只送一筆、依序送；每筆要在「輪到它」時才取最新版本（上一筆回來的新版本），選了就存之後連續點格子才不會自己撞自己。前面失敗不卡後面 */
export function serial() {
  let tail = Promise.resolve();
  return (fn) => { const p = tail.then(fn, fn); tail = p.then(() => {}, () => {}); return p; };
}
