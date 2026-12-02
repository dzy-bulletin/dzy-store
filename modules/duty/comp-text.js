// 補休帳的字（2026-11-29 主管定案，逐字；畫面卡片、列印、Excel、申請單短字共用同一份，不要在別處另寫一套）
// 沒有 import：summary-calc.js（總表）與 calc.js（申請單）都從這裡拿。
// 2026-12-03 主管問「加班單合計 14.75 小時，這張表的加班只有 13.5」：這一欄是「可以拿來抵補休的加班」，不是加班單合計（薪資 payCompMonthCalc）；欄名與說明寫明（只改字，數字不動）
export const COMP_HEAD = ['同仁', '可用補休抵的加班', '已補休', '加班扣掉補休後'];
export const COMP_CARD_NOTE = '可用補休抵的加班＝已核准加班單裡，補休可以抵的時數，所以會比下面「加班」卡片的加班單合計少或不同：①休息日的加班，同一天只有前 2 小時能用補休抵，超過的部分照加班費發；②例假日、國定假日的加班不能用補休抵；③同仁到其他門市支援的加班單，也算在這一欄。已補休＝已經請的補休（含審核中）。加班扣掉補休後＝可用補休抵的加班 − 已補休，還沒補休掉的時數。出現『補休超用』代表補休請得比可抵的加班多：月底前要補上加班單，或把多請的補休改成別的假。';
// 這位同仁的加班單合計跟「可用補休抵的加班」不同時，數字下面補一行（otReqNote）：例「加班單 14.75 小時」；相同或查不到加班單＝回空字串
export function otReqNote(otH, reqH, fmt) {
  if (reqH == null || !isFinite(Number(reqH))) return '';
  if (Math.round(Number(reqH) * 100) === Math.round(Number(otH) * 100)) return '';
  return '加班單 ' + fmt(Number(reqH)) + ' 小時';
}
// 補休超用（已補休 > 加班）；差距以兩位小數為準，跟畫面顯示的小時數一致
export const compOver = (b) => Math.round(Number(b) * 100) < 0;
// 加班扣掉補休後的值：加班多於已補休「加班 N 小時」、剛好相等「剛好用完」、補休超用「補休超用 N 小時」；fmt＝小時數格式
export function compBalText(b, fmt) {
  const c = Math.round(Number(b) * 100);
  if (c < 0) return '補休超用 ' + fmt(-b) + ' 小時';
  if (c === 0) return '剛好用完';
  return '加班 ' + fmt(b) + ' 小時';
}
