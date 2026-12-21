// 「完成盤點」共用動作：列印與匯出頁（print.js）與盤點頁摘要卡（count.js，嵌入模式）按的是同一件事——
// 先把沒存的盤點存進去、呼叫 /m/inventory/finish、成功就整頁重畫（出現鎖定列）。失敗把原因交給呼叫端顯示。
import { api } from '../../js/api.js';
import { S, flushStrict, track } from './state.js';

// 成功回 null；失敗回錯誤訊息字串（呼叫端自己顯示在它那顆按鈕旁邊）
export async function finishInventory(ctx) {
  try {
    await flushStrict();
    const r = await track('finish', () => api('POST', '/m/inventory/finish', {}));
    S.lastFinish = r.at; S.lock = r.lock || { at: r.at, by: '' }; S.frozen = r.frozen || null;
    ctx.rerender();                                                              // 重畫：上方出現鎖定列、按鈕變「已鎖定」
    return null;
  } catch (er) { return '完成盤點失敗：' + er.message; }
}
