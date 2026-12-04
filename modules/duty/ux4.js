// 考勤管理體驗優化 第 4 批（2026-12-02 主管：使用者操作體驗最優先，防護或審查機制可以先拿掉；確認清單「全部照建議」）
// 前端開關＝伺服器 /me 的 dutyUx4（server/duty-ux-b4.js meField）；沒有這個欄位＝全部照現行。字句集中在這裡。
const SESSION_KEY = 'dzystore_session';      // 同 js/config.js KEYS.session（不 import：測試會把畫面模組換成空殼，這支要能單獨載入）

const ux = () => { try { const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); return (s && s.dutyUx4 && typeof s.dutyUx4 === 'object') ? s.dutyUx4 : null; } catch (e) { return null; } };
/** A03：卡差 30 分以上的原因先帶好的那個（''＝不帶，照現行讓主管自己選） */
export const reasonDefault = () => { const u = ux(); return u && typeof u.reasonDefault === 'string' ? u.reasonDefault : ''; };

/** A03：每張卡的原因先帶好 rd——只補「還沒選」而且 skip(j) 不成立（主管動過那張卡、或選了「其他」）的；回有沒有新帶的（呼叫端據此決定要不要重新檢查）。
 *  2026-12-03 Codex：詳細頁選了「其他」還沒打字時原因是空的，重畫不能被覆回預設 → 呼叫端把「動過」當 skip */
export function fillReasonDefault(picks, n, rd, skip) {
  let added = false;
  if (!rd) return false;
  for (let j = 0; j < n; j++) if (!picks[j] && !(skip && skip(j))) { picks[j] = rd; added = true; }
  return added;
}

// ── 字句 ──
// A01：檢查說「會先放行」的單據不符（打卡端 relaxed／doc_flags）；代碼字同 server/duty-ux-b4.js DOC_FLAG_LABEL
export const DOC_FLAG_LABEL = { ot_slot: '加班單時段不在核定內', ot_in_sched: '加班單落在班表上班時段內', ot_excess: '加班單比應有的多' };
export function relaxNote(r) {
  const flags = r && Array.isArray(r.doc_flags) ? r.doc_flags : (r && Array.isArray(r.relaxed) ? r.relaxed.map((x) => x && x.code) : []);
  const t = Object.keys(DOC_FLAG_LABEL).filter((k) => flags.includes(k)).map((k) => DOC_FLAG_LABEL[k]).join('、');
  return t ? '單據跟核定對不上（' + t + '）：可以先核定，會列進每天考勤提醒，單據之後再補' : '';
}
