import { S, h, reset, refreshReqBadge, dutyManager, dutyHours, multiStores, allModeOf, setAll, viewNoHoursStore, cancelSyncWaits, NET_MSG_DUTY } from './state.js';
import { renderOverview, storeBar, personStoreBar } from './overview.js';
import { renderApprove } from './approve.js';
import { renderDevice } from './device.js';
import { renderRoster } from './roster.js';
import { renderNotice } from './notice.js';
import { renderRequest } from './request.js';
import { renderSummary } from './summary.js';
import { renderAuditLog } from './auditlog.js';
import { renderQr } from './qr.js';
import { api } from '../../js/api.js';
import { plainStoreEl, fillBar } from './dq-head.js';
import { busy, setMsg } from '../../js/ui.js';
import { getSession, moduleResetKey } from '../../js/auth.js';

// 旗標：'1'＝已解鎖；'m'＝已用預設 0000 解鎖、但還沒改成自己的（只能看到改密碼表單）。登出時 clearSession 會一併清掉。
const KEY = 'dzystore_dutyok';
const flag = () => { try { return sessionStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
const setFlag = v => { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch (e) {} };

// 分頁順序（2026-12-15 重新設計）：核定工時、申請審核、申請單總表、核定紀錄、打卡 QR、裝置核准、員工名冊、公告（分頁 id 不變，只換順序；沒權限的照舊少）
const TABS = [{ id: 'approve', label: '核定工時' }, { id: 'request', label: '申請審核' }, { id: 'summary', label: '申請單總表' }, { id: 'auditlog', label: '核定紀錄' }, { id: 'qr', label: '打卡 QR' }, { id: 'device', label: '裝置核准' }, { id: 'roster', label: '員工名冊' }, { id: 'notice', label: '公告' }];

export default {
  id: 'duty',
  tabs: TABS,
  // 管理者多一個「各店總覽」放第一格（2026-10-11 Eason）；其餘分頁要先選門市，畫面上方有門市切換
  // 個人登入的「全部門市」：整店功能（裝置核准、員工名冊、公告）不顯示，只剩核定工時與申請審核
  // 只看的人（這家店只有 att.view_people）：只剩核定工時、申請審核、員工名冊（都是唯讀），沒有裝置核准、公告（2026-10-25）
  // 只有申請審核權的人（dutyHours=false）不顯示「核定工時」，第一格就是申請審核（嵌入管理系統時頁頂選單也跟著少一格）
  // 申請單彙整（2026-11-02）：看得到核定工時、申請審核、員工名冊任一分頁的人都有（只讀，伺服器依人分資料集過濾）；全部門市模式也有
  // 打卡 QR（2026-11-16 從核定工時頁尾搬成分頁）：跟原本按鈕同一批人——店長／人資主管／管理員、看得到核定工時、單一門市
  tabsFor: s => { let t = dutyManager(s) ? TABS : TABS.filter(x => x.id !== 'notice' && x.id !== 'qr'); if (!dutyHours(s)) t = t.filter(x => x.id !== 'approve' && x.id !== 'qr'); if (viewNoHoursStore(s)) t = t.filter(x => x.id === 'approve' || x.id === 'request' || x.id === 'roster' || x.id === 'summary' || x.id === 'auditlog'); if (allModeOf(s)) t = t.filter(x => x.id === 'approve' || x.id === 'request' || x.id === 'summary' || x.id === 'auditlog');
    if (!t.some(x => x.id === 'approve' || x.id === 'request' || x.id === 'roster')) t = t.filter(x => x.id !== 'summary' && x.id !== 'auditlog');
    return s && s.role === 'admin' ? [{ id: 'overview', label: '各店總覽' }, ...t] : t; },
  // 個人登入（管理系統帳號）：有出勤核定入口就已解鎖，不問核定密碼、也沒有「改核定密碼」
  locked: () => { const s = getSession(); return !(s && s.person && s.dutyUnlocked) && flag() !== '1'; },
  renderGate(ctx) { flag() === 'm' ? changeForm(ctx) : unlockForm(ctx); },
  render(ctx) {
    // 個人登入：人＋店＋權限指紋（2026-11-18：嵌入重新握手只換 token，同一人同一店同權限不重來；換人、換店、權限變了照樣重來）。門市帳號：照舊用 token
    const key = moduleResetKey(ctx.session);
    if (S.key !== key) reset(key);                      // 換了登入就重來，不留上一個人的資料
    S.rerender = ctx.rerender;
    if (S.tabNow !== undefined && S.tabNow !== ctx.tab) cancelSyncWaits();      // 換分頁：正在等的「資料更新中」取消（#354）
    S.tabNow = ctx.tab;
    if (ctx.tab !== 'approve') S.dqFull = false;        // 離開核定工時分頁：手機回來時一律是一頁核定，完整頁只算那一次
    S.admin = ctx.session.role === 'admin';
    // 頁首一排（2026-12-15 重新設計）：main 裡先放一條頁首（門市欄＋操作手冊；核定工時分頁由 quick.js 接手加上日期等），下面才是分頁內容
    ctx.el.innerHTML = '';
    const barEl = h('div', 'du-hdr'), bodyEl = h('div', 'dq-bodywrap');
    ctx.el.append(barEl, bodyEl);
    ctx = Object.assign({}, ctx, { el: bodyEl, barEl });
    S.storeEl = null;
    if (S.admin) {
      if (ctx.tab === 'overview') { barEl.remove(); return renderOverview(ctx); }
      const body = storeBar(ctx);                       // 還沒選門市：只畫選單與說明
      fillBar(ctx, S.storeEl);
      if (!body) return;
      ctx = Object.assign({}, ctx, { el: body, storeEl: S.storeEl });
    }
    const multi = !S.admin && multiStores(ctx.session).length > 0;
    setAll(multi && allModeOf(ctx.session));            // 換模式就整包重來
    if (multi) { ctx = Object.assign({}, ctx, { el: personStoreBar(ctx) }); ctx.storeEl = S.storeEl; fillBar(ctx, S.storeEl); }
    else if (!S.admin) { ctx.storeEl = plainStoreEl(ctx, (S.meta && S.meta.label) || ctx.session.name); fillBar(ctx, ctx.storeEl); }
    if ((ctx.tab === 'device' || ctx.tab === 'notice' || ctx.tab === 'qr') && viewNoHoursStore(ctx.session)) ctx = Object.assign({}, ctx, { tab: 'approve' });
    if (ctx.tab === 'notice' && !dutyManager(ctx.session)) ctx = Object.assign({}, ctx, { tab: 'approve' });
    if (ctx.tab === 'qr' && (!dutyManager(ctx.session) || !dutyHours(ctx.session) || S.all)) ctx = Object.assign({}, ctx, { tab: 'approve' });
    ({ approve: renderApprove, qr: renderQr, request: renderRequest, device: renderDevice, roster: renderRoster, notice: renderNotice, summary: renderSummary, auditlog: renderAuditLog }[ctx.tab] || renderApprove)(ctx);
    if (ctx.tab !== 'request') refreshReqBadge();      // 申請審核分頁自己讀清單時會更新，不重複問
  },
};

function unlockForm(ctx) {
  ctx.el.innerHTML = `<div class="card" style="max-width:420px"><h2>出勤核定</h2>
    <p class="hint">請輸入這家店的核定密碼。本次登入期間只需輸入一次。第一次使用的核定密碼是 0000。</p>
    <form id="dutyForm"><div class="fld"><label for="dutyPw">核定密碼</label><input id="dutyPw" type="password" autocomplete="off"></div>
    <div class="row mt"><button class="btn" id="dutyBtn" type="submit">進入</button></div><div id="dutyErr" class="err" role="alert"></div></form></div>`;
  const form = ctx.el.querySelector('#dutyForm');
  form.onsubmit = e => {
    e.preventDefault();
    busy(form.querySelector('#dutyBtn'), async () => {
      try {
        const r = await api('POST', '/duty/unlock', { password: form.querySelector('#dutyPw').value }, undefined, { netMsg: NET_MSG_DUTY });
        setFlag(r && r.mustChange ? 'm' : '1');
        ctx.rerender();
      } catch (er) { setMsg(form.querySelector('#dutyErr'), er.message); }
    });
  };
}

function changeForm(ctx) {
  ctx.el.innerHTML = `<div class="card" style="max-width:420px"><h2>請先設定自己的核定密碼</h2>
    <p class="hint">你現在用的是預設的 0000。請改成只有主管知道的新密碼（至少 4 碼，不可以是 0000）。</p>
    <form id="dutyNewForm"><div class="fld"><label for="dutyNew">新的核定密碼（4 碼以上）</label><input id="dutyNew" type="password" autocomplete="new-password"></div>
    <div class="fld mt"><label for="dutyNew2">再輸入一次</label><input id="dutyNew2" type="password" autocomplete="new-password"></div>
    <div class="row mt"><button class="btn" id="dutyNewBtn" type="submit">儲存並進入</button></div><div id="dutyNewErr" class="err" role="alert"></div></form></div>`;
  const form = ctx.el.querySelector('#dutyNewForm'), err = form.querySelector('#dutyNewErr');
  form.onsubmit = e => {
    e.preventDefault();
    const a = form.querySelector('#dutyNew').value, b = form.querySelector('#dutyNew2').value;
    if (a === '0000') return setMsg(err, '新的核定密碼不可以是預設的 0000');
    if (a.length < 4) return setMsg(err, '新的核定密碼至少要 4 碼');
    if (a !== b) return setMsg(err, '兩次輸入的不一樣');
    busy(form.querySelector('#dutyNewBtn'), async () => {
      try { await api('POST', '/duty/password', { newPassword: a }, undefined, { netMsg: NET_MSG_DUTY }); setFlag('1'); ctx.rerender(); }
      catch (er) { setMsg(err, er.message); }
    });
  };
}
