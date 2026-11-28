// 投票日清單（營運系統唯一一份；2026-11-29 主管定案 D「投票日全放行」）：投票日正職不檢查「上班日要滿 8 小時」，不足不用補假單／補休單。
// 前端（calc.js ft8Summary／一鍵核定）、假後端（web/js/mock.js）、伺服器工具（server/tools/ft8-candidates.js）都從這裡拿，不另寫一份。
// 打卡端那份＝mala-clock-in apps-script/Requests.gs REQ_VOTE_DAYS_（九店、mini 核定引擎同一份），光復薪資 Payroll.gs PAY_ELEC_VOTE_DAYS 也要相同；
// test/server/duty-vote-day.test.js 凍結打卡端那一行的雜湊，一邊改了另一邊沒改就會紅。之後加補選、公投：三處一起加。
export const VOTE_DAYS = Object.freeze(['2026-11-28']);
export function isVoteDay(date) { return VOTE_DAYS.indexOf(String(date == null ? '' : date)) >= 0; }
