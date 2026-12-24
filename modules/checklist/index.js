// 開收班巡檢（2026-12-10，docs/checklist/progress.md）：今日巡檢／歷史紀錄／分析報表／設定。
// 權限一律由伺服器擋（server/checklist.js）；這裡只依 session.ckKind 決定顯示哪些分頁，讀回來的 role 再決定按鈕。
import { isRo, roBlankHtml } from '../../js/ro.js';
import { esc } from '../../js/ui.js';
import { api } from '../../js/api.js';
import { EMBED } from '../../js/config.js';
import { SHIFTS, SHIFT_LABEL, mdw, ensureCss, toast, sheet, areaHtml, setNavBadge, writeApi, writeFailMsg } from './common.js';
import { renderHistory } from './history.js';
import { renderReport } from './report.js';
import { renderSettings, startNewArea } from './settings.js';
import { importButtons, bindImport } from './importv.js';

const S = { key: '', data: null, shift: '', exp: {}, yest: false, saving: new Set(), loadedAt: 0, refreshT: null };
const SHIFT_KEY = 'dzystore_ck_shift';
const keyOf = s => `${s.code}|${s.person ? s.person.sub : ''}|${s.token || ''}`;

function tabsFor(s) {
  const k = s && s.person ? s.ckKind : '';
  const tabs = [{ id: 'today', label: '今日巡檢' }];
  if (!s || !s.person) return tabs;                      // 門市共用帳號：只看今天
  tabs.push({ id: 'history', label: '歷史紀錄' });
  if (k === 'manager' || k === 'viewer' || s.ckAdmin) tabs.push({ id: 'report', label: '分析報表' });
  if (k === 'manager' || s.ckAdmin) tabs.push({ id: 'settings', label: '設定' });
  return tabs;
}

// 頁頂一行（2026-12-17 改版）：門市（多店才有「換店」）｜日期（今日巡檢才有）｜現在是誰＋換人（今日巡檢才有）｜分段按鈕（今日巡檢／歷史紀錄／分析報表／設定）。
// 分頁列由這裡畫（模組標 ownTabs，shell 不再畫那一排）；嵌在管理系統時管理系統頁頂已有分頁，shell 的標題與「姓名・門市」那一列也用 CSS 收起來。
function topHtml(s, tabs, cur) {
  const many = !!(s && s.person && (s.stores || []).filter(x => x.ops !== false).length > 1);      // ops：營運工具只列小辛辣、墨竹亭的店（同 js/shell.js onlyStores，2026-12-24）
  const seg = tabs.length > 1 ? `<nav class="ck-seg" id="ckSeg" aria-label="開收班巡檢分頁">${tabs.map(t => `<a href="#/checklist/${t.id}" data-tab="${t.id}" class="${t.id === cur ? 'on' : ''}"${t.id === cur ? ' aria-current="page"' : ''}>${esc(t.label)}</a>`).join('')}</nav>` : '';
  return `<div class="ck-top" id="ckTop"><div class="ck-top-l"><b id="ckStore">${esc((s && s.name) || '')}</b>${many ? '<a class="ck-link" href="#/switch" id="ckSwitchStore">換店</a>' : ''}<span id="ckTopDay" class="ck-topday"></span></div>
    <div class="ck-top-r"><span id="ckTopWho" class="ck-me"></span>${seg}</div></div>`;
}

export default {
  id: 'checklist',
  tabs: [{ id: 'today', label: '今日巡檢' }],
  tabsFor,
  roTabs: [{ id: 'today', label: '今日巡檢' }, { id: 'history', label: '歷史紀錄' }, { id: 'report', label: '分析報表' }],      // 品牌辦公室只能看（js/ro.js）
  ownTabs: true,
  render(ctx) {
    ensureCss();
    const k = keyOf(ctx.session);
    if (S.key !== k) { S.key = k; S.data = null; S.exp = {}; S.yest = false; S.saving = new Set(); S.shift = ''; }
    S.session = ctx.session;
    if (ctx.tab !== 'today') S.data = null;      // 去過別的分頁（可能標了不營業、改了設定）：回今日巡檢重新讀
    const wrap = ctx.el.closest('.main-wrap'); if (wrap) wrap.classList.add('ck-wrap');
    ctx.el.innerHTML = `<div class="ck">${topHtml(ctx.session, tabsFor(ctx.session), ctx.tab)}<div id="ckPage"></div></div>`;
    const sub = Object.assign({}, ctx, { el: ctx.el.querySelector('#ckPage') });
    if (ctx.tab === 'history') return renderHistory(sub);
    if (ctx.tab === 'report') return renderReport(sub);
    if (ctx.tab === 'settings') return renderSettings(sub);
    return renderToday(sub);
  },
};

async function load() {
  S.data = await api('POST', '/m/checklist/today', {}, null, { read: true });
  S.loadedAt = Date.now();
  setNavBadge(isRo(S.session, 'checklist') ? 0 : (S.data.todos || []).length);
  return S.data;
}

function pickShift(d) {
  if (S.shift) return S.shift;
  let saved = '';
  try { saved = sessionStorage.getItem(SHIFT_KEY) || ''; } catch (e) { /* 無痕 */ }
  if (SHIFTS.includes(saved) && saved) return (S.shift = saved);
  const o = d.summary.open;
  return (S.shift = o.total > 0 && o.done >= o.total ? 'close' : 'open');
}

async function renderToday(ctx) {
  const el = ctx.el;
  if (!S.data) {
    el.innerHTML = '<div class="card"><p class="hint" style="margin:0">讀取中…</p></div>';
    try { await load(); } catch (e) {
      if (!el.isConnected) return;
      el.innerHTML = `<div class="card"><div class="err" id="ckLoadErr" role="alert">${esc(e.message)}</div><button class="btn mt" id="ckRetry" type="button">重新讀取</button></div>`;
      el.querySelector('#ckRetry').onclick = () => ctx.rerender();
      return;
    }
  } else if (Date.now() - S.loadedAt > 20000) { load().then(() => { if (el.isConnected) paint(ctx); }, () => {}); }
  if (!el.isConnected) return;
  paint(ctx);
}

// 昨天沒完成（server 待辦裡 kind＝missed，文字「昨天開班：內場未完成」）：一行黃色提示＋摘要，按「看是哪些」展開原本的清單。其餘今天的提醒（還有幾項沒做、等檢查、異常）卡片上已經看得到，不在這裡重複
const MISSED = /^昨天(開班|收尾)：(.+?)未完成$/;
function yestHtml(d) {
  const list = (d.todos || []).filter(t => t.kind === 'missed');
  if (!list.length) return '';
  const cnt = { 開班: 0, 收尾: 0 }, names = [];
  for (const t of list) { const m = MISSED.exec(t.text); if (m) { cnt[m[1]]++; if (!names.includes(m[2])) names.push(m[2]); } }
  const parts = ['開班', '收尾'].filter(k => cnt[k]).map(k => `${k} ${cnt[k]} 區`);
  const sum = parts.length ? `${parts.join('、')}${names.length ? `（${esc(names.join('、'))}）` : ''}` : '';
  return `<div class="ck-yest" id="ckYest"><div class="ck-yest-row"><span class="ic" aria-hidden="true">⚠</span><b>昨天有 ${list.length} 區沒完成</b>${sum ? `<span class="sum">${sum}</span>` : ''}<button type="button" class="ck-link" id="ckYestBtn" aria-expanded="${S.yest}" aria-controls="ckTodos">看是哪些 ›</button></div>
    <ul class="ck-todos" id="ckTodos"${S.yest ? '' : ' hidden'}>${list.map(t => `<li class="${t.level === 'warn' ? 'warn' : ''}">${esc(t.text)}</li>`).join('')}</ul></div>`;
}
// 開班、收尾兩張大卡：圓形進度、「12 / 21 項・1 區通過」、狀態標籤；選中的藍框，點卡片切換
function shiftCard(d, sh, cur) {
  const x = d.summary[sh], areas = d.shifts[sh] || [], off = d.closed && d.closed[sh];
  const full = x.total > 0 && x.done >= x.total;
  const p = x.total ? Math.round(x.done / x.total * 100) : 0;
  const passed = areas.filter(a => a.status === 'passed').length;
  const allOk = areas.length > 0 && passed === areas.length;
  const [cls, lab] = off ? ['', '不營業'] : allOk ? ['ok', '全部通過'] : x.done > 0 ? ['warn', '進行中'] : ['', '還沒開始'];
  return `<button type="button" class="ck-shift${cur === sh ? ' on' : ''}${full ? ' full' : ''}" data-act="shift" data-shift="${sh}" aria-pressed="${cur === sh}">
    <span class="ck-ring" style="--p:${off ? 0 : p}"><span>${off ? '—' : p + '%'}</span></span>
    <span class="tx"><span class="t">${SHIFT_LABEL[sh]}</span><span class="n">${off ? '不營業' : `${x.done} / ${x.total} 項<span class="lg">・${passed} 區通過</span>`}</span></span>
    <span class="ck-chip st ${cls}">${lab}</span></button>`;
}

function paint(ctx) {
  if (ctx.readonly && S.data.blank) { ctx.el.innerHTML = roBlankHtml(); return; }
  const el = ctx.el, d = S.data, role = d.role;
  const shift = pickShift(d);
  // 「現在是誰」放頁頂右側（共用平板換人，2026-12-10）：個人帳號＝姓名＋換人（嵌在管理系統時不給換人，要從管理系統登出）；共用帳號＝下方說明＋直接去個人登入
  const shared = d.viewOnlyReason === 'shared';
  const who = shared ? '' : `現在是 <b id="ckWhoName">${esc(d.me ? d.me.name : '')}</b>${EMBED ? '' : '<button type="button" class="ck-link" id="ckSwitch">換人</button>'}`;
  const slotDay = document.getElementById('ckTopDay'), slotWho = document.getElementById('ckTopWho');
  if (slotDay) slotDay.innerHTML = `<b id="ckDay">${esc(mdw(d.bday))}</b><small>清晨 5 點換日</small>`;
  if (slotWho) slotWho.innerHTML = who;
  const ro = shared
    ? `<div class="ck-ro ck-who" id="ckRo" role="note"><span>目前是<b>門市共用帳號</b>，只能看。要勾選請用個人帳號登入。</span>${d.sso ? '<button type="button" class="btn" id="ckToPerson">用個人帳號登入</button>' : ''}</div>`
    : role.tick || ctx.readonly ? '' : '<div class="ck-ro" id="ckRo" role="note">你可以看這個單位的巡檢，但不能勾選。</div>';
  const closed = d.closed && d.closed[shift] ? `<div class="ck-ro" id="ckClosed" role="note">今天${SHIFT_LABEL[shift]}已由 ${esc(d.closed[shift].name)} 標成<b>不營業</b>，不用勾。</div>` : '';
  const areas = d.shifts[shift] || [];
  if (d.blank) {                 // 墨竹亭還沒建任何項目：不畫 0／0 的開班收尾卡，講清楚誰可以建
    el.innerHTML = `${ro}<div class="ck-empty card" id="ckBlank"><p><b>還沒有建立內容</b></p>${role.settings
      ? '<p>先建立區域，再加開班、收尾要檢查的項目；或匯入店裡原本的 Excel。</p><button type="button" class="btn" id="ckBlankAdd">＋ 新增區域與項目</button>' + importButtons()
      : '<p>請店長建立。</p>'}</div>`;
    const add = el.querySelector('#ckBlankAdd');
    if (add) add.onclick = () => { startNewArea(); location.hash = '#/checklist/settings'; };
    // 匯入完直接到設定頁：看得到匯進來的內容，接著指定檢查人
    bindImport(el, { api, store: d.store.code, toast, done: () => { S.data = null; location.hash = '#/checklist/settings'; } });
    bindWho(el);
    return;
  }
  el.innerHTML = `${ro}<div class="ck-shifts">${SHIFTS.map(sh => shiftCard(d, sh, shift)).join('')}</div>${closed}${yestHtml(d)}
    <div id="ckAreas">${areas.length ? areas.map(a => areaHtml(a, { role, shift, saving: S.saving, readonly: !!closed, fold: true, expanded: !!S.exp[shift + '|' + a.id] })).join('') : `<div class="ck-empty card">今天${SHIFT_LABEL[shift]}沒有要檢查的項目${role.settings ? '，可以到「設定」新增' : ''}。</div>`}</div>`;
  el.querySelectorAll('[data-act=shift]').forEach(b => { b.onclick = () => { S.shift = b.dataset.shift; try { sessionStorage.setItem(SHIFT_KEY, S.shift); } catch (e) { /* 無痕 */ } paint(ctx); }; });
  const yb = el.querySelector('#ckYestBtn');
  if (yb) yb.onclick = () => { S.yest = !S.yest; yb.setAttribute('aria-expanded', String(S.yest)); el.querySelector('#ckTodos').hidden = !S.yest; };
  el.querySelectorAll('[data-act=expand]').forEach(b => { b.onclick = () => { const k = shift + '|' + b.dataset.area; S.exp[k] = !S.exp[k]; paint(ctx); }; });
  // 整行都能點（項目列的空白處也算）：「異常」鈕與連結自己處理，其餘一律當成點項目
  el.querySelectorAll('.ck-item[data-item]').forEach(li => {
    const go = () => onTap(ctx, Number(li.closest('.ck-area').dataset.area), Number(li.dataset.item));
    const tap = li.querySelector('[data-act=tap]');
    if (tap) tap.onclick = go;
    li.onclick = e => { if (e.target === li && tap && !tap.disabled) go(); };
  });
  el.querySelectorAll('[data-act=abn]').forEach(b => { b.onclick = () => onAbn(ctx, Number(b.closest('.ck-area').dataset.area), Number(b.dataset.item)); });
  el.querySelectorAll('[data-act=pass]').forEach(b => { b.onclick = () => onPass(ctx, Number(b.dataset.area), b); });
  el.querySelectorAll('[data-act=rejarea]').forEach(b => { b.onclick = () => onRejectArea(ctx, Number(b.dataset.area)); });
  bindWho(el);
}
// 頁頂「換人」與共用帳號的「用個人帳號登入」
function bindWho(el) {
  const sw = document.getElementById('ckSwitch');
  if (sw) sw.onclick = () => { sw.disabled = true; window.dispatchEvent(new CustomEvent('dzystore-person', { detail: { mode: 'switch' } })); };
  const tp = el.querySelector('#ckToPerson');
  if (tp) tp.onclick = () => { tp.disabled = true; window.dispatchEvent(new CustomEvent('dzystore-person', { detail: { mode: 'login', after: '#/checklist/today' } })); };
}

const findArea = id => (S.data.shifts[S.shift] || []).find(a => a.id === id);
function recount(a) {
  a.total = a.items.length; a.done = a.items.filter(i => i.state).length; a.abn = a.items.filter(i => i.state === 'abn').length;
  a.status = a.pass && a.done === a.total ? 'passed' : a.done === a.total && a.total > 0 ? 'ready' : a.done > 0 ? 'doing' : 'todo';
  const all = S.data.shifts[S.shift];
  S.data.summary[S.shift] = { total: all.reduce((n, x) => n + x.total, 0), done: all.reduce((n, x) => n + x.done, 0) };
}
function later() { clearTimeout(S.refreshT); S.refreshT = setTimeout(() => { load().then(() => { const el = document.querySelector('#ckPage'); if (el && el.querySelector('#ckAreas')) paint({ el }); }, () => {}); }, 1200); }

async function send(ctx, area, item, to, note) {
  const k = S.shift + '|' + item.id;
  if (S.saving.has(k)) return;
  S.saving.add(k); paint(ctx);
  try {
    const r = await writeApi(api, '/m/checklist/mark', { bday: S.data.bday, shift: S.shift, itemId: item.id, to, expect: item.state, note: note || '' });
    Object.assign(item, r.item, { rej: to ? null : item.rej });
    recount(area);
    if (to === '' ) toast('已取消（紀錄會留下）');
  } catch (e) { fail(e); }
  finally { S.saving.delete(k); if (ctx.el.isConnected) paint(ctx); later(); }
}
// 寫入失敗（勾選、取消、異常、檢查通過、退回）：一律明講沒有存到；畫面本來就只在成功後才改，這裡再重新讀一次對齊實際狀態（逾時的可能其實存到了）
function fail(e) {
  toast(writeFailMsg(e), true);
  later();
}

// 點項目整行：沒勾＝勾完成；已勾（含異常）＝跳出選單（取消勾選、改寫異常說明、改回完成、標異常、退回這一項，有哪些看權限）；沒有任何可做的動作＝照舊顯示提示
function menuBtns(a, i, role) {
  const mineOrMgr = i.byMe || role.manager;
  const btns = [];
  if (!a.pass && (!i.state || mineOrMgr)) btns.push({ id: 'abn', label: i.state === 'abn' ? '改寫異常說明' : '標「異常」並寫一句說明' });
  if (!a.pass && i.state === 'abn' && mineOrMgr) btns.push({ id: 'done', label: '改回「完成」' });
  if (!a.pass && i.state && mineOrMgr) btns.push({ id: 'undo', label: '取消勾選', cls: 'ghost' });
  if (i.state && (a.iCheck || role.manager)) btns.push({ id: 'reject', label: '退回這一項（寫原因）', cls: 'ghost' });
  return btns;
}
function onTap(ctx, areaId, itemId) {
  const a = findArea(areaId), role = S.data.role;
  if (!a || !role.tick) return;
  const i = a.items.find(x => x.id === itemId);
  if (!i) return;
  if (!i.state && !a.pass) return send(ctx, a, i, 'done');
  if (i.state && menuBtns(a, i, role).length) return onMore(ctx, areaId, itemId);
  if (a.pass) return toast(`這一區已由 ${a.pass.name} 檢查通過，要改請檢查人先退回那一項`, true);
  toast(`已由 ${i.by ? i.by.name : '別人'} ${i.state === 'abn' ? '標異常' : '完成'}`);
}

// 「異常」鈕：直接寫一句說明、存成異常
async function onAbn(ctx, areaId, itemId) {
  const a = findArea(areaId), i = a && a.items.find(x => x.id === itemId);
  if (!i || !S.data.role.tick || a.pass) return;
  const v = await sheet({ title: `異常：${i.text}`, input: { label: '一句說明（例：冷藏 9 度偏高）', max: 60 }, buttons: [{ id: 'ok', label: '存成異常', need: true }] });
  if (v) return send(ctx, a, i, 'abn', v.value);
}
async function doReject(ctx, a, i) {
  const v = await sheet({ title: `退回：${i.text}`, input: { label: '退回原因（例：桌面沒擦乾）', max: 60 }, buttons: [{ id: 'ok', label: '退回', need: true }] });
  if (!v) return;
  try { await writeApi(api, '/m/checklist/reject', { bday: S.data.bday, shift: S.shift, itemId: i.id, reason: v.value }); toast('已退回，請同仁重做'); await load(); }
  catch (e) { fail(e); }
  if (ctx.el.isConnected) paint(ctx);
}
// 卡片底部「退回」：先選哪一項（只列已勾的），再寫原因；之後同「退回這一項」
async function onRejectArea(ctx, areaId) {
  const a = findArea(areaId), role = S.data.role;
  if (!a || !role.tick || !(a.iCheck || role.manager)) return;
  const done = a.items.filter(x => x.state);
  if (!done.length) return toast('這一區還沒有可以退回的項目');
  const pick = await sheet({ title: '退回哪一項？', buttons: done.map(x => ({ id: 'i' + x.id, label: x.text, cls: 'ghost' })) });
  if (!pick) return;
  const i = done.find(x => 'i' + x.id === pick.id);
  if (i) return doReject(ctx, a, i);
}

async function onMore(ctx, areaId, itemId) {
  const a = findArea(areaId), role = S.data.role;
  const i = a && a.items.find(x => x.id === itemId);
  if (!i) return;
  const btns = menuBtns(a, i, role);
  if (!btns.length) return toast(a.pass ? '這一區已檢查通過' : `這一項是 ${i.by ? i.by.name : '別人'} 勾的，只有他本人或店長可以改`);
  const pick = await sheet({ title: i.text, buttons: btns });
  if (!pick) return;
  if (pick.id === 'undo') return send(ctx, a, i, '');
  if (pick.id === 'done') return send(ctx, a, i, 'done');
  if (pick.id === 'abn') return onAbn(ctx, areaId, itemId);
  if (pick.id === 'reject') return doReject(ctx, a, i);
}

async function onPass(ctx, areaId, btn) {
  const a = findArea(areaId);
  if (!a) return;
  btn.disabled = true;
  try {
    const r = await writeApi(api, '/m/checklist/pass', { bday: S.data.bday, shift: S.shift, areaId });
    a.pass = r.pass; recount(a);
    S.exp[S.shift + '|' + a.id] = false;
    toast(r.pass.proxy ? '已代檢查通過（紀錄寫你的名字）' : '檢查通過');
  } catch (e) { fail(e); }
  if (ctx.el.isConnected) paint(ctx);
  later();
}
