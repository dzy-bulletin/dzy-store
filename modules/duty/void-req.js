// 作廢已核准的申請：核定工時（approve.js）與申請單總表（summary.js）共用同一套（2026-12-07，主管要在總表直接作廢未來日期的單）。
// 只放「兩頁一樣的字與一次作廢的呼叫」；各頁作廢後畫面怎麼更新各自處理。伺服器權限（proxy/duty.js mgr_req_void 的 void_ok）一律照舊，這裡不判斷誰能作廢。
import { call, canWriteRow, canVoidRow } from './state.js';

export const VOID_PLACEHOLDER = '作廢理由（必填，同仁在 LINE 看得到）';
export const VOID_NEED_REASON = '作廢要寫理由';
// 那天已經核定過：作廢會連動把核定打回待核定（打卡端 2026-11-14 Eason 1A）
export const VOID_DAY_WARN = '這天已經核定過。作廢後，這天的核定會打回「待核定」，原本核定的工時、假別、出差、加班也會一起拿掉，請重新核定。';
// 總表看不到那天有沒有核定工時（只有請假、出差的核定紀錄）：寫成「若」，不騙人
export const VOID_DAY_MAYBE = '如果這天已經核定過，作廢後這天的核定會打回「待核定」，原本核定的工時、假別、出差、加班也會一起拿掉，請重新核定。';
export const VOID_UPPER_BTN = '交給上一層主管處理';
export const VOID_UPPER_TIP = '值班主管本人的申請，由上層主管在申請審核處理';

// 這個人在畫面上看不看得到「作廢」鈕（只決定要不要畫鈕；真正放行在伺服器）：
//   考勤作廢名單（canVoidRow）、或能審他申請／核他工時的人（同 approve.js canVoid：有權限的主管本來就能作廢）。
//   沒有 dutyView 的舊伺服器或門市登入：canWriteRow 回 true＝照舊讓伺服器擋
export function canVoidReqRow(empId, store) {
  return canVoidRow(empId, store) || canWriteRow('req', empId, store) || canWriteRow('hours', empId, store);
}

// 作廢回應不確定（逾時、連線中斷、打卡端說找不到這筆已核准的）：可能其實已經作廢
export const voidUncertain = (e) => !!e && (['TIMEOUT', 'UPSTREAM', 'NETWORK', 'NOT_FOUND'].includes(e.code) || !e.code || /逾時|太久|沒有回應|連線|網路/.test(e.message || ''));

// 重讀那天的申請：這張已不在「已核准」裡＝已作廢（讀不到就不知道，回 false 照原本顯示失敗）
export async function voidDone(id, date, store) {
  try {
    const d = await call('mgr_req_day', store ? { date, store } : { date });
    const by = (d && d.by_emp) || {};
    for (const list of Object.values(by)) for (const q of (Array.isArray(list) ? list : [])) if (q && String(q.id) === String(id) && q.status !== 'voided') return false;
    return !!(d && d.by_emp);
  } catch (e) { return false; }
}

// 送出一次作廢。成功回伺服器回應（{revoked:{approved,leave}}）；回應不確定時重讀那天確認，確認已作廢回 { revoked:{approved:1,leave:0}, confirmed:true }；
// 其他錯誤原樣丟出（e.message 是後端原文）。onSlow：進入「回應太慢、確認中」時叫一次（畫面換字用）
export async function voidReq({ id, reason, date, store, onSlow }) {
  try { return await call('mgr_req_void', { id, reason, date, store }); }
  catch (e) {
    // 逾時、連線中斷、或「找不到這筆已核准的申請」：打卡端可能其實已經作廢了（2026-11-16 墨竹亭光復：打卡端忙，40 秒逾時但已作廢，重按變「找不到」）。
    // 重讀那天的申請確認：這張已不在已核准裡＝當作作廢成功（那天的核定可能已打回待核定，一律請主管重新載入）
    if (!voidUncertain(e)) throw e;
    if (onSlow) onSlow();
    if (!(await voidDone(id, date, store))) throw e;
    return { revoked: { approved: 1, leave: 0 }, confirmed: true };
  }
}
