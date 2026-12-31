// 收支登記（多店版）：門市記當天現金支出與收入。流程與規則照原系統 ~/mala-cashbook（Eason 拍板過的設計全部保留，見各檔註解），
// 外觀換成營運系統薪資風格；登入、通行碼、店別都由營運系統處理，這裡不碰。三個分頁：記帳／明細／月結。
import { esc } from '../../js/ui.js';
import { moduleResetKey } from '../../js/auth.js';
import { S, resetState, loadAll, loadMonth, monthOf, todayISO, msgOf } from './state.js';
import { monthFromHash } from './calc.js';
import { renderEntry } from './entry.js';
import { renderList, readMsg } from './list.js';
import { renderClose } from './close.js';

const VIEWS = { entry: renderEntry, list: renderList, close: renderClose };

export default {
  id: 'cashbook',
  tabs: [{ id: 'entry', label: '記帳' }, { id: 'list', label: '明細' }, { id: 'close', label: '月結' }],
  roTabs: [{ id: 'list', label: '明細' }, { id: 'close', label: '月結' }],      // 品牌辦公室只能看（js/ro.js）
  render(ctx) {
    const key = moduleResetKey(ctx.session);
    if (S.key !== key) resetState(key);                  // 換了登入就重來，不留上一個人的帳
    const draw = () => { if (ctx.el.isConnected) (VIEWS[ctx.tab] || renderEntry)(ctx); };
    // 待辦帶著月份進來（#/cashbook/close/2026-11）：記下來、網址收回 #/cashbook/close（之後在月份欄自己換月不會被網址蓋掉）
    const linked = ctx.tab === 'close' ? monthFromHash(location.hash) : '';
    if (linked) { S.want = linked; S.fromLink = true; history.replaceState(history.state, '', '#/cashbook/close'); }
    // 從待辦看過上個月之後切去「記帳」：回到本月（記今天的帳，摘要與最近記的要是本月）
    if (ctx.tab === 'entry' && S.fromLink) { S.want = monthOf(todayISO()); S.fromLink = false; }
    if (S.loaded && (!S.want || S.want === S.month)) { S.want = ''; return draw(); }
    ctx.el.innerHTML = '<div class="card"><p class="hint" style="margin:0">讀取中…</p></div>';
    const read = () => {
      if (!S.loaded) {
        if (!S.loading) S.loading = loadAll(S.want || monthOf(todayISO())).finally(() => { S.loading = null; });
        return S.loading.then(() => (S.loaded && S.want && S.want !== S.month ? read() : undefined));
      }
      return loadMonth(S.want);
    };
    return read().then(() => { S.want = ''; draw(); }, e => {
      if (!ctx.el.isConnected) return;
      ctx.el.innerHTML = `<div class="card"><div class="err" id="cbLoadErr" role="alert">${esc(readMsg(e))}</div><button class="btn mt" id="cbRetry" type="button">重新讀取</button></div>`;
      ctx.el.querySelector('#cbRetry').onclick = () => ctx.rerender();
    });
  },
};
