import { isRo, roNoteHtml } from './ro.js';
import { MOCK, EMBED, EMBED_ORIGIN, DZY_ORIGIN, DZY_LOGIN_URL, ONLY } from './config.js';
import { parseFz, fzFromSearch, applyFz, syncFzToUrl } from './fz.js';
// 管理系統考勤管理（出勤核定統一後的去處，2026-10-24 總審：網址改用 config 常數，不寫死）
const ATT_URL = DZY_ORIGIN + '/#/attendance';
// 已搬到管理系統的功能（舊網址與一般模式的側邊欄用；2026-10-24，duty＝spec §17.3、schedule＝hr-move-spec §3）
const MOVED = {
  duty: { title: '出勤核定', where: '人資部門 → 考勤管理', btn: '前往考勤管理', url: ATT_URL, mid: 'dutyMoved' },
  schedule: { title: '自動排班', where: '人資部門 → 排班管理', btn: '前往排班管理', url: DZY_ORIGIN + '/#/schedule', mid: 'scheduleMoved' }
};
const ONLY_LABEL = { '': '營運工具', duty: '出勤核定', schedule: '排班' };
// 考勤管理（?only=duty）的選店／換店只列有出勤核定的店（伺服器每家店帶 duty；舊版伺服器沒帶＝不過濾）。2026-10-26
// 考勤管理／排班管理只列有那個功能的店（2026-11-03：財務同仁因收支、貨單進得去門市，排班管理卻列出門市）；舊伺服器沒帶旗標＝不過濾
const onlyStores = list => (ONLY === 'duty' ? (list || []).filter(x => x.duty !== false) : ONLY === 'schedule' ? (list || []).filter(x => x.schedule !== false) : (list || []).filter(x => x.ops !== false));      // 營運工具（沒帶 only）：只列小辛辣、墨竹亭的店（2026-12-24；舊版伺服器沒帶 ops＝不過濾）
const attLinkAttr = () => (EMBED ? 'target="_top"' : 'target="_blank" rel="noopener"');
import { api } from './api.js';
import { whileLeaving } from './leaving.js';
import { initAuth, getSession, setSession, clearSession, rememberedCode, login, logout, changePassword, toSession, ssoRedeem, ssoSelect, ssoSwitch, adoptResult, schedPart, pickSchedStore, rememberSchedStore } from './auth.js';
import { MODULES, ADMIN_TABS } from './registry.js';
import { esc, busy, setMsg, applyUi } from './ui.js';
import { applyTheme } from './theme.js';
import { opTopHtml, bindOpTop } from './optop.js';
import { sortUnits } from './unit-order.js';
import { homeModel, homeHtml, todayLabel, todayHtml, chipsHtml, lowList, visibleCards } from './home-view.js';

const app = document.getElementById('app');
// 嵌入管理系統（非考勤／排班專頁）：每頁頁頂改成共用的一行（js/optop.js、css/optop.css），首頁改新排法（js/home-view.js）。獨立網址與 ?only= 專頁不走這條，畫面照舊。
const NEWTOP = EMBED && !ONLY;
let UI = { systemName: '鼎兆元｜門市營運系統', logoUrl: '', colors: {}, cards: [], banner: '' };
let renderToken = 0;

export function currentUi() { return UI; }
export async function loadUi() {
  try { UI = await api('GET', '/ui'); } catch (e) { /* 連不上就用預設外觀 */ }
  applyUi(UI);
  return UI;
}
const cardOf = id => (UI.cards || []).find(c => c.id === id);
const labelOf = m => (cardOf(m.id) || {}).label || m.label;

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return { page: parts[0] || '', tab: parts[1] || '' };
}
export function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

const NAV_ICONS = { staffperm: '👥', home: '🏠', purchase: '🧾', cashbook: '💰', duty: '🕒', transfer: '🔄', loss: '🗑️', inventory: '📦', board: '📋', schedule: '📅', checklist: '✅', vorder: '🚚', admin: '⚙️' };
// 左側深色側邊欄（外觀正本 ~/mala-clock-in/payroll.html .sidebar）：品牌→首頁→有開的系統→（管理者）後台管理→使用者區
function sidebarHtml(s, cur) {
  const mods = visibleCards(UI.cards, s.features, MODULES.map(m => m.id), id => (ONLY ? id !== ONLY : !!MOVED[id]));   // ?only=…：只剩該功能；一般模式不列已移到管理系統的出勤核定、自動排班（2026-10-24）
  const p = s.person, many = p && onlyStores(s.stores).length > 1;
  const item = (key, href, label) => `<a href="${href}" data-nav="${key}" class="${cur === key ? 'on' : ''}"${cur === key ? ' aria-current="page"' : ''}><span class="ic">${NAV_ICONS[key] || '•'}</span>${esc(label)}</a>`;
  return `<aside class="sidebar" id="sidebar">
    <a class="brand" href="#/" id="brand"><div class="logos"></div><div><div class="bt js-bt" id="brandName"></div><div class="bs js-bs"></div></div></a>
    <nav id="nav" aria-label="系統選單">
      ${ONLY ? '' : item('home', '#/', '首頁')}
      ${mods.length ? '<div class="nav-label">系統</div>' : ''}
      ${mods.map(c => item(c.id, `#/${c.id}/`, c.label)).join('')}
      ${!ONLY && canStaffPerm(s) ? item('staffperm', '#/staffperm', '本店同仁權限') : ''}
      ${ONLY ? '' : s.role === 'admin' ? `<div class="nav-label">管理</div>${item('admin', '#/admin/accounts', '後台管理').replace('<a ', '<a id="adminLink" ')}` : ''}
    </nav>
    <div class="side-user"><div class="av">🙂</div>
      <div class="su-main"><div class="nm" id="whoName">${p ? esc(p.name + '・' + s.name) : esc(s.name)}</div><div class="rl">${p ? '管理系統帳號' : esc(s.code || '') + (s.role === 'admin' ? '・管理者' : '')}</div></div>
      <div class="su-act">${!s.mustChangePassword && !p ? '<a href="#/password" id="pwLink">改密碼</a>' : ''}${!s.mustChangePassword && s.role === 'store' && (!p || s.isManager) && !ONLY ? '<a href="#/features" id="featLink">功能開關</a>' : ''}${many ? '<a href="#/switch" id="switchLink">換店</a>' : ''}<button id="logoutBtn" type="button">登出</button></div>
      <a class="m-guide" id="guideLink" href="guide.html" target="_blank" rel="noopener">📖 操作手冊</a></div>
  </aside>`;
}
// 「本店同仁權限」：只有個人登入的店長（管理系統管理員也算店長）；門市登入、後台管理者帳號都沒有
const canStaffPerm = s => !!(s.person && s.isManager);
function bannerHtml() { return UI.banner ? `<div class="banner" id="uiBanner">${esc(UI.banner)}</div>` : ''; }
function tabsHtml(base, tabs, cur) {
  return `<nav class="tabs">${tabs.map(t => `<a href="#/${base}/${t.id}" data-tab="${t.id}" class="${t.id === cur ? 'on' : ''}">${esc(t.label)}</a>`).join('')}</nav>`;
}

// opts: { cur: 側邊欄高亮項, title: 內容區頂端頁名, sub: 副標 }；沒有 s（登入頁）或強制改密碼時不顯示側邊欄
function frame(s, inner, nav, opts) {
  opts = opts || {};
  if (!s || opts.bare) {
    // 登入／強制改密碼：最上方深色頂條（照貨單辨識系統）＋置中白卡
    app.innerHTML = `<header class="hdr"><div class="logos"></div><span class="ttl" id="sysName">${esc(UI.systemName)}</span></header><section class="login-view">${inner}</section>`;
  } else {
    // 考勤管理（?only=duty）頁首改成一排（2026-12-15）：姓名・門市、換店、操作手冊由考勤模組自己放在那一排（modules/duty/dq-head.js；#embedSwitch、#embedGuide 照舊存在），這裡只留給讀螢幕的人看的 #embedWho
    // 新頁頂（NEWTOP）：門市下拉（#embedSwitch）搬到頁頂那一行，這裡只留給讀螢幕的 #embedWho（姓名・門市）；同名大標題 #pageTitle 也只留給讀螢幕（css/optop.css）
    const embedBar = EMBED && s.person ? (NEWTOP ? `<div class="embed-who"><span id="embedWho">${esc(s.person.name + '・' + s.name)}</span></div>` : ONLY === 'duty' ? `<div class="embed-who embed-who-duty"><span id="embedWho" class="dq-sr">${esc(s.person.name + '・' + s.name)}</span></div>` : `<div class="embed-who"><span id="embedWho">${esc(s.person.name + '・' + s.name)}</span>${onlyStores(s.stores).length > 1 ? '<a href="#/switch" id="embedSwitch">換店</a>' : ''}</div>`) : '';   // 考勤管理放給店長的圖解手冊（2026-10-30 Eason）
    const back = !EMBED && opts.cur !== 'home' ? '<a class="m-back" id="mBack" href="#/" aria-label="回首頁">‹</a>' : '';      // 手機獨立版頂端左側的返回（首頁以外都有），桌面與嵌入不顯示
    const segMode = NEWTOP && opts.tabsSpec !== undefined;      // 這頁的子分頁改畫在頁頂那一行（不再單獨一條分頁列）
    const stores = onlyStores(s.stores);
    const top = NEWTOP && opts.top !== false && !opts.bare && opts.cur !== '' ? opTopHtml({ s, stores, tabs: segMode && opts.tabsSpec ? opts.tabsSpec.tabs : null, base: segMode && opts.tabsSpec ? opts.tabsSpec.base : '', cur: segMode && opts.tabsSpec ? opts.tabsSpec.cur : '', extra: opts.topExtra }) : '';
    app.innerHTML = `<div class="app">${sidebarHtml(s, opts.cur)}<div class="main-wrap"><div class="topbar">${back}<h1 class="page-title" id="pageTitle">${esc(opts.title || '')}</h1>${opts.sub ? `<div class="sub">${esc(opts.sub)}</div>` : ''}${embedBar}</div>${segMode ? '' : (nav || '')}<main>${top}${inner}</main></div></div>${EMBED ? '' : mobileTabsHtml()}`;
    if (top) bindOpTop(app, { onSwitch: switchStore });
    bindMobileChrome(opts.cur);
    repaintBadges();
    if (NEWTOP && opts.cur !== 'home' && opts.cur !== '') ensureBadges();
  }
  applyTheme(s ? s.brand : null, UI.logoUrl);
  bindLogout();
  postNav();
  return app.querySelector('main') || app.querySelector('.login-view');
}
// ---------- 手機獨立版（非嵌入、≤860px）：頂端一行＋底部三格分頁 首頁／功能／我（2026-11-06，照管理系統手機版） ----------
// 版面只靠 CSS 切換（app.css「手機獨立版」）：桌面與嵌入都不顯示這排分頁。「功能」「我」不是新網址，而是把原本的側邊欄（#nav 功能格、.side-user 帳號區）
// 在 body 掛 m-sheet-apps／m-sheet-me 時攤成整頁面板，所以 data-nav 等既有掛勾（e2e、postNav）都還在同一份 DOM。換頁（render 重畫 frame）自動收起。
const mobileTabsHtml = () => `<nav class="m-tabs" id="mTabs" aria-label="主選單"><a class="m-tab" id="mTabHome" href="#/" data-m="home"><span class="ic">🏠</span>首頁</a>`
  + `<button class="m-tab" id="mTabApps" type="button" data-m="apps" aria-expanded="false"><span class="ic">🧰</span>功能</button>`
  + `<button class="m-tab" id="mTabMe" type="button" data-m="me" aria-expanded="false"><span class="ic">🙂</span>我</button></nav>`;
let MCUR = '', SHEET_HASH = '';      // SHEET_HASH：面板打開時的網址；同一個畫面被資料補抓重畫時面板要留著，換了頁才收
function mSync() {
  const body = document.body, tabs = document.getElementById('mTabs');
  if (!tabs) return;
  const sheet = body.classList.contains('m-sheet-apps') ? 'apps' : body.classList.contains('m-sheet-me') ? 'me' : '';
  const on = sheet || (MCUR === 'home' ? 'home' : MCUR ? 'apps' : '');
  const h = document.getElementById('pageTitle');      // 面板打開時頂端寫「功能」「我」，收起還原原本的頁名
  if (h) { if (h.dataset.orig === undefined) h.dataset.orig = h.textContent; h.textContent = sheet === 'apps' ? '功能' : sheet === 'me' ? '我' : h.dataset.orig; }
  tabs.querySelectorAll('.m-tab').forEach(t => {
    const m = t.dataset.m;
    t.classList.toggle('on', m === on);
    if (m !== 'home') t.setAttribute('aria-expanded', String(m === sheet));
    if (m === on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
}
const mClose = () => { document.body.classList.remove('m-sheet-apps', 'm-sheet-me'); mSync(); };
function mToggle(which) {
  const body = document.body, cls = 'm-sheet-' + which, was = body.classList.contains(cls);
  body.classList.remove('m-sheet-apps', 'm-sheet-me');
  if (!was) { body.classList.add(cls); window.scrollTo(0, 0); SHEET_HASH = location.hash; }
  mSync();
}
// 面板裡點連結（功能格、換店、改密碼…）與首頁分頁：收起面板（同一頁的連結不會重畫，要自己收）。掛在 #app 上委派，側邊欄被局部重畫（功能開關）也不失效
app.addEventListener('click', e => { if (e.target.closest && e.target.closest('#sidebar a[href], #mTabHome')) mClose(); });
function bindMobileChrome(cur) {
  if (location.hash !== SHEET_HASH) document.body.classList.remove('m-sheet-apps', 'm-sheet-me');
  MCUR = cur || '';
  const a = document.getElementById('mTabApps'), m = document.getElementById('mTabMe');
  if (a) a.onclick = () => mToggle('apps');
  if (m) m.onclick = () => mToggle('me');
  mSync();
}
function bindLogout() {
  const lb = document.getElementById('logoutBtn');
  // 登出後整頁重新載入：上一個帳號還沒回來的請求、各模組暫存的資料一起清掉，換別店登入不會看到上一店的東西（2026-10-10 Codex 審查）
  if (lb) lb.onclick = async () => { await logout(); location.hash = '#/'; location.reload(); };
}

// ---------- 登入 ----------
// 已建檔門市清單（GET /ui 的 stores；連不上或沒有就不顯示）
function storeListHtml() {
  const list = Array.isArray(UI.stores) ? UI.stores : [];
  if (!list.length) return '';
  return `<div class="store-list" id="storeList"><div class="sl-ttl">已建檔的門市</div><ul>${list.map(x => `<li><span>${esc(x.name)}</span><b>${esc(x.code)}</b></li>`).join('')}</ul></div>`;
}
function viewLogin() {
  const main = frame(null, `<div class="page">${bannerHtml()}<div class="lcard"><h1>${esc(UI.systemName)}</h1>
    <p class="muted">請用門市代號登入（例如 MDGF）</p>${storeListHtml()}
    <form id="loginForm" autocomplete="off"><label class="f" for="code">門市代號<input id="code" type="text" autocapitalize="characters" autocomplete="username" value="${esc(rememberedCode())}"></label>
    <label class="f" for="password">密碼<input id="password" type="password" autocomplete="current-password"></label>
    <p class="pwhint" id="pwHint">第一次使用的預設密碼是 000000，登入後系統會請你設定自己的新密碼。</p>
    <div id="loginErr" class="err" role="alert"></div><button class="lbtn" id="loginBtn" type="submit">登入</button></form>
    ${UI.sso ? '<div class="sso-or"><span>或</span></div><button class="lbtn plain" id="ssoBtn" type="button">用管理系統帳號登入</button>' : ''}
    <div class="login-links"><button type="button" id="forgotBtn" class="linkbtn" aria-expanded="false" aria-controls="forgotBox">忘記密碼</button>
      <a id="guideLink" href="guide.html" target="_blank" rel="noopener">操作手冊</a></div>
    <div class="note" id="forgotBox" hidden>忘記密碼請找管理者，在後台重設。重設後密碼會回到 000000，登入後再自己設定新密碼。</div></div></div></div>`);
  const codeEl = main.querySelector('#code');
  codeEl.oninput = () => { const p = codeEl.selectionStart; codeEl.value = codeEl.value.toUpperCase(); try { codeEl.setSelectionRange(p, p); } catch (e) {} };
  const fb = main.querySelector('#forgotBtn'), fbox = main.querySelector('#forgotBox');
  fb.onclick = () => { fbox.hidden = !fbox.hidden; fb.setAttribute('aria-expanded', String(!fbox.hidden)); };
  const f = main.querySelector('#loginForm');
  const sb = main.querySelector('#ssoBtn');
  if (sb) sb.onclick = () => { SSO_ERR = ''; goDzyLogin(); };
  if (SSO_ERR) setMsg(f.querySelector('#loginErr'), SSO_ERR);
  if (rememberedCode() && !SSO_ERR) main.querySelector('#password').focus();
  f.onsubmit = e => {
    e.preventDefault();
    busy(f.querySelector('#loginBtn'), async () => {
      try {
        await login(f.code.value.trim().toUpperCase(), f.password.value);
        render();
      } catch (er) { setMsg(f.querySelector('#loginErr'), er.message); f.password.value = ''; }
    });
  };
}

// ---------- 改密碼 ----------
function viewPassword(s) {
  const forced = s.mustChangePassword;
  const inner = `<div class="${forced ? 'page' : 'auth-wrap'}"${forced ? '' : ' style="margin-top:8px;padding:0"'}><div class="${forced ? 'lcard' : 'card'}">${forced ? '<h1>請先設定自己的密碼</h1>' : '<h2>改密碼</h2>'}
    <p class="${forced ? 'muted' : 'hint'}">${forced ? '你現在用的是預設密碼（000000），請改成只有你知道的密碼，不可以再用 000000。' : ''}新密碼至少 8 碼。</p>
    <form id="pwForm"><label class="f" for="oldPw">${forced ? '目前的密碼（預設密碼）' : '目前的密碼'}<input id="oldPw" type="password" autocomplete="current-password"></label>
    <label class="f" for="newPw">新密碼（8 碼以上）<input id="newPw" type="password" autocomplete="new-password"></label>
    <label class="f" for="newPw2">再輸入一次新密碼<input id="newPw2" type="password" autocomplete="new-password"></label>
    <div id="pwErr" class="err" role="alert"></div><button class="${forced ? 'lbtn' : 'btn'}" id="pwBtn" type="submit">${forced ? '設定密碼並進入' : '儲存新密碼'}</button>
    ${forced ? '<button class="lbtn plain" id="logoutBtn" type="button">登出</button>' : ''}</form></div></div>`;
  const main = frame(s, inner, '', { bare: forced, cur: '', title: '改密碼' });
  const f = main.querySelector('#pwForm');
  f.onsubmit = e => {
    e.preventDefault();
    const err = main.querySelector('#pwErr');
    if (f.newPw.value === '000000') return setMsg(err, '新密碼不可以是預設密碼 000000');
    if (f.newPw.value.length < 8) return setMsg(err, '新密碼至少要 8 碼');
    if (f.newPw.value !== f.newPw2.value) return setMsg(err, '兩次輸入的新密碼不一樣');
    busy(f.querySelector('#pwBtn'), async () => {
      try { await changePassword(f.oldPw.value, f.newPw.value); go('#/'); }
      catch (er) { setMsg(err, er.message); }
    });
  };
}

// ---------- 首頁 ----------
// 首頁內容區＝「待辦與異常」，依系統分組（順序照後台「介面設定」的卡片順序，與側邊欄同一份）；先畫分組骨架再非同步讀 /home。
// 側邊欄各系統名稱右側顯示件數徽章（0 不顯示、含 error 紅色）。
const rowHtml = it => `<a class="todo-row lv-${esc(it.level)}" href="${esc(it.link)}" data-module="${esc(it.module)}" data-level="${esc(it.level)}"><span class="tx">${esc(it.text)}</span><span class="go" aria-hidden="true">›</span></a>`;
const noteHtml = (id, text) => `<div class="todo-row lv-note" data-module="${esc(id)}" data-level="note"><span class="tx">${esc(text)}</span></div>`;
function fillGroups(d) {   // d＝null 表示整個讀不到
  document.querySelectorAll('#todoBody .todo-group').forEach(g => {
    const id = g.dataset.module, body = g.querySelector('.todo-body');
    const its = d ? (d.items || []).filter(i => i.module === id) : [];
    const failed = !d || (d.errors || []).some(e => e.module === id);
    const ro = isRo(getSession(), id), st = ro && d ? (d.status || []).find(x => x.module === id) : null;      // 只能看的功能：寫現況，不算待辦
    body.innerHTML = its.map(rowHtml).join('') + (st ? rowHtml({ ...st, level: 'note' }) : '') + (failed ? noteHtml(id, '暫時讀不到') : '') || `<div class="todo-empty">${ro ? '只能查看' : '沒有待辦'}</div>`;
  });
}
// 頁頂分頁的紅色數字（2026-12-19）：原本數字只在首頁讀完 /home 後直接貼進 #nav，其他頁 frame() 一重畫 #nav 就沒了，postNav 讀不到就送 badge:0。
// 現在把最近一次的數字記在記憶體（BADGES，只在嵌入模式用；獨立網址的側邊欄照舊），frame() 重畫後補回、postNav 照常從 DOM 讀；
// 非首頁進站、還沒有數字時補讀一次 GET /home（只讀，既有的呼叫，沒有新 API）。
let BADGES = null, BADGE_BUSY = false;      // BADGES＝{ key, by:{ 功能id:{ n, err } } }；key＝哪個登入（換人換店不沿用）
const badgeKey = () => { const s = getSession(); return s ? s.code + '|' + (s.person ? s.person.sub : '') : ''; };
function paintBadges() {
  document.querySelectorAll('#nav .badge').forEach(b => b.remove());
  if (!BADGES) return;
  Object.keys(BADGES.by).forEach(id => {
    const a = document.querySelector(`#nav a[data-nav="${id}"]`), b = BADGES.by[id];
    if (!a || !b.n) return;
    const i = document.createElement('i');
    i.className = 'badge' + (b.err ? ' err' : ''); i.textContent = String(b.n); i.setAttribute('aria-label', `${b.n} 件待處理`);
    a.appendChild(i);
  });
}
function repaintBadges() {      // frame() 重畫 #nav 之後把數字補回去
  if (!(NEWTOP && BADGES && BADGES.key === badgeKey())) return;
  paintBadges();
}
function applyBadges(items) {      // items＝/home 的 items；null＝讀不到（照舊：數字清掉）
  if (NEWTOP) {
    if (items === null) BADGES = null;
    else {
      const by = {};
      items.forEach(it => { const b = by[it.module] || (by[it.module] = { n: 0, err: false }); b.n += Number(it.count) || 0; if (it.level === 'error') b.err = true; });
      BADGES = { key: badgeKey(), by };
    }
    paintBadges();
  } else {
    document.querySelectorAll('#nav .badge').forEach(b => b.remove());
    const by = {};
    (items || []).forEach(it => { const b = by[it.module] || (by[it.module] = { n: 0, err: false }); b.n += Number(it.count) || 0; if (it.level === 'error') b.err = true; });
    Object.keys(by).forEach(id => {
      const a = document.querySelector(`#nav a[data-nav="${id}"]`);
      if (!a || !by[id].n) return;
      const i = document.createElement('i');
      i.className = 'badge' + (by[id].err ? ' err' : ''); i.textContent = String(by[id].n); i.setAttribute('aria-label', `${by[id].n} 件待處理`);
      a.appendChild(i);
    });
  }
  postNav();
}
// 模組自己改了某個功能的數字（開收班巡檢 setNavBadge、出勤核定 setReqBadge 之後發 dzystore-nav）：把畫面上現在的數字記回去，之後 #nav 重畫才不會退回舊數字
function captureBadges() {
  if (!(NEWTOP && BADGES && BADGES.key === badgeKey())) return;
  document.querySelectorAll('#nav a[data-nav]').forEach(a => {
    const b = a.querySelector('.badge');
    BADGES.by[a.dataset.nav] = { n: b ? Number(b.textContent) || 0 : 0, err: !!(b && b.classList.contains('err')) };
  });
}
function ensureBadges() {
  if (BADGES && BADGES.key === badgeKey()) return;
  if (BADGE_BUSY || !getSession()) return;
  BADGE_BUSY = true;
  const key = badgeKey();
  api('GET', '/home').then(d => { if (d && Array.isArray(d.items) && key === badgeKey()) applyBadges(d.items); }, () => { /* 讀不到：這次不顯示數字，下次換頁再試 */ }).then(() => { BADGE_BUSY = false; });
}
// ---------- 嵌入管理系統：選單交給管理系統畫在頁頂（2026-10-20） ----------
// 每次畫面或待辦數字變了，就把 #nav 目前的項目（id＝data-nav、名稱、數字）送給管理系統；
// 管理系統回 dzy-store-tabs 才加 embed-tabs 藏自己的選單；點管理系統的分頁會送 dzy-store-go 過來。
// 考勤管理（?only=duty）：送出勤核定的子分頁（nav.tabs，#/duty/<tab>）；申請審核的待審數字由 duty/state.js setReqBadge 改完發 dzystore-nav 事件再送一次（2026-10-20）
function navItems() {
  const sel = ONLY ? 'nav.tabs a[data-tab]' : '#nav a[data-nav]';
  return [...document.querySelectorAll(sel)].map(a => {
    const b = a.querySelector('.badge');
    const label = [...a.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    return { id: ONLY ? a.dataset.tab : a.dataset.nav, label, badge: b ? Number(b.textContent) || 0 : 0, err: !!(b && b.classList.contains('err')) };
  });
}
function postNav() {
  if (!EMBED) return;
  const on = ONLY ? document.querySelector('nav.tabs a[data-tab].on') : document.querySelector('#nav a[data-nav].on');
  try { window.parent.postMessage({ type: 'dzy-store-nav', v: 1, items: navItems(), cur: on ? (ONLY ? on.dataset.tab : on.dataset.nav) : '' }, EMBED_ORIGIN); } catch (e) { /* parent 不接受就算了 */ }
}
function goNav(id) {
  const ok = typeof id === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(id);
  const a = !ok ? null : ONLY ? document.querySelector(`nav.tabs a[data-tab="${id}"]`) : document.querySelector(`#nav a[data-nav="${id}"]`);
  if (a) return go(a.getAttribute('href'));
  // 管理系統首頁提醒（self／approve／fixed／fixedstaff）：目前這家店的分頁沒有這個 id（例如人資主管停在門市）→ 直接改網址，交給 render()
  // 「分頁屬於別種排班的店 → 自動換店」接手（有權限才換；沒權限顯示沒有權限畫面，不是悄悄留在原地）
  if (ok && ONLY === 'schedule' && Object.prototype.hasOwnProperty.call(SCHED_TAB_MODE, id)) go('#/schedule/' + id);
}

async function loadTodos(tok, cards) {
  let d = null;
  try { d = await api('GET', '/home'); } catch (e) { /* 讀不到：每組顯示「暫時讀不到」 */ }
  if (tok !== renderToken || !document.getElementById('todoBody')) return;
  if (NEWTOP) fillHome(d, cards, tok); else fillGroups(d);
  applyBadges(d ? d.items : null);
}
// 嵌入版首頁（js/home-view.js）：只列有待辦的功能；沒待辦的收成最下面一行；頁頂寫「今天 M/D（週）・N 件事要處理」
function fillHome(d, cards, tok) {
  const model = homeModel(cards, d, (getSession() || {}).roFeatures);
  const body = document.getElementById('todoBody');
  body.innerHTML = homeHtml(model, cards, id => NAV_ICONS[id] || '•');
  const today = document.getElementById('opToday');
  if (today) today.innerHTML = todayHtml(model);
  const low = model.groups.find(g => g.id === 'inventory');
  const lowRow = low && low.rows.find(r => r.kind === 'low');
  if (lowRow) fillLowChips(lowRow.low, tok);
}
// 庫存偏低的前 6 項（名稱＋數量）：/home 只回件數、不回品名，這裡讀庫存模組自己的 bootstrap（既有的讀取，沒有新 API），用 calc.js 同一套規則算（同 server/inventory-calc.js homeLowCount）。讀不到就只留「庫存偏低 N 項」一行
async function fillLowChips(total, tok) {
  let data = null;
  try { data = (await api('POST', '/m/inventory/bootstrap', {}, null, { read: true })).data; } catch (e) { return; }
  if (tok !== renderToken) return;
  const slot = document.querySelector('#todoBody .oph-chips-slot');
  if (!slot) return;
  const html = chipsHtml(lowList(data), total);
  if (html) slot.outerHTML = html;
}
const HOME_MOVED_TEXT = { duty: ['homeOnlyDuty', '出勤相關的工作在管理系統：人資部門 → 考勤管理'], schedule: ['homeOnlySchedule', '排班的工作在管理系統：人資部門 → 排班管理'] };
const homeMovedHtml = k => { const [id, t] = HOME_MOVED_TEXT[k]; return `<p id="${id}">${t}</p><a class="btn" id="${id}Go" href="${MOVED[k].url}" ${attLinkAttr()}>${MOVED[k].btn}</a>`; };
function viewHome(s, tok) {
  const feats = new Set(s.features || []);
  const cards = visibleCards(UI.cards, s.features, MODULES.map(m => m.id), id => !!MOVED[id]);   // 首頁不列出勤核定、自動排班（已移到管理系統）
  // 個人登入且功能只剩已搬走的（出勤核定、自動排班）：指去管理系統，不說「沒有開通任何功能」（2026-10-24 總審；排班同理）
  const movedIds = Object.keys(MOVED).filter(k => feats.has(k));
  const onlyMoved = !!s.person && feats.size > 0 && movedIds.length === feats.size;
  const html = cards.length
    ? NEWTOP ? '<div id="todoBody" class="oph" aria-live="polite"><div class="hint">讀取中…</div></div>'
    : `<div id="todoBody" aria-live="polite">${cards.map(c => `<section class="card todo-group" data-module="${c.id}"><h2>${esc(c.label)}</h2><div class="todo-body"><div class="hint">讀取中…</div></div></section>`).join('')}</div>`
    : s.opsView ? '<div class="card"><p id="opsViewEmpty">你在營運工具只能查看；這家店還沒有開通可以看的功能。</p></div>'
    : onlyMoved ? `<div class="card">${movedIds.map(k => homeMovedHtml(k)).join('')}</div>`
    : `<div class="card"><p>目前還沒有開通任何功能，請洽管理者。</p>${s.role === 'store' && (!s.person || s.isManager) ? '<p class="hint" id="noFeatHint">如果是自己關掉的，可到選單裡你的店名旁「功能開關」打開。</p>' : ''}</div>`;
  const roAll = cards.length > 0 && cards.every(c => isRo(s, c.id));
  frame(s, bannerHtml() + (roAll ? roNoteHtml() : '') + html, '', { cur: 'home', title: '待辦與異常', sub: s.person ? s.person.name + '・' + s.name : s.name, topExtra: `<span class="op-today" id="opToday">${esc(todayLabel())}</span>` });
  if (cards.length) loadTodos(tok, cards);
}

// ---------- 功能開關（門市自己開關，只影響自己這一店；2026-10-14） ----------
// 管理者在後台開通的才會列出來；關掉＝這家店的側邊欄與首頁不再出現、直接打網址也進不去。每個開關一切就送出，失敗就復原
async function viewFeatures(s) {
  if (s.role !== 'store' || (s.person && !s.isManager)) return go('#/');      // 個人登入只有店長可以開關整店功能
  const main = frame(s, `${bannerHtml()}<div class="card"><h2>功能開關</h2>
    <p class="hint">只影響你這家店。管理者沒有開通的功能不會出現在這裡，要開請洽管理者。</p>
    <div id="ftMsg" class="err" role="alert"></div><div id="ftList"><div class="hint">讀取中…</div></div></div>`, '', { cur: '', title: '功能開關' });
  const list = main.querySelector('#ftList'), msg = main.querySelector('#ftMsg');
  let items;
  try { items = (await api('GET', '/my/features')).items || []; } catch (e) { list.innerHTML = ''; return setMsg(msg, e.message); }
  if (!document.body.contains(list)) return;
  const rows = [...(UI.cards || [])].sort((a, b) => a.order - b.order).filter(c => c.visible && items.some(i => i.id === c.id));
  if (!rows.length) { list.innerHTML = '<div class="hint">管理者還沒有替這家店開通任何功能。</div>'; return; }
  list.innerHTML = rows.map(c => `<label class="ft-row"><input type="checkbox" class="ft-chk" data-feat="${esc(c.id)}"${items.find(i => i.id === c.id).on ? ' checked' : ''}><span>${esc(c.label)}</span></label>`).join('');
  list.querySelectorAll('.ft-chk').forEach(box => {
    box.onchange = async () => {
      const want = box.checked;
      box.disabled = true; setMsg(msg, '');
      try {
        const d = await api('POST', '/my/features', { feature: box.dataset.feat, on: want });
        const cur = getSession();
        if (cur) { cur.features = d.features || []; setSession(cur); refreshSidebar(cur); }
      } catch (e) { box.checked = !want; setMsg(msg, e.message); }
      box.disabled = false;
    };
  });
}
// 只重畫側邊欄（功能開關切了之後，不動內容區）
function refreshSidebar(s) {
  const old = document.getElementById('sidebar');
  if (!old) return;
  old.outerHTML = sidebarHtml(s, '');
  applyTheme(s.brand, UI.logoUrl);
  bindLogout();
}

// ---------- 模組 ----------
// 模組程式（動態 import）抓不到時等 1 秒再試一次；還是不行回 null，由 viewModule 顯示「重新整理」。
// 瀏覽器（Chromium 實測）會記住「這個網址下載失敗」、同網址再 import 不會重抓，所以重試時網址加 ?retry=…；
//  重試成功的那份記在 RETRIED，之後切回這個功能直接用它（不然每次都多載一份新的、模組裡的狀態會重來）。
// 模組裡面再引用的檔案失敗時，重試仍會失敗（同樣被記住）→ 只能重新整理。
// 頁面正要離開時中斷的下載交給 whileLeaving（永遠等下去，不顯示提示）。（2026-11-16：e2e 伺服器重設連線時畫面停在登入頁 30 秒）
const MOD_RETRY_MS = 1000;
const RETRIED = {};
async function loadModule(reg) {
  if (RETRIED[reg.id]) return RETRIED[reg.id];
  try { return (await whileLeaving(reg.load())).default; }
  catch (e) { console.warn(`模組 ${reg.id} 載入失敗，1 秒後再試：`, e && e.message); }
  await new Promise(r => setTimeout(r, MOD_RETRY_MS));
  try {
    const m = (await whileLeaving(import(new URL(`../modules/${reg.id}/index.js?retry=${Date.now()}`, import.meta.url).href))).default;
    return (RETRIED[reg.id] = m);
  } catch (e) { console.warn(`模組 ${reg.id} 再試也載入失敗：`, e && e.message); return null; }
}
async function viewModule(s, id, tab, tok) {
  const reg = MODULES.find(m => m.id === id);
  if (!reg || !(s.features || []).includes(id) || (cardOf(id) && !cardOf(id).visible)) return go('#/');
  const mod = await loadModule(reg);
  if (tok !== renderToken) return;
  if (!mod) {   // 兩次都抓不到（網路斷線）：瀏覽器不會重抓下載失敗的模組，只能整頁重新整理
    const main = frame(s, `${bannerHtml()}<div class="card" id="modLoadFail" role="alert"><h2>網路不穩，畫面沒載入完成</h2>
      <p class="hint">請確認網路後按「重新整理」。</p><button type="button" class="btn" id="modLoadReload">重新整理</button></div>`, '', { cur: id, title: labelOf(reg) });
    main.querySelector('#modLoadReload').onclick = () => location.reload();
    return;
  }
  const ro = isRo(s, id);      // 品牌辦公室只能看（js/ro.js）：只用模組列的 roTabs；模組沒列＝還沒做唯讀畫面，不給看
  if (ro && !mod.roTabs) { frame(s, `${bannerHtml()}${roNoteHtml()}<div class="card"><p id="roNone" style="margin:0">這一頁還不能用辦公室帳號查看。</p></div>`, '', { cur: id, title: labelOf(reg) }); return; }
  const tabs = ro ? mod.roTabs : mod.tabsFor ? mod.tabsFor(s) : mod.tabs;   // 依角色不同分頁（出勤核定：管理者多「各店總覽」）
  const cur = tabs.some(t => t.id === tab) ? tab : tabs[0].id;
  // 補上預設分頁前先確認網址還在這個系統：模組載入期間使用者（或 e2e）已點去別的系統、hashchange 還沒觸發時，
  //  不能用 replaceState 把網址改回來，不然新點的系統永遠出不來（2026-10-31 e2e 叫貨看板逾時）
  if (cur !== tab) { if (route().page !== id) return; return history.replaceState(null, '', `#/${id}/${cur}`), render(); }
  const locked = mod.locked && mod.locked();
  const ownTabs = mod.ownTabs && !(ro && mod.roShellTabs);
  const showTabs = !(locked || tabs.length < 2 || ownTabs);
  const main = frame(s, `${bannerHtml()}${ro ? roNoteHtml() : ''}<div id="modBody"></div>`, showTabs ? tabsHtml(id, tabs, cur) : '', { cur: id, title: labelOf(reg), top: !ownTabs, tabsSpec: showTabs ? { base: id, tabs, cur } : null });   // 嵌入時子分頁畫在頁頂那一行（tabsSpec）；巡檢（ownTabs）自己畫頁頂
  const ctx = { el: main.querySelector('#modBody'), tab: cur, session: s, api, rerender: render, readonly: ro };
  const keep = KEEP; KEEP = null;
  const p = locked ? mod.renderGate(ctx) : mod.render(ctx);
  if (keep) Promise.resolve(p).then(() => { if (tok === renderToken) restoreScroll(keep); }, () => {});
}

// ---------- 後台 ----------
async function viewAdmin(s, tab, tok) {
  if (s.role !== 'admin') return go('#/');
  const cur = ADMIN_TABS.some(t => t.id === tab) ? tab : 'accounts';
  const main = frame(s, `<div id="admBody"></div>`, tabsHtml('admin', ADMIN_TABS, cur), { cur: 'admin', title: '後台管理' });
  const view = (await import(`../admin/${cur}.js`)).default;
  if (tok !== renderToken) return;
  view({ el: main.querySelector('#admBody'), api, session: s, ui: UI, refreshUi: async () => { await loadUi(); } });
}

// ---------- 個人帳號登入（管理系統帳號）----------
// 入場券一次性、60 秒：從網址 #sso=<64 hex> 或嵌入時 parent 的 postMessage 拿到，立刻兌換成營運系統自己的登入。
let SSO_ERR = '';        // 個人登入失敗的白話訊息（登入頁／嵌入等待畫面顯示）
let PENDING = null;      // 多店要選時：{ select_token, stores }（只放記憶體，不進任何儲存）
let SSO_BUSY = false;
// ---------- 共用平板換人（開收班巡檢，2026-12-10） ----------
// 管理系統的登入記在這台裝置的瀏覽器裡、不會自己過期：前一位按了「換人」卻沒到管理系統登出，下一位按「用管理系統帳號登入」會被直接帶成前一位。
// 營運系統這邊擋得到的做法：換人時記下「剛換掉的是誰」（localStorage，30 分鐘），下一次個人登入（非嵌入）回來的若還是他，先不採用，問清楚。
const SWITCH_KEY = 'dzystore_ck_switched', SWITCH_TTL_MS = 30 * 60e3;
const AFTER_KEY = 'dzystore_after_sso';      // 個人登入回來後要去的畫面（sessionStorage，同分頁去管理系統再回來還在）
let SAME_HOLD = null;      // 被擋下的登入結果 { d }（只在記憶體）
function switchedOf() { try { const x = JSON.parse(localStorage.getItem(SWITCH_KEY) || 'null'); return x && typeof x.sub === 'string' && Date.now() - Number(x.at) < SWITCH_TTL_MS ? x : null; } catch (e) { return null; } }
const clearSwitched = () => { try { localStorage.removeItem(SWITCH_KEY); } catch (e) { /* 無痕 */ } };
// 換人：記下目前這位，結束營運系統的個人登入，回到登入畫面
export async function switchPerson() {
  const s = getSession();
  if (s && s.person) { try { localStorage.setItem(SWITCH_KEY, JSON.stringify({ sub: s.person.sub, name: s.person.name, at: Date.now() })); } catch (e) { /* 無痕：照樣登出 */ } }
  await logout(); location.hash = '#/'; location.reload();
}
// 門市共用帳號 → 直接去個人登入（不經登入頁），回來直接進 afterHash
export async function toPersonLogin(afterHash) {
  try { if (afterHash && /^#\/[a-z]/.test(afterHash)) sessionStorage.setItem(AFTER_KEY, afterHash); } catch (e) { /* 存不了就回首頁 */ }
  if (getSession()) await logout();
  SSO_ERR = ''; goDzyLogin();
}
// 模組不直接 import shell：開收班巡檢頁送事件 dzystore-person {mode:'switch'|'login', after}
window.addEventListener('dzystore-person', (e) => { const x = (e && e.detail) || {}; if (x.mode === 'switch') switchPerson(); else if (x.mode === 'login') toPersonLogin(x.after); });
function takeAfter() { let h = ''; try { h = sessionStorage.getItem(AFTER_KEY) || ''; sessionStorage.removeItem(AFTER_KEY); } catch (e) { /* 無 */ } return /^#\/[a-z]/.test(h) ? h : ''; }
// 回來的人＝剛換掉的那一位 → 擋下（true）
function holdSame(d) {
  const sw = switchedOf();
  if (EMBED || !sw || !d || !d.person || d.person.sub !== sw.sub) return false;
  SAME_HOLD = { d };
  return true;
}
function viewSameHold() {
  const d = SAME_HOLD.d, nm = d.person.name || '';
  const main = frame(null, `<div class="page"><div class="lcard" id="sameHold"><h1>管理系統目前登入的還是「${esc(nm)}」</h1>
    <p class="muted">「${esc(nm)}」剛剛在這台按了「換人」，但管理系統那邊還沒登出，所以又被帶回來。不是本人的話，勾的紀錄會記在他名下。</p>
    <div id="sameErr" class="err" role="alert"></div>
    <button class="lbtn" id="sameNotMe" type="button">我不是 ${esc(nm)}：去管理系統登出</button>
    <button class="lbtn plain" id="sameIsMe" type="button">我就是 ${esc(nm)}，繼續</button>
    <div class="login-links"><button type="button" id="sameCancel" class="linkbtn">取消</button></div></div></div>`);
  const drop = () => { const t = d.token; SAME_HOLD = null; if (t) api('POST', '/logout', {}, t).catch(() => {}); };
  main.querySelector('#sameNotMe').onclick = () => { drop(); location.href = DZY_ORIGIN + '/#/'; };
  main.querySelector('#sameCancel').onclick = () => { drop(); render(); };
  main.querySelector('#sameIsMe').onclick = () => busy(main.querySelector('#sameIsMe'), async () => {
    try { await adoptResult(d, false); SAME_HOLD = null; clearSwitched(); location.hash = takeAfter() || '#/'; render(); }
    catch (er) { setMsg(main.querySelector('#sameErr'), er.message); }
  });
}
// 嵌入模式開機時 sessionStorage 裡已有登入（可能是上一個人留下的）：在收到管理系統的券、確認是誰之前，不畫模組內容，只畫「正在連線管理系統…」（2026-11-20）。
// 握手成功（runTicket 採用結果）才放行；握手失敗、逾時就停在等待畫面＋「重新連線」，不退回去畫舊登入。
// 「這個 iframe 已經握手驗過是誰」的記號放在 window.name（整頁重載會留著、換成新的 iframe 重掛就沒有）：握手後換人／換店的 location.reload() 不必再握手一次；管理系統重掛 iframe 一定要重新握手。
let EMBED_HOLD = false;
const EMBED_OK = 'dzystore-embed-ok';
const markEmbedOk = () => { try { window.name = EMBED_OK; } catch (e) { /* 不能設就每次重載都再握手一次，只是慢一點 */ } };
let WAIT_TIMER = 0, LAST_READY = 0;
const WAIT_TIMEOUT_MS = 10000;
let UI_READY = Promise.resolve();   // boot() 讀外觀設定那一次（runTicket 畫面前要等它）
const TICKET_RE = /^[0-9a-f]{64}$/;

// 網址帶 #sso= 就讀走並「立刻」用 replaceState 清掉（券不留在網址列、歷史紀錄）。回 ticket、'' 表示格式不對、null 表示網址沒有券
function takeTicketFromHash() {
  if (!/^#sso=/.test(location.hash)) return null;
  const m = /^#sso=([0-9a-f]{64})$/.exec(location.hash);
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* 舊瀏覽器 */ }
  return m ? m[1] : '';
}
async function goDzyLogin() {
  if (MOCK) { const m = await import('./mock.js'); location.hash = '#sso=' + await m.mintTicket(m.mockPersona()); return; }   // 示範模式：假的管理系統，直接發一張假券
  location.href = DZY_LOGIN_URL + '?return=' + encodeURIComponent(location.origin + location.pathname + location.search);
}
// 兌換並採用。fromParent＝嵌入握手：已有登入時，伺服器回的 sub 相同就保留原本的（可能已換過店），不同就先登出舊的再換
async function runTicket(ticket, fromParent) {
  if (SSO_BUSY) return;
  const wasShowing = !!(PENDING || SSO_ERR || EMBED_HOLD);      // 選店畫面或錯誤畫面正顯示著：握手結果出來一定要重畫把它換掉
  SSO_BUSY = true; SSO_ERR = '';
  let quiet = false;      // 同一個人同一家店、權限沒變的重新握手：只換了新 token，不重畫（整個模組被重建、副本重抓，主管看到畫面一直跳；2026-11-18）
  try {
    const old = getSession();
    let r = await ssoRedeem(ticket, { only: ONLY || undefined, prefer: fromParent && old ? old.code : undefined });
    if (r.select_token) {
      const list = onlyStores(r.stores);
      if (!list.length) throw new Error(`你的帳號目前沒有可以使用${ONLY_LABEL[ONLY]}的門市，請洽店長或總部`);
      if (fromParent && old && list.some(x => x.code === old.code)) r = await ssoSelect(r.select_token, old.code);   // 重新握手：先試著進原本那家店
      else if (list.length === 1) r = await ssoSelect(r.select_token, list[0].code);   // 考勤管理只剩一家能用：直接進，不用選
      else { PENDING = { select_token: r.select_token, stores: list }; return; }
    }
    if (!fromParent && holdSame(r)) { PENDING = null; return; }      // 共用平板換人：回來的還是剛換掉的那位，先問（2026-12-10）
    const { kept, changed } = await adoptResult(r, fromParent);
    if (!fromParent) { clearSwitched(); const after = takeAfter(); if (after) { PENDING = null; location.hash = after; return; } }
    PENDING = null; EMBED_HOLD = false; if (fromParent) markEmbedOk();
    quiet = !!(fromParent && kept && !changed && !wasShowing);
    if (!kept && old) { location.hash = ONLY ? `#/${ONLY}/` : '#/'; location.reload(); return; }   // 換了人／換了登入方式：整頁重載，不留上一個人的畫面與暫存
    if (!kept) location.hash = ONLY ? `#/${ONLY}/` : '#/';
  } catch (e) {
    if (getSession() && fromParent && !EMBED_HOLD) console.error('嵌入重新握手失敗：' + e.message);   // 已有登入就不打擾，使用者繼續用目前的（開機還在等第一次握手時除外：那個登入沒驗過，不能畫）
    else SSO_ERR = e.message;
  } finally { SSO_BUSY = false; if (!quiet) { await UI_READY; render(); } }      // 外觀設定還沒到就先等（握手跟讀外觀同時進行）
}
async function onHash() {
  const t = takeTicketFromHash();
  if (t === null) return render();
  if (t) return runTicket(t, false);
  SSO_ERR = '入場券格式不正確，請重新用管理系統帳號登入'; render();
}

// ---------- 嵌入管理系統（?embed=dzy）：postMessage 握手 ----------
// 載入後對 parent 送 ready；只收 origin 與 source 都對的訊息（照公告專區）。每次收到新券都會兌換，sub 不同就先登出舊 session。
const sendReady = () => { LAST_READY = Date.now(); try { window.parent.postMessage({ type: 'dzy-store-ready', v: 1 }, EMBED_ORIGIN); } catch (e) { /* parent 不接受就算了 */ } };
function installEmbed() {
  document.body.classList.add('embed');
  if (ONLY) document.body.classList.add('embed-only', `embed-${ONLY}`);   // 考勤管理／排班管理：不顯示功能列
  if (/(?:^|[?&])ui=new(?:&|#|$)/.test(location.search)) document.body.classList.add('ui-new');   // 管理系統新外觀（2026-11-16，css/ui-new-dzy.css）
  applyFz(document.body, fzFromSearch(location.search));   // 字體大小（2026-12-04，js/fz.js）：開頁時網址帶 fz=1／2／3，沒帶或不合法＝1；只有嵌入時才會走到這裡
  window.addEventListener('message', e => {
    if (e.origin !== EMBED_ORIGIN || e.source !== window.parent) return;
    const m = e.data;
    if (!m || typeof m !== 'object') return;
    // 管理系統改了字體大小：{type:'dzy-fz', fz:1|2|3}（約定不帶 v；帶 v:1 也收）。即時換、不重新整理；網址的 fz= 跟著改，之後整頁重載不會跳回舊的
    if (m.type === 'dzy-fz' && (m.v === undefined || m.v === 1)) { syncFzToUrl(location, history, applyFz(document.body, parseFz(m.fz))); return; }
    if (m.v !== 1) return;
    if (m.type === 'dzy-store-sso' && typeof m.ticket === 'string' && TICKET_RE.test(m.ticket)) runTicket(m.ticket, true);
    else if (m.type === 'dzy-store-logout') embedLogout();
    else if (m.type === 'dzy-store-tabs') document.body.classList.add('embed-tabs');
    else if (m.type === 'dzy-store-go') goNav(m.id);
  });
  window.addEventListener('dzystore-nav', () => { captureBadges(); postNav(); });   // 模組改了分頁數字（出勤核定 setReqBadge、開收班巡檢 setNavBadge）
  sendReady();
}
// 管理系統切走模組時送登出訊息，然後只等 150ms 就拆掉 iframe（dzy modules/storeops/embed.js）：登出訊息一到，上一個人的登入與調撥草稿就要「同步」從 sessionStorage 消失，
// 不能等 /logout 請求回來（網路慢過 150ms，上一個人的東西會留在同分頁，換 B 登入時一度畫出 A 的畫面）。先記下舊 token、同步清掉、立刻換掉畫面，再帶舊 token 補打 /logout；
// 失敗也無妨（伺服器 session 12 小時自然過期）。請求在路上時不重載，免得被重載中斷（最多等 3 秒）。（2026-11-20）
async function embedLogout() {
  PENDING = null; SSO_ERR = ''; EMBED_HOLD = false;
  try { window.name = ''; } catch (e) { /* 同上 */ }
  const old = getSession();
  clearSession();
  LAST_READY = Date.now();        // 這是在登出，不是要再要券（viewEmbedWait 會在沒登入時自動要券）
  render();                       // 沒有登入了：立刻換成等待畫面，上一個人的畫面不留（也擋掉還在畫面上的輸入再把草稿存回去）
  if (old && old.token) {
    let tm;
    try { await Promise.race([api('POST', '/logout', {}, old.token, { keepalive: true }), new Promise(r => { tm = setTimeout(r, 3000); })]); } catch (e) { /* 伺服器端自然過期 */ }
    clearTimeout(tm);
  }
  location.hash = '#/'; location.reload();
}

// 沒有登入、或開機還在等第一次握手：等管理系統給券。等太久（逾時）就顯示可操作的「重新連線」；沒登入的狀態被畫出來（例如登入超過 12 小時過期）也主動再跟管理系統要一張券，不會永遠卡著
function armWaitTimer() {
  if (WAIT_TIMER) return;
  WAIT_TIMER = setTimeout(() => {
    WAIT_TIMER = 0;
    if (!(EMBED_HOLD || !getSession()) || SSO_ERR) return;
    if (SSO_BUSY) return armWaitTimer();
    SSO_ERR = '連線管理系統逾時，請按「重新連線」'; render();
  }, WAIT_TIMEOUT_MS);
}
function viewEmbedWait() {
  if (!SSO_ERR && !SSO_BUSY && !PENDING && Date.now() - LAST_READY > 3000) sendReady();
  armWaitTimer();
  const main = frame(null, `<div class="page"><div class="lcard"><h1>${esc(UI.systemName)}</h1>
    <p class="muted" id="embedStatus" role="status">${esc(SSO_ERR || '正在連線管理系統…')}</p>
    ${SSO_ERR ? '<button class="lbtn plain" id="embedRetry" type="button">重新連線</button>' : ''}</div></div>`);
  const b = main.querySelector('#embedRetry');
  if (b) b.onclick = () => { SSO_ERR = ''; sendReady(); render(); };
}

// 多店：登入後選一家
function viewSelect() {
  const main = frame(null, `<div class="page"><div class="lcard"><h1>選擇要進入的門市</h1><p class="muted">你的帳號可以進入下面這些門市，請選一家。</p>
    <div id="selErr" class="err" role="alert"></div>
    ${sortUnits(PENDING.stores, (x) => x.code).map(x => `<button class="lbtn plain" type="button" data-store="${esc(x.code)}">${esc(x.name)}</button>`).join('')}
    <div class="login-links"><button type="button" id="selCancel" class="linkbtn">取消</button></div></div></div>`);
  main.querySelectorAll('[data-store]').forEach(b => {
    b.onclick = () => busy(b, async () => {
      try {
        const old = getSession();
        const d = await ssoSelect(PENDING.select_token, b.dataset.store);
        if (holdSame(d)) { PENDING = null; return render(); }      // 共用平板換人（2026-12-10）
        await adoptResult(d, false);
        if (!EMBED) { clearSwitched(); const after = takeAfter(); if (after) { PENDING = null; location.hash = after; render(); return; } }
        PENDING = null; if (EMBED) markEmbedOk();      // 嵌入時會走到選店，表示管理系統的券已兌換過
        if (old) { location.hash = ONLY ? `#/${ONLY}/` : '#/'; location.reload(); return; }
        location.hash = ONLY ? `#/${ONLY}/` : '#/'; render();
      } catch (er) { setMsg(main.querySelector('#selErr'), er.message); if (er.code === 'AUTH') PENDING = null; }
    });
  });
  main.querySelector('#selCancel').onclick = () => { PENDING = null; SSO_ERR = ''; render(); };
}
// 換店（已登入的個人帳號）：同分頁換新 token，舊 token 在伺服器立即刪除
function viewSwitch(s) {
  const list = onlyStores(s.stores);
  const main = frame(s, `${bannerHtml()}<div class="card"><h2>換店</h2><p class="hint">選一家要進入的門市；功能與權限會依你在那家店的設定重新計算。</p>
    <div id="swErr" class="err" role="alert"></div>
    <div class="sw-list">${sortUnits(list, (x) => x.code).map(x => `<button class="btn ghost sw-btn" type="button" data-store="${esc(x.code)}"${x.code === s.code ? ' disabled' : ''}>${esc(x.name)}${x.code === s.code ? '（目前）' : ''}</button>`).join('')}</div></div>`, '', { cur: '', title: '換店' });
  main.querySelectorAll('[data-store]').forEach(b => {
    b.onclick = () => busy(b, async () => {
      try {
        const d = await ssoSwitch(b.dataset.store);
        setSession(toSession(d));
        location.hash = ONLY ? `#/${ONLY}/` : '#/'; location.reload();
      } catch (er) { setMsg(main.querySelector('#swErr'), er.message); }
    });
  });
}
// 嵌入頁頂的門市下拉選了別家：走跟上面「換店」頁同一條路（ssoSwitch 換新 token、舊 token 伺服器立即刪除、回首頁重載）；失敗就把選單退回目前這家並顯示原因
async function switchStore(code, sel) {
  const cur = getSession(), err = document.getElementById('opErr');
  if (!cur || code === cur.code) return;
  if (err) setMsg(err, '');
  sel.disabled = true;
  try {
    const d = await ssoSwitch(code);
    setSession(toSession(d));
    location.hash = '#/'; location.reload();
  } catch (er) { sel.disabled = false; sel.value = cur.code; if (err) setMsg(err, er.message); }
}
// 排班管理的頁頂分頁屬於哪種排班（docs/schedule-hq/spec.md §5）；跨入口分頁（go-*）不在表裡，由模組自己處理
const SCHED_TAB_MODE = { board: 'store', needs: 'store', staff: 'store', shifts: 'store', locklog: 'store', self: 'self', approve: 'self', fixed: 'fixed', fixedstaff: 'fixed' };
// 自動換店的保險：5 秒內不對同一家店重複換（權限或設定對不上時不要無限重載）
const AUTO_SW = 'dzystore_autosw';
function autoSwitchOk(code) { try { const x = JSON.parse(sessionStorage.getItem(AUTO_SW) || 'null'); return !(x && x.code === code && Date.now() - x.at < 5000); } catch (e) { return true; } }
async function autoSwitch(s, code, hash) {
  try { sessionStorage.setItem(AUTO_SW, JSON.stringify({ code, at: Date.now() })); } catch (e) { /* 無痕模式 */ }
  const title = ONLY === 'duty' ? '出勤核定' : ONLY ? '排班管理' : '營運工具', cur = ONLY;
  frame(s, '<div class="card"><p class="hint" id="autoSwitch" style="margin:0">切換中…</p></div>', '', { cur, title });
  try { const d = await ssoSwitch(code); setSession(toSession(d)); location.hash = hash || '#/schedule/'; location.reload(); }
  catch (e) { frame(s, `<div class="card"><div class="err" id="autoSwitchErr" role="alert">${esc(e.message)}</div></div>`, '', { cur, title }); }
}
// 排班管理：網址／頁頂點的分頁屬於別種排班的店，但這個人在那邊沒有排班權限
const SCHED_TAB_LABEL = { board: '門市班表', needs: '指定與需求', staff: '門市同仁', shifts: '班別與設定', locklog: '鎖定紀錄', self: '我的班表', approve: '部屬班表', fixed: '央廚班表', fixedstaff: '固定班別' };
function viewSchedNoAccess(s, tab) {
  frame(s, `<div class="card"><h2>排班管理</h2><p class="hint" id="schedNoAccess">你沒有「${esc(SCHED_TAB_LABEL[tab] || '這個頁面')}」的排班權限。</p>
    <a class="btn ghost" href="#/schedule/" id="schedNoAccessBack">回到這家店的排班</a></div>`, '', { cur: '', title: '排班管理' });
}
// ?only=… 但這家店沒有該功能的權限（出勤核定／排班）：說明＋多店可換店
function viewNoOnly(s, adminOnly) {
  const many = s.person && onlyStores(s.stores).length > 1;
  const name = ONLY === 'duty' ? '出勤核定' : '自動排班', id = ONLY === 'duty' ? 'Duty' : 'Schedule';
  // adminOnly：有排班的查看權（出勤核定要對班表），但門市排班只給能排班的人（本店店長同等職、人資主管、管理員；2026-10-24 Eason）
  const msg = adminOnly ? '排班只有本店店長、人資主管或管理員可以使用。' : `你的帳號在這家店（${esc(s.name)}）沒有${ONLY_LABEL[ONLY]}的權限。`;
  frame(s, `<div class="card"><h2>${name}</h2><p class="hint" id="onlyNo${adminOnly ? 'ScheduleAdmin' : id}">${msg}${many ? '可以換到別家店試試。' : adminOnly ? '' : '如需使用請洽總部。'}</p>
    ${many ? `<a class="btn ghost" href="#/switch" id="no${id}Switch">換店</a>` : ''}</div>`, '', { cur: '', title: name });
}
// 營運工具：這個人沒有任何一家小辛辣、墨竹亭的店（2026-12-24）。開著舊畫面的人權限收掉後也會看到這頁
function viewNoOps(s) {
  frame(s, `<div class="card"><h2>營運工具</h2><p class="hint" id="noOps">營運工具目前只開放小辛辣、墨竹亭的門市與品牌辦公室使用。考勤、排班請到管理系統的「考勤管理」「排班管理」。</p></div>`, '', { cur: '', title: '營運工具', bare: true });
}
// 舊網址 #/duty/…、#/schedule/…（非 ?only=）：不渲染，改提示已移到管理系統（duty：spec §17.3；schedule：hr-move-spec §3，共用同一個畫面）
function viewMoved(s, id) {
  const m = MOVED[id];
  frame(s, `<div class="card"><h2>${m.title}</h2><p id="${m.mid}">${m.title}已移到管理系統：${m.where}</p>
    <a class="btn" id="${m.mid}Go" href="${m.url}" ${attLinkAttr()}>${m.btn}</a></div>`, '', { cur: '', title: m.title });
}
async function viewStaffPerm(s, tok) {
  if (!canStaffPerm(s)) return go('#/');
  const main = frame(s, '<div id="spBody"></div>', '', { cur: 'staffperm', title: '本店同仁權限' });
  const view = (await import('./staffperm.js')).default;
  if (tok !== renderToken) return;
  view({ el: main.querySelector('#spBody'), api, session: s, ui: UI });
}

// 個人登入：開頁時向伺服器重讀自己的權限（店長改過本店同仁權限、總部改過作廢／考勤，重新開頁就立刻看到；伺服器每個請求本來就會重算，這裡只是讓畫面跟上）
async function refreshMe() {
  const s = getSession();
  if (!s || !s.person) return;
  try {
    const d = await api('GET', '/me');
    const cur = getSession();
    if (cur && cur.token === s.token) setSession({ ...cur, name: d.name || cur.name, brand: d.brand || cur.brand, features: d.features || [], canVoid: !!d.canVoid, isManager: !!d.isManager, scheduleAdmin: !!d.scheduleAdmin, dutyUnlocked: !!d.dutyUnlocked, dutyManager: d.dutyManager !== false, dutyHours: d.dutyHours !== false, stores: d.stores || cur.stores, attStores: d.attStores || [], dutyView: d.dutyView || null, ...schedPart(d), dutyDirector: d.dutyDirector === true ? true : undefined, dutyUx4: d.dutyUx4 && typeof d.dutyUx4 === 'object' ? d.dutyUx4 : undefined, ckKind: typeof d.ckKind === 'string' ? d.ckKind : undefined, ckAdmin: d.ckAdmin === true ? true : undefined, opsView: d.opsView === true ? true : undefined, roFeatures: Array.isArray(d.roFeatures) && d.roFeatures.length ? d.roFeatures : undefined });      // 開收班巡檢（2026-12-10）      // dutyUx4：考勤第 4 批前端開關（2026-12-02，modules/duty/ux4.js），沒有＝undefined＝照現行      // dutyDirector：總監代開（2026-12-01），不是總監＝undefined（存進 sessionStorage 時自然掉）
  } catch (e) { /* 登入失效 api 已處理；連不上就先沿用舊的 */ }
}

let lastRouteKey = '', KEEP = null;
const restoreScroll = (k) => { if (!k) return; document.querySelectorAll('.scroll').forEach((e, i) => { if (k.x[i]) e.scrollLeft = k.x[i]; }); window.scrollTo(0, k.y); };
export async function render() {
  const tok = ++renderToken;
  let s = getSession();
  if (SAME_HOLD) return viewSameHold();
  if (PENDING) return viewSelect();
  if (!s || EMBED_HOLD) return EMBED ? viewEmbedWait() : viewLogin();
  if (s.mustChangePassword) return viewPassword(s);
  const r = route();
  // 同一個畫面重畫（存檔後、資料補抓後）：保留上下與表格左右捲動位置，不跳回最上面；換頁才回到頂端（2026-10-31 Eason）
  const rk = r.page + '/' + r.tab;
  KEEP = rk === lastRouteKey ? { y: window.scrollY, x: [...document.querySelectorAll('.scroll')].map(e => e.scrollLeft) } : null;
  lastRouteKey = rk;
  if (!KEEP) window.scrollTo(0, 0);
  // 營運工具只開放小辛辣、墨竹亭的店（2026-12-24）：目前停在別的店（例如央廚、總部）→ 換到第一家可用的；一家都沒有＝說明
  if (!ONLY && s.person && (s.stores || []).some(x => x.ops !== undefined) && !(s.stores.find(x => x.code === s.code) || {}).ops) {
    const t = onlyStores(s.stores)[0];
    if (!t) return viewNoOps(s);
    if (autoSwitchOk(t.code)) return autoSwitch(s, t.code, '#/');
  }
  if (r.page === 'switch') return s.person ? viewSwitch(s) : go('#/');
  if (ONLY) {                               // ?only=duty／schedule：只有該功能（含換店）；首頁與其他功能都不顯示
    if (!(s.features || []).includes(ONLY)) {
      // 區督導、總監這類：這家店沒有排班權、但在總部（或央廚、別家門市）有 → 直接切過去（優先總部），不要先顯示沒有權限
      // 考勤管理：這家店沒有出勤核定、但別家有 → 直接切過去（例如嵌入重新握手時沿用了舊的店）
      if (ONLY === 'duty' && s.person) { const t = onlyStores(s.stores).find(x => x.duty === true); if (t && autoSwitchOk(t.code)) return autoSwitch(s, t.code, '#/duty/'); }
      if (ONLY === 'schedule' && s.person) { const t = pickSchedStore(s, 'self') || pickSchedStore(s, 'fixed') || pickSchedStore(s, 'store'); if (t && autoSwitchOk(t.code)) return autoSwitch(s, t.code, '#/schedule/'); }
      return viewNoOnly(s);
    }
    if (ONLY === 'schedule' && s.person) {
      const mode = s.schedMode || 'store';
      if (mode === 'store') rememberSchedStore(s.code);
      // 網址的分頁屬於別種排班的店（例如管理系統首頁提醒直接開 #/schedule/approve）→ 自動換到那種店（能進才換；沒有就留在這裡，由模組顯示第一個分頁）
      const want = r.page === 'schedule' ? SCHED_TAB_MODE[r.tab] : undefined;      // 只看排班的網址（#/duty/approve 這類別的功能網址會轉回排班，不算）
      const fixedShifts = r.tab === 'shifts' && mode === 'fixed' && s.scheduleAdmin;      // 央廚的「班別設定」也用 shifts 分頁（2026-10-25），不要當成門市分頁換店
      if (want && want !== mode && !fixedShifts) {
        const t = pickSchedStore(s, want);
        if (t && autoSwitchOk(t.code)) return autoSwitch(s, t.code, location.hash);
        if (!t) return viewSchedNoAccess(s, r.tab);      // 沒有那邊的排班權限：說清楚，不要悄悄顯示別種排班的畫面
      }
      // 個人登入：門市排班只給能排班的人；只能看的主管（區督導、總監…）不看門市排班——有總部／央廚入口的轉過去，沒有就說明
      if (mode === 'store' && !s.scheduleAdmin && !s.schedView) {      // schedView：督導／總監唯讀看門市班表（2026-10-25 Eason）
        const t = pickSchedStore(s, 'self') || pickSchedStore(s, 'fixed');
        if (t && autoSwitchOk(t.code)) return autoSwitch(s, t.code, '#/schedule/');
        return viewNoOnly(s, true);
      }
    }
    if (r.page !== ONLY) { history.replaceState(null, '', `#/${ONLY}/`); return render(); }
  }
  if (!ONLY && MOVED[r.page]) return viewMoved(s, r.page);   // 一般模式進 #/duty/…、#/schedule/…（ONLY 已在上面處理）
  if (r.page === 'password') return s.person ? go('#/') : viewPassword(s);
  if (r.page === 'staffperm') return viewStaffPerm(s, tok);
  if (r.page === 'features') return viewFeatures(s);
  if (r.page === 'admin') return viewAdmin(s, r.tab, tok);
  if (r.page) return viewModule(s, r.page, r.tab, tok);
  return viewHome(s, tok);
}

async function boot() {
  if (MOCK) { const db = document.getElementById('demoBar'); db.textContent = '示範模式：資料只存在這個瀏覽器，不會送到真的系統'; db.hidden = false; document.body.classList.add('has-demo'); }
  initAuth(() => { location.hash = '#/'; if (EMBED) sendReady(); render(); }, () => render());      // 嵌入時登入過期 → 再對 parent 要一張新券
  // 外觀設定、身分重查、跟管理系統要入場券三件事同時進行（2026-11-02：原本一件做完才做下一件，每件都要等一趟網路）
  UI_READY = loadUi();
  window.addEventListener('hashchange', onHash);
  if (EMBED) { EMBED_HOLD = !!getSession() && window.name !== EMBED_OK; installEmbed(); }      // 開機就有登入：先不畫，等管理系統的券確認是誰（EMBED_HOLD）
  await Promise.all([UI_READY, EMBED_HOLD ? null : refreshMe()]);      // 還沒驗過是誰就不用舊 token 去重讀權限
  const t = takeTicketFromHash();                                  // 從管理系統帶券回來：先兌換再畫第一個畫面
  if (t === null) return render();
  if (t) await runTicket(t, false); else { SSO_ERR = '入場券格式不正確，請重新用管理系統帳號登入'; render(); }
}
boot();
