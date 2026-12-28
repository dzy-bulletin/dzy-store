// 考勤管理體驗優化 第 1 批（2026-12-02 主管「我要管理系統的使用者操作體驗為最優先等級…」、確認清單「全部照建議」）。
// 這裡放純函式與畫面字句（node 測試直接載入；docs/att-ux-b1-1202/progress.md）。新增的字句只在這個檔。
import * as C from './calc.js';
import { leaveShort } from './leave-batch.js';

// ── 畫面字句（主管已在確認清單「完工預覽」同意；其他沿用既有句子） ──
export const RELOAD_DAY = '重新載入這天';                               // 既有按鈕字（背景送出被退回時就有）
export const againLabel = (hrs) => '仍要核定 ' + hrs + ' 小時';           // A16：有 ⚠ 提示時的送出鈕
export const isAgainLabel = (t) => /^仍要核定 /.test(String(t || ''));

// ── A13／A14：版本不符被退（打卡端 stale_ver 原句、營運系統班表版本原句、版本讀不到）→ 卡片出現「重新載入這天」 ──
//   DutyFeed.gs DUTY_STALE_MSG_「你打開之後，這位同仁這天的資料有變動…」、duty.js CALC_MSG「…在你打開之後改過了…」、
//   「這位同仁這天的資料版本讀不到…」「這位同仁這天的班表版本讀不到…」
const VER_RE = /你打開之後|在你打開之後改過了|這天的資料版本讀不到|這天的班表版本讀不到|假別額度要重新確認/;
export const isVerReject = (msg) => VER_RE.test(String(msg || ''));

// ── A13／A14：新流程店（伺服器 mgr_day 每列帶 auth_mini）送出前不再向打卡重讀 ──
export const miniRow = (emp) => !!(emp && emp.auth_mini === true);

// ── A09：假別額度平常看副本，快用完或副本太舊才即時重讀 ──
export const LEAVE_NEAR_DAYS = 1;                 // 這次之後剩不到 1 天
export const LEAVE_COPY_MAX_MS = 30 * 60e3;       // 副本超過 30 分鐘
/** 副本能不能直接拿來判：沒有副本、伺服器標過期（mirror_stale：收到假別變動還沒重讀完、或上游慢先給舊值）、或超過 30 分鐘 → 要即時重讀。
 *  時間取兩個裡較舊的：網頁收到的時間（不受手機時鐘誤差影響）、伺服器說的副本時間（mirror_at） */
export function leaveCopyOld(c) {
  c = c || {};
  if (!c.LO || c.stale) return true;
  const now = Number(c.now) || Date.now();
  const got = Number(c.gotAt) || 0, mir = Number(c.mirrorAt) || 0;
  if (!got) return true;
  const age = Math.max(now - got, mir ? now - mir : 0);
  return age > LEAVE_COPY_MAX_MS;
}
/** 這位同仁有沒有資格「看副本、不重讀」：伺服器在 mgr_day 那一列帶 lv_copy_ok（這家店是 mini 核定、有同店同人同假別的序列化保護，
 *  而且這位同仁在跨店對照裡只有這一個打卡帳號）。google 模式的店（瑞光、文心）沒有序列化、跨店同仁的額度兩家店共用、序列化只看同店——都不帶＝每次即時重讀（同改版前）。
 *  再保險：支援／個人例外標示（support_from、home_tag）的人一律不信 */
export function leaveTrust(emp) {
  if (!emp || emp.auth_mini !== true || emp.lv_copy_ok !== true) return false;
  if (typeof emp.support_from === 'string') return false;
  if (typeof emp.home_tag === 'string' && emp.home_tag) return false;
  return true;
}
// 額度數字是不是讀得出來（null、空字串、空白、非數字、布林、物件都不算）
const remainOk = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && isFinite(Number(v));
// 這個假別（含併入的目標假別）依薪酬假別表是「有年度上限、照剩餘硬擋」的（cap_days 有值，且不是婚喪產檢 event／特休 tenure）→ 副本裡一定要有這位同仁那一列、而且剩餘日數讀得出來
const hardCapDef = (def, q) => {
  if (!def || def.cap_days == null) return false;
  const b = q && q.basis != null ? String(q.basis) : (def.cap_basis != null ? String(def.cap_basis) : '');
  return !b || b === 'calendar' || b === 'child';
};
/** 照副本扣掉這次增加的假別（inc＝leaveIncrements 的結果；used＝本批前面已扣，不會改它）後，任一有上限的額度剩不到 1 天 → true。
 *  副本自己就判不夠／用完／期限不對 → 也 true（要用最新的確認，不拿副本直接擋）。
 *  副本沒有這位同仁的額度那一列、或剩餘日數是 null／空字串／非數字（該假別依假別表有年度上限）＝不確定 → 也 true（12/02 驗收：不確定一律即時重讀） */
export function leaveNear(LO, empId, inc, date, used) {
  if (!LO || !Array.isArray(LO.types)) return true;
  if (!inc || !inc.length) return false;
  for (const L of inc) {
    const d0 = C.leaveDefOf(LO, L.type);
    if (!d0) continue;
    const tgt = d0.merge_into ? LO.types.filter((x) => x && x.code === d0.merge_into)[0] : null;      // 子假別併入的目標假別也要看
    for (const def of [d0, tgt]) {
      if (!def) continue;
      const q = C.quotaOf(LO, String(empId), def.code);
      if (hardCapDef(def, q) && !(q && remainOk(q.remain_days))) return true;
    }
  }
  const r = leaveShort(LO, empId, inc, date, used);
  if (r.why) return true;
  for (const [k, days] of r.add) {
    const code = k.slice(k.indexOf('|') + 1), q = C.quotaOf(LO, String(empId), code);
    if (!q || !remainOk(q.remain_days)) return true;
    if (Number(q.remain_days) - days < LEAVE_NEAR_DAYS - 1e-9) return true;
  }
  return false;
}
/** 一個人送出前：回 { fresh: 要不要即時重讀 }。copy＝{ LO, stale, gotAt, mirrorAt, now, trust }；trust 不是 true（沒有序列化保護的人）＝一律重讀 */
export function leavePlan(copy, empId, inc, date, used) {
  if (!inc || !inc.length) return { fresh: false };
  if (!copy || copy.trust !== true) return { fresh: true };
  if (leaveCopyOld(copy)) return { fresh: true };
  return { fresh: leaveNear(copy.LO, empId, inc, date, used) };
}
/** 即時重讀的結果怎麼用：讀到＝用最新的；讀不到（逾時、失敗）＝null＝照舊「讀不到」不送。
 *  2026-12-02 主管常設規則「會影響薪資金額的都要擋」：快用完／副本太舊時才重讀，重讀讀不到就照舊擋，不再照副本放行（清單 A09 原寫「逾時不擋」，改掉） */
export function leavePick(freshLO) {
  return freshLO && Array.isArray(freshLO.types) ? freshLO : null;
}
/** 這次判額度用的那份資料反映到的時間（伺服器 lv_at；沒有＝0＝當很舊），核定時帶給伺服器比「同一人同一種假剛核定」 */
export const lvAtOf = (LO) => (LO && isFinite(Number(LO.lv_at)) ? Number(LO.lv_at) : 0);
// 伺服器 LEAVE_RACE_MSG：同一人同一種假剛核定、額度要重讀 → 卡片給「重新載入這天」、清掉額度副本
export const isLeaveRace = (msg) => /假別額度要重新確認/.test(String(msg || ''));

// ── A16、A17、A18：送出鈕上方的頁內提示（取代確認框；字句全是原本確認框裡的） ──
/** f＝{ name, periods, leaves, lvText, tripH, kzRevoke, totals:{ segs, totalH, warnings }, dayOver, dayOverText, contText, dupLine, openSeg, leaveNotes:[…] }
 *  回 { red:[…]（⚠，送出鈕改「仍要核定 N 小時」）, info:[…]（摘要、提醒） } */
export const OPEN_SEG_WARN = '・這天有打卡段還沒打下班卡，現在核定可能會核不到那一段，且之後補打卡不會自動重算——請同仁立即打卡避免忘打卡。';
export function preNotes(f) {
  f = f || {};
  const red = [], info = [].concat(f.leaveNotes || []);
  const periods = f.periods || [], leaves = f.leaves || [];
  if (f.kzRevoke) return { red, info };
  if (!periods.length) {
    if (!leaves.length) return { red, info };
    if (leaves.some((x) => x && x.type === '出差')) {
      // 半天出差（這天的出差單有起訖、不滿 8 小時，2026-12-28）：不寫「整天出差」；只有出差一種時不重複寫「出差 N 小時」
      if (f.tripH && f.halfTrip) info.push('出差 ' + f.tripH + ' 小時：' + f.name + '\n' + (leaves.length > 1 ? f.lvText + '\n' : '') + '核定時數 ' + f.tripH + ' 小時（只有出差時數算進核定）');
      else if (f.tripH) info.push('整天出差：' + f.name + '\n' + f.lvText + '\n核定時數 ' + f.tripH + ' 小時（只有出差時數算進核定）');
    } else info.push('整天請假：' + f.name + '\n' + f.lvText + '\n核定時數 0 小時（整天沒上班）');
    return { red, info };
  }
  if (f.dayOver && f.dayOverText) red.push('⚠ ' + f.dayOverText);
  if (f.contText) red.push('⚠ ' + f.contText);
  if (f.dupLine) red.push(f.dupLine);
  const w = ((f.totals && f.totals.warnings) || []).slice();
  if (f.openSeg) w.push(OPEN_SEG_WARN);
  if (w.length) red.push('⚠ 請再確認：\n' + w.join('\n'));
  return { red, info };
}

// ── A19：批次核准的摘要列（勾選區上方；字句是原本批次確認框裡的兩段提示） ──
export function batchSummary(elseLines, otText) {
  const parts = [];
  if (elseLines && elseLines.length) parts.push('⚠ 其中有這天沒在本店打卡的（可能送錯店）：\n' + elseLines.join('\n'));
  if (otText) parts.push(otText);
  return parts.join('\n\n');
}

// ── A23：全部門市模式只停用讀不到的那家 ──
/** 這一組（store：全部門市時是門市代號；單一門市時 null）的一鍵核定要不要停用 */
export function okAllOff(failed, all, store) {
  const f = Array.isArray(failed) ? failed : [];
  if (!f.length) return false;
  if (!all) return true;
  return f.some((x) => x && String(x.store || '') === String(store || ''));
}

// ── A22：灰組（檢查中）的人也能一起按一鍵 ──
/** 一鍵核定要送的人：核定通過的人（含檢查中灰組裡的）；等假別額度的人、有待審單的人照舊不送。gray＝檢查中，lv＝等假別額度 */
export function okAllList(ok, lv) {
  const L = lv || new Set();
  return (ok || []).filter((p) => !L.has(p.key) && !p.hasPend && !p.pendReq);
}
