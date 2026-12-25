// 門市排班改認「補假日」（節日表只留一份，第 4 個改動；2026-11-24 主管第 1 題選 A）。純函式，伺服器（require(esm)）與測試共用。
//
// 規則：國定假日落在週末時，門市排班的「國定假日」改認人事行政總處行事曆的補假日（跟薪資「國定假日加發日」同一套），
//   例：2027 春節 2/6（六）、2/7（日）不再算國定假日，改由 2/9（二）、2/10（三）補假日算。
//   門市排班的「國定假日清單」＝薪資加發日：
//     (1) 平日的節日當天（days 裡週一～週五的日子）
//     (2) 每一個補假日（gov.off 備註有「補假」的日子；配得到週末節日就叫「春節補假」，配不到照原檔叫「補假」）
//     (3) 落在週末、又配不到補假日的節日當天（照薪資：沒有補假就還是那天）
//   配對規則照 Payroll.gs payHolidayDoublePlan／server/holiday-master.js doublePlan＋yearPlan：逐年、節日照日期排序，
//   週末節日挑「前後 7 天內、還沒被用掉、距離最近」的補假日（同距離取清單裡先出現的：當年的補假在前、前一年 12/25 以後的補假在後）。
//   調整放假（公務員彈性放假）不算（第 6 題維持現在）。
// 用法：伺服器在開關 SCHED_HOL_SUB 開著、而且這一期第一天 >= HOL_SUB_FROM（又不是開關打開前就鎖定的期）時，
//   把 ctx.holidays 換成 subView(holidays)：days 換成上面的清單，其他欄位（validThrough、gov）原樣。
//   rules.js、auto.js、board.js 都只讀 days，所以規則、自動排班、畫面標「國」一起換，程式不用各改一處。
import { weekday } from './period.js';

/** 新規則從這一期（第一天）起算：T04＝2027-01-24（含 2027 春節；它之前的每一期兩種認法的日子完全相同，見測試） */
export const HOL_SUB_FROM = '2027-01-24';

const COMP_RE = /補假/;                         // 同 Payroll.gs PAY_HOL_COMP
const WD = '日一二三四五六';
const dn = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400e3;
const isWeekend = (d) => { const w = weekday(d); return w === 0 || w === 6; };
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;

/**
 * 從 holidays.json（days＋gov.off）算出門市排班的國定假日清單。
 * 回 { days: { date: 名稱 }, moved: { 週末節日: { to: 補假日, name: 節日名稱 } } }
 */
export function substituteDays(hol) {
  const named = (hol && hol.days) || {};
  const off = (hol && hol.gov && hol.gov.off) || {};
  const comps = Object.keys(off).filter((d) => COMP_RE.test(off[d] || '')).sort();
  const years = [...new Set(Object.keys(named).concat(Object.keys(off)).map((d) => d.slice(0, 4)))].sort();
  const days = {}, moved = {};
  for (const y of years) {
    const hs = Object.keys(named).filter((d) => d.slice(0, 4) === y).sort();
    const pool = comps.filter((d) => d.slice(0, 4) === y);
    // 元旦那週的週末節日可以配前一年 12/25 以後的補假（例：元旦逢週六，補假在前一年 12/31）；前一年不在表裡就不配
    if (hs.some((d) => d.slice(5) <= '01-07')) pool.push(...comps.filter((d) => d.slice(0, 4) === String(+y - 1) && d.slice(5) >= '12-25'));
    const used = {};
    for (const h of hs) {
      if (!isWeekend(h)) { days[h] = named[h]; continue; }
      let best = null;
      for (const c of pool) { if (used[c]) continue; const g = Math.abs(dn(c) - dn(h)); if (g <= 7 && (!best || g < best.g)) best = { c, g }; }
      if (best) { used[best.c] = true; moved[h] = { to: best.c, name: named[h] }; } else days[h] = named[h];
    }
  }
  const inv = {};
  for (const h of Object.keys(moved)) inv[moved[h].to] = moved[h].name;
  for (const c of comps) {
    let name = inv[c] ? inv[c] + '補假' : '';
    // 12/31 的補假配的是下一年元旦（逢週六），下一年還沒進表時照 holiday-master.js 比對清單的寫法標出來
    if (!name && c.slice(5) === '12-31' && weekday(`${+c.slice(0, 4) + 1}-01-01`) === 6) name = '開國紀念日補假';
    days[c] = name || off[c];
  }
  const sorted = {};
  for (const d of Object.keys(days).sort()) sorted[d] = days[d];
  return { days: sorted, moved };
}

/** 門市排班用的節日表（新規則）：days 換成補假日版本，多帶 sub（畫面標題用）；其他欄位原樣 */
export function subView(hol) {
  const s = substituteDays(hol);
  return Object.assign({}, hol, { days: s.days, sub: { from: HOL_SUB_FROM, moved: s.moved } });
}

/** 新規則下週末節日那一天的說明（班表日期標題滑過時顯示）：「春節（逢週六，改在 2/9 補假）」；不是就回 '' */
export function movedNote(hol, d) {
  const m = hol && hol.sub && hol.sub.moved && hol.sub.moved[d];
  return m ? `${m.name}（逢週${WD[weekday(d)]}，改在 ${md(m.to)} 補假）` : '';
}

/** 班表畫面日期標題與當天摘要「國」是整欄共用、維持正職的看法；正職與計時認的日子不同時（SUB 換表、伺服器有帶 holidaysPt）補一句計時的情況
 *  （2026-12-25 主管第 1 題甲）。holPt＝D.holidaysPt（沒帶＝開關關著、兩邊同一份）→ 回空字串，畫面輸出跟改版前完全相同 */
export function ptNote(hol, holPt, d) {
  if (!holPt || !hol) return '';
  const ft = hol.days && hol.days[d], pt = holPt.days && holPt.days[d];
  if (ft && !pt) return '計時同仁照節日當天，這天是一般日';
  if (!ft && pt) return `計時同仁：這天是國定假日（${pt}）`;
  return '';
}
/** 把計時那句接在原本的說明後面（原本沒有字就只放這一句；沒有計時句＝原樣回傳） */
export const withPtNote = (base, note) => (note ? (base ? base + '。' : '') + note : base);
