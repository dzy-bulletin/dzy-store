// 自動排班：勞基法與排班限制檢查（spec 第 3、5 節）。純函式，前端即時檢查、伺服器存檔／鎖定、自動排班收尾共用。
//
// ctx = {
//   period: 'T01',
//   shifts: { S1: {id,name,start,end,break_min}, … },
//   staff: [{ emp_id, name, hire_date, leave_date }],
//   terms: { emp_id: [{ from_date, kind:'ft'|'pt', target_min, week_min, same_days, allowed_shifts:[], allowed_shifts_hol:[], backup:0|1 }] },
//     allowed_shifts_hol＝假日（六日、國定假日、補假）只能上的班，空＝跟平日一樣；backup＝備援（只限計時：其他人排不了才排他）
//   days: { emp_id: { 'YYYY-MM-DD': { day_type:'W'|'R'|'H'|'L', shift_id, leave } } }   // 本期＋前期最後 13 天
//   actuals: { emp_id: { date: {start,end} } }       // 前期沒有 days 時用（T01 的 10 月實際出勤）
//   demand: { date: { shift_id: {min,max} } },
//   pins: { emp_id: { date: { kind:'off'|'work'|'shift', shift_id } } },
//   pairs: [[emp_a, emp_b]],
//   holidays: { validThrough, days: { date: name } },
//   holidaysPt?: 同 holidays（伺服器只在 SCHED_HOL_SUB 把 holidays 換成補假日版時才帶＝原本「節日當天」那份；計時用，見 holOf。2026-12-25 主管裁示）
//   holNoRH?: true（SCHED_HOL_NO_RH 開著；正職＝平日節日＋補假日不能排例休，計時＝只有平日節日當天，見 noRHFor）
//   monthOtMin: {}                                  // 2026-11-11 起不用了（Eason：加班上限只看當期）；原本是同一個月、別期日子的加班分鐘。欄位留著給舊呼叫端，內容不讀
//   stations: { id: { name, active, sort } }, stationNeed: { date: { station_id: 最少人數 } }   // 工作站別（沒有使用中的站就不檢查 T1／T2）；days 的格子多 station_id
// }
// 回傳 [{ code, level:'block'|'warn'|'info', emp_id, date, msg }]
import { periodDates, addDays, diffDays, weekday, dayIndex } from './period.js';
import { shiftMinutes, gapMinutes, cellShift, cellShiftIds, combineShifts, isExtId, localCell, breakOk } from './hours.js';

export const H = 60;
const FT_DAY_NORMAL = 10 * H, PT_DAY_NORMAL = 8 * H;
export const DAY_MAX = 10 * H;                // 單日上限：Eason 2026-11-01 由 12 改 10 小時（與打卡 Rest.gs 一致），自動排班、檢查、班別存檔共用
const PERIOD_NORMAL = 160 * H, WEEK_NORMAL = 40 * H;
// 出勤規範第 5 批（Eason 2026-11-08），這一期（第一天）起生效：加班上限改看 28 天週期、計時排班規則、正職連上 7 天覆核、兩店合併看連續上班、央廚四週檢核
export const RULES5_FROM = '2026-11-29';
/** 計時同仁的國定假日假（L＋國）可移到同期別天的第一期（Eason 2026-11-28 定案：從 T02＝2026-11-29 起；T01 以前計時只能排在國定假日當天）。
 *  薪資端從 2026-12 月份起認這個調移，班表不可比薪資早開。門市排班（board.js 選單與 checkPeriod）與總部自填（checkSelfPeriod 的計時，ptHolKinds；
 *  總部畫面平日補假日預填的 L國 對計時＝移到別天）、央廚固定排班（checkSelfMonth 以一整期檢查時的計時）共用 ptHolChecks（2026-11-28 主管「總部也改」「央廚也改」） */
export const PT_HOL_MOVE_FROM = '2026-11-29';
export const ptHolMove = (periodStart) => !!periodStart && periodStart >= PT_HOL_MOVE_FROM;
/** 計時同仁一週（期別第 1 天起每 7 天）例假（R）最多一天（P10）的第一期：T03＝2026-12-27 起（主管 2026-12-21：王禹婕 1/10、1/13 兩天標例、1/15 標休，系統沒擋照樣鎖定）。
 *  多出來的休假要改成「休」（休息日）——例假與休息日出勤的加班費算法不同。正職是四週變形、一週可以兩天例假，不受影響；T02 以前的期別不追溯。 */
export const PT_ONE_REST_FROM = '2026-12-27';
export const ptOneRest = (periodStart) => !!periodStart && periodStart >= PT_ONE_REST_FROM;
/** 總部、央廚自填「有紅字就擋存檔」（主管 2026-12-21「改成擋送出」）：期別第 1 天 ≥ 這天才擋，以前的期照舊存（違反規定照存、只在畫面紅字／黃字提醒）。
 *  只看「這次存檔有改到的同仁」存完之後的結果；沒改到的人身上既有的紅字不影響別人存檔。
 *  SAVE_BLOCK_EXEMPT＝存檔時不拿來擋的代碼：V1（還有天數沒排／沒選，一格一格填的過程一定有）；C5（國定假日表過期，整家店的事、不是這位同仁能改）；
 *  C6（不在職卻有舊格子，存檔時連清空都不行，本人改不掉）；S1／S2（身分設定，總部自填沒有、央廚不走這條）。
 *  休假天數不足（F1／F2）、一週兩例（P10）等本來就只在「整期都排滿」才出，不用另外排除。央廚畫面這幾個代碼照舊顯示黃字（見 softExempt），其餘擋存檔的項目顯示紅字。 */
export const SAVE_BLOCK_FROM = '2026-12-27';
export const saveBlockOn = (periodStart) => !!periodStart && periodStart >= SAVE_BLOCK_FROM;
export const SAVE_BLOCK_EXEMPT = ['V1', 'C5', 'C6', 'S1', 'S2'];
// 只給畫面用（2026-12-30）：「還沒排」的紅字，日子在自動排班排不到的範圍（editFrom 之前＝今天和之前）時多講一句要手動補。
// 回傳新陣列、只改那幾條的 msg；不改檢查結果的代號、級別、日期，也不放進 checkPeriod（規則本身不看今天幾號）
export const PAST_BLANK_HINT = '今天以前的格子要手動點格子補';
export function pastBlankHint(results, editFrom) {
  return (results || []).map((r) => (r.code === 'V1' && r.date && r.date < editFrom ? Object.assign({}, r, { msg: r.msg + '；' + PAST_BLANK_HINT }) : r));
}
/** 擋存檔的紅字：results 裡 level＝block、不在 EXEMPT、而且是 empIds（這次有改到的同仁）的那幾條 */
export const saveBlocks = (results, empIds) => (results || []).filter((r) => r.level === 'block' && !SAVE_BLOCK_EXEMPT.includes(r.code) && r.emp_id && empIds.includes(r.emp_id));
/** 央廚畫面（期別第 1 天 ≥ SAVE_BLOCK_FROM、不用 soft 檢查）：不擋存檔的代碼維持黃字，其餘 block 保留紅字。原地修改並回傳 results */
export const softExempt = (results) => { for (const r of results) if (r.level === 'block' && SAVE_BLOCK_EXEMPT.includes(r.code)) r.level = 'warn'; return results; };
/** P10 的一條訊息（門市 checkPeriod、總部 checkSelfPeriod、央廚 checkSelfMonth 共用同一句）：wk＝一週 7 天、mine＝這個人的格子；一週超過 1 天例假就掛在第 2 個 R */
function ptOneRestAdd(add, e, who, mine, wk) {
  const rd = wk.filter(d => mine[d] && mine[d].day_type === 'R');
  if (rd.length > 1) add('P10', 'block', e, rd[1], `${who} ${md(rd[1])} 這週已經有例假（${md(rd[0])}），一週只能有一天例假，多的休假請改成休息日`);
}
/** 計時國定假日沒上班排「國定假日假」（2026-12-10 主管定案；_brain_out/sch-pt-holiday-1210 design-v2 R1–R28）：暫緩清單（R10，定案 6／開工 Q2＝a）。
 *  清單內的節日完全照現行（不換、不出 C10／C11，保留藍字 C4）。主管在 T04 排班前定案後改這份清單（清空＝照一般規則）。 */
export const PT_GUO_HOLD = ['2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08'];
export const MONTH_OT = 46 * H, MONTH_OT_WARN = 36 * H;   // 每月加班：超過 46 擋、超過 36 警告（Eason 2026-10-27，取代 10-11 的「46 只提醒」）
const PT_OT_RUN = 6;                         // 計時連上第 6 天＝休息日加班，提醒（Eason 2026-10-27；第 7 天由 P3 擋）
/** 計時連排「一般工作日」上限（天），自動排班與檢查共用同一組數字：T02（RULES5_FROM）起最多 5 天（第 6 天只能排成休息日出勤，排成一般工作日 P8 擋）；
 *  之前最多 6 天（第 7 天 P3 擋）。自動排班不會替計時排休息日出勤，所以 T02 起它最多連排 5 天。
 *  2026-11-10 挑錯 #1：檢查改了、自動排班沒跟著改，T02 起有計時同仁的店自動排班排完被自己擋下 */
export const ptRunMax = (periodStart) => (periodStart >= RULES5_FROM ? PT_OT_RUN - 1 : PT_OT_RUN);
/** 計時任 PT_WIN_DAYS 天最多排 PT_WIN_MAX 天一般班（P9，T02 起；休息日出勤不算）＝每 7 天至少 2 天沒排班 */
export const PT_WIN_DAYS = 7, PT_WIN_MAX = 5;
// 備註字體顏色（2026-11-01 Eason）：代號 → 色碼；沒選＝預設黑字。伺服器只收這幾個代號
export const NOTE_COLORS = { red: ['紅', '#d32f2f'], blue: ['藍', '#1565c0'], green: ['綠', '#2e7d32'], orange: ['橘', '#e65100'], purple: ['紫', '#6a1b9a'] };
export const MIN_GAP = 11 * H;                // 換班間隔：Eason 2026-10-11 改 12、10-31 改回 11（§34 下限）、11-01 定 12、2026-11-02 改回 11（人力不足；打卡 Rest.gs 同日改 11），自動排班與檢查共用這一個值；11 是法定下限不能再低
const LEAVE_MIN = 8 * H;                     // 請假、國定假日放假一天算 8 小時（F7）
/** 假別（sch_days.leave 存第一欄代號）：指定休假、班表格子共用；國定假日假「國」另外處理（2026-10-31 Eason：指定休假要能先選假別） */
export const LEAVES = [['特', '特休'], ['事', '事假'], ['病', '病假'], ['婚', '婚假'], ['喪', '喪假'], ['公', '公假'], ['產', '產假'], ['陪', '陪產假'], ['生', '生理假'], ['家', '家庭照顧假'], ['補', '補休']];
const LEAVE_CODES = LEAVES.map(x => x[0]).concat('國');
const LOOKBACK = 13;

const hm = (m) => { const h = Math.floor(m / 60), r = m % 60; return r ? `${h} 小時 ${r} 分` : `${h} 小時`; };
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;

/** 某人某天適用的身分條款（依 from_date 生效） */
export const FT_OT_MAX = 2;                                            // 正職休息日加班每期上限（天）
/** F2：正職這一期「例假＋休息日」至少幾天＝在職天數×8/28，不足一天的部分不計（無條件捨去）。
 *  2026-11-26 資訊部主管裁示（選項 A）：依比例計算、不足一天不用給——在職 2 天→0、6 天→1、7 天→2、13 天→3、27 天→7、整期 28 天→8。
 *  原本是無條件進位（在職 2 天也要 1 天）。門市 F2、總部／央廚四週檢查、自動排班的休假配額（auto.js ftPartialQuota）共用這一個函式，不要各自再算。
 *  整數運算：n×8 是整數、先乘後除，7、14、21、28 天剛好整除時不會因浮點少算一天。 */
export const ftRestNeed = (inDays) => { const n = Math.max(0, Math.trunc(Number(inDays) || 0)); return (n * 8 - (n * 8) % 28) / 28; };

export function termAt(terms, emp, date) {
  let t = null;
  for (const x of (terms[emp] || [])) if (x.from_date <= date && (!t || x.from_date >= t.from_date)) t = x;
  return t;
}
export const isHoliday = (hol, d) => !!(hol && hol.days && hol.days[d]);
/** 國定假日或補假（holidays.json 的 days＋gov.off）的名稱；不是回 ''。總部自填／央廚固定排班用（門市排班的補假另有一套 C7 規則） */
export const holName = (hol, d) => (hol && ((hol.days && hol.days[d]) || (hol.gov && hol.gov.off && hol.gov.off[d]))) || '';
/** 平日（週一到週五）的國定假日或補假日（holidays.json 的 days＋gov.off，跟 holName 同一份；同 server/sched-alerts.js isWeekdayHoliday）：
 *  這些日子不能排成例假（R）或休息日（H）（Eason 2026-11-23：「國定假日假就是國定假日假，不能排定是例假或休假。」範圍＝平日國定假日＋補假日，週末的國定假日不受限；擋在存檔時）。
 *  伺服器開關 SCHED_HOL_NO_RH 開著才用（server/schedule.js holNoRH）；關著時呼叫端不會傳 ctx.holNoRH，規則完全照舊 */
export const noRHDay = (hol, d) => { const w = weekday(d); return w >= 1 && w <= 5 && !!holName(hol, d); };
/** 平日國定假日／補假日排成例假或休息日（含休息日出勤）：回錯誤字串，其他回 null。who＝同仁姓名（可省略）。
 *  ⚠ 文字待主管確認（2026-11-23 草擬，PR 說明列了兩個版本，這是推薦版） */
export function holRHError(c, hol, d, who, pt) {
  if (!c || (c.day_type !== 'R' && c.day_type !== 'H') || !(pt ? noRHDayPt(hol, d) : noRHDay(hol, d))) return null;
  return `${who ? who + ' ' : ''}${md(d)}（${holName(hol, d)}）是平日的國定假日或補假日，不能排成例假或休息日；請改排上班，或選「國定假日假」`;
}
/** 計時同仁「不能排例休」的日子＝平日（週一到週五）的節日當天（hol 是他的節日表 holOf(ctx, e, true)，只看 days，不看 gov.off 的補假日）。
 *  主管 2026-12-25 裁示（_brain_out/sched-hol-1225 decision-memo 第 5 題甲）：計時只限制平日的節日當天；補假日（2/9、2/10、3/1、4/6、4/30…）對計時是一般日，照常可以排休。
 *  正職照舊用 noRHDay（平日節日＋平日補假日）。holRHError 第 5 個參數 pt＝true 才走這條；沒給＝照舊（呼叫端不改＝逐位元組相同） */
export const noRHDayPt = (hol, d) => { const w = weekday(d); return w >= 1 && w <= 5 && isHoliday(hol, d); };
/** 國定假日這段要照「計時」看的同仁（同 checkPeriod 的 holKind）：總部自填 ctx.holPt[e]，或這一期在職第一天的身分條款是計時。
 *  期中改身分（S2 擋）時照在職第一天那個身分。找不到人＝false（當正職，照舊） */
export function holPtOf(ctx, e) {
  if (!ctx) return false;
  if (ctx.holPt && ctx.holPt[e]) return true;
  const st = (ctx.staff || []).find((s) => s.emp_id === e);
  if (!st || !ctx.period) return false;
  const dates = periodDates(ctx.period);
  const inP = dates.filter((d) => employed(st, d));
  const t0 = termAt(ctx.terms || {}, e, inP.length ? inP[0] : dates[0]);
  return !!t0 && t0.kind === 'pt';
}
/** 這個人這一期認的國定假日表（2026-12-25 主管裁示第 1 題甲：SCHED_HOL_SUB 改認補假日只適用正職，計時在班表上維持認節日當天，跟薪資 Payroll.gs payPtHolDates_ 一致）。
 *   正職：ctx.holidays（SUB 開、T04 起＝補假日版 subView；關著＝原本那份）。
 *   計時：ctx.ptHol[e]（門市另設節日表，server/holiday-pt-own.js，本來就由原本那份算）＞ ctx.holidaysPt（伺服器只在 ctx.holidays 換成補假日版時才帶，＝原本那份）＞ ctx.holidays。
 *   SUB 關著時伺服器不帶 holidaysPt：計時拿到的跟改版前完全一樣（ptHol[e] || holidays）。pt 沒給＝用 holPtOf 判斷 */
export function holOf(ctx, e, pt) {
  const base = (ctx && ctx.holidays) || { days: {} };
  if (!(pt === undefined ? holPtOf(ctx, e) : pt)) return base;
  return (ctx.ptHol && ctx.ptHol[e]) || ctx.holidaysPt || base;
}
/** 這個人這天能不能排例休（開關 SCHED_HOL_NO_RH 開著＝ctx.holNoRH 才看；關著一律 false）：
 *   正職＝平日節日＋平日補假日（noRHDay，ctx.holidays；補假日在 gov.off，SUB 開關不影響這批日子）；計時＝只有平日的節日當天（noRHDayPt，他自己的節日表）。
 *  pt（可省略）＝呼叫端已經算好這個人是不是計時（holPtOf 的結果；自動排班每格都問，auto.js 先記下來）。自動排班（auto.js noRH）、畫面選單（board.js）、匯入預覽（importx.js）、示範後端都要改用這一支（帶 emp），不要再各自用 noRHDay(ctx.holidays, d) */
export function noRHFor(ctx, e, d, pt) {
  if (!ctx || !ctx.holNoRH) return false;
  return (pt === undefined ? holPtOf(ctx, e) : pt) ? noRHDayPt(holOf(ctx, e, true), d) : noRHDay(ctx.holidays, d);
}
/** 同 holRHError，但依這個人的身分與節日表（存檔、匯入、提醒清單共用）。不看 ctx.holNoRH（呼叫端自己判斷開關） */
export function holRHErrorFor(ctx, e, c, d, who) {
  const pt = holPtOf(ctx, e);
  return holRHError(c, pt ? holOf(ctx, e, true) : ((ctx && ctx.holidays) || { days: {} }), d, who, pt);
}
/** 排班用的「假日」：六日（行政院補班的週六除外）、國定假日、補假，跟班表淡紅底同一套（board.js isWe）（2026-10-28 Eason：國定假日算假日） */
export const isRedDay = (hol, d) => {
  const w = weekday(d), gov = (hol && hol.gov) || {};
  return ((w === 0 || w === 6) && !(gov.work || []).includes(d)) || !!(hol && hol.days && hol.days[d]) || !!(gov.off && gov.off[d]);
};
/** 這個身分條款在 d 那天只能上的班；空陣列＝每班都能上。假日有另外設就用假日那組（2026-10-28 Eason） */
export const allowedList = (t, hol, d) => {
  if (!t) return [];
  if (t.allowed_shifts_hol && t.allowed_shifts_hol.length && isRedDay(hol, d)) return t.allowed_shifts_hol;
  return t.allowed_shifts || [];
};
/** 這天他是不是備援（只限計時；依當天的身分條款，期中開啟／解除都照日期算） */
export const backupAt = (terms, emp, d) => { const t = termAt(terms, emp, d); return !!(t && t.kind === 'pt' && t.backup); };
/** 計時這期的時數上限（分鐘）：期中改目標工時時照天數比例分段（2026-10-28 Eason）——每天算「當天條款的目標 ÷ 28」加總。
 *  期首前還沒生效的日子沿用 first 那天的條款（同一個條款時就等於原本的目標，期中到職的人不會被打折）；有一段沒設上限就回 null（不限）。 */
export function ptCapMin(terms, emp, dates, first) {
  const t0 = termAt(terms, emp, first || dates[0]);
  let sum = 0, any = false;
  for (const d of dates) {
    const t = termAt(terms, emp, d) || t0;
    if (!t || t.kind !== 'pt') continue;
    if (t.target_min == null) return null;
    sum += t.target_min / dates.length; any = true;
  }
  return any ? Math.round(sum) : null;
}
export const employed = (st, d) => (!st.hire_date || st.hire_date <= d) && (!st.leave_date || d <= st.leave_date);

/** 計時國定日（design-v2 R1–R12）：這一期這個人「國定假日當天沒上班要排國定假日假」的日子（Set）。檢查、自動排班、存檔、畫面共用這一支。
 *  ctx.ptGuo 沒給（開關關、不是門市排班、這家店沒開、這期已鎖定）＝空集合，所有呼叫端走原路（逐位元組相同）。條件：
 *  R1 門市排班（ctx.ptGuo 由伺服器只在門市排班、開關有這家店時給；總部 checkSelfPeriod 帶 holPt＝一律不適用）；R2 這一期在職的每一天都是計時；
 *  R3 期別第一天 ≥ PT_HOL_MOVE_FROM（T02）；R4 支援帳號列（st.ext）不適用；R5 那天在別家門市有班不適用；R8 只認節日當天（hol.days，不含補假）；
 *  R9 另設節日表還沒從薪資讀到（pending）整期不適用；R10 暫緩清單；R11 這一期已有排在非節日的國定假日假（已調移）整期不適用。 */
export function ptGuoDays(ctx, e) {
  const out = new Set();
  if (!ctx || !ctx.ptGuo || ctx.holPt) return out;
  const dates = periodDates(ctx.period);
  if (!ptHolMove(dates[0])) return out;
  const st = (ctx.staff || []).find((s) => s.emp_id === e);
  if (!st || st.ext) return out;
  const inP = dates.filter((d) => employed(st, d));
  if (!inP.length || inP.some((d) => (termAt(ctx.terms || {}, e, d) || {}).kind !== 'pt')) return out;
  const hol = holOf(ctx, e, true);      // 計時認節日當天（SUB 開時是 ctx.holidaysPt；關著＝跟改版前一樣 ptHol[e] || holidays）
  if (hol.pending) return out;
  const mine = (ctx.days || {})[e] || {};
  if (dates.some((d) => mine[d] && mine[d].day_type === 'L' && mine[d].leave === '國' && !isHoliday(hol, d))) return out;
  const away = (ctx.elsewhere && ctx.elsewhere[e]) || {};
  for (const d of inP) if (isHoliday(hol, d) && !PT_GUO_HOLD.includes(d) && !away[d]) out.add(d);
  return out;
}
/** 這一期全部同仁的計時國定日：{ emp_id: [日期] }（只列有的人；畫面選單提示、匯入預覽、樂觀更新用） */
export function ptGuoMap(ctx) {
  const out = {};
  for (const st of (ctx && ctx.staff) || []) { const s = ptGuoDays(ctx, st.emp_id); if (s.size) out[st.emp_id] = [...s].sort(); }
  return out;
}
/** 存檔／自動排班要換成國定假日假的格子：計時國定日、休或例、沒排班 */
export const ptGuoSwap = (c) => !!c && !c.shift_id && !c.shift2_id && (c.day_type === 'R' || c.day_type === 'H');

/** 合法組合（spec 第 3 節）。回傳錯誤字串或 null */
export function comboError(c, hol, d) {
  if (!c) return null;
  const s = !!c.shift_id;
  if (c.shift2_id && !s) return '要先選第一個班別才能加第二班';
  if (c.shift2_id && c.shift2_id === c.shift_id) return '第二班不能跟第一班一樣';
  switch (c.day_type) {
    case 'W': return c.leave ? '工作日不能填假別' : null;
    case 'R': return s ? '例假不能排班' : (c.leave ? '例假不能填假別' : null);
    case 'H': return c.leave ? '休息日不能填假別' : null;
    case 'L':
      if (s) return '請假那天不能排班';
      if (!LEAVE_CODES.includes(c.leave)) return '請假要選假別（特休、事假、病假…）';
      return null;   // 「國」排在哪天合法要看整期（正職可移到同期別天），由 checkPeriod 的 C7 檢查
    default: return '日別要是工作日、例假、休息日或請假';
  }
}

/** 第二班（一天兩個班別，2026-11-07）：班別要存在、時間不能重疊、合起來最多 3 段；回傳錯誤字串或 null */
export function twoError(shifts, c) {
  if (!c || !c.shift2_id) return null;
  if (!c.shift_id) return '要先選第一個班別才能加第二班';
  const a = shifts[c.shift_id], b = shifts[c.shift2_id];
  if (!b) return '第二班的班別已不存在';
  if (!a) return null;
  try { combineShifts(a, b); return null; } catch (e) { return e.message; }
}

/** 存檔前整理第二班：開始較早的放 shift_id；有錯回 { err }（重疊、超過 3 段、合計超過 DAY_MAX），沒錯回 { cell }。伺服器與示範後端共用 */
export function orderTwo(shifts, c) {
  if (!c || !c.shift2_id) return { cell: Object.assign({}, c, { shift2_id: null }) };
  const base = comboError(c);
  if (base) return { err: base };
  let a = shifts[c.shift_id], b = shifts[c.shift2_id];
  if (!a || !b) return { err: '班別不存在' };
  const cell = Object.assign({}, c);
  const m = (x) => { const [h, mm] = String(x.start).split(':'); return +h * 60 + +mm; };
  if (m(b) < m(a)) {
    cell.shift_id = c.shift2_id; cell.shift2_id = c.shift_id; [a, b] = [b, a];
    // 跟著班別走的欄位一起對調：出差標記（總部）、指定的站（總部選門市班時）
    [cell.trip, cell.trip2] = [c.trip2 || 0, c.trip || 0];
    if ('xst' in c || 'xst2' in c) [cell.xst, cell.xst2] = [c.xst2, c.xst];
  }
  const err = twoError(shifts, cell);
  if (err) return { err };
  const both = cellShift(shifts, cell);
  const mins = shiftMinutes(both);
  if (mins > DAY_MAX) return { err: `兩個班合起來 ${hm(mins)}，一天最多 ${DAY_MAX / H} 小時` };
  // 兩班剛好相連會併成一段（不用中間打卡）：併起來的那一段照單一班別同一條規則——超過 6 小時、休息不到 30 分鐘就不能存。
  // 原本只查重疊、段數、合計 10 小時，10–14＋14–18 這種連續 8 小時沒休息也存得進去（2026-11-10 挑錯 #11；Eason 2026-11-11 照建議）。相連本身仍然可以
  if (!breakOk(both)) return { err: TWO_BREAK_MSG };
  return { cell };
}
/** 兩班連起來那一段超過 6 小時、休息不到 30 分鐘（勞基法 §35）：存檔時的錯誤訊息；已經存在的格子由 checkPeriod 出黃字 V2 */
export const TWO_BREAK_MSG = '兩個班連起來有一段超過 6 小時，休息至少要 30 分鐘（勞基法 §35）：請在其中一班排休息，或把兩班隔開';

/** 一人逐日分鐘：{date: {work, normal, ot}}；照 spec 第 3 節分正常與加班（四週變形：日 10 小時、期 160 小時；每週制：日 8、週 40） */
export function minutesOf(ctx, emp, dates) {
  const out = {};
  let periodNormal = 0;
  const weekNormal = {};
  for (const d of dates) {
    const c = (ctx.days[emp] || {})[d];
    const sh = cellShift(ctx.shifts, c);
    const work = sh ? shiftMinutes(sh) : 0;
    let normal = 0, ot = 0;
    if (work) {
      const t = termAt(ctx.terms, emp, d);
      const ft = !t || t.kind !== 'pt';
      if (c.day_type === 'H') ot = work;
      else {
        normal = Math.min(work, ft ? FT_DAY_NORMAL : PT_DAY_NORMAL);
        ot = work - normal;
        if (ft) {
          const over = Math.max(0, periodNormal + normal - PERIOD_NORMAL);
          normal -= over; ot += over; periodNormal += normal;
        } else {
          const w = Math.floor(diffDays(dates[0], d) / 7);
          const over = Math.max(0, (weekNormal[w] || 0) + normal - WEEK_NORMAL);
          normal -= over; ot += over; weekNormal[w] = (weekNormal[w] || 0) + normal;
        }
      }
    }
    out[d] = { work, normal, ot };
  }
  return out;
}

/** 某天有沒有上班（本期與前期用 days；前期沒有 days 時用 actuals） */
function workedOn(ctx, emp, d) {
  const a = (ctx.actuals && ctx.actuals[emp] || {})[d];
  if (a && ctx.period && d < periodDates(ctx.period)[0]) return { date: d, shift: { start: a.start, end: a.end, break_min: 0 } };   // 前期有實際出勤就以實際為準（GPT 上線前審查 6）
  const c = (ctx.days[emp] || {})[d];
  if (c && c.shift_id) return { date: d, shift: cellShift(ctx.shifts, c) || undefined };
  if (ctx.elsewhere && ctx.elsewhere[emp] && ctx.elsewhere[emp][d]) return { date: d };   // 同一個人在別家店的班（5-8）：只算連續上班，換班間隔看不到時段
  if (c) return null;
  return a ? { date: d, shift: { start: a.start, end: a.end, break_min: 0 } } : null;
}
function hasPrior(ctx, emp, start) {
  for (let i = 1; i <= LOOKBACK; i++) {
    const d = addDays(start, -i);
    if ((ctx.days[emp] || {})[d] || (ctx.actuals && ctx.actuals[emp] || {})[d]) return true;
  }
  return false;
}

/** 國定假日假（L＋國）抵掉哪一個國定假日——計時檢查（ptHolChecks）與正職核定（server/schedule.js dutyHolState，2026-12-26）共用同一套，
 *  跟薪資端 mala-clock-in apps-script/Payroll.gs payHolMovedCore_ 逐天相同（測試有對照）：
 *   先把「排在國定假日當天」的國對掉那天；排在別天的國（moved）依日期先後，抵剩下的國定假日（由早到晚），不管那天有沒有上班。
 *  dates＝整期 28 天、hol＝這個人認的節日表、guo＝採計的 L＋國 日期（由早到晚；計時的上限由呼叫端先截掉）。
 *  回 { moved:[移到別天的國], covered:{ 被抵掉的國定假日: 移到哪一天 } }（移到哪一天＝照先後一對一，只給畫面寫字用；薪資只認「有沒有被抵」） */
export function holMoves(dates, hol, guo) {
  const hols = dates.filter(d => isHoliday(hol, d));
  const moved = guo.filter(d => !hols.includes(d)), covered = {};
  let k = 0;
  for (const d of hols) { if (guo.includes(d) || k >= moved.length) continue; covered[d] = moved[k++]; }
  return { moved, covered };
}
/** 國定假日當天的狀態：'guo'＝當天就排國、'moved'＝假已移到同期別天、'open'＝沒移（當天沒排國、同期也沒有多的國抵它）；不是國定假日＝null */
export function holDayState(dates, hol, guo, d) {
  if (!isHoliday(hol, d)) return null;
  if (guo.includes(d)) return 'guo';
  return holMoves(dates, hol, guo).covered[d] ? 'moved' : 'open';
}

/** 計時的國定假日檢查（門市 checkPeriod、總部 checkSelfPeriod、央廚 checkSelfMonth 共用同一段，2026-11-28 主管「總部也改」「央廚也改」）。
 *  dates＝整期 28 天（T 期，起點同薪資端 payPeriodRange_）；inPeriod＝在職的那幾天；ptMove＝這期開放移假（ptHolMove）。國定假日只認 hol.days（節日當天）。 */
function ptHolChecks(add, e, who, mine, hol, dates, inPeriod, ptMove, guoSet) {
  // 計時國定假日照門市另設表（2026-11-28 主管「吃門市另設表」）：ctx.ptHol[e]＝這個人這期的計時國定假日表（server/holiday-pt-own.js，薪資本店專屬列換成節日當天）；
  //   有就整段改用它（N、C3、C4、C7 都照它），並提醒一行哪幾天跟集團不同；對到兩個另設表分不出來＝照集團並提醒。沒有＝照集團（跟改版前相同）。
  //   另設表開關開了、但還沒從薪資讀到過（hol.pending，Codex 第 3 輪擋項 A）：不知道他的節日表，照集團說的可能跟薪資實付不同 → 這期（T02 起）不下 C3／C4／C7，只提醒一行；讀到後照常
  if (hol && hol.pending && ptMove) { add('C0', 'info', e, null, `${who} 計時國定假日的另設節日表還沒從薪資讀到，這期的國定假日提示（工資加不加倍、國定假日假上限、碰到例休補假）先暫停；讀到後自動恢復`); return; }
  if (hol && hol.own) {
    const o = hol.own, parts = [o.drop.length ? `${o.drop.map(md).join('、')} 不算國定假日` : '', o.add.length ? `${o.add.map(md).join('、')} 算國定假日` : ''].filter(Boolean).join('；');
    add('C0', 'info', e, (o.drop.concat(o.add).sort())[0] || null, `${who} 計時國定假日照薪資〈${o.unit}〉另設的節日表：${parts}（跟集團節日表不同）`);
  } else if (hol && hol.conflict) add('C0', 'info', e, null, `${who} 在薪資對到兩個另設的節日表（${hol.conflict.join('、')}），分不出用哪一個，班表先照集團節日表；請資訊部確認薪資主檔`);
  const hols = inPeriod.filter(d => isHoliday(hol, d));
  const guo = inPeriod.filter(d => mine[d] && mine[d].day_type === 'L' && mine[d].leave === '國');
  if (ptMove) { if (guo.length > hols.length) add('C7', 'block', e, guo[hols.length], `${who} 排了 ${guo.length} 天國定假日假，這期${hols.length ? `只有 ${hols.length} 天國定假日` : '沒有國定假日'}`); }
  else for (const d of guo) if (!isHoliday(hol, d)) add('C7', 'block', e, d, `${who} ${md(d)} 不是國定假日；計時同仁的國定假日假只能排在國定假日當天`);
  // 移走的國定假日假抵哪一天——跟薪資端 mala-clock-in apps-script/Payroll.gs payHolMovedCore_ 同一套（逐天結果要一致，測試有對照）：
  //   本期（28 天，起點同班表 T 期）所有國定假日由早到晚；先把「排在國定假日當天」的國定假日假對掉那天（那天不再被抵），
  //   排在非國定假日的國定假日假（left 個）依日期先後抵剩下的國定假日，不管那天有沒有上班（沒上班的國定假日也會被抵掉）。
  //   被抵掉的國定假日當天上班＝當一般日、不加倍；沒被抵掉的照舊工資加倍。薪資端用整期（不看到職離職）的國定假日清單，這裡跟它一樣。
  //   上限（第 3 條，Codex 第 2 輪擋項 1）：只採計在職日的 L國 依日期先後前 N 筆（N＝在職國定假日數＝hols.length），第 N+1 筆起就是上面 C7 那筆、當作沒排、不抵任何一天。
  //   央廚（soft）C7 只提醒、總部違反照存，多排的班表還是會發布；薪資端 payHolMovedCore_（cap）同樣不採計，C3／C4 的說法才會跟薪資一致。
  const valid = ptMove ? guo.slice(0, hols.length) : [];
  const { moved, covered } = holMoves(dates, hol, valid);      // 沒開放移假（ptMove false）＝valid 空的＝都沒被抵
  const movedTxt = moved.map(md).join('、');
  for (const d of hols) {
    const c = mine[d];
    if (!c) continue;
    if (c.shift_id) {
      if (covered[d]) add('C3', 'info', e, d, `${who} ${md(d)}（${hol.days[d]}）國定假日上班，已把國定假日假移到 ${movedTxt}，這天當一般日、工資不加倍`);
      else add('C3', 'info', e, d, `${who} ${md(d)}（${hol.days[d]}）國定假日上班，要本人同意、工資加倍`);
    } else if ((c.day_type === 'R' || c.day_type === 'H') && !covered[d]) {
      // 計時國定日還是休／例（上線前留下的、開工 Q1＝a）：不自動改，出黃字 C11 請店長點這格改（不擋鎖定）；其他照舊藍字 C4
      if (guoSet && guoSet.has(d)) add('C11', 'warn', e, d, `${who} ${md(d)}（${hol.days[d]}）是國定假日，計時同仁沒上班要排「國定假日假」：請點這格改成國定假日假`);
      else add('C4', 'info', e, d, `${who} ${md(d)}（${hol.days[d]}）剛好是${c.day_type === 'R' ? '例假' : '休息日'}，要另外補一天假`);
    }
  }
}

export function checkPeriod(ctx) {
  const R = [];
  // tone：畫面顏色（只有 C10 帶 'warn'＝黃字但擋鎖定）；沒給就不加這個欄位，其他結果物件跟以前逐位元組相同
  const add = (code, level, emp_id, date, msg, tone) => R.push(tone ? { code, level, emp_id: emp_id || null, date: date || null, msg, tone } : { code, level, emp_id: emp_id || null, date: date || null, msg });
  const dates = periodDates(ctx.period);
  const start = dates[0], end = dates[27];
  const name = {};
  ctx.staff.forEach(s => { name[s.emp_id] = s.name; });
  const hol = ctx.holidays || { days: {} };

  if (hol.validThrough && end > hol.validThrough) add('C5', 'block', null, end, `國定假日表只到 ${hol.validThrough}，要先補上下一年的假日才能鎖定`);

  const noPrior = [];
  // 總部支援（sched-support.js，2026-11-07）：ctx.support＝[{days:{date:格子}}]，只算人數；門市名冊裡對到的支援帳號（st.ext）不做個人規則檢查（班在總部班表檢查）
  const sup = ctx.support || [];
  for (const st of ctx.staff) {
    if (st.ext) {
      // 班表只在主要單位（server/sched-primary.js，2026-11-18 Eason）：這位同仁的班表在別家（st.away），這家不能排他；
      //   這期還留著的舊格子（ctx.awayDays，人數、工時都不算）擋鎖定，請店長清空
      if (st.ext === 'away') {
        const held = Object.keys((ctx.awayDays || {})[st.emp_id] || {}).filter(d => d >= start && d <= end).sort();
        const where = (st.away && st.away.name) || '主要單位';
        if (held.length) add('X2', 'block', st.emp_id, held[0], `${st.name} 的班表在〈${where}〉，這家不能排他的班；這期還留著 ${held.length} 天（${held.slice(0, 4).map(md).join('、')}${held.length > 4 ? ' 等' : ''}），請點那幾格改成「清空」。要來這家上班，請在〈${where}〉選這家的班別`);
        continue;
      }
      // 門市互相支援排班（st.ext==='store'）：這位同仁在別家門市排了支援這一家的班，這一期在這裡已手動排的格子保留不動，列在提醒清單請店長清掉（總部來源 ext===true 維持原樣：不提醒）
      if (st.ext === 'store') {
        const held = dates.filter(d => employed(st, d) && (ctx.days[st.emp_id] || {})[d] && (ctx.days[st.emp_id] || {})[d].shift_id);
        if (held.length) add('X1', 'warn', st.emp_id, held[0], `${st.name} 這期被別家門市排了支援這家店的班，但這裡還有 ${held.length} 天手動排的班（${held.slice(0, 4).map(md).join('、')}${held.length > 4 ? ' 等' : ''}），請點班表上那幾格改成「清空」，不然會重複算人數`);
      }
      continue;
    }
    const e = st.emp_id, who = st.name;
    const mine = ctx.days[e] || {};
    // 本店自己的同仁、其中幾天被別家排了支援這家店的班（st.extDays，2026-11-17）：照本店同仁檢查，只提醒同一天兩邊都排的那幾天
    if (Array.isArray(st.extDays)) {
      const both = st.extDays.filter(d => mine[d] && mine[d].shift_id);
      if (both.length) add('X1', 'warn', e, both[0], `${who} ${both.slice(0, 4).map(md).join('、')}${both.length > 4 ? ' 等' : ''} 被別家排了支援這家店的班，這裡同一天也排了班，請把這裡那${both.length > 1 ? '幾' : ''}格改成「清空」，不然會重複算人數`);
    }
    const inPeriod = dates.filter(d => employed(st, d));
    // 制度別看「這期在職第一天」的身分：期中才報到、身分從報到日起算時，期首那天沒有身分，不能因此整段跳過檢查（2026-10-11 審查）
    const t0 = inPeriod.length ? termAt(ctx.terms, e, inPeriod[0]) : null;
    if (!inPeriod.length) {
      for (const d of dates) if (mine[d] && mine[d].shift_id) add('C6', 'block', e, d, `${who} ${md(d)} 不在職（到職 ${st.hire_date || '—'}、離職 ${st.leave_date || '—'}），不能排班`);
      continue;
    }
    if (inPeriod.some(d => !termAt(ctx.terms, e, d))) { add('S1', 'block', e, start, `${who} 還沒設定正職或計時`); continue; }
    const fullPeriod = inPeriod.length === 28;
    const kinds = new Set(inPeriod.map(d => (termAt(ctx.terms, e, d) || {}).kind));
    if (kinds.size > 1) { add('S2', 'block', e, start, `${who} 這期中間從${t0 && t0.kind === 'pt' ? '兼職（計時）' : '正職'}改了身分，身分變更請從某一期的第一天開始生效`); continue; }
    const mins = minutesOf(ctx, e, dates);
    // 國定假日這段看的身分：總部自填（checkSelfPeriod）其他規則都當正職，只有這段計時要照計時（ctx.holPt，2026-11-28 主管「總部也改」）
    const holKind = ctx.holPt && ctx.holPt[e] ? 'pt' : (t0 && t0.kind);
    // 這個人認的節日表（2026-12-25 主管裁示第 1 題甲）：正職＝hol（SUB 開＝補假日版）；計時＝holOf（節日當天；SUB 關著＝跟改版前一樣 ptHol[e] || hol）
    const holE = holKind === 'pt' ? holOf(ctx, e, true) : hol;

    // 合法組合、到職離職、班別存在、日別沒填（沒排的天數每人只列一條，從第一天標起）
    const blank = inPeriod.filter(d => !mine[d]);
    if (blank.length) add('V1', 'block', e, blank[0], `${who} 有 ${blank.length} 天還沒排（從 ${md(blank[0])} 起）`);
    for (const d of dates) {
      const c = mine[d];
      if (!employed(st, d)) { if (c && c.shift_id) add('C6', 'block', e, d, `${who} ${md(d)} 不在職（到職 ${st.hire_date || '—'}、離職 ${st.leave_date || '—'}），不能排班`); continue; }
      if (!c) continue;
      const err = comboError(c, hol, d);
      if (err) { add('V0', 'block', e, d, `${who} ${md(d)}：${err}`); continue; }
      // 平日國定假日／補假日排成例假或休息日（開關開著才看）：擋在存檔時，這裡只對「開關打開前就存進去的格子」出黃字提醒、不擋鎖定；
      //   自動排班把 H1 當「擋」（auto.js hard）。同一天在別家店有班（ctx.elsewhere，T02 起）的不算：他那天在上班，這家只能標休
      //   計時只看平日的節日當天（第 5 題甲，holRHError 第 5 個參數；正職照舊）
      if (ctx.holNoRH && !(ctx.elsewhere && ctx.elsewhere[e] && ctx.elsewhere[e][d])) { const hr = holRHError(c, holE, d, who, holKind === 'pt'); if (hr) add('H1', 'warn', e, d, hr); }
      if (c.day_type === 'W' && !c.shift_id) add('V1', 'block', e, d, `${who} ${md(d)} 是工作日但沒有排班`);
      if (c.shift_id && !ctx.shifts[c.shift_id]) add('V0', 'block', e, d, `${who} ${md(d)} 的班別已不存在`);
      const e2 = twoError(ctx.shifts, c);
      if (e2) add('V0', 'block', e, d, `${who} ${md(d)}：${e2}`);
      // 修正前就存進去的「兩班相連、連續超過 6 小時沒休息」：只提醒不擋（新的存不進去，見 orderTwo）
      else if (c.shift2_id) { const both = cellShift(ctx.shifts, c); if (both && both.two && !breakOk(both)) add('V2', 'warn', e, d, `${who} ${md(d)}：${TWO_BREAK_MSG}`); }
    }

    // 單日總工時（兩種制度都擋 DAY_MAX＝10 小時）；T02 起同一天別家店的班也加進來（ctx.elsewhereMin，2026-11-14 Eason：跨店合計）
    for (const d of dates) {
      const xs = (ctx.elsewhereMin && ctx.elsewhereMin[e] && ctx.elsewhereMin[e][d]) || null;
      const total = mins[d].work + (xs && mins[d].work ? xs.min : 0);
      if (total <= DAY_MAX) continue;
      if (!xs || !mins[d].work) add('F4', 'block', e, d, `${who} ${md(d)} 一天 ${hm(mins[d].work)}，超過 ${DAY_MAX / H} 小時`);
      else add('F4', 'block', e, d, `${who} ${md(d)} 本店 ${hm(mins[d].work)}＋${xs.where.map((w) => `${w.store} ${hm(w.min)}`).join('＋')}，一天 ${hm(total)}，超過 ${DAY_MAX / H} 小時`);
    }

    // 連續上班（跨期接續；沒有前期資料就從本期起算並提醒）
    if (!hasPrior(ctx, e, start) && inPeriod[0] === start) noPrior.push(who);
    let run = 0;
    for (let i = LOOKBACK; i >= 1; i--) run = workedOn(ctx, e, addDays(start, -i)) ? run + 1 : 0;
    let told = false, reviewed = false;                                                  // 同一段連續上班只報一次（前期已連上很多天時，本期第一天就要擋）
    for (const d of dates) {
      run = workedOn(ctx, e, d) ? run + 1 : 0;
      if (!run) { told = false; reviewed = false; continue; }
      const t = termAt(ctx.terms, e, d);
      if (!t || told) continue;
      if (t.kind === 'ft' && run >= 13) { add('F6', 'block', e, d, `${who} 到 ${md(d)} 已連續上班 ${run} 天，最多 12 天`); told = true; }
      if (t.kind === 'pt' && run >= 7) { add('P3', 'block', e, d, `${who} 到 ${md(d)} 已連續上班 ${run} 天，一定要休一天`); told = true; }
      // 計時連上第 6 天（Eason 2026-11-11：「計時在第六天出勤要是休息日加班，第七天出勤要擋」；取代 2026-11-09 的「休息日出勤也算有排班、第 6 天一律擋」）：
      //   T02 起第 6 天排成一般工作日＝擋，只能排成休息日出勤（P2 提醒要付加班費）；第 7 天不管哪一種都由上面的 P3 擋。
      //   T02 前照舊：排成一般工作日只提醒（P7），已排成「休息日出勤」的由 P2 提醒
      if (t.kind === 'ft' && run >= 7 && run <= 12 && start >= RULES5_FROM && !reviewed) { add('F9', 'warn', e, d, `${who} 到 ${md(d)} 連續上班 ${run} 天，7～12 天要部門主管覆核，鎖定時要確認已取得同意`); reviewed = true; }
      if (t.kind === 'pt' && run === PT_OT_RUN && mine[d] && mine[d].day_type === 'W' && start >= RULES5_FROM) { add('P8', 'block', e, d, `${who} 到 ${md(d)} 連排 ${run} 天，計時最多連排 5 天（第 6 天只能排成休息日出勤）`); continue; }
      if (t.kind === 'pt' && run === PT_OT_RUN && mine[d] && mine[d].day_type === 'W') add('P7', 'warn', e, d, `${who} ${md(d)} 是連續上班第 ${PT_OT_RUN} 天，這天算休息日加班（要付加班費）：請改成「班別（休息日出勤）」`);
    }

    // 換班間隔 MIN_GAP＝11 小時（跨期也比）
    let lastShift = null;                                              // 上一個實際的班（跨夜班可能隔一天才接下一班，GPT 上線前審查 8）
    for (let i = 3; i >= 1; i--) { const w = workedOn(ctx, e, addDays(start, -i)); if (w && w.shift) lastShift = w; }
    for (const d of dates) {
      const cur = workedOn(ctx, e, d);
      if (!cur || !cur.shift) continue;
      if (lastShift && lastShift.shift) {
        const g = gapMinutes(lastShift.date, lastShift.shift, d, cur.shift);
        if (g < MIN_GAP) add('C1', 'block', e, d, `${who} ${md(lastShift.date)} 下班到 ${md(d)} 上班只隔 ${hm(Math.max(0, g))}，至少要 ${MIN_GAP / H} 小時`);
      }
      lastShift = cur;
    }

    // 國定假日（Eason 2026-10-12）：正職預設國定假日照常上班，同一期另排一天「國定假日假」（L＋國，可排在任何一天）；
    //   國定假日假天數＝本期在職的國定假日天數。排不夠只提醒（當天出勤要給雙倍薪資），排太多擋。
    //   計時（Eason 2026-11-28）：T02（PT_HOL_MOVE_FROM）起也能把國定假日假移到同期別天，上限同正職（多了擋 C7），但排少了不提醒（沒有 C8）；
    //   移走後原國定假日當天上班當一般日、不加倍。T01 以前維持原規則：國定假日假只能排在國定假日當天，當天上班提醒工資加倍、碰到例休提醒補假。
    //   國定假日：正職認 hol（SUB 開、T04 起＝補假日版）；計時一律認節日當天（holE，2026-12-25 主管裁示第 1 題甲），不認補假日。
    const hols = inPeriod.filter(d => isHoliday(hol, d));
    const guo = inPeriod.filter(d => mine[d] && mine[d].day_type === 'L' && mine[d].leave === '國');
    const guoSet = ptGuoDays(ctx, e);                                     // 計時國定日（開關關＝空集合，下面 C10／C11 都不會出）
    const ptMove = holKind === 'pt' && ptHolMove(start);
    if (holKind === 'ft') {
      if (guo.length > hols.length) add('C7', 'block', e, guo[hols.length], `${who} 排了 ${guo.length} 天國定假日假，這期${hols.length ? `只有 ${hols.length} 天國定假日` : '沒有國定假日'}`);
      else if (guo.length < hols.length) add('C8', 'warn', e, hols[0], `${who} 本期有 ${hols.length - guo.length} 天國定假日假還沒排；國定假日（${hols.map(d => `${md(d)} ${hol.days[d]}`).join('、')}）當天出勤要給雙倍薪資`);
    } else ptHolChecks(add, e, who, mine, holE, dates, inPeriod, ptMove, guoSet);

    // 制度別：正職四週變形、計時每週制
    if (t0 && t0.kind === 'ft') {
      if (!blank.length) {                                               // 還沒排完的人先只提示「還沒排」，不重複列例休天數
        // 到職或離職落在期內：依在職天數比例（每 14 天在職至少 2 天例假、滿 7 天至少 1 天；例＋休 至少 在職天數×8/28、不足一天不計＝ftRestNeed）
        for (const [half, label] of [[dates.slice(0, 14), '前兩週'], [dates.slice(14), '後兩週']]) {
          const inH = half.filter(d => employed(st, d));
          const need = inH.length >= 14 ? 2 : inH.length >= 7 ? 1 : 0;
          const r = inH.filter(d => mine[d] && mine[d].day_type === 'R').length;
          if (r < need) add('F1', 'block', e, half[0], `${who} ${label}${inH.length < 14 ? `（在職 ${inH.length} 天）` : ''}只有 ${r} 天例假，至少要 ${need} 天`);
        }
        const needRH = ftRestNeed(inPeriod.length);
        const rh = inPeriod.filter(d => mine[d] && (mine[d].day_type === 'R' || mine[d].day_type === 'H')).length;
        if (rh < needRH) add('F2', 'block', e, start, `${who} 這期${fullPeriod ? '' : `（在職 ${inPeriod.length} 天）`}例假加休息日只有 ${rh} 天，至少要 ${needRH} 天`);
      }
      // 總部自填的計時（ctx.ptOne，checkSelfPeriod 帶進來；其他規則照正職）：一週（期別第 1 天起每 7 天）例假最多 1 天（P10），週界與生效日同門市計時
      if (ctx.ptOne && ctx.ptOne[e] && ptOneRest(start)) {
        for (let w = 0; w < 4; w++) {
          const wk = dates.slice(w * 7, w * 7 + 7).filter(d => employed(st, d));
          if (wk.length < 7 || wk.some(d => !mine[d])) continue;
          ptOneRestAdd(add, e, who, mine, wk);
        }
      }
      // 休息日加班每人每期最多 2 天：自動排班自己守，手動排超過只提醒（2026-10-11 Eason 審查決定 3）
      const otDays = inPeriod.filter(d => mine[d] && mine[d].day_type === 'H' && mine[d].shift_id);
      if (otDays.length > FT_OT_MAX) add('F8', 'warn', e, otDays[FT_OT_MAX], `${who} 這期排了 ${otDays.length} 天休息日加班，超過每期 ${FT_OT_MAX} 天（要付加班費）`);
      const normal = dates.reduce((a, d) => a + (mine[d] && mine[d].day_type === 'W' ? Math.min(mins[d].work, FT_DAY_NORMAL) : 0), 0);
      if (normal > PERIOD_NORMAL) add('F5', 'info', e, end, `${who} 這期正常工時 ${hm(normal)}，超過 160 小時的部分要付加班費`);
      // 請假（特休、事假、病假…）與國定假日放假一天算 8 小時；補休不算（Eason 2026-10-11：補休是用掉之前的加班，不能再抵這期的目標工時）
      const credit = dates.reduce((a, d) => a + mins[d].normal + (mine[d] && mine[d].day_type === 'L' && mine[d].leave !== '補' ? LEAVE_MIN : 0), 0);
      const target = t0.target_min == null ? PERIOD_NORMAL : t0.target_min;
      if (fullPeriod && !blank.length && credit < target) add('F7', 'warn', e, end, `${who} 這期只排到 ${hm(credit)}，目標 ${hm(target)}，還差 ${hm(target - credit)}`);
    } else if (t0) {
      for (let w = 0; w < 4; w++) {
        const wk = dates.slice(w * 7, w * 7 + 7).filter(d => employed(st, d));
        if (wk.length < 7 || wk.some(d => !mine[d])) continue;
        const rs = wk.filter(d => mine[d] && mine[d].day_type === 'R').length;
        const hs = wk.filter(d => mine[d] && mine[d].day_type === 'H');
        // 這週有計時國定日排了國定假日假（design-v2 R23–R25）：原本的 P1／P2「擋」一條換一條改出 C10（擋、畫面黃字 tone:'warn'），擋的條數跟現行一樣。
        //   法規判斷不變：國定假日假不算休息日、也不算例假；少哪一天由店長自己挑（系統不替他拿掉班）
        const gw = wk.filter((d) => guoSet.has(d) && mine[d].day_type === 'L' && mine[d].leave === '國');
        const ghol = holOf(ctx, e, true);
        const gwhy = gw.length ? `（${gw.map((d) => `${md(d)} ${ghol.days[d]}`).join('、')}已排國定假日假）` : '';
        if (rs > 1 && ptOneRest(start)) ptOneRestAdd(add, e, who, mine, wk);
        if (rs < 1) { if (gw.length) add('C10', 'block', e, wk[0], `${who} ${md(wk[0])}～${md(wk[6])}：這週還要再排一天例假${gwhy}`, 'warn'); else add('P1', 'block', e, wk[0], `${who} ${md(wk[0])} 這週沒有例假`); }
        if (!hs.length) { if (gw.length) add('C10', 'block', e, wk[0], `${who} ${md(wk[0])}～${md(wk[6])}：這週還要再排一天休息日${gwhy}`, 'warn'); else add('P2', 'block', e, wk[0], `${who} ${md(wk[0])} 這週沒有休息日`); }
        hs.filter(d => mine[d].shift_id).forEach(d => add('P2', 'warn', e, d, `${who} ${md(d)} 休息日出勤，要付加班費`));
        const wn = wk.reduce((a, d) => a + (mine[d] && mine[d].day_type === 'W' ? Math.min(mins[d].work, PT_DAY_NORMAL) : 0), 0);
        if (wn > WEEK_NORMAL) add('P5', 'warn', e, wk[0], `${who} ${md(wk[0])} 這週上班 ${hm(wn)}，超過 40 小時的部分算加班`);
      }
      for (const d of dates) if (mins[d].work > PT_DAY_NORMAL && mins[d].work <= DAY_MAX && mine[d].day_type !== 'H') add('P4', 'warn', e, d, `${who} ${md(d)} 上班 ${hm(mins[d].work)}，超過 8 小時的部分算加班`);
      const total = dates.reduce((a, d) => a + mins[d].work, 0);
      const cap = ptCapMin(ctx.terms, e, dates, inPeriod[0]);              // 期中改目標工時照天數比例分段（2026-10-28）
      if (cap != null && total > cap) add('P6', 'warn', e, end, `${who} 這期排了 ${hm(total)}，超過上限 ${hm(cap)}`);
    }

    // 計時每 7 天至少 2 天沒排班（1-13）：休息日出勤不算進這 5 天（Eason 2026-11-11 改回；11-09 曾改成也算）
    if (start >= RULES5_FROM && t0 && t0.kind === 'pt') {
      for (const d of inPeriod) {
        let n = 0;
        for (let i = 0; i < PT_WIN_DAYS; i++) { const c = (ctx.days[e] || {})[addDays(d, -i)]; if (c && c.shift_id && c.day_type === 'W') n++; }
        if (n > PT_WIN_MAX) { add('P9', 'block', e, d, `${who} 到 ${md(d)} 前 7 天排了 ${n} 天班，每 7 天至少要 2 天沒排班`); break; }
      }
    }
    // 加班上限只看 28 天週期（4-17，Eason 2026-11-08 選定；法定上限是曆月，已告知風險）
    if (start >= RULES5_FROM) {
      const tot = dates.reduce((a, d) => a + mins[d].ot, 0);
      if (tot >= MONTH_OT) add('C2', 'block', e, null, `${who} 這一期加班 ${hm(tot)}，已滿上限 46 小時，要減少加班才能鎖定`);
      else if (tot > MONTH_OT_WARN) add('C9', 'warn', e, null, `${who} 這一期加班 ${hm(tot)}，超過 36 小時（上限 46 小時）`);
    }
    // T02 以前（T00、T01 各自落在同一個曆月）：這一期的加班超過 46 小時擋、超過 36 小時警告（Eason 2026-10-27）；RULES5_FROM 起見上面。
    // 加班上限只看當期（Eason 2026-11-11）：不再加「同一個月、別期日子」的加班（原本 T01 會把 T02 的 11/29、11/30 算進 11 月）
    const byMonth = {};
    if (start < RULES5_FROM) for (const d of dates) { const m = d.slice(0, 7); byMonth[m] = (byMonth[m] || 0) + mins[d].ot; }
    for (const m in byMonth) {
      const tot = byMonth[m];
      if (tot > MONTH_OT) add('C2', 'block', e, null, `${who} ${+m.slice(5)} 月加班 ${hm(tot)}，超過上限 46 小時，要減少加班才能鎖定`);
      else if (tot > MONTH_OT_WARN) add('C9', 'warn', e, null, `${who} ${+m.slice(5)} 月加班 ${hm(tot)}，超過 36 小時（上限 46 小時）`);
    }

    // 可上班別、指定
    for (const d of dates) {
      const c = mine[d];
      const t = termAt(ctx.terms, e, d);
      const al = allowedList(t, ctx.holidays, d);
      for (const sid of cellShiftIds(c)) if (al.length && !isExtId(sid) && !al.includes(sid))      // 支援別家門市的班不受本店「只能上的班」限制
        add('D3', 'block', e, d, `${who} ${isRedDay(ctx.holidays, d) && t.allowed_shifts_hol && t.allowed_shifts_hol.length ? '假日' : ''}不能上${(ctx.shifts[sid] || {}).name || sid}（${md(d)}）`);
      const p = (ctx.pins && ctx.pins[e] || {})[d];
      if (!p || !c) continue;
      if (p.kind === 'off' && c.shift_id) add('D4', 'block', e, d, `${who} ${md(d)} 指定休假，卻排了班`);
      if (p.kind === 'work' && !c.shift_id) add('D4', 'block', e, d, `${who} ${md(d)} 指定上班，卻沒有排班`);
      if (p.kind === 'shift' && !cellShiftIds(c).includes(p.shift_id)) add('D4', 'block', e, d, `${who} ${md(d)} 指定上${(ctx.shifts[p.shift_id] || {}).name || p.shift_id}，卻排了別的`);
    }

    // 備援這期被自動叫來補的日子（手動排、指定上班／班別的不算）：放進提醒清單，重新整理也看得到（2026-10-28）
    const bkDays = dates.filter(d => mine[d] && mine[d].shift_id && backupAt(ctx.terms, e, d) && mine[d].source !== 'manual' && mine[d].source !== 'pin' && ((ctx.pins && ctx.pins[e] || {})[d] || {}).kind !== 'work');   // 手動排、指定的不算補位
    if (bkDays.length) add('B1', 'info', e, null, `候補 ${who} 這期排了 ${bkDays.length} 天（${bkDays.map(md).join('、')}），是其他同仁排不開時補的`);
  }

  if (noPrior.length) add('N0', 'info', null, null, `${noPrior.length === ctx.staff.length ? '全部同仁' : noPrior.join('、')}沒有前期出勤資料，連續上班天數與兩班之間的休息時間從本期第 1 天開始算`);

  // 人力需求、不同班配對
  for (const d of dates) {
    const need = (ctx.demand || {})[d] || {};
    const count = {};
    const onShift = {};
    for (const st of ctx.staff) {
      if (!employed(st, d)) continue;                                  // 不在職的人就算格子有班也不算人力
      const c = (ctx.days[st.emp_id] || {})[d];
      for (const sid of cellShiftIds(c)) { if (isExtId(sid)) continue; count[sid] = (count[sid] || 0) + 1; (onShift[sid] = onShift[sid] || []).push(st.emp_id); }      // 一天兩班：兩個班各算一人次；支援別家門市的班不算本店人數（門市互相支援排班）
    }
    for (const x of sup) for (const sid of cellShiftIds(x.days[d])) count[sid] = (count[sid] || 0) + 1;
    for (const sid in need) {
      const n = count[sid] || 0, sh = (ctx.shifts[sid] || {}).name || sid;
      if (n < need[sid].min) add('D1', 'warn', null, d, `${md(d)} ${sh}缺 ${need[sid].min - n} 人`);
      if (need[sid].max != null && n > need[sid].max) add('D2', 'warn', null, d, `${md(d)} ${sh}多了 ${n - need[sid].max} 人`);
    }
    for (const [a, b] of (ctx.pairs || [])) {
      for (const sid in onShift) if (onShift[sid].includes(a) && onShift[sid].includes(b))
        add('D5', 'warn', a, d, `${name[a] || a} 和 ${name[b] || b} ${md(d)} 排在同一班`);
    }
  }

  // 工作站別（station-spec §4、§11）：店裡沒有任何使用中的站就不跑。只提醒（warn），不擋鎖定。
  // 原本的 T1「還有 N 個上班日沒選站」2026-11-01 Eason 拿掉：沒選站不列入提醒（班表上沒選站本來就是空白）
  const stations = ctx.stations || {};
  if (Object.values(stations).some(x => x.active)) {
    // T2 站別缺人：每天一條彙總；只看使用中的站（停用站的需求列保留但不提醒）；沒選站的人不算進任何站
    for (const d of dates) {
      const need = (ctx.stationNeed || {})[d] || {};
      const count = {};
      for (const st of ctx.staff) {
        const c = employed(st, d) ? localCell((ctx.days[st.emp_id] || {})[d]) : null;      // 支援別家門市的班（站別是別家的）不算本店站別人數
        if (c && c.shift_id && c.station_id) count[c.station_id] = (count[c.station_id] || 0) + 1;
        if (c && c.shift2_id && c.station2_id) count[c.station2_id] = (count[c.station2_id] || 0) + 1;      // 第二班各選各的站、各算一人次
      }
      for (const x of sup) { const c = x.days[d]; if (!c) continue; if (c.station_id) count[c.station_id] = (count[c.station_id] || 0) + 1; if (c.shift2_id && c.station2_id) count[c.station2_id] = (count[c.station2_id] || 0) + 1; }
      const lack = Object.keys(need).filter(id => stations[id] && stations[id].active && (count[id] || 0) < need[id])
        .sort((a, b) => (stations[a].sort || 0) - (stations[b].sort || 0) || (a < b ? -1 : 1))
        .map(id => `${stations[id].name} ${need[id] - (count[id] || 0)}`);
      if (lack.length) add('T2', 'warn', null, d, `${md(d)} 缺人：${lack.join('、')}`);
    }
  }
  return R;
}

export const blocks = (results) => results.filter(r => r.level === 'block');

// 總部自填排班（2026-11-03 Eason：總部同仁也照四週變形，一期 28 天，規則照門市正職）：每人當成從頭就是正職，其餘照 checkPeriod。
// ctx：{ period, staff, shifts, days（含前 LOOKBACK 天）, holidays, monthOtMin? }；沒有人力需求、站別、指定、配對；「沒有前期出勤資料」那條不列（同仁自己填，看了只會困惑）
// 國定假日那段例外（2026-11-28 主管「總部也改」）：計時（st.emp_kind＝'pt'）從 PT_HOL_MOVE_FROM（T02）那期起照門市計時——國定假日認節日當天（hol.days）、
//   L國 可排同期別天、上限＝本期在職國定假日數（C7）、排少不提醒（沒有 C8）、移走後原國定假日上班當一般日（C3 寫明）、碰到例休提醒補假（C4）。
//   其他規則（例休、工時、連上）照舊當正職；T01 以前計時也照舊當正職（不變）。holidays 要給整份（days＋gov），C3／C4／C7 只認 days。
export function ptHolKinds(staff, period) {
  const start = periodDates(period)[0], out = {};
  if (!ptHolMove(start)) return out;
  for (const st of staff || []) if (st && st.emp_kind === 'pt') out[st.emp_id] = true;
  return out;
}
export function checkSelfPeriod(ctx) {
  const ft = [{ from_date: '0000-01-01', kind: 'ft', target_min: null, week_min: null, same_days: 0, allowed_shifts: [], allowed_shifts_hol: [], backup: 0 }];
  const terms = {};
  for (const st of ctx.staff) terms[st.emp_id] = ft;
  const ptOne = {};
  for (const st of ctx.staff) if (st && st.emp_kind === 'pt') ptOne[st.emp_id] = true;      // 計時一週一例（P10，PT_ONE_REST_FROM 起；checkPeriod 的正職分支用）
  return checkPeriod(Object.assign({ actuals: {}, demand: {}, pins: {}, pairs: [], monthOtMin: {}, stations: {}, stationNeed: {} }, ctx, { terms, holPt: ptHolKinds(ctx.staff, ctx.period), ptOne }))
    .filter(r => r.code !== 'N0');
}

// ---------------------------------------------------------------------------
// 總部自填排班／央廚固定排班：整月檢查（docs/schedule-hq/spec.md §3.3、§4）。純函式，伺服器（存檔、送出、載入）、央廚固定排班與前端共用。
//
// ctx = {
//   month: 'YYYY-MM',
//   staff: [{ emp_id, name, hire_date?, leave_date? }],
//   shifts: { id: {id,name,start,end,break_min} },
//   days: { emp_id: { 'YYYY-MM-DD': { day_type, shift_id, leave } } }   // 該月全部格子＋前後相鄰日子（跨月的週、換班間隔用；伺服器只放「已送出／已核准」的相鄰月份）
//   holidays: { days: { date: name }, gov?: { off: { date: name } } },      // gov.off＝補假等額外放假日（算國定假日假）
//   from?: 'YYYY-MM-DD'     // 這套排班從哪天起（mode_from）；之前的日子不用選、不檢查整月都要選
//   soft?: true      // 央廚固定排班：只提醒不擋，block 一律降成 warn
// }
// 規則（Q1 推薦版）：以週日到週六為一週，每週至少 1 天例假（R）＋1 天休息日（H，沒排班的）；換班間隔 < 12 小時、單日 > 10 小時＝block（MIN_GAP／DAY_MAX）；
// 每週超過 40 小時＝warn；國定假日上班＝warn（工資加倍）；整月還有沒選的天＝block。
// 跨月的週：相鄰日子沒有資料時不能判斷，只有「剩下沒資料的天數也補不齊」才擋（不然永遠送不出去）。
// 回傳 [{ code, level:'block'|'warn', emp_id, date, msg }]
export function checkSelfMonth(ctx) {
  const R = [];
  const lvl = (l) => (ctx.soft && l === 'block' ? 'warn' : l);
  const add = (code, level, emp_id, date, msg) => R.push({ code, level: lvl(level), emp_id: emp_id || null, date: date || null, msg });
  // ctx.dates：央廚以期（28 天）為單位時直接給日期清單（2026-10-27）；沒給就是 ctx.month 整月
  const dates = ctx.dates ? ctx.dates.slice() : [];
  if (!ctx.dates) for (let d = ctx.month + '-01'; d.slice(0, 7) === ctx.month; d = addDays(d, 1)) dates.push(d);
  const first = dates[0], last = dates[dates.length - 1];
  const hol = ctx.holidays || { days: {} };
  const shifts = ctx.shifts || {};
  const fw = !!ctx.fourWeek && dates.length === 28 && first >= RULES5_FROM;   // 央廚四週檢核（1-4）；照舊只提醒不擋（soft）
  for (const st of ctx.staff) {
    const e = st.emp_id, who = st.name || e;
    const mine = (ctx.days || {})[e] || {};
    const inMonth = dates.filter((d) => employed(st, d));
    if (!inMonth.length) continue;

    // 沒選的天、合法組合、班別存在（只算在職、而且在這套排班起用日（ctx.from）以後的日子）
    const blank = inMonth.filter((d) => !mine[d] && (!ctx.from || d >= ctx.from));
    if (blank.length) add('V1', 'block', e, blank[0], `${who} 有 ${blank.length} 天還沒選（從 ${md(blank[0])} 起）`);
    for (const d of inMonth) {
      const c = mine[d];
      if (!c) continue;
      const err = comboError(c, hol, d);
      if (err) { add('V0', 'block', e, d, `${who} ${md(d)}：${err}`); continue; }
      // 同 checkPeriod H1：開關打開前存的格子只提醒；計時（emp_kind＝pt）只看平日的節日當天（2026-12-25 第 5 題甲；央廚不走 SUB，節日表本來就是原本那份）
      if (ctx.holNoRH) { const pt = st.emp_kind === 'pt'; const hr = holRHError(c, pt ? ((ctx.ptHol && ctx.ptHol[e]) || hol) : hol, d, who, pt); if (hr) add('H1', 'warn', e, d, hr); }
      if (c.day_type === 'W' && !c.shift_id) add('V1', 'block', e, d, `${who} ${md(d)} 是工作日但沒有選班別`);
      if (c.shift_id && !shifts[c.shift_id]) add('V0', 'block', e, d, `${who} ${md(d)} 的班別已不存在`);
      const e2 = twoError(shifts, c);
      if (e2) add('V0', 'block', e, d, `${who} ${md(d)}：${e2}`);
    }

    // 單日超過 DAY_MAX（10 小時）
    for (const d of inMonth) {
      const c = mine[d], sh = cellShift(shifts, c);
      if (sh && shiftMinutes(sh) > DAY_MAX) add('F4', 'block', e, d, `${who} ${md(d)} 一天 ${hm(shiftMinutes(sh))}，超過 ${DAY_MAX / H} 小時`);
    }

    // 換班間隔 MIN_GAP（11 小時，含跨月：月初前、月底後各 3 天的相鄰格）
    let prev = null;
    for (let d = addDays(first, -3); d <= addDays(last, 3); d = addDays(d, 1)) {
      const c = mine[d], sh = cellShift(shifts, c);
      if (!sh) continue;
      if (prev) {
        const g = gapMinutes(prev.date, prev.shift, d, sh);
        if (g < MIN_GAP && (d <= last && d >= first || prev.date >= first && prev.date <= last)) add('C1', 'block', e, d, `${who} ${md(prev.date)} 下班到 ${md(d)} 上班只隔 ${hm(Math.max(0, g))}，至少要 ${MIN_GAP / H} 小時`);
      }
      prev = { date: d, shift: sh };
    }

    if (fw) {
      if (!blank.length) {
        for (const [half, label] of [[dates.slice(0, 14), '前兩週'], [dates.slice(14), '後兩週']]) {
          const inH = half.filter((d) => employed(st, d));
          const need = inH.length >= 14 ? 2 : inH.length >= 7 ? 1 : 0;
          const r = inH.filter((d) => mine[d] && mine[d].day_type === 'R').length;
          if (r < need) add('F1', 'block', e, half[0], `${who} ${label}只有 ${r} 天例假，至少要 ${need} 天`);
        }
        const needRH = ftRestNeed(inMonth.length);
        const rh = inMonth.filter((d) => mine[d] && (mine[d].day_type === 'R' || mine[d].day_type === 'H')).length;
        if (rh < needRH) add('F2', 'block', e, first, `${who} 這期例假加休息日只有 ${rh} 天，至少要 ${needRH} 天`);
      }
      // 連續上班跨期：往前看 LOOKBACK（13）天，同門市 checkPeriod；前期資料給幾天就算幾天（沒資料的日子當沒上班）。
      //   2026-11-17：原本只往前看 3 天，連上 13 天有 4 天以上在前一期就只出「7～12 天覆核」、不出「最多 12 天」
      let run = 0, told = false, reviewed = false;
      for (let d = addDays(first, -LOOKBACK); d <= last; d = addDays(d, 1)) {
        run = mine[d] && mine[d].shift_id ? run + 1 : 0;
        if (!run) { told = false; reviewed = false; continue; }
        if (d < first) continue;
        if (run >= 7 && run <= 12 && !reviewed) { add('F9', 'warn', e, d, `${who} 到 ${md(d)} 連續上班 ${run} 天，7～12 天要部門主管覆核`); reviewed = true; }
        if (run >= 13 && !told) { add('F6', 'block', e, d, `${who} 到 ${md(d)} 已連續上班 ${run} 天，最多 12 天`); told = true; }
      }
    } else {
      // 每週（日～六）至少 1 天例假、1 天休息日；每週超過 40 小時提醒
      const w0 = addDays(first, -weekday(first));
      for (let ws = w0; ws <= last; ws = addDays(ws, 7)) {
        const wk = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
        const known = wk.filter((d) => mine[d]);
        const missing = 7 - known.length;
        const rs = known.filter((d) => mine[d].day_type === 'R').length;
        const hs = known.filter((d) => mine[d].day_type === 'H' && !mine[d].shift_id).length;
        const lack = (rs < 1 ? 1 : 0) + (hs < 1 ? 1 : 0);
        const at = wk.find((d) => d >= first && d <= last);
        if (rs < 1 && missing < lack) add('W1', 'block', e, at, `${who} ${md(wk[0])} 這週沒有例假，每週至少要 1 天例假`);
        const hOt = known.find((d) => d >= first && d <= last && mine[d].day_type === 'H' && mine[d].shift_id);      // 休息日排了加班：照樣不算休息日，但講清楚是哪一天
        if (hs < 1 && missing < lack) add('W2', 'block', e, hOt || at, hOt ? `${who} ${md(hOt)} 休息日加班（要付加班費），${md(wk[0])} 這週就沒有休息日了` : `${who} ${md(wk[0])} 這週沒有休息日，每週至少要 1 天休息日`);
        const mins = known.reduce((a, d) => { const sh = cellShift(shifts, mine[d]); return a + (sh ? shiftMinutes(sh) : 0); }, 0);
        if (mins > WEEK_NORMAL) add('W3', 'warn', e, at, `${who} ${md(wk[0])} 這週排了 ${hm(mins)}，超過 40 小時的部分算加班`);
      }
    }

    // 央廚計時（emp_kind＝'pt'）一週例假最多 1 天（P10，跟門市 P10 同一句）：一週＝週日到週六（跟上面 W1／W2 同一個切法；央廚的 T 期從週日開始，剛好等於期別每 7 天一週）；
    //   整週 7 天都在職、格子都已填才看；生效＝這一週的第一天 ≥ PT_ONE_REST_FROM（T03＝2026-12-27 起，不追溯）。央廚 soft：block 降成提醒
    if (st.emp_kind === 'pt') {
      for (let ws = addDays(first, -weekday(first)); ws <= last; ws = addDays(ws, 7)) {
        if (!ptOneRest(ws)) continue;
        const wk = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
        if (wk.some((d) => !employed(st, d) || !mine[d])) continue;
        ptOneRestAdd(add, e, who, mine, wk);
      }
    }

    // 休息日加班超過 FT_OT_MAX 天（同門市正職 F8，只提醒）
    const otDays = inMonth.filter((d) => mine[d] && mine[d].day_type === 'H' && mine[d].shift_id);
    if (otDays.length > FT_OT_MAX) add('F8', 'warn', e, otDays[FT_OT_MAX], `${who} 這期排了 ${otDays.length} 天休息日加班，超過每期 ${FT_OT_MAX} 天（要付加班費）`);

    // 央廚計時（2026-11-28 主管「央廚也改」）：T02 起、而且這次檢查剛好是一整期（28 天、從 T 期第一天開始＝薪資端 payPeriodRange_ 的期）→ 照門市計時（ptHolChecks）：
    //   認節日當天、L國 可移同期別天、多排 C7（央廚 soft 降成提醒）、排少不提醒、C3 寫明加不加倍、C4 碰到例休提醒補假。以整月檢查（舊網站 month）時維持下面原規則。
    if (st.emp_kind === 'pt' && ctx.dates && dates.length === 28 && dayIndex(first) === 0 && ptHolMove(first)) { ptHolChecks(add, e, who, mine, (ctx.ptHol && ctx.ptHol[e]) || hol, dates, inMonth, true); continue; }
    // 國定假日（含補假）上班：提醒工資加倍（同門市 C8）；「國定假日假」只能排在國定假日或補假當天（同門市 C7）。正職、T01 以前、計時以整月檢查時照這段
    for (const d of inMonth) {
      const c = mine[d];
      const hn = holName(hol, d);
      if (c && c.shift_id && hn) add('C8', 'warn', e, d, `${who} ${md(d)}（${hn}）國定假日上班，工資要加倍`);
      if (c && c.day_type === 'L' && c.leave === '國' && !hn) add('C7', 'block', e, d, `${who} ${md(d)} 不是國定假日或補假，不能排國定假日假`);
    }
  }
  return R;
}
