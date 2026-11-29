// 補休帳的字（2026-11-29 主管定案，逐字；畫面卡片、列印、Excel、申請單短字共用同一份，不要在別處另寫一套）
// 沒有 import：summary-calc.js（總表）與 calc.js（申請單）都從這裡拿。
export const COMP_HEAD = ['同仁', '加班', '已補休', '加班扣掉補休後'];
export const COMP_CARD_NOTE = '加班＝已核准加班單的時數。已補休＝已經請的補休（含審核中）。加班扣掉補休後＝加班 − 已補休，還沒補休掉的加班時數。出現『補休超用』代表補休請得比加班多：月底前要補上加班單，或把多請的補休改成別的假。';
// 補休超用（已補休 > 加班）；差距以兩位小數為準，跟畫面顯示的小時數一致
export const compOver = (b) => Math.round(Number(b) * 100) < 0;
// 加班扣掉補休後的值：加班多於已補休「加班 N 小時」、剛好相等「剛好用完」、補休超用「補休超用 N 小時」；fmt＝小時數格式
export function compBalText(b, fmt) {
  const c = Math.round(Number(b) * 100);
  if (c < 0) return '補休超用 ' + fmt(-b) + ' 小時';
  if (c === 0) return '剛好用完';
  return '加班 ' + fmt(b) + ' 小時';
}
