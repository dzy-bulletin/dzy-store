// 上班＋請假合計超過 8 小時，核定時擋下（2026-12-19 主管定案「核定時擋」；設計稿 _brain_out/over8-1219/design.md、決定紀錄 docs/over8/decisions.md）。
//   前端與伺服器共用同一支（伺服器以 require(esm) 載入，同 pend-gate.js）：伺服器 proxy/duty.js 送出核定前擋、只檢查（mgr_approve_check）補一條；
//   前端完整頁 approve.js 送出前先擋＋紅字、一頁核定 quick-calc.js classify 標籤。只在 mgr_day 該列帶 over8_on:1（營運系統開關 DUTY_OVER8_ON＝'1'）時前端才用。
//   純函式、沒有 DOM；不改任何算法、不改核定時數，只回「要不要擋」與一句話。
//
// ── 口徑集中處（主管之後若改口徑，只改下面這兩個常數＋test/server/over8-rule.test.js 對應的案例）──
//   COUNT_OT_AS_WORK　　加班時段算不算進「上班」（true＝算：送出的核定時段全加，不分正常班與加班）。
//                     false＝上班最多只算到 8 小時（超過的是加班，不算進這條）。注意：兩種口徑「擋不擋」的結果一模一樣（上班 ≥ 8 又有假＝一定擋），只差提示字裡的上班時數。
//   COUNT_COMP_AS_LEAVE 補休算不算請假（true＝算，主管原話「所有假別」；false＝補休不計入請假時數）。
export const COUNT_OT_AS_WORK = true;
export const COUNT_COMP_AS_LEAVE = true;
/** 哪些假別名稱不算「請假」：出差算上班（時數已在核定時數裡）、曠職是缺勤；補休看 COUNT_COMP_AS_LEAVE */
export const isLeaveType = (t) => t !== '' && t !== '出差' && t !== '曠職' && (COUNT_COMP_AS_LEAVE || t !== '補休');
/** 上班時數（核定時段＋出差）要拿去比的那個數：加班時段算不算進來看 COUNT_OT_AS_WORK */
export const workForCheck = (w) => (COUNT_OT_AS_WORK ? w : Math.min(w, OVER8_H));

export const OVER8_H = 8;
export const OVER8_PREFIX = '這天還不能核定：';
const r2 = (x) => Math.round(x * 100) / 100;
const floorQ = (x) => Math.floor(x * 4 + 1e-6) / 4;            // 往下取到 0.25（假單最小 0.25 小時，Requests.gs:612）
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;                          // 同 Code.gs handleMgrApprove timeRe
const min = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
export const MAX_PERIODS = 50;                                    // 同 mgr_approve_check 的上限（flatRows 50）；超過 50 段＝無法檢查、一律擋（over8Of 回 tooMany），也免得重疊比對 n² 被拿來拖慢
export const fmt = (x) => String(r2(x));                         // 4 → "4"、6.5 → "6.5"
/** 這家前端要不要做這條：mgr_day 那一列帶 over8_on:1（開關關著＝沒有這欄） */
export const over8On = (emp) => !!(emp && emp.over8_on === 1);
/** 核定時段的時數（同 Code.gs：結束≤開始＝跨夜 +24h、不扣休息）；格式不對、起訖一樣、時段重疊 → null（交給打卡端用自己的字擋） */
export function periodsHours(periods) {
  if (!Array.isArray(periods) || periods.length > MAX_PERIODS) return null;
  const segs = [];
  for (const p of periods) {
    if (!p || typeof p.start !== 'string' || typeof p.end !== 'string' || !HM.test(p.start) || !HM.test(p.end) || p.start === p.end) return null;
    const s = min(p.start); let e = min(p.end); if (e <= s) e += 1440;
    segs.push([s, e]);
  }
  for (let a = 0; a < segs.length; a++) for (let b = a + 1; b < segs.length; b++) if (segs[a][0] < segs[b][1] && segs[b][0] < segs[a][1]) return null;
  return r2(segs.reduce((t, [s, e]) => t + (e - s) / 60, 0));
}
/** 跟 Code.gs 一樣：有 leaves 陣列用陣列，沒有就用舊欄位 leave_type／leave_hours */
export const leavesOfBody = (b) => (Array.isArray(b && b.leaves) ? b.leaves : [{ type: b && b.leave_type, hours: b && b.leave_hours }]);
const hoursOf = (x) => { if (x.hours === '' || x.hours == null) return 0; const h = Number(x.hours); return isFinite(h) && h > 0 ? r2(h) : 0; };
/** body＝要送出的核定（periods、leaves 或 leave_type／leave_hours）。不擋回 null；要擋回明細 */
export function over8Of(body) {
  if (body && Array.isArray(body.periods) && body.periods.length > MAX_PERIODS) return { tooMany: true, count: body.periods.length, work: 0, trip: 0, items: [], leave: 0, total: 0, allow: 0, cut: 0 };      // 超過 50 段：無法檢查＝不可核定（2026-12-21 審查 B1：原本回 null＝放行，捏造請求可繞過）
  const ph = periodsHours(body && body.periods != null ? body.periods : []);
  if (ph == null) return null;
  let trip = 0; const items = [];
  for (const x of leavesOfBody(body)) {
    if (!x || typeof x !== 'object') continue;
    const t = String(x.type == null ? '' : x.type).trim(), h = hoursOf(x);
    if (!t) continue;
    if (t === '出差') { trip = r2(trip + h); continue; }   // 出差算上班（已在核定時數裡）
    if (!isLeaveType(t)) continue;                         // 曠職不是請假（補休看 COUNT_COMP_AS_LEAVE）
    if (h > 0) items.push({ type: t, h });
  }
  const leave = r2(items.reduce((a, x) => a + x.h, 0));
  if (!(leave > 0)) return null;                           // 沒有請假＝這條不管（只上班超過 8 是加班，另有規則）
  const wt = r2(ph + trip), base = floorQ(workForCheck(wt));
  if (r2(base + leave) <= OVER8_H) return null;
  const allow = Math.max(0, r2(OVER8_H - base));
  return { work: ph, trip, items, leave, total: r2(wt + leave), allow, cut: r2(leave - allow) };
}
export function over8Text(o) {
  if (!o) return '';
  if (o.tooMany) return '核定的時段有 ' + o.count + ' 段，超過 ' + MAX_PERIODS + ' 段，系統無法檢查上班加請假有沒有超過 ' + OVER8_H + ' 小時，所以不能核定。請把時段合併或分開核定。';
  const parts = [];
  if (o.work > 0) parts.push('上班 ' + fmt(o.work) + ' 小時');
  if (o.trip > 0) parts.push('出差 ' + fmt(o.trip) + ' 小時');
  o.items.forEach((x) => parts.push(x.type + ' ' + fmt(x.h) + ' 小時'));
  const head = '這天' + parts.join('＋') + (parts.length > 1 ? '，合計 ' + fmt(o.total) + ' 小時' : '') + '，超過 ' + OVER8_H + ' 小時。';
  const one = o.items.length === 1 ? o.items[0].type : '';
  if (o.allow <= 0) return head + [o.work > 0 ? '上班' : '', o.trip > 0 ? '出差' : ''].filter(Boolean).join('＋') + '已經滿 ' + OVER8_H + ' 小時，這天不能再算請假：請先在申請單把' + (one ? one + '的假單' : '這天的假單') + '作廢，再核定。';
  if (one) return head + '請先在申請單把' + one + '的假單作廢，請同仁重送 ' + fmt(o.allow) + ' 小時以內（過了可補的天數就由店長代開），再核定。';
  return head + '假單合計最多 ' + fmt(o.allow) + ' 小時（要少 ' + fmt(o.cut) + ' 小時）：請先在申請單把多的假單作廢，請同仁重送正確時數（或由店長代開），再核定。';
}
/** 一句話版：不擋回 ''；要擋回提示字（不含「這天還不能核定：」前綴，後端另外加） */
export const over8Say = (body) => over8Text(over8Of(body));
/** 前端用：這一列有帶 over8_on:1 才判；沒帶＝''（跟改之前一樣） */
export const over8Block = (emp, body) => (over8On(emp) ? over8Say(body) : '');
/** 代開假單預填時數（開關開時）：還差的時數往上取到 0.25，最少 0.25（不然「還差 0.25」預填 0.5，送出又被這條擋）。開關關＝用 calc.js ft8Round */
export const ft8RoundQ = (gap) => Math.max(0.25, Math.ceil((Number(gap) || 0) * 4 - 1e-9) / 4);
