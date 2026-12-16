// 曠職（2026-11-26，docs/kuangzhi/）畫面上的字：逐句表（kickoff.html〈新文字逐句表〉）屬於營運系統的句子，一字不改。
// 伺服器 server/kuangzhi.js 也讀這一份（同一份字，不各寫一次）；測試 test/server/kuangzhi-text.test.js 逐句比對確認頁原文。
export const KZ_TYPE = '曠職';
export const TEXT = {
  btn: '認定曠職',                                                                                         // 句 1
  tagSuspect: '疑似曠職',                                                                                  // 句 2
  early: '請同仁到 LINE 補忘打卡單或請假單。同仁還能自己補單到 {日期}，之後才能認定曠職。',               // 句 3
  late: '超過 4 天，同仁自己補不了加班、忘打卡單；請假、出差只有這個月的日子還能自己補。補不了的請主管幫同仁開單；確定沒來可以認定曠職。',                  // 句 4（2026-12-16 改成現行期限；開工確認頁原文已不是這句，fixture 同步改）
  confirmTitle: '確定把 {工號／姓名} {日期}（班表 {時段}）認定為曠職？',                                   // 句 5
  confirmBody: '這天沒有打卡、沒有核定，也沒有請假、出差、忘打卡單。認定後依公司規定處理薪資與績效；之後補了單，請重新核定這天。',   // 句 6
  confirmOk: '確定認定', confirmCancel: '取消',                                                           // 句 7
  ok: '已認定 {日期} 曠職（{N} 小時）',                                                                   // 句 8
  punch: '這天有打卡紀錄，不能認定曠職',                                                                  // 句 9
  req: '這天有待審或已核准的請假、出差或忘打卡單，請先處理那張單',                                         // 句 10
  notwork: '這天班表不是上班日，不能認定曠職',                                                            // 句 11
  tooEarly: '同仁還能自己補單到 {日期}，請之後再認定',                                                     // 句 12
  mixed: '曠職不能跟其他假別或上班時段一起核定',                                                          // 句 13
  marked: '曠職 {N} 小時（{日期} {職稱}認定）。之後補了單，請重新核定這天。',                              // 句 14
  tagMarked: '曠職',                                                                                       // 句 15
  punchAfter: '認定曠職後，這天又有打卡紀錄（{打卡時間}）。請確認同仁有沒有上班；有上班請按「手動修改」重新核定這天，沒有重新核定曠職會照扣。',   // ①（2026-11-28）主管定案＝版本一（逐字，不可潤飾）
  reqAfter: '認定曠職後，這天又有請假、出差或忘打卡單。請確認同仁實際情況；需要改請按「手動修改」重新核定這天，沒有重新核定曠職會照扣。',   // 認定後才有單（kz.q，2026-11-29）主管定案＝v1（逐字，不可潤飾）
  // 撤銷認定（2026-11-29 主管定案「選 B」：手動修改什麼都不填也可以送出，送出就等於撤銷）的確認框與結果字：2026-11-29 主管定案「可以，照用」（逐字，不可潤飾）。
  //   兩句任一是空字串＝網頁不開放空送出（照舊顯示「請至少輸入一段上班時間…」）。
  revokeConfirm: '確定撤銷 {姓名} {日期} 的曠職認定？撤銷後這天回到還沒核定，曠職扣款與績效影響一併取消。',
  revokeOk: '已撤銷 {日期} 曠職認定，這天回到還沒核定',
  selfNote: '同仁這天沒有打卡也沒有任何單。若有請假或忘打卡，請同仁到 LINE 補單；確定沒來可以認定曠職。',   // 下班後、同仁仍在自補期限內的卡片說明（2026-11-28 主管定案）
  tooEarlyEnd: '這一班 {下班時間} 下班後才能認定曠職',   // 認定時那一班還沒下班（2026-11-28 主管定案；伺服器 server/proxy/duty.js kzSchedFor 用）
  guide: '有排班、沒打卡、也沒有任何單的日子，那一班下班後，主管可以在核定頁按「認定曠職」。認定後依公司規定處理薪資與績效；之後補了單，請主管重新核定那天。',   // 句 24
};
export const fill = (tpl, map) => Object.keys(map).reduce((s, k) => s.split('{' + k + '}').join(String(map[k])), tpl);
export const md = (d) => `${+String(d).slice(5, 7)}/${+String(d).slice(8, 10)}`;
export const num = (h) => String(Math.round(Number(h) * 100) / 100);
/** 外部審查第一輪擋項 3（2026-11-28）：下面三支都要帶「功能啟用狀態」on。on 不是 true＝原樣（跟主線一模一樣）。
 *  第二輪 A：on 一律取「那一列資料」自己帶的 kz_on（kzOnFor(emp)），不靠頂層旗標——個人權限過濾、全部門市合併都留著列上的欄位 */
export const kzOnFor = (emp) => !!emp && typeof emp === 'object' && emp.kz_on === true;
/** 已核定徽章的狀態字：開著、那天有曠職、狀態字是「全天請假」→「曠職」（句 15） */
export const kzBadgeText = (on, statusText, leaves) => (on === true && hasKz(leaves) && statusText === '全天請假' ? TEXT.tagMarked : statusText);
/** 假別下拉裡「曠職」這個選項要不要鎖（只顯示、選不到；合約 2-5） */
export const kzOptLocked = (on, type) => on === true && type === KZ_TYPE;
/** 這個假別能不能當一般假別送出／列進代開選項（開著時曠職不行：重新核定＝覆蓋那天，第 12 題 A） */
export const kzSendable = (on, type) => !(on === true && type === KZ_TYPE);
/** 這天的假別有曠職（已認定） */
export const hasKz = (leaves) => (Array.isArray(leaves) ? leaves : []).some((x) => x && String(x.type == null ? '' : x.type).trim() === KZ_TYPE);
/** 句 3：還在自補期限內 */
export const earlyText = (until) => fill(TEXT.early, { 日期: md(until) });
/** ① 認定後才出現打卡（主管定案版本一）：times＝這家的打卡時段（例「08:05–17:00」）；只有其他帳號的打卡（這家沒有時段）＝拿掉括號那段 */
export const punchAfterText = (times) => (times ? fill(TEXT.punchAfter, { 打卡時間: times }) : TEXT.punchAfter.replace('（{打卡時間}）', ''));
/** 認定後才有單（kz.q，主管定案 v1） */
export const reqAfterText = () => TEXT.reqAfter;
/** 撤銷認定（選 B）：這張卡空送出＝撤銷？功能開（那一列 kz_on）、那天已核定、伺服器標了已認定（kz.m）、兩句字都定了才是；其他＝false＝照舊擋空送出 */
export const kzRevocable = (on, emp) => on === true && !!emp && typeof emp === 'object' && !!emp.approved && !!emp.kz && emp.kz.m === 1 && !!TEXT.revokeConfirm && !!TEXT.revokeOk;
/** 送出鈕按下、時段與假別都看完之後的「空送出」關卡（approve.js submit 只有這一處用）：
 *  'normal'＝照改之前的流程（有時段、有假別，或不是可撤銷的那天——後者下一段照舊擋「請至少輸入一段上班時間…」）；
 *  'revoke'＝跳出確認框、主管按了「送出」＝這次送出就是撤銷（送出內容＝空時段、無假別）；'cancel'＝按了取消＝什麼都不送。confirm＝ui.js confirmBox。 */
export const kzEmptyGate = async (on, emp, date, periods, lv, confirm) => {
  if ((periods && periods.length) || (lv && lv.length) || !kzRevocable(on, emp)) return 'normal';
  return (await confirm(revokeConfirmText(emp.name, date), '送出')) ? 'revoke' : 'cancel';
};
export const revokeConfirmText = (name, date) => fill(TEXT.revokeConfirm, { 姓名: name, 日期: md(date) });
export const revokeOkText = (name, date) => fill(TEXT.revokeOk, { 姓名: name, 日期: md(date) });
/** v1.4（2026-11-28）下班後就能認定、同仁還在自補期限內的卡片字（主管定案） */
export const selfNote = () => TEXT.selfNote;
/** 句 5＋句 6：確認框（姓名、日期、班表時段） */
export const confirmText = (name, date, span) => fill(TEXT.confirmTitle, { '工號／姓名': name, 日期: md(date), 時段: span }) + '\n\n' + TEXT.confirmBody;
/** 句 8：認定成功 */
export const okText = (date, h) => fill(TEXT.ok, { 日期: md(date), N: num(h) });
/** 句 14：已認定的核定卡；認定日或認定人讀不到＝''（不顯示這句，只顯示標籤） */
export const markedText = (kz) => (kz && kz.at && kz.by ? fill(TEXT.marked, { N: num(kz.h), 日期: md(kz.at), 職稱: kz.by }) : '');
