// 解除鎖定、改離職日之後，跟店長講系統清了、放回了哪些班（2026-12-26、12-27）。只組字串、不碰畫面（node 測試直接載入）。
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;

/** 今天有打卡紀錄，今天那格沒清 */
export const keptText = (d) => `今天 ${md(d)} 有打卡紀錄，今天那一格保留沒清`;

/** 恢復在職放回先前清掉的班（2026-12-27；saveStaff 回的 restored）→ 半句話，不含名字與句號；沒有＝空字串 */
export function restoredBody(r) {
  if (!r) return '';
  const what = [r.cells ? `${r.cells} 格班` : '', r.pins ? `${r.pins} 筆${r.offPins === r.pins ? '指定休假' : '指定'}` : ''].filter(Boolean).join('、');
  const filled = [r.filled ? `${r.filled} 格班` : '', r.pinFilled ? `${r.pinFilled} 筆${r.offPinFilled === r.pinFilled ? '指定休假' : '指定'}` : ''].filter(Boolean).join('、');   // 格子與指定分開數
  const notes = [filled ? `${filled}因已另外填寫沒有覆蓋` : '', r.gone ? `${r.gone} 格的班別已停用，要重新排` : '', r.pinGone ? `${r.pinGone} 筆指定的班別已停用，沒有放回` : '',
    r.past ? `${r.past} 格的日子已經過了，沒有放回` : '', r.locked ? `${r.locked} 格在已鎖定的期別，解除鎖定時會放回` : ''].filter(Boolean).join('；');
  return (what ? `已放回先前清掉的 ${what}` : '先前清掉的班沒有放回') + (notes ? `（${notes}）` : '');
}
/** 同一個員工編號換了人（姓名跟清班時不同），先前清掉的沒放回（saveStaff 回的 name_skipped 筆數；2026-12-28）→ 半句話；0＝空字串 */
export const nameSkippedText = (n) => (n ? `這個員工編號換了人（姓名跟清班時不同），先前清掉的 ${n} 筆沒有放回` : '');
/** unlock 回的 name_skipped（一人一筆）→ 一人一句 */
export const unlockNameSkippedText = (list) => (list || []).map((x) => `${x.name}：${nameSkippedText(x.count)}。`).join('');
/** load／selfLoad／fixedLoad 回的 rosterNotes（打卡名冊在背景放回班、換了人）→ 班表上方一行提示（已跳脫的 HTML）；沒有＝空字串 */
export const rosterNotesHtml = (list, esc) => (list && list.length ? `<div class="note mt sc-roster-note" role="status">打卡名冊更新：${esc(list.join('；'))}。</div>` : '');

/** unlock 回的 restored（一人一筆）→ 一人一句；沒有＝空字串 */
export const restoredText = (list) => (list || []).map((x) => `${x.name} 已恢復在職，${restoredBody(x)}。`).join('');

/** unlock 回的 cleared（一人一筆）→ 一人一句；沒有清任何東西＝空字串 */
export function clearedText(list) {
  return (list || []).map((x) => {
    const before = x.before || !!(x.kept && x.hire_date && x.kept < x.hire_date);
    const after = x.after || !!(x.kept && x.leave_date && x.kept > x.leave_date);
    const why = before && after ? `${md(x.hire_date)} 到職、${md(x.leave_date)} 離職` : before ? `${md(x.hire_date)} 才到職` : `${md(x.leave_date)} 離職`;
    const what = [x.cells ? `${x.cells} 格班` : '', x.pins ? `${x.pins} 筆${x.offPins === x.pins ? '指定休假' : '指定'}` : ''].filter(Boolean).join('、');
    const done = what ? `已清掉${before && after ? '不在職日子的' : before ? '之前的' : '之後的'} ${what}` : '';
    return `${x.name} ${why}，${[done, x.kept ? keptText(x.kept) : ''].filter(Boolean).join('；')}。`;
  }).join('');
}
