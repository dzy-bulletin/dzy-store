// 考勤管理「手機一頁核定」的純函式（沒有 DOM、不碰網路；node 測試直接 require）。規格：docs/duty-quick/requirements.md。
// 規則不複製：班表預填 planPrefill、申請預填 missPeriods／otPeriods／reqLeaveLines、15 分鐘比對 comparePlan／THRESHOLD_MIN 全部用既有的。
// 原則：判斷不了的一律歸「異常」、按鈕只有「到完整頁核對」。寧可多一張卡，不可錯核。
import * as C from './calc.js';
import { comparePlan, THRESHOLD_MIN } from '../schedule/compare.js';
import { lateMinusBrk } from '../schedule/compare.js';      // 2026-11-26 晚到不算休息帶（另起一行：上面那行別的分支也可能改）
import { corePeriods, leaveOverText } from './core-calc.js';
import { midnightStart, nightCard, nightOf, nightText } from './midnight.js';      // 跨午夜晚班上班卡 23:46–23:59：預填 23:59 起（2026-12-29）
import * as KT from './kuangzhi-text.js';
import * as XT from './xdoc-text.js';      // 跨店出差重疊補強（2026-12-10）：伺服器沒附 xdocs／redo 時整段不參與      // 曠職（2026-11-26）：伺服器開關開著才會附 emp.kz，沒有就整段不參與
import { over8On, over8Of, over8Text } from './over8.js';      // 上班＋請假超過 8 小時擋核定（2026-12-19；mgr_day 該列帶 over8_on:1 才作用）

export const OK_MAX_H = 8;           // 一鍵核定的班表時數上限（Eason 定案）
export const DIFF_MIN = 30;          // 核定和打卡差達這個分鐘數，伺服器要原因（規則 4）
export const PROXY_AFTER_DAYS = 4;   // 超過 4 天，主管才給代開（同 approve.js；2026-11-14 忘打卡由 7 改 4，11/28 以前 11 月的日子不限）。同仁自補期限：請假（全假別）、出差＝當月 1 日以後或 4 天內（取寬）；加班、忘打卡＝4 天內；已認定曠職的同仁補不了
export const REASONS = ['配合營運調整上下班時間', '臨時調班', '主管同意', '打卡機問題'];
// 總監層級代開不受 4 天限制（2026-12-01 Eason「都照推薦」）：classify 的 inp.director＝true（quick.js 依 session.dutyDirector）才用這兩句
export const DIR_TEXT = {
  miss: '你是總監層級，可以幫同仁開單（不受 ' + PROXY_AFTER_DAYS + ' 天限制）；開的單要由另一位總監層級主管或系統管理員核准',
  trip: '這天班表排出差。你是總監層級，可以幫同仁開出差單（不受 ' + PROXY_AFTER_DAYS + ' 天限制）；有進辦公室上班的話，改開忘打卡單',
};   // 另有「其他」自己填
export const MAX_DATES = 10;         // 一次最多往前找幾天，避免卡很久
export const READ_BATCH_DAYS = 3;    // 自動找日期時，每批最多同時讀幾天

// ---- 出差班（2026-11-30 主管定案）：班表排出差、那天沒打卡、也沒有出差單時，卡片先引導開出差單，不先叫人補忘打卡單、不先給「認定曠職」 ----
// 這天是不是出差班（2026-11-30 驗收修正）：定義跟伺服器曠職那邊同一條——server/kuangzhi.js isTripName／server/absent-sched.js isTripShiftName：
//   班名（去頭尾空白）＝「差」或包含「出差」（「出差 早班」「出差」「出差半天」都算）。班表勾了出差旗標時伺服器會在班名前加「出差 」（server/schedule.js 117），自然被涵蓋；
//   但 planOfRow 重組 plan 時沒帶 trip 欄位，畫面只看得到班名。以後伺服器若把 plan.trip 送來也認。
//   測試 test/server/duty-quick-trip.test.js 把這支跟伺服器兩支逐班名比對，不一致就會紅。只改畫面引導：不碰核定計算、不碰伺服器判斷。
export const isTripName = (n) => { const s = String(n == null ? '' : n).trim(); return s === '差' || s.includes('出差'); };
export const isTripPlan = (plan) => !!plan && plan.work === true && (plan.trip === true || isTripName(plan.shift_name));
// 新字（網頁專用，伺服器不讀；曠職原有的句子仍在 kuangzhi-text.js 一字不改）。每一句另有候選版本，見 PR 說明的候選表
// 離職同仁（只能看／可核到完，proxyAllowed＝false）的句 4：拿掉「補不了的請主管幫同仁開單；」（伺服器擋代開、鈕也拿掉了，不再引導主管去開單）。其餘一字不改；在職同仁照 KT.TEXT.late
export const LEFT_LATE_TEXT = '超過 4 天，同仁自己補不了加班、忘打卡單；請假、出差只有這個月的日子還能自己補。確定沒來可以認定曠職。';
export const TRIP_TEXT = {
  noteSelf: '這天班表排出差。請同仁到 LINE 開出差單；有進辦公室上班的話，請同仁補忘打卡單',                                                          // 取代「請該同仁到 LINE 補忘打卡單」
  noteOld: '這天班表排出差。超過 ' + PROXY_AFTER_DAYS + ' 天：主管可以幫同仁開出差單（當月的同仁也能自己到 LINE 補，已認定曠職的除外）；有進辦公室上班的話，改開忘打卡單',               // 取代「超過 N 天，同仁自己補不了單，可以由主管幫同仁開單」
  noteNoLine: '這天班表排出差。同仁沒綁 LINE，自己補不了單，請主管幫同仁開出差單；有進辦公室上班的話，改開忘打卡單',                                // 取代「同仁沒綁 LINE，自己補不了單，可以由主管幫同仁開單」
  notePersonOld: '這天班表排出差。超過 ' + PROXY_AFTER_DAYS + ' 天：主管可以幫同仁開出差單，但要用個人帳號登入（門市帳號不能開）；當月的同仁也能自己到 LINE 補',                                 // 取代「超過 N 天；幫同仁開單要用個人帳號登入（門市帳號不能開）」
  notePersonNoLine: '這天班表排出差。同仁沒綁 LINE，幫同仁開出差單要用個人帳號登入（門市帳號不能開）',                                             // 取代「同仁沒綁 LINE；幫同仁開單要用個人帳號登入（門市帳號不能開）」
  noteNoProxy: '這天班表排出差。請同仁到 LINE 開出差單；同仁沒綁 LINE，請按「手動修改」幫同仁開出差單',                                            // 取代「請同仁到 LINE 補忘打卡單；同仁沒綁 LINE，請按「手動修改」幫同仁開單」
  btnProxy: '主管幫同仁開出差單',                                                                                                             // 取代「主管幫同仁開忘打卡單」
  kzSelf: '班表排的是出差，同仁這天沒有打卡也沒有出差單。請同仁到 LINE 開出差單；確定同仁沒去出差、也沒來上班，才認定曠職。',                    // 取代 KT.TEXT.selfNote
  kzLate: '班表排的是出差，超過 ' + PROXY_AFTER_DAYS + ' 天：主管可以先幫同仁開出差單（當月的同仁也能自己到 LINE 補，已認定曠職的就補不了）；確定同仁沒去出差、也沒來上班，才認定曠職。',        // 取代 KT.TEXT.late
  skipKz: '先跳過，等同仁開出差單',                                                                                                            // 疑似曠職卡新增的「先跳過」（讓「認定曠職」不是第一個鈕）
};

// 離職同仁（proxyAllowed＝false）的出差班說明：只拿掉「引導主管幫同仁開單／代開」的那個分句，其餘一字不改；在職同仁照 TRIP_TEXT。
//   noteSelf、kzSelf 本來就沒有引導代開，不需要離職版。btnProxy 是按鈕字（離職列的代開鈕已被 px() 拿掉），不在這裡。
export const LEFT_TRIP_TEXT = {
  noteOld: '這天班表排出差。超過 ' + PROXY_AFTER_DAYS + ' 天：當月的同仁也能自己到 LINE 補，已認定曠職的除外',
  notePersonOld: '這天班表排出差。超過 ' + PROXY_AFTER_DAYS + ' 天：當月的同仁也能自己到 LINE 補',
  noteNoLine: '這天班表排出差。同仁沒綁 LINE，自己補不了單',
  notePersonNoLine: '這天班表排出差。同仁沒綁 LINE，自己補不了單',                         // 原句整句都在講「幫同仁開單要用個人帳號」＝拿掉後只剩「沒綁 LINE、補不了單」，同 noteNoLine
  noteNoProxy: '這天班表排出差。請同仁到 LINE 開出差單',
  kzLate: '班表排的是出差，超過 ' + PROXY_AFTER_DAYS + ' 天：當月的同仁也能自己到 LINE 補，已認定曠職的就補不了；確定同仁沒去出差、也沒來上班，才認定曠職。',
};

// 真的重疊才算；「會算成跨夜到隔天」只是提醒，同完整頁 approve.js 的判斷（2026-11-10 Fable 審查）
const realOverlap = (periods) => C.analyzePeriods(periods).warnings.some((w) => !/跨夜/.test(w));
export const keyOf = (o) => (o && o.store ? o.store + '|' : '') + String(o && o.emp_id);      // 同 state.js rowKey

// ---- 要處理哪一天 ----
// 本月未核定清單裡「已過去」的日子，最近的先；另外永遠把昨天排進去（月初時清單只含本月，昨天可能在上個月）。今天不自動出現。
// 要先依「這位主管可核工時」過濾（呼叫端做）再傳進來：待核定清單與待審申請（過去日期的假單、加班單、忘打卡單核准後都還要核定工時）。不在這裡截斷，由呼叫端分批找。
export function candidateDates(pendItems, today, reqItems) {
  const set = new Set();
  (Array.isArray(pendItems) ? pendItems : []).concat(Array.isArray(reqItems) ? reqItems : []).forEach((it) => { if (it && typeof it.date === 'string' && it.date < today) set.add(it.date); });
  set.add(C.addDaysStr(today, -1));
  return [...set].sort().reverse();
}
/**
 * 一批日期（近到遠）都分類完後，選最近一個還有人要處理的日子。
 * 只回傳選定日以前（較近日期）的跳過人數與採計筆數，讓較舊但已並行讀回的資料不影響 failed／skipN。
 * 手動選日期時固定取唯一一筆，不因為 left=0 而略過。
 * 某天整天讀不到（{ error }）：只有輪到那天才回傳 error，等同原本逐天讀時會停在那天。
 */
export function selectDateResult(days, manual) {
  const list = Array.isArray(days) ? days : [];
  if (manual && !(list[0] && list[0].error)) return { index: list.length ? 0 : -1, skipN: 0, consumed: list.length ? 1 : 0 };
  let skipN = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] && list[i].error) return { index: -1, skipN, consumed: i, error: list[i].error };      // 依序走到讀失敗的那天才算錯；選定日更舊的日子失敗不影響結果
    if (Number(list[i] && list[i].left) > 0) return { index: i, skipN, consumed: i + 1 };
    const skipped = list[i] && list[i].skipped;
    skipN += Array.isArray(skipped) ? skipped.length : Math.max(0, Number(skipped) || 0);
  }
  return { index: -1, skipN, consumed: list.length };
}
// 標題上的日期：昨天 11/9（一）／前天 11/8（日）／11/6（五）
export function dayLabel(date, today) {
  const w = C.weekdayLabel(date);
  if (date === today) return '今天 ' + w;
  if (date === C.addDaysStr(today, -1)) return '昨天 ' + w;
  if (date === C.addDaysStr(today, -2)) return '前天 ' + w;
  return w;
}

// 這張申請這位主管現在核不核得了（同 request.js：忘打卡單看工時名單、其他看申請名單、代開看伺服器的 can_decide、自己的單不能核）
export function reqDecidable(it, canWrite) {
  if (!it || it.self === true || it.can_decide === false) return false;
  const isProxy = it.upper_kind === 'director' || !!it.proxy_by;
  if (it.left_decide === true) return it.can_decide === true;      // 離職前送出、還沒審的單（2026-11-23，伺服器開關開著才標）：照伺服器的 can_decide
  return isProxy ? it.can_decide === true : !!canWrite(it.kind === 'miss' ? 'hours' : 'req', it.emp_id, it.store);
}

// ---- 打卡 ----
const hm = C.hhmmToMin;
const norm = (d) => ((((d + 720) % 1440) + 1440) % 1440) - 720;       // 兩個時鐘時間的差，落在 [-720, 720)（跨午夜也對）
export const segsOf = (emp) => (emp && Array.isArray(emp.segments) ? emp.segments.filter((s) => s && (s.in || s.out)) : []);
export const isOpenSeg = (s) => !!s && !(s.in && s.out);

/** 照打卡的時段：上班進位、下班捨去到 15 分（同申請預填的 round15），碰到休息帶就挖空。任何一段不齊或取整後長度為 0 → null。 */
export function punchPeriods(segments, br) {
  const out = [];
  for (const s of segments || []) {
    if (!s || !s.in || !s.out) return null;
    const a = C.round15(s.in, true), b = C.round15(s.out, false);
    const am = hm(a), bm = hm(b);
    if (am == null || bm == null) return null;
    if (!s.cross && bm <= am) return null;
    if (s.cross && bm === am) return null;
    if (C.shiftCoversBreak(br, a, b)) out.push(...[{ start: a, end: br.start }, { start: br.end, end: b }].filter((x) => x.start !== x.end));      // 取整後剛好貼著休息帶，不留零長度段
    else out.push({ start: a, end: b });
  }
  return out.length ? out : null;
}
/** 打卡實際分鐘（不取整），碰到休息帶扣掉休息帶；伺服器「核定和打卡差」比的是總時數，前端用它預先判斷要不要問原因 */
export function rawPunchMinutes(segments, br) {
  let t = 0;
  for (const s of segments || []) {
    if (!s || !s.in || !s.out) return null;
    const a = hm(s.in); let b = hm(s.out);
    if (a == null || b == null) return null;
    if (b <= a) b += 1440;
    t += b - a;
    if (C.shiftCoversBreak(br, s.in, s.out)) t -= hm(br.end) - hm(br.start);
  }
  return t;
}
export const MAX_SEND_H = 12;        // 要送出的上班時數上限；超過（或算不出來）一律到完整頁
/** 要送出的時段是否都合理：每段兩頭都有、不是零長度、總時數在 0 到 12 小時內（空陣列＝整天假單，另外算） */
export function periodsOk(periods) {
  if (!Array.isArray(periods)) return false;
  let total = 0;
  for (const p of periods) {
    const a = p && hm(p.start), b = p && hm(p.end);
    if (a == null || b == null || a === b) return false;
    total += ((b < a ? b + 1440 : b) - a) / 60;
  }
  return isFinite(total) && total >= 0 && total <= MAX_SEND_H;
}
/** 貼邊班：一段班、剛好從休息帶開始或在休息帶結束（例 09–13、休息 12–13）。半天班是否扣休息要主管判斷，一頁核定不替他決定 */
export function edgeShift(plan, br) {
  if (!plan || plan.work !== true || !Array.isArray(plan.segs) || plan.segs.length !== 1) return false;
  const a = plan.segs[0].start, b = plan.segs[0].end;
  return C.hasBreak(br) && C.shiftCoversBreak(br, a, b) && (a === br.start || b === br.end);
}
/** 分段班有一段蓋過休息帶（例 08–14＋17–20、休息 12–13）：班表預填只有一段班才挖休息，照班表會多算休息時間，一頁核定不替他決定（2026-11-10 Eason） */
export function splitBreak(plan, br) {
  if (!plan || plan.work !== true || !Array.isArray(plan.segs) || plan.segs.length < 2 || !C.hasBreak(br)) return false;
  return plan.segs.some((g) => C.shiftCoversBreak(br, g.start, g.end));
}
export const hoursOf = (periods) => C.round2(C.sumPeriods(periods || []).total);
/** corePeriods 的結果套上「跨午夜晚班預填 23:59 起」（2026-12-29，條件見 midnight.js）；不適用＝回同一個物件。o＝{ emp, segs, reqs, date, brk } */
export function nightCore(core, o) {
  const periods = core && midnightStart(core.periods, o);
  return !core || periods === core.periods ? core : Object.assign({}, core, { periods, hours: hoursOf(periods) });
}
/** 這天的預填有沒有從 23:59 起算 → 卡片上那句說明（2026-12-29）；沒有、已核定＝''。o 同 proposeOf */
export function nightNoteOf(o) {
  if (!o.emp || o.emp.approved || !nightCard(o.segs)) return '';
  const pr = proposeOf(o);
  return nightText(((pr && pr.periods) || []).map(nightOf).find(Boolean));
}
const periodsOfPrefill = (pv) => (pv.initial || []).filter((p) => p && p.start && p.end).map((p) => ({ start: p.start, end: p.end }));

/** 班表本身超過 8 小時（例：8.5 小時）：超過的部分準時下班也要有加班單（加班時數＝核定時數－8；2026-11-20 吳小明案）。
 *  回一句白話說明；班表 8 小時以內、休息日／例假出勤（整天本來就算加班，另有說明）、沒有班表回 ''。一頁核定那張「班表超過 8 小時」的卡與完整核定頁的班別旁共用 */
export function planOtText(emp, brk) {
  const plan = emp && emp.plan;
  if (!plan || plan.work !== true || plan.day_type === 'H' || plan.day_type === 'R') return '';
  const pv = C.planPrefill(Object.assign({}, emp, { approved: null }), plan, brk);      // 已核定的人 pv.initial 是核定時段，這裡要的是班表本身
  if (pv.mode !== 'plan') return '';
  const h = hoursOf(periodsOfPrefill(pv));
  if (!(h > OK_MAX_H + 0.001)) return '';
  const over = C.round2(h - OK_MAX_H);
  return '班表 ' + C.round2(h) + ' 小時，超過 ' + OK_MAX_H + ' 小時的部分要有加班單：準時下班也需要 ' + over + ' 小時加班單（加班時數＝核定時數－' + OK_MAX_H + '）';
}

/** emp.plan（mgr_day 的班表）→ comparePlan 要的形狀；沒有上班班表回 undefined */
export function comparePlanOf(plan) {
  if (!plan || plan.work !== true || !Array.isArray(plan.segs) || !plan.segs.length || !plan.segs.every((s) => s && s.start && s.end)) return undefined;
  const segs = plan.segs;
  return { day_type: 'W', shift_name: plan.shift_name || '', start: segs[0].start, end: segs[segs.length - 1].end, segs: segs.length >= 2 ? segs.map((s) => [s.start, s.end]) : undefined, station: plan.station || '' };
}
/** comparePlan 的 flags → { late, early, other }。只認「晚到 N 分」「早退 N 分」（含分段班「第一段」開頭）；其他字樣（沒打卡、中間沒打卡離開…）歸 other */
export function parseFlags(flags) {
  const r = { late: 0, early: 0, other: [] };
  (flags || []).forEach((f) => {
    const m = /^(?:第.段)?(晚到|早退) (\d+) 分$/.exec(f);
    if (!m) { r.other.push(f); return; }
    const n = Number(m[2]);
    if (m[1] === '晚到') r.late = Math.max(r.late, n); else r.early = Math.max(r.early, n);
  });
  return r;
}
/** 打卡比班表晚到／早退多少分（只算不足的部分，各自 ≥ 0）；plan＝comparePlanOf 的結果；brk＝不打卡休息帶、date＝這天（生效日起晚到不算休息帶，2026-11-26，同 compare.js lateMinusBrk） */
export function lag(plan, segments, brk, date) {
  const segs = segsOf({ segments }).filter((x) => x.in && x.out);
  if (!plan || !segs.length) return { late: 0, early: 0 };
  const s0 = hm(plan.start), e0 = hm(plan.end), fi = hm(segs[0].in), lo = hm(segs[segs.length - 1].out);
  if (s0 == null || e0 == null || fi == null || lo == null) return { late: 0, early: 0 };
  const late0 = Math.max(0, norm(fi - s0)), len = ((e0 - s0) % 1440 + 1440) % 1440 || 1440;
  return { late: late0 > 0 && brk ? Math.max(0, lateMinusBrk(s0, s0 + len, s0 + late0, brk, date)) : late0, early: Math.max(0, -norm(lo - e0)) };
}
/** 分段班段數相同時逐段比：每段的晚到、早退取最大（中間那兩個邊界 lag 看不到） */
export function segLag(planSegs, segments) {
  const segs = segsOf({ segments }).filter((x) => x.in && x.out);
  const r = { late: 0, early: 0 };
  if (!Array.isArray(planSegs) || planSegs.length !== segs.length) return r;
  segs.forEach((s, i) => {
    const a = hm(planSegs[i].start), b = hm(planSegs[i].end), fi = hm(s.in), lo = hm(s.out);
    if (a == null || b == null || fi == null || lo == null) return;
    r.late = Math.max(r.late, norm(fi - a)); r.early = Math.max(r.early, -norm(lo - b));
  });
  return r;
}
/**
 * 打卡比班表晚到、早退達 15 分鐘的分鐘數與字樣（tags：['遲到 20 分', '早退 15 分']；沒有就空陣列）。
 * 門檻不另外寫：用完整頁同一個 comparePlan（schedule/compare.js THRESHOLD_MIN），再用 lag／segLag 算一次、兩邊取大的。
 * 有異常卡片的標籤、「核定通過」名單上的橘色提醒都用這一份（2026-11-15 考勤驗收 B2-2b-4）。
 */
export function lateEarlyOf(emp, br, reqs) {
  const plan = comparePlanOf(emp && emp.plan), segs = segsOf(emp);
  if (!plan || !segs.length) return { late: 0, early: 0, tags: [] };
  // 有已核准、有填時段的假單／出差單（2026-11-18）：遲到從假單結束（再順延過休息）算、早退比到假單開始——跟核定說明「遲到 N 分」同一個來源（core-calc corePeriods 的 late／early），
  //   不再拿整天班表比（例 A 事假 09–11、11:20 打卡：原本標「遲到 140 分」，說明卻寫 20 分）。沒有這種單的人照舊（comparePlan、達 15 分才標）。
  const ok = (reqs || []).filter((r) => r && !r.pending && (r.kind === 'leave' || r.kind === 'trip') && r.start && r.end);
  if (ok.length) {
    const core = corePeriods({ segs: emp.segments, plan: emp.plan, reqs: (reqs || []).filter((r) => r && !r.pending), brk: br });
    const late = core && core.late > 0 ? core.late : 0, early = core && core.early > 0 ? core.early : 0;      // 不另設 15 分門檻：跟說明「遲到 N 分」一字不差（說明有寫就標）
    return { late, early, tags: [late ? '遲到 ' + late + ' 分' : '', early ? '早退 ' + early + ' 分' : ''].filter(Boolean) };
  }
  const day = emp.plan && emp.plan.date;      // 個人登入才有（2026-11-26：生效日起晚到不算休息帶；沒有日期＝照主線）
  const cp = comparePlan(plan, emp.segments, { past: true, brk: br, date: day });
  const fl = parseFlags(cp ? cp.flags : []);
  const n = emp.plan.segs.length;
  const lg = n >= 2 && segs.length === n ? segLag(emp.plan.segs, segs) : lag(plan, segs, br, day);
  const late = Math.max(fl.late, lg.late >= THRESHOLD_MIN ? lg.late : 0), early = Math.max(fl.early, lg.early >= THRESHOLD_MIN ? lg.early : 0);      // 達 15 分鐘就算（compare.js 2026-11-10 起同一個標準）
  return { late, early, tags: [late ? '遲到 ' + late + ' 分' : '', early ? '早退 ' + early + ' 分' : ''].filter(Boolean) };
}
/** 申請時段裡有幾分鐘沒被打卡涵蓋（休息帶不算） */
export function uncoveredMin(rs, re, segs, br) {
  const len = (((re - rs) % 1440) + 1440) % 1440;
  const bs = br && C.hasBreak(br) ? hm(br.start) : null, be = br && C.hasBreak(br) ? hm(br.end) : null;
  const inRange = (t, a, b) => (a <= b ? t >= a && t < b : t >= a || t < b);
  let n = 0;
  for (let m = 0; m < len; m++) {
    const t = (rs + m) % 1440;
    if (bs != null && be != null && inRange(t, bs, be)) continue;
    if (!segs.some((s) => { const a = hm(s.in), b = hm(s.out); return a != null && b != null && inRange(t, a, b); })) n++;
  }
  return n;
}
/** 打卡比班表早到／晚走多少分（只算超出的部分，各自 ≥ 0）；plan＝comparePlanOf 的結果 */
export function overshoot(plan, segments) {
  const segs = segsOf({ segments }).filter((s) => s.in && s.out);
  if (!plan || !segs.length) return { early: 0, late: 0 };
  const s = hm(plan.start), e = hm(plan.end);
  const fi = hm(segs[0].in), lo = hm(segs[segs.length - 1].out);
  if (s == null || e == null || fi == null || lo == null) return { early: 0, late: 0 };
  return { early: Math.max(0, -norm(fi - s)), late: Math.max(0, norm(lo - e)) };
}
/**
 * 一般核定頁每人那行橘色提醒（approve.js）：comparePlan 的晚到／早退，再加早到、晚走、打卡段數和班表不同（中途離開）。
 * 跟一頁核定 classify 同一個標準（overshoot、segCountOk、達 15 分鐘就算）。plan＝排班 dayPlan 的一筆（同 comparePlanOf 的形狀）。只提示、不擋（2026-11-15）
 */
export function planFlags(plan, segments, opts) {
  const r = comparePlan(plan, segments, opts);
  if (!r || !plan || !plan.start || !plan.end) return r;
  const all = segsOf({ segments }), first = all.find((x) => x.in), open = all.some((x) => x.in && !x.out);
  const done = all.filter((x) => x.in && x.out);
  const s = hm(plan.start), e = hm(plan.end), fi = first ? hm(first.in) : null;
  const flags = r.flags.slice(), has = (re) => flags.some((f) => re.test(f));
  if (s != null && fi != null && !has(/晚到/)) { const early = -norm(fi - s); if (early >= THRESHOLD_MIN) flags.push('早到 ' + early + ' 分'); }
  if (!open && done.length && e != null && !has(/早退/)) { const lo = hm(done[done.length - 1].out), late = lo == null ? 0 : norm(lo - e); if (late >= THRESHOLD_MIN) flags.push('晚走 ' + late + ' 分'); }
  const ps = Array.isArray(plan.segs) && plan.segs.length >= 2 ? plan.segs.map((x) => ({ start: x[0], end: x[1] })) : [{ start: plan.start, end: plan.end }];
  if (!open && done.length && done.length === all.length && !has(/沒打卡/) && !segCountOk({ work: true, segs: ps }, done, opts && opts.brk)) flags.push('打卡 ' + done.length + ' 段、班表 ' + ps.length + ' 段');
  return { text: r.text, flags };
}
/** 一頁核定卡片的紅字：這張卡任何一顆按鈕會核定超過單日上限（照實核定、只提示；同一般核定頁 approve.js 的 du-total-over） */
//  cap10（2026-11-23）：開關 CAP10_NEWDEF_ON 開著時 classify 才帶 cap10:true＝新字；沒帶＝舊字（逐字同改之前）
/** 單日滿 10 小時新定義（2026-11-23，calc.js dayLoadOver；開關 CAP10_NEWDEF_ON 開著＝mgr_day 列上 cap10_new:1 才用）：
 *  這張卡任何一顆按鈕「要送的時數（上班＋出差）＋那顆按鈕會登記的請假」滿 10 → over、cap10 都標 true；不滿 → 兩個都拿掉。
 *  leaveCheck＝有填時段、已核准的假單（送檢查時一律帶這份假別，同 precheckItem）；沒有就看各按鈕 payload.leaves。
 *  classify 結尾用；quick.js 在「核定通過」換成打卡系統算的時數後再用一次（不然紅字還是照換之前的時數）。開關關著＝不動 p */
export function cap10Mark(emp, p, leaveCheck) {
  if (!C.cap10On(emp) || !p || !(p.status === 'ok' || p.status === 'abnormal')) return p;
  const its = [p].concat(p.actions || []).filter((x) => x && x.hours != null);
  if (its.some((x) => C.dayLoadOver(emp, x.hours, leaveCheck || (x.payload && x.payload.leaves) || []))) Object.assign(p, { over: true, cap10: true });
  else { delete p.over; delete p.cap10; }
  return p;
}
export const overText = (p) => (p && p.over ? (p.cap10 === true ? C.DAY_OVER_TEXT_NEW : C.DAY_OVER_TEXT_OLD) : '');

// ---- 假別額度／期限（同 approve.js 送出前的硬擋；回字串＝擋下或要確認的原因，'' ＝可以）----
export function leaveProblem(LO, empId, leaves, date) {
  if (!LO) return '';
  // 生理假一天最多 8 小時（2026-11-18 規則；打卡端核定也擋，這裡先擋免得送出才被退回）
  const mensOver = C.menstrualDayOverText(leaves);
  if (mensOver) return mensOver;
  for (const L of leaves || []) {
    const d0 = C.leaveDefOf(LO, L.type), q0 = d0 ? C.quotaOf(LO, String(empId), d0.code) : null;
    if (d0) {
      const wc = C.windowCheck(d0, LO.events, String(empId), date);
      if (!wc.ok) return wc.msg;
      if (wc.note) return wc.note;
    }
    if (q0 && q0.comp && !q0.allowed) return '計時同仁沒有補休';
    if (C.quotaHardBlocked(d0, q0)) return L.type + ' 額度已用完';      // 事假用完不擋，改走 personalOverText（到完整頁）
  }
  return '';
}

/** 事假超額：手機一頁不一鍵，回提示字串（到完整頁由送出前確認框處理）；沒有回 '' */
export function personalOverProblem(LO, empId, leaves) {
  if (!LO) return '';
  for (const L of leaves || []) {
    const d0 = C.leaveDefOf(LO, L.type), q0 = d0 ? C.quotaOf(LO, String(empId), d0.code) : null;
    if (C.personalOver(d0, q0)) return C.personalOverText(L.type, q0);
  }
  return '';
}

// ---- 申請說明 ----
const stripDate = (s) => String(s || '').replace(/^\d+\/\d+\s*/, '');
export const reqLine = (r) => {
  const head = (C.REQ_KIND_LABEL[r.kind] || '') + '單', sm = stripDate(r.summary);
  return r.hours_only || !sm ? head : head + '：' + sm + (r.reason ? '（' + r.reason + '）' : '');      // hours_only＝只在工時名單的人只看得到有一張單，沒有內容（伺服器 duty.js 最小列）
};
/**
 * 這天待審的單分兩種（2026-11-19 抽出來共用：classifyRaw 判斷「有待審單／等上層審核」與 approve.js 細調卡擋核定用同一個條件，不各寫一套）。
 *   mine＝還沒審、這位主管審得了（pending && decidable）；upper＝還沒審、這位主管審不了（pending && !decidable：本人的單、要上層審的、只給最小列的）
 */
export function pendSplit(reqs) {
  const list = Array.isArray(reqs) ? reqs : [];
  return { mine: list.filter((r) => r && r.pending && r.decidable), upper: list.filter((r) => r && r.pending && !r.decidable) };
}
const missUsed = (periods, r) => {
  const has = (f) => periods.some(f);
  if (r.miss_type === 'out') return has((p) => p.end === r.end);
  if (r.miss_type === 'in') return has((p) => p.start === r.start);
  if (r.miss_type === 'both') return has((p) => p.start === r.start && p.end === r.end);
  if (r.miss_type === 'break') return has((p) => p.end === r.end) && has((p) => p.start === r.start);
  return false;
};
const fmtH = (h) => String(C.round2(h));

/**
 * 分類一個人。純函式，輸入：
 *   emp（mgr_day 一列）、date、today、brk（休息帶）、LO（假別額度，可為 null）、canHours（在不在核定工時名單）、
 *   reqs（這人這天的申請：[{...申請, pending:boolean, decidable:boolean}]，已核准的 pending=false）、skipped（畫面上先跳過了）、
 *   mismatch（核准單時伺服器說對不上的原因，有就只剩退回）。
 * 輸出：{ key, name, status, tag, planText, punchText, note, chk, hours, actions[], ... }
 *   status：done 已核定／absent 未出勤（不列）／readonly 不在核定名單（不列）／ok 沒問題／abnormal 異常／blocked 現在不能核定
 *   actions：{ id, label, primary, ... } id＝plan 照班表／punch 照打卡／req 核定（可含先核准單）／reject 退回單／skip 先跳過／proxy 代開忘打卡單／full 到完整頁核對
 */
/** 打卡段數和班表相符：段數一樣；一段班＋休息帶可分兩段打卡；二段班的空檔就是休息帶可一段打卡穿過；沒有班表（排休）只允許一段 */
export function segCountOk(plan, segs, br) {
  const n = plan && plan.work === true && Array.isArray(plan.segs) ? plan.segs.length : 1;
  const hm = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const near = (a, b) => hm(a) !== null && hm(b) !== null && Math.abs(hm(a) - hm(b)) < THRESHOLD_MIN;
  // 一段班分兩段打卡，只有中間空檔真的貼近休息帶才算相符；其他空檔（例 11:00–11:30）是中途離店
  const splitAtBreak = n === 1 && !!plan && C.hasBreak(br) && segs.length === 2 && near(segs[0].out, br.start) && near(segs[1].in, br.end);
  return segs.length === n || splitAtBreak || (n === 2 && segs.length === 1 && C.gapIsBreak(br, plan.segs[0].end, plan.segs[1].start));
}
/**
 * 已核定的人：已核准加班單時數比「核定該有的加班」多超過 15 分鐘 → 回 { rest, hours, need, have }，否則 null（2026-11-23 主管定案：加班單只是憑證，比時數、不比時段）。
 * 該有的加班同薪資缺單檢查 payOtFormCheck_（Payroll.gs）與打卡端 reqStrictOtNeed_：班表休息日 H／例假 R＝核定時數全部；其他（上班日、國定假日、查不到班表）＝核定時數（含出差）超過 8 小時的部分。
 * 容差 0.25 小時（同 PAY_OT_FORM_TOL_H）：多 0.25 以內不列。
 * 同一天在同一單位別家店也有上班（別家有打卡、或有已核定／已核准出差單）：正職上班日改用 crossOt（打卡端 reqFt8Split_ 的移植，同 server/ot-check.js judge）
 * 算「這家該有的加班」＝兩家合計超過 8 小時的部分歸哪家；別家時數來源＝伺服器附的 emp.ft8_peer（含「有核定沒打卡」的出差），歸屬用 emp.cross_role。
 * 看不到別家（沒有 ft8_peer、同名分不出、別家有打卡還沒核定、支援身分不明、不是正職上班日）→ 不列（寧可漏報不誤報）。完全沒有跨店跡象的人照單店比較、與改之前一樣。休息日／例假不動。
 * 日別來源＝營運系統班表（server/schedule.js dutyPlans，經 mgr_day 每人的 plan.day_type 帶到這一頁）。班表查不到（plan 空、或沒有 day_type）＝不知道該有多少加班：
 * 目前不列回（OT_FLAG_CFG.unknownDay＝'skip'）；改成 'workday' 就當上班日（同打卡端 reqStrictOtNeed_ 把查不到當一般日）照列。主管還沒定這條，只改這一個值就能切換。
 */
export const OT_FLAG_TOL_H = 0.25;
export const OT_FLAG_CFG = { unknownDay: 'skip' };
/** 時數欄位 → 0～24 的有限數字，否則 NaN。只收 number，或純十進位數字字串（"1.5"；不收 "0x10"、空白、"Infinity"、科學記號以外的怪寫法）；物件、null 都是 NaN，不呼叫物件的 toString。一天不可能超過 24 小時，超過的視為怪值 */
const OT_DAY_MAX_H = 24;
const finiteH = (v) => {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN);
  return Number.isFinite(n) && n >= 0 && n <= OT_DAY_MAX_H ? n : NaN;
};
/** 核定時段最早的開始（分鐘）：跨店同時數的歸屬比較用（crossOt 的 ownFs）；讀不出來＝null */
const firstStartMin = (periods) => {
  const list = Array.isArray(periods) ? periods : (typeof periods === 'string' ? periods.split(/[,、]/).map((t) => { const m = /(\d{1,2}:\d{2})\s*[-–]/.exec(t); return m ? { start: m[1] } : null; }) : []);
  let fs = null;
  list.forEach((p) => { const m = p && /^(\d{1,2}):(\d{2})/.exec(String(p.start || '')); if (m) { const v = +m[1] * 60 + +m[2]; if (fs === null || v < fs) fs = v; } });
  return fs;
};
const minHm = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
/**
 * 同一天同單位別家也上班時，這家（正職上班日）該有的加班＝crossOt 的 here（不另寫加總）。回：
 *   undefined＝沒有跨店跡象（別家沒打卡、也沒有已核定／已核准出差）→ 呼叫端照單店比較；
 *   null＝有跨店跡象但這裡算不準 → 不列（看不到別家：沒有 ft8_peer／同名分不出；別家有打卡還沒核定；支援身分不明；不是正職上班日）；
 *   {need, text}＝兩家合計後這家該有的加班時數、crossOt 的說明句。
 * 別家時數：ft8_peer.by（伺服器 attachElsewhere 附，副本新鮮的別家：已核定＝核定時數；沒核定沒打卡＝已核准出差單）；歸屬 emp.cross_role（支援帳號／原單位）。
 * 只有已核准假單的別家不算上班（同 server/ot-check.js）。
 */
function crossNeed(emp, hours) {
  const ew = C.elsewhereHours(emp, 'punch');      // 只看別家有沒有打卡（跡象、新不新鮮）；時數下面讀 ft8_peer 的核定時數（2026-12-16 甲案前就是核定時數，不動）
  const pr = emp.ft8_peer, by = pr && typeof pr === 'object' && pr.ok === true && Array.isArray(pr.by) ? pr.by : null;
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const worked = (by || []).filter((b) => b && (b.approved != null || b.punched || num(b.tp) > 0));
  if (!ew.length && !worked.length) return undefined;
  if (!(emp.ft === true || emp.ft8_on === true) || !emp.plan || emp.plan.day_type !== 'W') return ew.length ? null : undefined;      // 計時、非 W：照舊（別家有打卡＝不列；只有核定／出差＝單店比較）。ft8_on＝伺服器 schedFtHome：支援帳號這家 ft 常是 null、看原單位是正職上班日
  if (!by) return null;
  if (ew.some((x) => !by.some((b) => b && b.code === x.code))) return null;      // 有打卡的那家 ft8_peer 沒給（副本不新鮮）＝看不到它的核定
  const others = [];
  for (const b of worked) {
    let h;
    if (b.approved != null) h = Number(b.approved);
    else if (b.punched) return null;      // 別家有打卡還沒核定：時數只是估的，不拿來下結論
    else h = num(b.tp);
    if (!(h > 0)) continue;
    const e = ew.find((x) => x.code === b.code);
    others.push({ label: String(b.label || '別店'), code: String(b.code || ''), unit: true, approved: C.round2(h), segs: e && e.fs != null ? [{ in: minHm(e.fs), out: null }] : [] });
  }
  if (!others.length) return ew.length ? null : undefined;
  const role = emp.cross_role;
  if (!role || (role.support !== true && role.support !== false)) return null;      // 支援身分不明＝加班歸哪家算不準（同 ot-check.js）
  const x = C.crossOt({ ft: true, plan: { day_type: 'W' }, cross_role: role, elsewhere: others }, hours, firstStartMin(emp.approved && emp.approved.periods));
  return x ? { need: C.round2(x.here), text: x.text } : null;
}
export function otExcess(emp, reqs) {
  try {      // 資料有任何怪異（getter 拋錯、怪物件…）→ 判斷不出來、不列回，不讓整頁壞掉
    if (!emp || !emp.approved) return null;
    // 已核准加班單時數合計：只加 0～24 的有限正數；已作廢／退回／駁回（有狀態欄、不是 approved）、待審的、負數或怪值的那一張不計
    const sum = (Array.isArray(reqs) ? reqs : []).filter((r) => r && r.kind === 'ot' && !r.pending && (r.status === undefined || r.status === 'approved'))
      .reduce((a, r) => { const n = finiteH(r.hours); return a + (n > 0 ? n : 0); }, 0);
    if (!Number.isFinite(sum)) return null;
    const have = C.round2(sum);
    if (!(have > 0)) return null;
    const hours0 = finiteH(emp.approved.approved_hours);
    if (!Number.isFinite(hours0)) return null;      // 核定時數缺欄、讀不出來、超過 24：判斷不出該有多少加班，不列（也不寫「核定 0 小時」）
    const hours = C.round2(hours0);
    const dt = emp.plan && emp.plan.day_type, rest = dt === 'H' || dt === 'R';
    if (!dt && OT_FLAG_CFG.unknownDay !== 'workday') return null;      // 班表查不到：判斷不出該有多少加班，不列（見上面）
    let need = rest ? hours : Math.max(0, C.round2(hours - OK_MAX_H)), cross = null;
    if (rest) { if (C.elsewhereHours(emp, 'punch').length) return null; }      // 休息日／例假：照舊（別家也上班＝這裡看不全，不列）
    else {
      const x = crossNeed(emp, hours);      // undefined＝沒有跨店跡象（照單店比）；null＝有跡象但算不準、不列；物件＝兩家合計算出這家該有的加班
      if (x === null) return null;
      if (x) { need = x.need; cross = x.text; }
    }
    if (!(have > need + OT_FLAG_TOL_H + 0.005)) return null;
    return cross ? { rest, hours, need, have, cross } : { rest, hours, need, have };
  } catch (e) { return null; }
}
const PEND_AFTER_NOTE = '核定後又送來新的申請：先審單，核准後再重新送出核定';      // 已核定又送來新的申請（2026-11-16）；認定後才有單的卡片也沿用（2026-11-28）
function classifyRaw(inp) {
  const { emp, date, today, brk, LO, canHours, skipped } = inp;
  const reqs = inp.reqs || [];
  const key = keyOf(emp);
  const base = { key, name: emp.name, empId: emp.emp_id, store: emp.store || '', date, status: '', tag: '', planText: '', punchText: '', note: '', chk: '', hours: null, payload: null, actions: [], skipped: !!skipped, reqId: null,
    hasPend: pendSplit(reqs).mine.length > 0 };      // 有這位主管審得了的待審單（2026-11-18 第 7 題）：不送檢查、不進一鍵核定（classify 結尾標 pendNote，標籤照原本）
  const pv = C.planPrefill(emp, emp.plan, brk);
  base.planText = pv.mode === 'plan' ? pv.text.replace(/^班表 /, '') : (pv.text || '沒有班表');      // 已核定的人也要寫班表（2026-11-16：原本在已核定分支之後才算，已核定卡片時間軸有班表、文字卻寫「沒有班表」）
  // 休息日／例假出勤要在班表文字標出來（2026-11-15 Eason）；放在已核定分支之前，已核定的人也要標（2026-11-17 Eason：孫小明 11/1 已核定卡片看不出是休息日加班）
  if (pv.mode === 'plan' && emp.plan && (emp.plan.day_type === 'H' || emp.plan.day_type === 'R')) base.planText += '（' + (emp.plan.day_type === 'R' ? '例假出勤' : '休息日加班') + '：整天算加班，要有加班單）';
  if (emp.approved) {
    base.doneBefore = true;      // 已核定（2026-11-23）：就算被列回異常區，也不送出前檢查（checkTargets／precheckItem 看這個旗標）
    // 已認定曠職（伺服器附 kz.m：開關開、個人登入；句 14、15）：標籤「曠職」、核定 0 小時，重新核定照「手動修改（重新核定）」（第 12 題 A）
    //   ①（2026-11-28）認定後這天才出現打卡（伺服器 kz.p：這家 kzPunched 或其他帳號 kzOthers.xpunch，跟按下認定時擋「有打卡」同一個判斷）：
    //   列進待處理、給「手動修改」；不自動撤銷曠職、不改薪資（曠職照認定，直到主管重新核定）。字＝主管定案版本一（字檔 KT.TEXT.punchAfter）
    if (emp.kz && emp.kz.m === 1 && emp.kz.p === 1) {
      const pm = KT.markedText(emp.kz);
      return Object.assign(base, { status: 'abnormal', hours: 0, tag: KT.TEXT.tagMarked, noCheck: true, kzPunchAfter: true,
        note: pm + KT.punchAfterText((Array.isArray(emp.segments) ? emp.segments : []).map(C.segmentText).join('、')),
        actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
    }
    // 認定後才有單（2026-11-28；伺服器 kz.q：這家或其他帳號有待審／已核准的請假、出差、忘打卡單，判斷＝按下認定時擋「有單」的同一支 kzReqOf／kzOthers.xreq）：
    //   跟 kz.p 一樣列進待處理、給「手動修改」＋「先跳過」；不自動撤銷曠職、不送任何核定。字（2026-11-29 主管定案 v1，KT.TEXT.reqAfter）照 kz.p 的放法：句 14＋定案句；
    //   這家有待審單時再加既有的「有待審單」標籤與說明（同已核定又有待審單，2026-11-16；規則乙＝要先審單才能重新核定）。
    if (emp.kz && emp.kz.m === 1 && emp.kz.q === 1) {
      const pend = canHours && reqs.some((r) => r.pending);
      return Object.assign(base, { status: 'abnormal', hours: 0, tag: pend ? '有待審單' : KT.TEXT.tagMarked, noCheck: true, kzReqAfter: true, note: KT.markedText(emp.kz) + KT.reqAfterText() + (pend ? PEND_AFTER_NOTE : ''),
        actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] }, pend ? { pendReq: true } : {});
    }
    if (emp.kz && emp.kz.m === 1) return Object.assign(base, { status: 'done', hours: 0, tag: KT.TEXT.tagMarked, note: KT.markedText(emp.kz), kzMarked: true });
    const ex = canHours ? otExcess(emp, reqs) : null;
    if (ex) {
      const fix = '照打卡或出差單真的多上班，請按「手動修改」重新核定；沒有多上班，請把加班單作廢。加班單只是憑證，不會自己加進時數。';
      const note = ex.rest ? '休息日：核定 ' + ex.hours + ' 小時全部算加班，但已核准的加班單有 ' + ex.have + ' 小時，比核定多。' + fix
        : ex.cross ? '上班日：核定 ' + ex.hours + ' 小時。' + ex.cross + '。這家該有 ' + ex.need + ' 小時加班，但已核准的加班單有 ' + ex.have + ' 小時。' + fix
        : '上班日：核定 ' + ex.hours + ' 小時，照規定超過 ' + OK_MAX_H + ' 小時才算加班（' + ex.need + ' 小時），但已核准的加班單有 ' + ex.have + ' 小時。' + fix;
      // noCheck：不送送出前檢查（precheckItem 回 null）——檢查會過時會被移到「核定通過」一鍵核定，主管就不是二選一（手動修改／作廢加班單）了。#372 合併後由 doneBefore 涵蓋
      return Object.assign(base, { status: 'abnormal', tag: '已核定，加班單比核定多', note, noCheck: true, actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
    }
    // 2026-11-16 Eason：標「有待審單」；pendReq＝送出前檢查不能把他改成「核定通過」（趙小明 11/1：先核定 8 小時、隔天才送加班單，卡片卻寫核定通過）
    if (canHours && reqs.some((r) => r.pending)) return Object.assign(base, { status: 'abnormal', tag: '有待審單', pendReq: true, note: PEND_AFTER_NOTE, actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
    return Object.assign(base, { status: 'done', hours: (() => { try { return Number(emp.approved.approved_hours); } catch (e) { return NaN; } })() });      // 核定時數是怪物件時不拋例外（照原本 Number 的結果，讀不出來＝NaN）
  }

  const segs = segsOf(emp);
  const hasPunch = !!(emp.segments && emp.segments.length) || emp.attempts > 0;
  const absent = !hasPunch && pv.mode !== 'plan';
  base.punchText = segs.length ? segs.map(C.segmentText).join('、') : (emp.attempts > 0 ? '打卡沒成功' : '沒有打卡');
  if (absent && !reqs.length) return Object.assign(base, { status: 'absent' });
  if (!canHours) return Object.assign(base, { status: 'readonly' });

  const full = (tag, note) => Object.assign(base, { status: 'abnormal', tag, note: note || '', actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });      // 手機上做不完的人可以先跳過，不擋更早的日子（2026-11-09 Eason）
  const skip = (label) => ({ id: 'skip', label: label || '先跳過', primary: false });
  const fullAct = { id: 'full', label: '手動修改', primary: false };
  const payloadOf = (periods, leaves) => ({ periods, leaves: leaves || [], late_min: '' });
  // 國定假日出勤（2026-12-26 主管：正職國定假日當天沒滿 8 小時一樣可以核定）：主按鈕一律照打卡（punchPeriods，往內取整 15 分），不給「照班表」。
  //   holPunch＝送出前檢查照這顆按鈕的時段送（不換成 corePeriods 照班表開始算的時段），通過也不升進一鍵核定（quick.js）
  const hol = C.holWork(emp);
  // 照打卡的時段一樣套「跨午夜晚班 23:59 起」（2026-12-29）；只在手動修改的預填也會改的日子才改，兩邊一致
  const punchNight = (pp) => {
    if (!pp || !nightCard(segs)) return pp;
    const o = { emp, segs, reqs: inp.reqs, date, brk }, core = corePeriods({ segs, plan: emp.plan, reqs: inp.reqs || [], brk, date });
    return nightCore(core, o) === core ? pp : midnightStart(pp, o);
  };
  const holCard = (tag, note, word) => {
    const pp = punchNight(punchPeriods(segs, brk));
    if (!pp) return full('打卡時間要核對', '');
    const h = hoursOf(pp);
    if (h > OK_MAX_H) return full('打卡超過 ' + OK_MAX_H + ' 小時', C.holTag(emp) + '：打卡 ' + fmtH(h) + ' 小時，超過 ' + OK_MAX_H + ' 小時的部分要有加班單');
    return Object.assign(base, { status: 'abnormal', tag, note, hours: h, payload: payloadOf(pp), holPunch: true,
      actions: [{ id: 'punch', label: (word || '照打卡 ') + fmtH(h) + ' 小時', primary: true, hours: h, payload: payloadOf(pp), askReason: false }, fullAct] });
  };
  // 國定假日出勤、有遲到早退，但卡在要主管自己判斷的情形：不送檢查（檢查通過會照班表開始的時段升進核定通過、記遲到）
  const holManual = (res) => { if (hol) { const x = lateEarlyOf(emp, brk); if (x.late || x.early) res.noCheck = true; } return res; };

  if ((emp.dup_groups || []).length) return full('重複打卡', '有重複打卡，要選以哪張為準');
  if (C.leavesOf(emp).length) return full('已有假別記錄', '這天已經記過假別');
  if (pendSplit(reqs).upper.length) {
    const r = pendSplit(reqs).upper[0];
    return Object.assign(base, { status: 'blocked', tag: '等上層審核', note: (r.hours_only ? '這天有一張' + reqLine(r) + '在審核中，內容你沒有權限看，' : reqLine(r) + ' ') + '要由上層主管審核，審完才能核定', actions: [skip('先跳過，等上層審核')] });
  }
  // 已核准、有填時段的假單／出差單（2026-11-18 Eason，docs/approve-once/）：預檢帶假別，打卡系統說會過才進一鍵核定（quick.js checkOk）；前端先擋的留在逐筆確認、不送檢查
  const halfTrip = C.halfTripElsewhere(emp, reqs);
  const timed = (res, on) => {
    const lc = on ? timedLeaveCheck({ emp, date, LO, brk, reqs }) : null;
    if (lc && lc.stop) return Object.assign(full(lc.stop[0], lc.stop[1]), { noCheck: true });
    if (halfTrip) return reqs.length > 1 ? res : Object.assign(res, { note: HALF_TRIP_NOTE });      // 半天出差、別店也有打卡（2026-12-28）：不帶假別；旗標、原因、不送檢查在 classify 統一標
    if (!lc) return res;
    if (lc.clash) return Object.assign(full(lc.clash[0], lc.clash[1]), { clashNote: lc.clash[1] });      // 重疊：不帶假別（照原本只送時段），換成講清楚的標籤
    return Object.assign(res, { leaveCheck: lc.leaves });
  };
  if (reqs.length > 1) return timed(full('有多張申請', '這天有 ' + reqs.length + ' 張申請'), date !== today && pv.mode === 'plan' && !splitBreak(emp.plan, brk));      // 多張：今天一律不放（班表還沒結束的判斷在後面）

  const br = brk;
  const openOrMissing = segs.some(isOpenSeg);
  const complete = segs.length > 0 && !openOrMissing;
  const missTag = () => (!segs.length ? '沒有打卡' : segs.some((s) => !s.out) && segs.some((s) => !s.in) ? '忘打卡' : segs.some((s) => !s.out) ? '少下班卡' : '少上班卡');
  const planPeriods = periodsOfPrefill(pv);
  const planHours = hoursOf(planPeriods);
  if (date === today && pv.mode === 'plan' && inp.nowMin != null) {                      // 今天：最後一段班表結束前一律不核定；跨夜班今天還結束不了
    const ps = emp.plan.segs, st0 = hm(ps[0].start), en0 = hm(ps[ps.length - 1].end);
    if (st0 != null && en0 != null && (en0 <= st0 || inp.nowMin < en0)) return Object.assign(base, { status: 'blocked', tag: '今天還沒下班', note: '班表還沒結束，下班後再核定', actions: [skip('先跳過，下班後再核')] });
  }
  if (pv.mode === 'plan' && splitBreak(emp.plan, brk)) return holManual(full('分段班碰到休息時間', '其中一段班蓋過休息時間，照班表會多算休息，請按「手動修改」核對'));


  // ================= 有一張申請 =================
  if (reqs.length === 1) {
    const r = reqs[0], line = reqLine(r);
    base.note = line; base.reqId = r.id;
    if (r.pending && !r.attach_id && r.has_attach) return full('有附件但看不到', '同仁附了證明，打卡系統還沒更新，要按「手動修改」看');
    const reqAct = (hours, extra) => {
      const label = (r.pending ? '核准單，核定 ' : '核定 ') + fmtH(hours) + ' 小時';
      return Object.assign({ id: 'req', label, primary: true, hours, decide: r.pending ? { id: r.id, store: r.store || emp.store || '' } : null }, extra);
    };
    const rejectAct = r.pending ? [{ id: 'reject', label: '退回單', primary: false, reqId: r.id, reqStore: r.store || emp.store || '' }] : [];
    const mismatch = (why) => (r.pending
      ? Object.assign(base, { status: 'abnormal', tag: '申請和打卡對不上', chk: why, actions: [{ id: 'reject', label: '退回，請同仁改時間', primary: true, reqId: r.id, reqStore: r.store || emp.store || '' }, fullAct] })
      : full('申請和打卡對不上', why));
    if (inp.mismatch && r.pending) return mismatch(inp.mismatch);
    let periods = null, leaves = [], tag = '';

    if (r.kind === 'leave' || r.kind === 'trip') {
      // 班表休假日＋沒打卡＋一張整天假單（有時數）：照假單核定，可一鍵（2026-11-14 Eason：呂小明排休那天請喪假 8 小時；班表沒有喪假可排，只能排休）
      const offLeave = pv.mode === 'off' && !emp.plan.away && r.kind === 'leave' && !r.start && Number(r.hours) > 0;
      if (pv.mode !== 'plan' && !offLeave) {
        // 標籤照實際情況分開寫（2026-12-30，原本一律「排休或沒班表」）。只改字：分類、按鈕不變
        const dt = emp.plan && emp.plan.day_type, noPlan = pv.mode !== 'off';
        const why = pv.mode === 'default' ? '只有預設班表' : noPlan ? '沒班表' : emp.plan.away ? '排在門市上班' : dt === 'R' ? '例假' : dt === 'L' ? '班表請假' : '排休';
        return full(why + '又有' + (r.kind === 'trip' ? '出差單' : '假單'), noPlan ? '這天沒有排班表，要自己核對' : '這天不是上班日，要自己核對');
      }
      if (r.kind === 'trip' && !(Number(r.hours) > 0)) return full('出差單沒有時數', '整天出差要填時數，請按「手動修改」處理');
      if (r.kind === 'leave' && !r.start && !(Number(r.hours) > 0)) return full('假單沒有時數', '假單時數空白或 0，請按「手動修改」核對');      // 比照出差（2026-11-17）：原本時數空白或 0 也能一鍵「核定通過」0 小時
      if (r.start) return timed(full('部分時段' + (r.kind === 'trip' ? '出差' : '請假'), '有填時段，要自己核對時數'), true);
      if (segs.length || emp.attempts > 0) return full('有打卡又有' + (r.kind === 'trip' ? '出差單' : '假單'), '整天的單，當天卻有打卡');
      leaves = C.reqLeaveLines([r]).map((x) => ({ type: x.type, hours: (x.hours === 0 || x.hours) ? String(x.hours) : '' }));      // 舊卡片從輸入框送字串
      if (!leaves.length) return full('假單內容不明', '');
      const lp = leaveProblem(LO, emp.emp_id, leaves, date);
      if (lp) return full('假別要確認', lp);
      const po = personalOverProblem(LO, emp.emp_id, leaves);
      if (po) return full('事假超過 14 天', po);
      const lvH = leaves.reduce((a, x) => a + (Number(x.hours) || 0), 0);
      if (r.kind === 'leave' && lvH > 0 && lvH < planHours - 0.01) return full('只請部分時數又沒打卡', '請假 ' + fmtH(lvH) + ' 小時，班表 ' + fmtH(planHours) + ' 小時，當天沒有打卡，其他時間要自己核對');      // 2026-11-09 Eason：半天假另一半沒來不可一鍵
      periods = [];
      const total = C.tripHoursOfList(leaves);
      const status = r.pending ? 'abnormal' : 'ok';
      Object.assign(base, { status, tag: r.kind === 'trip' ? '出差單' : '假單', hours: total, payload: payloadOf(periods, leaves) });
      base.actions = [reqAct(total), ...rejectAct];
      base.chk = '那天沒有打卡，和' + (r.kind === 'trip' ? '出差' : '請假') + '相符';
      return base;
    }

    if (r.kind === 'ot') {
      if (!complete) return r.pending ? mismatch('加班單，但當天沒有完整的上下班打卡') : full('加班單，但打卡不齊', '');
      if (!segCountOk(pv.mode === 'plan' ? emp.plan : null, segs, br)) return full('打卡有缺口', '有加班單，但打卡不是連續一段（或和班表段數不同），要自己核對');
      const lastOut = hm(segs[segs.length - 1].out), firstIn = hm(segs[0].in), rs = hm(r.start), re = hm(r.end);
      if (rs == null || re == null) return full('加班單沒有時段', '');
      const offDay = pv.mode === 'off';
      const holOff = offDay && hol;      // 排「國」有來又有加班單（超過 8 小時）：核定＝實際打卡，不是只算加班單那段（那是休息日／例假的算法）
      if (!offDay && pv.mode !== 'plan') return full('沒有班表', '有加班單，但沒有班表可以對');
      if (uncoveredMin(rs, re, segs, br) >= THRESHOLD_MIN) {
        return mismatch('打卡 ' + segs[0].in + '–' + segs[segs.length - 1].out + '，沒有涵蓋加班單 ' + r.start + '–' + r.end);
      }
      if (!offDay) {
        const cp = comparePlan(comparePlanOf(emp.plan), emp.segments, { past: true, brk: br, date: emp.plan && emp.plan.date });
        if (cp && cp.flags.length) return full('遲到或早退又有加班單', cp.flags.join('、'));
      }
      const ot = C.otPeriods([r]);
      if (!ot.length) return full('加班單沒有時段', '');
      periods = holOff ? punchNight(punchPeriods(segs, br)) : offDay ? ot : planPeriods.concat(ot);
      if (!periods) return full('打卡時間要核對', '');
      if (realOverlap(periods)) return full('班表和加班單時段重疊', '');
      const total = hoursOf(periods);
      const rawP = rawPunchMinutes(segs, br);
      if (rawP == null || Math.abs(rawP - total * 60) >= DIFF_MIN) return full('打卡和核定時段差太多', '打卡 ' + segs[0].in + '–' + segs[segs.length - 1].out + '（扣休息 ' + fmtH((rawP || 0) / 60) + ' 小時）和要核定的 ' + fmtH(total) + ' 小時差 30 分鐘以上，不算涵蓋');
      if (!offDay && edgeShift(emp.plan, br)) return full('班表碰到休息時間', '半天班剛好碰到休息時間，要自己判斷扣不扣休息');
      tag = holOff ? C.holTag(emp) : offDay ? '排休有打卡' : '超過班表，有加班單';
      if (holOff) base.holPunch = true;
      Object.assign(base, { status: 'abnormal', tag, hours: total, payload: payloadOf(periods), chk: '打卡 ' + segs[0].in + '–' + segs[segs.length - 1].out + '，涵蓋加班單' });
      base.actions = [reqAct(total), ...rejectAct];
      return base;
    }

    if (r.kind === 'miss') {
      if (!segs.length && pv.mode !== 'plan' && r.miss_type !== 'both') return mismatch('沒有打卡可以接');
      const mp = C.missPeriods(emp.segments, r, emp.plan && emp.plan.work ? emp.plan.segs : null);
      const nOpen = segs.filter(isOpenSeg).length;
      if ((r.miss_type === 'in' || r.miss_type === 'out') ? nOpen > 1 : nOpen > 0) return full('還有別段沒打卡', '一張忘打卡單只補一段，其他段還是忘打卡');
      if (!mp.length || !missUsed(mp, r)) return mismatch('打卡 ' + (segs.length ? segs.map(C.segmentText).join('、') : '沒有') + '，和忘打卡單對不上');
      const hasNoIn = segs.some((x) => !x.in && x.out), hasNoOut = segs.some((x) => x.in && !x.out);
      if (pv.mode === 'off') return full('排休日有忘打卡單', C.planIsLeaveDay(emp.plan) ? '這天班表是請假類日子：已核准的忘打卡單（上班＋下班）可單獨當出勤證明，時段與時數請按「手動修改」核對' : '排休日要有加班單；忘打卡單只是出勤證明，不能單獨增加工時');
      if (r.miss_type === 'in' && !(hasNoIn && nOpen === 1)) return full('忘打卡單和沒打的卡對不上', '單子補上班，但打卡不是缺上班卡');
      if (r.miss_type === 'out' && !(hasNoOut && nOpen === 1)) return full('忘打卡單和沒打的卡對不上', '單子補下班，但打卡不是缺下班卡');
      if (r.miss_type === 'both' && !(pv.mode === 'plan' && segs.length === 0)) return full('忘打卡單和沒打的卡對不上', '補上班＋下班只能用在有班表、整天沒打卡的人');
      if (r.miss_type === 'break' && (pv.mode !== 'plan' || nOpen !== 0)) return full('忘打卡單和沒打的卡對不上', '補中間休息只能用在有班表、打卡齊全的人');
      if (realOverlap(mp)) return full('補完後時段重疊', '補完忘打卡後時段重疊，要自己核對');
      const total = hoursOf(mp);
      if (total > OK_MAX_H || (pv.mode === 'plan' && total > planHours + 0.25)) return full('補完後超過班表', '補完忘打卡後共 ' + fmtH(total) + ' 小時，比班表 ' + fmtH(planHours) + ' 小時多，沒有加班單');
      Object.assign(base, { status: 'abnormal', tag: missTag(), hours: total, payload: payloadOf(mp), chk: '補上之後 ' + mp.map((p) => p.start + '–' + p.end).join('、') });
      base.actions = [reqAct(total), ...rejectAct];
      return base;
    }
    return full('不認得的申請', '');
  }

  // ================= 沒有申請 =================
  // 疑似曠職（伺服器附 kz.s：開關開、個人登入、已發布班表上班日、這家這天沒有任何打卡核定登記、那一班整天最後一段已經下班；這裡已確定這家沒有任何申請單）
  //   v1.4（2026-11-28 主管定案「那一班的下班時間過後，主管就可以認定曠職」，取代第 4 題 A 的自補期限）：放在「今天還沒下班」「跨夜班還沒下班」之前——
  //   伺服器只在下班時間過後才附 kz，所以今天下班後、跨夜班隔天下班後就能按。下班前伺服器不附 kz，卡片跟沒有曠職功能時一模一樣（走下面原本的分支）。
  //   還在同仁自補期限內（k.self）：標籤「疑似曠職」、字＝KT.TEXT.selfNote（2026-11-28 主管定案）、幫同仁開單只在同仁沒綁 LINE 時給（期限內主管代開會被打卡端擋）；
  //   過了期限：照舊句 4、幫同仁開單＋認定曠職。
  if (!segs.length && emp.kz && emp.kz.s === 1 && emp.kz.can === true && inp.person && canHours) {
    const k = emp.kz, ps = pv.mode === 'plan' ? emp.plan.segs : null;
    const kzAct = { id: 'kz', label: KT.TEXT.btn, primary: true, disabled: false, hours: Number(k.h) || 0, span: String(k.span || '') };
    const proxyAct = { id: 'proxy', label: '主管幫同仁開忘打卡單', primary: false, missType: 'both', defStart: ps ? ps[0].start : '', defEnd: ps ? ps[ps.length - 1].end : '' };
    const px = proxyAllowed(emp) ? (a) => a : (a) => a.filter((x) => x.id !== 'proxy');      // 離職同仁可核到完的列（B4，2026-12-17）：拿掉代開鈕（伺服器擋），其他照舊；在職同仁＝原樣
    if (pv.mode === 'plan' && isTripPlan(emp.plan)) {      // 出差班（2026-11-30）：先引導出差單；「認定曠職」退到後面（前面一定有別的鈕），不拿掉
      const tripAct = Object.assign({}, proxyAct, { label: TRIP_TEXT.btnProxy, primary: true, kindDef: 'trip' });
      const kzLater = Object.assign({}, kzAct, { primary: false });
      if (k.self === true) return Object.assign(base, { status: 'blocked', tag: KT.TEXT.tagSuspect, note: TRIP_TEXT.kzSelf, kz: k,
        actions: px(((emp.no_line || inp.director === true) && date <= today ? [tripAct] : []).concat([skip(TRIP_TEXT.skipKz), kzLater])) });      // 總監層級（2026-12-01）也給
      return Object.assign(base, { status: 'blocked', tag: KT.TEXT.tagSuspect, note: proxyAllowed(emp) ? TRIP_TEXT.kzLate : LEFT_TRIP_TEXT.kzLate, kz: k, actions: px([tripAct, skip(TRIP_TEXT.skipKz), kzLater]) });
    }
    if (k.self === true) return Object.assign(base, { status: 'blocked', tag: KT.TEXT.tagSuspect, note: KT.selfNote(), kz: k,
      actions: px(((emp.no_line || inp.director === true) && date <= today ? [proxyAct] : []).concat([kzAct])) });      // 總監層級（2026-12-01）也給
    return Object.assign(base, { status: 'blocked', tag: KT.TEXT.tagSuspect, note: proxyAllowed(emp) ? KT.TEXT.late : LEFT_LATE_TEXT, kz: k, actions: px([proxyAct, kzAct]) });
  }
  if (date === today && !complete) return Object.assign(base, { status: 'blocked', tag: '今天還沒下班', note: '打完下班卡再核定', actions: [skip('先跳過，下班後再核')] });      // 主管自己選到今天：還沒打完卡不算缺卡
  const old = !(today <= '2026-11-28' && date >= '2026-11-01') && date < C.addDaysStr(today, -PROXY_AFTER_DAYS);
  if (!complete && pv.mode === 'plan' && date === C.addDaysStr(today, -1) && inp.nowMin != null && segs.length && segs.every((s) => s.in) && segs.some((s) => !s.out)) {
    const ps0 = emp.plan.segs, st0 = hm(ps0[0].start), en0 = hm(ps0[ps0.length - 1].end);      // 跨夜班昨天上班、現在還沒到下班時間：還在上班，不叫人補單
    if (st0 != null && en0 != null && en0 <= st0 && inp.nowMin < en0 + 60) {
      return Object.assign(base, { status: 'blocked', tag: '跨夜班還沒下班', note: '跨夜班可能還在上班，打完下班卡再核', actions: [skip('先跳過，等打完卡')] });
    }
  }
  if (!complete) {                                          // 少打卡（含整天沒打卡）、沒有單
    const tag = missTag();
    const lackIn = segs.some((s) => !s.in), lackOut = segs.some((s) => !s.out);
    const proxy = !segs.length ? 'both' : lackIn && lackOut ? '' : lackOut ? 'out' : 'in';
    const ps = pv.mode === 'plan' ? emp.plan.segs : null;
    const noLine = !!emp.no_line && date <= today;            // 沒綁 LINE（打卡端 mgr_day 帶）：7 天內也能代開（2026-11-10）
    const dirP = inp.director === true && date <= today;      // 總監層級（2026-12-01）：今天和以前的日子都能幫同仁開單，不受 4 天限制；不是總監＝false，下面跟以前一樣
    const canProxy = old || noLine || dirP;
    const trip = !segs.length && pv.mode === 'plan' && isTripPlan(emp.plan);      // 出差班、整天沒打卡、沒有任何單（2026-11-30）：引導開出差單；只換說明字與代開鈕，能不能代開（4 天、沒綁 LINE、個人帳號）的判斷一字不動
    const TT = proxyAllowed(emp) ? TRIP_TEXT : Object.assign({}, TRIP_TEXT, LEFT_TRIP_TEXT);      // 離職同仁：拿掉引導代開的分句（2026-12-19）
    Object.assign(base, { status: 'blocked', tag, note: trip ? (old ? TT.noteOld : noLine ? TT.noteNoLine : TT.noteSelf) : old ? '超過 ' + PROXY_AFTER_DAYS + ' 天：加班、忘打卡同仁自己補不了；請假、出差只有這個月的日子還能自己補。也可以由主管幫同仁開單' : noLine ? '同仁沒綁 LINE，自己補不了單，可以由主管幫同仁開單' : '請同仁到 LINE 補忘打卡單' });
    if (dirP && !old && !noLine && proxyAllowed(emp)) base.note = trip ? DIR_TEXT.trip : DIR_TEXT.miss;      // 總監層級在 4 天內（2026-12-01）
    if (approveOnly(emp)) {      // 離職同仁可核到完（2026-11-23）：同仁補不了單、主管也不能代開 → 只能手動修改照實際時間核定（第 3 題定稿）
      base.note = '這位同仁已離職，補不了單，請按「手動修改」照實際上班時間核定';
      base.actions = [fullAct, skip('先跳過')];
    } else if (canProxy && proxy && !inp.person) {
      base.note = trip ? (old ? TT.notePersonOld : TT.notePersonNoLine) : (old ? '超過 ' + PROXY_AFTER_DAYS + ' 天' : '同仁沒綁 LINE') + '；幫同仁開單要用個人帳號登入（門市帳號不能開）';
      base.actions = [fullAct, skip('先跳過')];
    } else if (canProxy && proxy) {
      const miss = { id: 'proxy', label: '主管幫同仁開忘打卡單', primary: true, missType: proxy, defStart: ps ? ps[0].start : '', defEnd: ps ? ps[ps.length - 1].end : '' };
      base.actions = [trip ? Object.assign(miss, { label: TT.btnProxy, kindDef: 'trip' }) : miss, skip('先跳過')];
    } else if (canProxy) base.actions = [fullAct, skip('先跳過')];
    else {
      if (inp.person) base.note = trip ? TT.noteNoProxy : '請同仁到 LINE 補忘打卡單；同仁沒綁 LINE，請按「手動修改」幫同仁開單';      // 這裡不知道誰沒綁，完整頁送出時打卡端會判斷（2026-11-09）
      base.actions = inp.person ? [skip('先跳過，等同仁補單'), fullAct] : [skip('先跳過，等同仁補單')];
    }
    return base;
  }
  if (pv.mode === 'off') {
    if (hol) return holCard(C.holTag(emp), (emp.hol_in === true ? '這天不是國定假日，是班表把國定假日假排在這天，但有來上班' : '班表排國定假日假但有來上班') + '：照實際打卡核定，8 小時以內不用補加班單', '照打卡核定 ');
    return Object.assign(base, { status: 'blocked', tag: '排休有打卡', note: '還沒有加班單，請同仁到 LINE 補加班單', actions: [skip('先跳過，等同仁補單'), fullAct] });
  }
  if (pv.mode !== 'plan') return full('沒有班表', '沒有排這天的班，要自己核對');

  if (edgeShift(emp.plan, br)) return holManual(full('班表碰到休息時間', '半天班剛好碰到休息時間，要自己判斷扣不扣休息'));
  const cp = comparePlan(comparePlanOf(emp.plan), emp.segments, { past: true, brk: br, date: emp.plan && emp.plan.date });
  const fl = parseFlags(cp ? cp.flags : []);
  const nPlanSegs = emp.plan.segs.length;
  if (!segCountOk(emp.plan, segs, br)) {
    const why = '班表 ' + nPlanSegs + ' 段，打卡 ' + segs.length + ' 段（可能中途離店）';
    return hol ? holCard('打卡段數和班表不同', C.HOL_WORK_TAG + '：' + why + '，照打卡只算有打卡的時段') : full('打卡段數和班表不同', why);
  }
  if (fl.other.length) return hol ? holCard('班表和打卡對不上', C.HOL_WORK_TAG + '：' + fl.other.join('、')) : full('班表和打卡對不上', fl.other.join('、'));
  const pp = punchPeriods(segs, br);
  if (!pp) return full('打卡時間要核對', '');
  const punchHours = hoursOf(pp);
  const dev = overshoot(comparePlanOf(emp.plan), segs);
  const planPayload = payloadOf(planPeriods), punchPayload = payloadOf(pp);
  const raw = rawPunchMinutes(segs, br);
  const needReason = raw != null && Math.abs(planHours * 60 - raw) >= DIFF_MIN;      // 預先判斷（以伺服器為準：它說要才會真的卡住，我們會再打開原因）
  const planAct = (primary) => ({ id: 'plan', label: '照班表 ' + fmtH(planHours) + ' 小時' + (needReason ? '（選原因）' : ''), primary, hours: planHours, payload: planPayload, askReason: needReason });
  const punchAct = (primary) => ({ id: 'punch', label: '照打卡 ' + fmtH(punchHours) + ' 小時', primary, hours: punchHours, payload: punchPayload, askReason: false });

  const lg = nPlanSegs >= 2 && segs.length === nPlanSegs ? segLag(emp.plan.segs, segs) : lag(comparePlanOf(emp.plan), segs, br, emp.plan && emp.plan.date);
  const le = lateEarlyOf(emp, br), lateV = le.late, earlyV = le.early;      // 達 15 分鐘就算（compare.js 2026-11-10 起同一個標準；另外用 lag／segLag 再算一次，兩邊取大的）
  if (lateV || earlyV) {
    if (hol) return holCard(C.HOL_WORK_TAG, '和班表比：' + le.tags.join('、') + '。國定假日當天照實際打卡核定，不記遲到早退，不滿 8 小時不用補假單');
    if (planHours > OK_MAX_H) return full('班表超過 ' + OK_MAX_H + ' 小時', '有遲到早退，要自己核對');
    if (punchHours > OK_MAX_H) return full('打卡超過 ' + OK_MAX_H + ' 小時', '打卡 ' + fmtH(punchHours) + ' 小時，沒有加班單');
    const tag = le.tags.join('、');
    // 核定一定照班表：打卡和核定時段比才標得出遲到早退分鐘，薪資與績效靠這個（改成打卡取整會變成沒遲到，2026-11-10 Eason）
    return Object.assign(base, { status: 'abnormal', tag, chk: '遲到早退的分鐘由薪資照扣', hours: planHours, payload: planPayload, actions: [planAct(true), fullAct] });
  }
  if (dev.early >= THRESHOLD_MIN || dev.late >= THRESHOLD_MIN) {
    const tag = [dev.early >= THRESHOLD_MIN ? '早到 ' + dev.early + ' 分' : '', dev.late >= THRESHOLD_MIN ? '晚走 ' + dev.late + ' 分' : ''].filter(Boolean).join('、');
    const acts = [planAct(true)];
    if (punchHours <= OK_MAX_H && !lg.late && !lg.early) acts.push(punchAct(false));      // 另一端有未滿 15 分的遲到早退時不給照打卡：取整後會標不出分鐘
    return Object.assign(base, { status: 'abnormal', tag, note: '沒有加班單', hours: planHours, payload: planPayload, actions: acts });
  }
  if (planHours > OK_MAX_H) {
    return Object.assign(base, { status: 'abnormal', tag: '班表超過 ' + OK_MAX_H + ' 小時', note: planOtText(emp, brk), hours: planHours, payload: planPayload, actions: [planAct(true), fullAct] });
  }
  if (!planPeriods.length) return full('班表時段不全', '');
  if (raw != null && Math.abs(planHours * 60 - raw) >= DIFF_MIN) {
    const why = '班表 ' + fmtH(planHours) + ' 小時，實際打卡 ' + fmtH(raw / 60) + ' 小時';
    return hol ? holCard('打卡時數和班表差太多', C.HOL_WORK_TAG + '：' + why) : full('打卡時數和班表差太多', why);
  }
  return Object.assign(base, { status: 'ok', hours: planHours, payload: planPayload });
}

// ---- 已核准、有填時段的假單／出差單（Q2，2026-11-18 Eason；規則白話版與手算對照 docs/approve-once/progress.md）----
const spanOf = (a, b) => { const x = hm(a), y = hm(b); return x == null || y == null ? null : [x, y <= x ? y + 1440 : y]; };
const clashMin = (p, q) => Math.max(...[-1440, 0, 1440].map((d) => Math.min(p[1], q[1] + d) - Math.max(p[0], q[0] + d)), 0);      // 跨午夜也比得到
/**
 * 預檢要帶的假別列。reqs＝這人這天的申請（含 pending 旗標）。回 null＝不適用（照原本只送時段）；
 * { leaves }＝帶這些假別去檢查（同手動修改卡片自動填的 C.reqLeaveLines，時數字串）；{ stop:[標籤, 說明] }＝前端先擋，不送檢查、留逐筆確認；
 * { clash:[標籤, 說明] }＝假單時段跟預填上班時段重疊：不帶假別（照原本只送時段檢查，不會因為 Q2 進一鍵核定），標籤換成講清楚的。
 * 適用：還沒核定、沒有待審單、每張都是請假或出差、每張都有起訖時段；多張時同一種要是分段請（reqPlan 不判 multi）。
 */
export function timedLeaveCheck(inp) {
  const { emp, date, LO, brk } = inp || {};
  const allReqs = (inp && inp.reqs) || [];
  if (!emp || emp.approved || !allReqs.length) return null;
  if (allReqs.some((r) => !r || r.pending)) return null;      // 有待審單：照原本
  // 加班單不是假別（2026-11-24 Eason 案例：出差 21:30–23:00 1.5h＋同時段加班單 1.5h，班表 8h）：不帶進預檢的 leaves，也不當「混到別種單」而整個放棄，
  // 不然預檢沒帶出差、打卡端用 8 小時判成「沒超過 8 小時卻有加班單」(ot_void)。超過 8 小時有沒有加班單，仍由打卡端對「時段＋出差／假單」的時數判（保護性檢查照舊）
  // 只有「時段完全落在同日已核准出差時段內」的加班單才濾掉（那段時間是出差，加班單只是超過 8 小時的憑證；請假／補休蓋住的不算）；
  // 任一張加班單有沒被蓋到的部分（班內加班、沒填時段…）照原本整個不適用、走逐筆：打卡端只要 trip_hours>0 就整天跳過 ot_slot／ot_in_sched，
  // 預檢帶了出差反而會讓這種加班單被放行（PR #401 審查 BLOCKER 1）
  const sum = C.reqHoursSummary(allReqs);
  const reqs = allReqs.filter((r) => r.kind !== 'ot');
  if (!reqs.length) return null;      // 只有加班單：照原本
  if (allReqs.some((r) => r.kind === 'ot' && !(sum.dup[r.id] && sum.dup[r.id].tripFull))) return null;      // 只認出差：請假／補休蓋住的加班單不算（那種日子照改動前，打卡端 9 小時對 1 小時加班單且 trip_hours>0 會跳過時段檢查，反而放行；PR #401 第二輪審查）
  if (reqs.some((r) => (r.kind !== 'leave' && r.kind !== 'trip') || !r.start || !r.end)) return null;
  if (reqs.length > 1 && C.reqPlan(reqs).multi) return null;
  // 兩張不同假別的單時段互相重疊（2026-11-18 驗收）：登記的時數加起來會把重疊那段算兩次 → 前端先擋、留逐筆（打卡端 reqLeaveOverlapProbs_ 也擋）
  for (let i = 0; i < reqs.length; i++) for (let j = i + 1; j < reqs.length; j++) {
    const p = spanOf(reqs[i].start, reqs[i].end), q = spanOf(reqs[j].start, reqs[j].end);
    if (p && q && clashMin(p, q) > 0) return { stop: ['假單時段重疊', '已核准的' + (reqs[i].kind === 'trip' ? '出差' : reqs[i].leave_type) + ' ' + reqs[i].start + '–' + reqs[i].end + ' 跟' + (reqs[j].kind === 'trip' ? '出差' : reqs[j].leave_type) + ' ' + reqs[j].start + '–' + reqs[j].end + ' 時段重疊，同一段不能請兩次，請作廢或改其中一張'] };
  }
  if (reqs.some((r) => !(Number(r.hours) > 0))) return { stop: ['假單沒有時數', '假單時數空白或 0，請按「手動修改」核對'] };      // 同 2026-11-17 整天假單那條
  if (reqs.some((r) => r.kind === 'leave' && !r.leave_type)) return { stop: ['假單內容不明', '假單沒有寫假別，請按「手動修改」核對'] };
  const leaves = C.reqLeaveLines(reqs).map((x) => ({ type: x.type, hours: (x.hours === 0 || x.hours) ? String(x.hours) : '' }));
  if (!leaves.length || leaves.some((x) => !(Number(x.hours) > 0))) return { stop: ['假單沒有時數', '假單時數空白或 0，請按「手動修改」核對'] };
  const lp = leaveProblem(LO, emp.emp_id, leaves, date);
  if (lp) return { stop: ['假別要確認', lp] };
  const po = personalOverProblem(LO, emp.emp_id, leaves);
  if (po) return { stop: ['事假超過 14 天', po] };
  // 假單時段跟要核定的上班時段重疊：2026-11-18 起 corePeriods 已扣掉已核准、有時段的假單（遲到從假單結束算、請假時段裡有打卡也扣），正常不會再發生；
  // 留著當防呆（算法以後改壞時不帶假別、留逐筆），打卡系統也會擋（Requests.gs leave_overlap）
  const core = nightCore(corePeriods({ segs: emp.segments, plan: emp.plan, reqs: allReqs, brk }), { emp, segs: emp.segments, reqs: allReqs, date, brk });      // 加班單照樣算進時段（同手動修改卡片、同 quick.js precheck 的 core）
  if (!core || !core.periods.length) return null;      // 上班時段全被假單蓋掉（整天有時段假單、當天卻有打卡）：照原本逐筆（2026-11-18 第 4 題維持現狀；手動修改卡片照假單預填、上班時段空）
  const ps = core.periods.map((x) => spanOf(x.start, x.end)).filter(Boolean);
  const hit = reqs.find((r) => { const q = spanOf(r.start, r.end); return q && ps.some((p) => clashMin(p, q) > 0); });
  if (hit) {
    const what = (hit.kind === 'trip' ? '出差' : hit.leave_type) + ' ' + hit.start + '–' + hit.end;
    return { clash: ['假單和上班時段重疊', '已核准的' + what + ' 跟預填的上班時段 ' + core.periods.map((x) => x.start + '–' + x.end).join('、') + ' 重疊，請按「手動修改」把上班時段改成請假以外的時間'] };
  }
  return { leaves };
}

/** 會被打卡系統檢查影響的人：核定通過＋有異常裡沒有待審單、不是「核准單，核定」的人（quick.js checkOk 與灰色「檢查中」群組共用） */
export function checkTargets(people) {
  const s = sections(people);
  return s.ok.concat(s.abnormal.filter((p) => !p.doneBefore && !p.pendReq && !p.hasPend && !(p.actions || []).some((a) => a.decide)));      // hasPend：還沒核定、有待審單（2026-11-18 第 7 題）
}
/**
 * 班表休假、沒有出勤證明（打卡、已核准出差單、已核准忘打卡單＋加班單）卻算得出要核定的時段 → true（2026-12-18）：
 * 跟核定卡片送出時、審加班單第 20 句同一個判斷（calc.js offDayNoProof）。一頁核定的「只檢查」前先看這個，true 就不送檢查、不給一鍵，只剩手動修改。
 */
export function offDayNoProofOf(emp, date, reqs, core) {
  if (!emp || !core || !Array.isArray(core.periods) || !core.periods.length) return false;
  return C.offDayNoProof({ offDay: C.planIsOff(emp.plan), segments: emp.segments, reqs, date, empId: emp.emp_id, leaveDay: C.planIsLeaveDay(emp.plan), hours: C.sumPeriods(core.periods).total });
}
/**
 * 一頁核定「送去只檢查」的人與內容（quick.js checkPlan 呼叫；2026-12-18 從 quick.js 搬出來，讓單元測試守得到「沒有出勤證明的休假日不送檢查」那一行）：
 * 回 [{ p, emp, it, core }]。env＝{ empOf(key)→mgr_day 那一列, reqsOf(key)→這天已核准＋待審的申請, brkOf(emp)→不打卡休息帶 }。
 * 順序：checkTargets 挑人 → corePeriods 算時段 → 班表休假沒有出勤證明就不送（跟核定卡片送出時同一個判斷，不會被升成核定通過，只剩手動修改）→ precheckItem 組內容。
 */
export function checkPlanItems(people, date, env) {
  const out = [];
  if (!date) return out;
  checkTargets(people).forEach((p) => {
    const emp = env.empOf(p.key); if (!emp) return;
    const reqs = env.reqsOf(p.key) || [];
    const core = p.holPunch ? null : nightCore(corePeriods({ segs: emp.segments, plan: emp.plan, reqs, brk: env.brkOf(emp) }), { emp, segs: emp.segments, reqs, date, brk: env.brkOf(emp) });      // holPunch（國定假日出勤）：照按鈕的打卡時段檢查
    if (offDayNoProofOf(emp, date, reqs, core)) return;
    const it = precheckItem(p, emp, core); if (!it) return;      // 前端先擋（Q2 noCheck）、或沒有東西可送：不送檢查，照原本分類
    out.push({ p, emp, it, core });
  });
  return out;
}
/**
 * 送去只檢查的那一筆（mgr_approve_check items[]）：p＝classify 結果、emp＝mgr_day 那一列、core＝corePeriods 結果（可為 null）。
 * 時段用打卡＋單算好的（core）；有 Q2 假別列就帶上 leaves 與 late_min ''（同手動修改卡片）。前端先擋（noCheck）、或沒有東西可送 → null（不檢查、照原本分類）。
 */
export function precheckItem(p, emp, core) {
  if (!p || !emp || p.noCheck || p.doneBefore) return null;      // 已核定的人：前端重算的時段沒有出差／假別列、也沒有主管手調，拿去檢查沒有意義（2026-11-23）
  if (core && !core.periods.length) core = null;      // 上班時段全被假單蓋掉（2026-11-18）：當成算不出時段，照原本
  const a0 = Array.isArray(p.actions) && p.actions[0] && p.actions[0].id !== 'full' ? p.actions[0] : null;
  const base = (a0 && a0.payload) || p.payload || p.ft8Check;      // ft8Check：這家不滿 8、改之前不擋的卡照舊送原本按鈕的內容（2026-11-25，見 classify）
  // 算不出時段（沒班又沒打卡，例：排休那天只有假單）也沒有原本要送的內容：不送檢查，照原本分類（2026-11-14 呂小明排休喪假被顯示成 bad_periods）
  if (!core && !(base && ((base.periods || []).length || (base.leaves || []).length))) return null;
  const it = Object.assign({ emp_id: emp.emp_id }, base || {}, core ? { periods: core.periods } : {});
  if (p.leaveCheck) Object.assign(it, { leaves: p.leaveCheck.map((x) => ({ type: x.type, hours: x.hours })), late_min: '' });
  delete it.store; delete it.date;
  return it;
}
/**
 * 打卡系統「核定登記的假」不符（Requests.gs reqStrictLeaveProbs_，rule＝leave）→ 主管要做的事（2026-11-18：原本機械換成「請同仁補…」）。
 * 回 '' ＝沒有這類；否則一句話（結尾「請按「手動修改」」）。
 */
/** 主管自己要處理的（不是請同仁補單）：核定登記假別（leave）＋加班單跟上班時段沒接上（打卡端 ot_gap，2026-11-18 驗收 A，原文照顯示） */
export function mgrNeedText(probs) {
  const gaps = (Array.isArray(probs) ? probs : []).filter((p) => p && p.rule === 'ot_gap' && p.text).map((p) => String(p.text));
  return [leaveNeedText(probs)].concat(gaps).filter(Boolean).join('；');
}
export function leaveNeedText(probs) {
  const L = (Array.isArray(probs) ? probs : []).filter((p) => p && p.rule === 'leave');
  if (!L.length) return '';
  const miss = [], other = [];
  L.forEach((p) => {
    const t = String(p.text || ''); let m;
    if ((m = /^有已核准的(.+?) ([\d.]+) 小時，核定沒有登記$/.exec(t))) miss.push(m[1] + ' ' + m[2] + ' 小時');
    else if ((m = /^(.+?)核定登記 ([\d.]+) 小時，已核准的單是 ([\d.]+) 小時$/.exec(t))) other.push(m[1] + '要照已核准的單登記 ' + m[3] + ' 小時（現在登記 ' + m[2] + ' 小時）');
    else if ((m = /^登記了(.+?) ([\d.]+) 小時，但沒有已核准的(假單|出差單)$/.exec(t))) other.push('核定登記了' + m[1] + ' ' + m[2] + ' 小時，但沒有已核准的' + m[3]);
    else if (t) other.push(t);
  });
  const parts = (miss.length ? [(miss.length === 1 ? '這張已核准的' : '已核准的') + miss.join('、') + '要登記進核定'] : []).concat(other);
  return parts.length ? parts.join('；') + '，請按「手動修改」' : '';
}

/** 半天出差、別店也有打卡（2026-12-28 主管定案，calc.js halfTripElsewhere）：不進一鍵核定，列「要你處理」 */
export const HALF_TRIP_NOTE = '當天有半天出差，別店也有打卡，請確認只核出差時段';
/**
 * 半天出差、別店也有打卡：這家自己的打卡時段 → [[開始, 結束]]（從當天 00:00 起算的分鐘，過午夜＝1440 以上，依時間先後、互不重疊）。只照這家實際的完整打卡（已核准忘打卡單補得齊的也算），不看班表、不往班表起點補，所以不會冒出遲到。
 * 每段先扣掉出差、有時段的假單、別店的打卡、不打卡休息帶（班表整段蓋過或沒班表才扣，同 core-calc），再往內取整 15 分；不到 15 分的不列。
 */
function ownPunchPeriods(emp, segs, reqs, brk) {
  const day = (a, b, cross) => (a == null || b == null || (a === b && !cross) ? null : [a, b > a ? b : b + 1440]);
  const list = (Array.isArray(segs) ? segs : []).filter(Boolean).map((x) => ({ a: hm(x.in), b: hm(x.out), cross: !!x.cross }));
  for (const r of reqs.filter((x) => x.kind === 'miss')) {      // 補的那張卡接最近、12 小時內的那段（同 core-calc 忘打卡單）；接不上就不算
    const a = hm(r.start), b = hm(r.end), near = (f) => list.map((x) => [x, f(x)]).filter((y) => y[1] != null && y[1] > 0 && y[1] < 720).sort((x, y) => x[1] - y[1]).map((y) => y[0])[0];
    const gap = (i, o) => (i == null || o == null ? null : (o - i + 1440) % 1440);
    if (r.miss_type === 'both') list.push({ a, b, cross: false });
    else if (r.miss_type === 'in') { const x = near((y) => (y.a == null ? gap(a, y.b) : null)); if (x) x.a = a; }
    else if (r.miss_type === 'out') { const x = near((y) => (y.b == null ? gap(y.a, b) : null)); if (x) x.b = b; }
    else if (r.miss_type === 'break' && a != null && b != null) { const x = list.find((y) => { const p = day(y.a, y.b, y.cross); return p && p[0] < b && p[1] > a; }); if (x) { list.push({ a, b: x.b, cross: x.cross }); x.b = b; x.cross = false; } }
  }
  const cut = reqs.filter((r) => r.kind === 'trip' || r.kind === 'leave').map((r) => day(hm(r.start), hm(r.end)))
    .concat(...(Array.isArray(emp.elsewhere) ? emp.elsewhere : []).map((x) => (x && Array.isArray(x.segs) ? x.segs : []).filter(Boolean).map((g) => day(hm(g.in), hm(g.out), g.cross)))).filter(Boolean);
  const bs = hm(brk && brk.start), be = hm(brk && brk.end), ps = emp.plan && emp.plan.work && Array.isArray(emp.plan.segs) ? emp.plan.segs : [];
  if (bs != null && be != null && be > bs) {
    const p0 = ps.length ? hm(ps[0].start) : null, p1 = ps.length ? day(hm(ps[ps.length - 1].start), hm(ps[ps.length - 1].end)) : null;
    if (p0 == null || !p1 || (p0 <= bs && p1[1] >= be)) cut.push([bs, be]);
  }
  let out = list.map((x) => day(x.a, x.b, x.cross)).filter(Boolean).sort((x, y) => x[0] - y[0]);
  let end = -Infinity;      // 自己的兩段重疊（重複打卡）只算一次
  out = out.map(([a, b]) => { const r = [Math.max(a, end), b]; end = Math.max(end, b); return r; }).filter(([a, b]) => b > a);
  for (const [c, d] of cut) for (const sh of [-1440, 0, 1440]) out = out.flatMap(([a, b]) => (d + sh <= a || c + sh >= b ? [[a, b]] : [[a, c + sh], [d + sh, b]]));
  return out.map(([a, b]) => [Math.ceil(a / 15) * 15, Math.floor(b / 15) * 15]).filter(([a, b]) => b - a >= 15);
}
/**
 * 主線（corePeriods）的時段只有時鐘時間，還原成跟 own（ownPunchPeriods）同一把尺的分鐘 → [[開始, 結束]]。
 * 主線的時段依時間先後、互不重疊、最多跨到隔天，所以只可能是「前 k 段在當天、後面的在隔天」。主線的時段是從打卡和班表來的（晚到從班表起點補、缺卡照班表補），
 * 所以排得出先後的 k 裡，取被「打卡（前後放寬 15 分＝主線對齊邊界的範圍）＋班表」蓋到最多分鐘的；一樣多取有自己打卡的段數最多的，再一樣取當天最多的。
 * 每一段只放在一天（2026-12-28 Codex 第 1 輪擋項）：原本每段前一天、當天、後一天各比一次，同一天有凌晨班又有跨午夜的夜班時，同一段會被兩邊的打卡各算一次（6 小時變 8 小時）。
 */
function coreMins(periods, own, segs, plan) {
  const day = (a, b) => (a == null || b == null ? null : [a, b > a ? b : b + 1440]), ps = periods.map((x) => day(hm(x.start), hm(x.end)));
  const src = own.concat((Array.isArray(segs) ? segs : []).filter(Boolean).map((x) => day(hm(x.in), hm(x.out)))).filter(Boolean).map(([a, b]) => [a - 15, b + 15]).concat((plan && plan.work && Array.isArray(plan.segs) ? plan.segs : []).map((x) => day(hm(x.start), hm(x.end)))).filter(Boolean).sort((x, y) => x[0] - y[0]);
  const covered = ([c, d]) => { let n = 0; for (const [a, b] of src) if (Math.min(b, d) > Math.max(a, c)) { n += Math.min(b, d) - Math.max(a, c); c = Math.min(b, d); } return n; };      // 重疊的只算一次
  let best = ps, most = [-1, -1];
  for (let k = ps.length; k >= 0; k--) {
    const at = ps.map(([a, b], i) => (i < k ? [a, b] : [a + 1440, b + 1440]));
    if (at.some((x, i) => i > 0 && x[0] < at[i - 1][1])) continue;
    const n = at.reduce((t, x) => t + covered(x), 0), hit = at.filter(([c, d]) => own.some(([a, b]) => Math.min(b, d) > Math.max(a, c))).length;
    if (n > most[0] || (n === most[0] && hit > most[1])) { most = [n, hit]; best = at; }
  }
  return best;
}
/** 自己的打卡時段（分鐘）∩ 主線算進核定的時段（分鐘；null＝主線沒有結果，不裁）→ [{start,end}]；不到 15 分的不列。
 *  兩邊各自互不重疊，所以交集也不重疊，總分鐘不會多過自己的打卡、也不會多過主線 */
function withinCore(own, core) {
  const txt = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  return (core ? own.flatMap(([a, b]) => core.map(([c, d]) => [Math.max(a, c), Math.min(b, d)]).filter(([x, y]) => y - x >= 15)) : own)
    .map(([a, b]) => ({ start: txt(a), end: txt(b) }));
}
/**
 * 核定卡片（手動修改）的時段預填＝系統建議（approve.js __propose）。平常就是 corePeriods，一字不差；只有本店上班卡 23:46–23:59 的跨午夜晚班改從 23:59 起（2026-12-29，midnight.js）。
 * 半天出差、別店也有打卡：出差時數由出差單帶進假別列，上班時段只放這家自己實際打卡的（ownPunchPeriods），不拿班表補其餘時段、不算遲到。
 * 超過班表／滿 8 小時的部分照主線同一套規則：over、overMin 直接用 corePeriods 同一組輸入的結果（「要補加班單」紅框照出），
 * 時段也只留主線會算進核定的（沒有加班單的超額不預填；已核准加班單蓋到的照算）。假單沒填時段的提醒（leaveOver）扣掉沒預填的那些時數。
 * 回傳多 halfTrip:true 給畫面換字。o＝{ emp, segs（已套重複打卡的選擇）, reqs, brk, date }
 */
export function proposeOf(o) {
  const { emp, segs, reqs, brk, date } = o;
  const core = corePeriods({ segs, plan: emp.plan, reqs: reqs || [], brk, date });
  if (!C.halfTripElsewhere(emp, reqs)) return nightCore(core, o);
  const own = ownPunchPeriods(emp, segs, reqs.filter(C.reqApproved), brk);
  const raw = withinCore(own, core && coreMins(core.periods, own, segs, emp.plan)), periods = midnightStart(raw, o), hours = hoursOf(periods);
  const leaveOver = core ? Math.max(0, Math.round((core.leaveOver || 0) - (core.hours - hoursOf(raw)) * 60)) : 0;      // 用 23:59 改寫前的時數比：多的那 1 分鐘不是假單多出來的（2026-12-29）
  return { periods, hours, notes: [], late: 0, early: 0, over: core ? core.over : [], overMin: core ? core.overMin : 0, leaveOver, halfTrip: true };
}

/** 半天出差那句被後面的判斷整段換掉時（跟別家單據重疊、請假卻有打卡…）補回來：換上去的警告一字不動、這句接在最後（2026-12-28 Codex 第 1 輪）。已經有、或不是半天出差＝不動 */
export function keepHalfTripNote(p) {
  const n = String((p && p.note) || '');
  if (p && p.halfTrip && !n.includes(HALF_TRIP_NOTE)) p.note = n + (!n || n.endsWith('。') ? '' : '；') + HALF_TRIP_NOTE;
  return p;
}

export const OVER8_TAG = '上班＋請假超過 8 小時';
export function classify(inp) { return keepHalfTripNote(classifyMarked(inp)); }
/** 全域防呆：任何按鈕要送的時段不合理、或時數不在 0～12 小時 → 只剩「到完整頁核對」，不出現一鍵或照打卡／照班表 */
function classifyMarked(inp) {
  const res = classifyRaw(inp);
  // 半天出差、別店也有打卡（2026-12-28）：不管前面標成哪一種（部分時段出差、多張申請、重複打卡、已有假別、排休…），一律不送檢查＝不會被升進一鍵核定；原本的原因留著、後面接這一句
  if ((res.status === 'ok' || res.status === 'abnormal') && !inp.emp.approved && C.halfTripElsewhere(inp.emp, inp.reqs)) {
    Object.assign(res, { noCheck: true, halfTrip: true, note: res.note === HALF_TRIP_NOTE ? res.note : [res.note, HALF_TRIP_NOTE].filter(Boolean).join('；') });
    delete res.leaveCheck;
  }
  const sends = [res.payload].concat((res.actions || []).map((a) => a.payload)).filter(Boolean);
  const hs = [res.hours].concat((res.actions || []).map((a) => a.hours)).filter((h) => h != null);
  const bad = sends.some((x) => !periodsOk(x.periods)) || hs.some((h) => !isFinite(h) || h < 0 || h > MAX_SEND_H);
  if (bad && (res.status === 'ok' || res.status === 'abnormal')) {
    return Object.assign(res, { status: 'abnormal', tag: '時數要核對', note: '算出來的時段或時數不合理', chk: '', hours: null, payload: null, actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
  }
  // 正職上班日滿 8 小時（2026-11-13 Eason）：任何一顆按鈕送出的這家上班＋出差＋假單不滿 8 小時 → 不給一鍵核定
  // 2026-11-25 Eason 開工確認 A／第 2 題：只看這家自己（別家的核定、假單、出差單由打卡系統一起算），不再自己寫「還差幾小時」——
  //   標「未滿 8 小時（待確認）」、等打卡系統的檢查（quick.js：通過＝移到核定通過；被擋＝照打卡系統原句；還沒回覆＝留在這裡、不能一鍵）
  // 打卡系統這次不檢查滿 8（門市共用登入、舊伺服器沒給 ft8_on；#409 審查第 3 項）：照主線（11/25 以前）的寫法，一字不改
  if ((res.status === 'ok' || res.status === 'abnormal') && !C.ft8Live(inp.emp)) {
    const gaps = sends.map((x) => C.ft8Summary(inp.emp, C.sumPeriods((x.periods || []).map((p) => ({ start: p.start, end: p.end }))).total, x.leaves, inp.date)).filter((f) => f && f.gap);      // inp.date：投票日不檢查不滿 8（2026-11-29）
    if (gaps.length) {
      const g = gaps[0];
      return Object.assign(res, { over: false, status: 'abnormal', tag: '正職未滿 8 小時', note: '上班 ' + g.work + '＋出差 ' + g.trip + '＋假單 ' + g.leave + '＝' + g.sum + ' 小時，還差 ' + g.gap + ' 小時，要有已核准的假單或補休單', chk: '', hours: null, payload: null,
        actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
    }
  } else if (res.status === 'ok' || res.status === 'abnormal') {
    const gaps = sends.map((x) => [C.ft8Own(inp.emp, C.sumPeriods((x.periods || []).map((p) => ({ start: p.start, end: p.end }))).total, x.leaves, inp.date), x]).filter((f) => f[0] && f[0].gap);
    if (gaps.length) {
      const [g, x] = gaps[0];
      // 送去只檢查的內容要跟改之前逐欄相同（不可降的標準）：改之前就會擋的卡（連同別家也不滿 8）照舊不帶原本的按鈕內容；
      // 改之前不擋（這家不滿 8、但加上別家已滿 8）的卡照舊用原本那顆按鈕的內容（ft8Check，precheckItem 用）
      //   2026-12-16 甲案：ft8Summary 的別家時數跟提示句同一份（已核定＝核定時數＋那家已核准假單、沒核定＝照打卡估）；沒有 elsewhere_hint＝跟主線逐字相同
      const before = sends.some((s0) => { const f = C.ft8Summary(inp.emp, C.sumPeriods((s0.periods || []).map((p) => ({ start: p.start, end: p.end }))).total, s0.leaves, inp.date); return f && f.gap; });
      const a0 = res.actions && res.actions[0] && res.actions[0].id !== 'full' ? res.actions[0] : null;
      const ft8Check = before ? null : ((a0 && a0.payload) || res.payload || null);
      // ft8Wait＝這家合計（quick.js 依檢查狀態換句尾）；ft8Base＝這家要核定的時數（上班＋出差）與時段，跨店那句提醒用（原本這張卡 hours 是空的，跨店那句把這家當 0 小時算）
      // 有這位主管審得了的待審單：跟下面那段一樣補「有待審單：先審單再核定」那行字（#409 審查第 5 項；只補字，判斷不變）
      //   （這裡已把按鈕換成手動修改／先跳過，原本的「核准單，核定」也不在了，所以有待審單就補這行）
      const pendNote = res.hasPend && !res.pendReq ? { pendNote: '有待審單：先審單再核定' } : {};
      return Object.assign(res, { over: false, status: 'abnormal', tag: C.FT8_WAIT_TAG, note: C.ft8WaitNote(g.sum, 'wait'), ft8Wait: g.sum, ft8Base: { hours: C.round2(g.work + g.trip), payload: x }, ft8Check, chk: '', hours: null, payload: null,
        actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] }, pendNote);
    }
  }
  // 上班＋請假合計超過 8 小時（2026-12-19 主管定案「核定時擋」，docs/over8/decisions.md）：任何一顆按鈕的內容超過 → 不給一鍵、只給「手動修改／先跳過」，卡片寫一句（伺服器送出時照擋、只檢查也會標；
  //   這裡只是提前讓主管看到）。mgr_day 沒帶 over8_on:1（開關關著）＝這段不做事，跟改之前逐字相同。假別看這張卡送檢查的那份（leaveCheck）、沒有就看按鈕自己帶的 leaves
  if (over8On(inp.emp) && (res.status === 'ok' || res.status === 'abnormal')) {
    const o8 = sends.map((x) => over8Of({ periods: x.periods, leaves: res.leaveCheck && res.leaveCheck.length ? res.leaveCheck : x.leaves })).find(Boolean);
    if (o8) {
      Object.assign(res, { over: false, status: 'abnormal', tag: OVER8_TAG, note: over8Text(o8), chk: '', noCheck: true, hours: null, payload: null,
        actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
      delete res.leaveCheck; delete res.ft8Check; delete res.ft8Wait;
      return res;
    }
  }
  if (C.cap10On(inp.emp)) cap10Mark(inp.emp, res, res.leaveCheck);      // 單日滿 10 小時新定義（2026-11-23）：開關開著才走這條
  else if ((res.status === 'ok' || res.status === 'abnormal') && hs.some((h) => C.overDay(h))) res.over = true;      // 超過單日 10 小時：照實核定、卡片標紅（需求 2；2026-11-15）
  // 還沒核定、有這位主管審得了的待審單（2026-11-18 Eason 第 7、8 題）：一律留逐筆、標「有待審單」，卡片直接列待審單給核准／退回（quick.js pendReqsEl），審完自動重新分類。
  //   「核准單，核定 X 小時」那條（decide）本來就先審單再核定，照舊；已核定又有待審單（pendReq）照 11/16。
  //   標籤與按鈕照原本的判斷（例：申請和打卡對不上＝只給退回），另外標 pendNote，checkTargets 排除、quick.js 也不升「核定通過」。
  if (res.hasPend && !res.pendReq && (res.status === 'ok' || res.status === 'abnormal') && !(res.actions || []).some((a) => a.decide)) {
    if (res.status === 'ok') Object.assign(res, { status: 'abnormal', tag: '有待審單', actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });      // 防呆：有待審單不會是「沒問題」
    res.pendNote = '有待審單：先審單再核定';
    delete res.leaveCheck;      // 不帶假別送檢查（本來就不送）
  } else res.hasPend = false;      // decide／已核定（pendReq）／blocked：照原本的流程
  // 跨店出差重疊三項補強（2026-12-10；design xstore-overlap §1）：伺服器沒附 xdocs／redo＝這段不做事
  //   ①已核定、核定後有新單（redo，沒鎖月）→ 列回待處理「要重核」，只給手動修改（重新核定）；鎖月了＝照已核定，另外帶鎖月那句
  //   ②還沒核定、要送的時段跟別家已核准有時段的出差／請假重疊（或這家出差跟別家已核定上班重疊）→ 不進一鍵核定，寫重疊幾分鐘與建議時段
  if (res.status === 'done' && XT.redoOpen(inp.emp)) {
    Object.assign(res, { status: 'abnormal', tag: XT.REDO_TAG, note: XT.redoText(inp.emp), noCheck: true, redo: true, actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
  } else if (res.status === 'done' && inp.emp.approved && XT.redoText(inp.emp)) res.redoNote = XT.redoText(inp.emp);
  if ((res.status === 'ok' || res.status === 'abnormal') && !inp.emp.approved) {
    const clash = sends.map((x) => XT.sendClash(inp.emp, x.periods, inp.date)).find(Boolean) || XT.sendClash(inp.emp, [], inp.date);      // 只看伺服器真的會擋的單（xmap＋擋開著）
    if (clash) {
      const parts = clash.docs.map((x) => '跟' + (x.d.label || '別家') + (x.d.kind === 'trip' ? '出差' : (x.d.leave_type || '請假')) + ' ' + x.d.start + '–' + x.d.end + ' 重疊 ' + x.min + ' 分鐘')
        .concat(clash.work.map((d) => (d.label || '別家') + '已核定 ' + d.start + '–' + d.end + '，跟這家已核准的出差重疊 ' + d.overlap_min + ' 分鐘，請先請' + (d.label || '別家') + '扣掉這段重新核定'));
      const sug = !clash.docs.length ? '' : clash.cross ? '。' + clash.cross : '。建議時段：' + (clash.suggest.length ? clash.suggest.map((p) => p.start + '–' + p.end).join('、') : '（沒有剩下的時段）');      // 跨夜：不給可照抄的時段（Codex 第 1 輪）
      Object.assign(res, { status: 'abnormal', tag: '跟別家單據重疊', note: parts.join('；') + '，送出會被擋' + sug, chk: '', noCheck: true, xclash: clash, hours: null, payload: null,
        actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
      delete res.leaveCheck; delete res.ft8Check; delete res.ft8Wait;
    }
  }
  // 假單沒填時段、上班＋假單比班表多（2026-11-18 第 5 題）：只提醒、不擋
  if ((res.status === 'ok' || res.status === 'abnormal') && !inp.emp.approved && (inp.reqs || []).some((r) => !r.pending && (r.kind === 'leave' || r.kind === 'trip') && !r.start)) {
    const w = leaveOverText(corePeriods({ segs: inp.emp.segments, plan: inp.emp.plan, reqs: (inp.reqs || []).filter((r) => !r.pending), brk: inp.brk }));
    if (w) { res.leaveWarn = w; res.note = (res.note ? res.note + '；' : '') + w; }
  }
  return res;
}

/** 畫面上沒有待辦時的文字（今天的班還沒結束，本來就不列入）：月初（1～7 日）清單只有本月，上個月沒核定的看不到，不能說都核定完了 */
export function allDoneText(skipN) {
  if (skipN > 0) return '還有 ' + skipN + ' 人先跳過、沒有核定。按上方「前一天」回到那天，再按「取消跳過」就能處理';
  return '到昨天為止都核定完了。今天的班還沒結束，下班後隔天再核定；上個月沒核定的日子請用上方的日期選到那天確認';      // 今天不列入待核定，不能說「本月都核定完了」（2026-11-16 Eason）；只讀得到本月，不宣稱全部完成（2026-11-15 舊完整頁收掉，改指上方日期）
}

/** 離職隔天起、只能看的列（2026-11-22，伺服器契約 rules.att_past：mgr_day 補回來的列帶 left_view:true、last_day）。
 *  畫面一律唯讀：不算可核定、不給重新核定／作廢／看證明；伺服器也照擋（proxy/duty.js），這裡只是不出現按鈕。 */
//   approve_only 的列一旦在頁面上變成「已核定」（2026-12-17 合併 #532：送出成功先顯示 emp.approved、mini 店不重讀、guardApproved 在舊副本上疊回核定、背景送出中的 queued）
//   也算只能看：伺服器那天會改標 left_view，這裡不等重讀就照同一規則，不給「手動修改（重新核定）」。背景被退回（approved 清掉）＝回到可核到完
export const leftView = (emp) => !!(emp && (emp.left_view === true || (emp.approve_only === true && !!emp.approved)));
/** 離職同仁「還沒核定」、可以核到完的列（2026-11-23，伺服器只在管理系統開關開著、這個人 can_approve、日期 ≤ 離職日、那天還沒核定時標 approve_only:true）。
 *  只給「核定」：可以核（只看名單的人也一樣，伺服器照放行），不給幫同仁開單、等同仁補單（伺服器照擋）。沒有這欄＝照舊 */
export const approveOnly = (emp) => !!(emp && emp.approve_only === true);
/** 幫同仁開單（代開）的入口可不可以出現（2026-12-17 外部審查第 1 輪 B4）：離職隔天起的列——只能看（leftView）、可核到完（approveOnly）——一律不給，
 *  伺服器本來就擋（proxy/duty.js mgr_req_proxy 對 pastDays 的人）。完整頁每個打開代開表單的入口（核定前檢查、送出被擋後、總監幫同仁開單、proxyForm 本身）
 *  與一頁核定卡片的代開鈕都照這一個判斷。沒有這兩個標記（在職同仁、開關關、離職日當天）＝true＝跟主線相同 */
export const proxyAllowed = (emp) => !leftView(emp) && !approveOnly(emp);
/** 已核准申請的「看證明」（含姓名旁 📎、「有附證明」字樣）可不可以出現（B3）：帶日期看證明時，伺服器只認在職名單（工時／申請／只看），
 *  離職隔天起的人（那張單標 left_view、或整張卡只能看／可核到完）一律 403，所以不出現。待審單的證明（申請審核頁、不帶日期）不經過這裡 */
export const proofShown = (emp, r) => !leftView(emp) && !approveOnly(emp) && !(r && r.left_view === true);
/** 姓名旁的小標籤「已離職 M/D」；不是只能看的列、或離職日格式不對＝''（不顯示） */
export function leftTag(emp) {
  if (!leftView(emp)) return '';
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(emp.last_day || ''));
  return m ? '已離職 ' + Number(m[1]) + '/' + Number(m[2]) : '';
}

/** 把一整天的人分成畫面上的幾區（先跳過的 blocked 與只能到完整頁的異常不算「還剩」） */
export function sections(people) {
  const s = { ok: [], abnormal: [], blocked: [], skipped: [], done: [], readonly: [] };
  (people || []).forEach((p) => {
    if (p.status === 'ok') s.ok.push(p);
    else if (p.status === 'abnormal') (p.skipped && (p.actions || []).some((a) => a.id === 'skip') ? s.skipped : s.abnormal).push(p);
    else if (p.status === 'blocked') (p.skipped ? s.skipped : s.blocked).push(p);
    else if (p.status === 'done') s.done.push(p);
    else if (p.status === 'readonly') s.readonly.push(p);
  });
  s.left = s.ok.length + s.abnormal.length + s.blocked.length;
  return s;
}
