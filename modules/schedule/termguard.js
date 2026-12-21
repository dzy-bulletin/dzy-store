// 身分開始日防呆（2026-12-21）：同仁「最早那筆身分」的開始日晚於報到日，報到日～開始日前一天就沒有身分，自動排班排不出來。
// 起因：店長第一次存身分時把「身分從哪天開始」填成當天，這一期前面幾天沒身分，檢查清單一直紅字，店長以為存檔失敗，最早那筆又不能改開始日、不能刪。
// 純函式（畫面 staff.js、檢查清單 checklist.js、單元測試共用）。報到日早於 FIRST_OPEN（10/4）的人，系統從 10/4 才開放，所以一律以 FIRST_OPEN 起算。
import { addDays, FIRST_OPEN } from './period.js';
import { employed } from './rules.js';

const md = (d) => `${+String(d).slice(5, 7)}/${+String(d).slice(8, 10)}`;       // 2026-12-21 → 12/21
export const termMd = md;
const startOf = (hire) => (hire && hire > FIRST_OPEN ? hire : FIRST_OPEN);       // 沒報到日 → 呼叫端自己先擋掉

/** 存檔前：這次存的身分會不會讓報到日～開始日前一天沒有身分？
 *  hire＝報到日（沒填＝不提醒）、from＝這次的開始日（空白＝一直都是＝不提醒）、
 *  terms＝這個人已有的身分清單、editing＝正在改的那筆的開始日（新增一筆給 null；改掉的那筆不算「已有更早的」）。
 *  回 { from, hire, gapTo, text }；不用提醒回 null。 */
export function termFromWarn({ hire, from, terms, editing }) {
  if (!hire || !from) return null;
  if (from <= startOf(hire)) return null;                                          // 等於或早於報到日（含空白、早於 10/4 的舊資料）
  const older = (terms || []).some((x) => x.from_date !== editing && x.from_date < from);
  if (older) return null;                                                          // 已有更早的身分：這筆只是中途換設定
  const gapTo = addDays(from, -1);
  return { from, hire, gapTo, text: `身分從 ${md(from)} 開始，但報到日是 ${md(hire)}：${md(startOf(hire))}～${md(gapTo)} 這段沒有身分，自動排班會排不出來。\n通常開始日留空白（＝一直都是）或填報到日。確定要從 ${md(from)} 開始嗎？` };
}

/** 已經存成這樣的人：最早那筆身分的開始日晚於報到日，而且這一期（dates）有在職的日子落在缺口裡。
 *  沒有任何身分的人回 null（那是「完全沒設」，照舊顯示）。
 *  回 { from（最早那筆開始日）、gapFrom、gapTo、suggest（建議新增的開始日）、text（卡片紅字）、short（檢查清單括號）、tag（列表小標籤）}。
 *  建議日＝報到日與這期第一天取較晚者（前端看不到別期有沒有鎖定，已鎖定的期間伺服器會擋、要先解鎖）。 */
export function termLateInfo(st, terms, dates) {
  const list = (terms && terms[st.emp_id]) || [];
  if (!st.hire_date || !list.length || !dates || !dates.length) return null;
  const first = list.reduce((a, x) => (x.from_date < a ? x.from_date : a), list[0].from_date);
  const hireEff = startOf(st.hire_date);
  if (first <= hireEff) return null;
  if (!dates.some((d) => d < first && employed(st, d))) return null;               // 這期沒有日子落在缺口：不用提
  const gapTo = addDays(first, -1);
  const suggest = hireEff > dates[0] ? hireEff : dates[0];
  return { from: first, gapFrom: hireEff, gapTo, suggest,
    short: `${md(first)} 才開始有身分`, tag: `身分 ${md(first)} 才開始`,
    text: `${md(hireEff)}～${md(gapTo)} 沒有身分：按「＋ 新增一筆」，開始日填 ${md(suggest)}（${suggest === dates[0] ? '這期第一天；' : '報到日；'}已鎖定的期間要先解鎖才能改），存好後再刪掉 ${md(first)} 那筆。` };
}
