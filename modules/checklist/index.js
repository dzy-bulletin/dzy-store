// 開收班巡檢（2026-12-10，docs/checklist/progress.md）：今日巡檢／歷史紀錄／分析報表／設定。
// 權限一律由伺服器擋（server/checklist.js）；這裡只依 session.ckKind 決定顯示哪些分頁，讀回來的 role 再決定按鈕。
import { esc } from '../../js/ui.js';
import { api } from '../../js/api.js';
import { EMBED } from '../../js/config.js';
import { SHIFTS, SHIFT_LABEL, mdw, ensureCss, toast, sheet, areaHtml, setNavBadge, writeApi, writeFailMsg } from './common.js';
import { renderHistory } from './history.js';
import { renderReport } from './report.js';
import { renderSettings } from './settings.js';

const S = { key: '', data: null, shift: '', open: {}, saving: new Set(), loadedAt: 0, refreshT: null };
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

export default {
  id: 'checklist',
  tabs: [{ id: 'today', label: '今日巡檢' }],
  tabsFor,
  render(ctx) {
    ensureCss();
    const k = keyOf(ctx.session);
    if (S.key !== k) { S.key = k; S.data = null; S.open = {}; S.saving = new Set(); S.shift = ''; }
    S.session = ctx.session;
    if (ctx.tab !== 'today') S.data = null;      // 去過別的分頁（可能標了不營業、改了設定）：回今日巡檢重新讀
    if (ctx.tab === 'history') return renderHistory(ctx);
    if (ctx.tab === 'report') return renderReport(ctx);
    if (ctx.tab === 'settings') return renderSettings(ctx);
    return renderToday(ctx);
  },
};

async function load() {
  S.data = await api('POST', '/m/checklist/today', {}, null, { read: true });
  S.loadedAt = Date.now();
  setNavBadge((S.data.todos || []).length);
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
    el.innerHTML = '<div class="ck"><div class="card"><p class="hint" style="margin:0">讀取中…</p></div></div>';
    try { await load(); } catch (e) {
      if (!el.isConnected) return;
      el.innerHTML = `<div class="ck"><div class="card"><div class="err" id="ckLoadErr" role="alert">${esc(e.message)}</div><button class="btn mt" id="ckRetry" type="button">重新讀取</button></div></div>`;
      el.querySelector('#ckRetry').onclick = () => ctx.rerender();
      return;
    }
  } else if (Date.now() - S.loadedAt > 20000) { load().then(() => { if (el.isConnected) paint(ctx); }, () => {}); }
  if (!el.isConnected) return;
  paint(ctx);
}

function areaOpen(a) {
  const k = S.shift + '|' + a.id;
  if (k in S.open) return S.open[k];
  const role = S.data.role;
  return (S.open[k] = a.status === 'todo' || a.status === 'doing' || (a.status === 'ready' && (a.iCheck || role.manager)));
}

function paint(ctx) {
  const el = ctx.el, d = S.data, role = d.role;
  const shift = pickShift(d);
  // 最上方固定顯示「現在是誰」（共用平板換人，2026-12-10）：個人帳號＝姓名＋換人（嵌在管理系統時不給換人，要從管理系統登出）；共用帳號＝說明＋直接去個人登入
  const ro = d.viewOnlyReason === 'shared'
    ? `<div class="ck-ro ck-who" id="ckRo" role="note"><span>目前是<b>門市共用帳號</b>，只能看。要勾選請用個人帳號登入。</span>${d.sso ? '<button type="button" class="btn" id="ckToPerson">用個人帳號登入</button>' : ''}</div>`
    : `<div class="ck-who" id="ckWho"><span>現在是：<b id="ckWhoName">${esc(d.me ? d.me.name : '')}</b></span>${EMBED ? '' : '<button type="button" class="btn ghost" id="ckSwitch">換人</button>'}</div>${role.tick ? '' : '<div class="ck-ro" id="ckRo" role="note">你可以看這個單位的巡檢，但不能勾選。</div>'}`;
  const closed = d.closed && d.closed[shift] ? `<div class="ck-ro" id="ckClosed" role="note">今天${SHIFT_LABEL[shift]}已由 ${esc(d.closed[shift].name)} 標成<b>不營業</b>，不用勾。</div>` : '';
  const sum = sh => d.summary[sh];
  const shiftBtn = sh => { const x = sum(sh); const full = x.total > 0 && x.done >= x.total; const off = d.closed && d.closed[sh]; return `<button type="button" class="ck-shift${shift === sh ? ' on' : ''}${full ? ' full' : ''}" data-act="shift" data-shift="${sh}" aria-pressed="${shift === sh}"><span class="t">${SHIFT_LABEL[sh]}</span><span class="n">${off ? '不營業' : full ? '✓ 全部完成' : `${x.done}／${x.total} 項`}</span></button>`; };
  const todos = (d.todos || []).length ? `<ul class="ck-todos" id="ckTodos">${d.todos.map(t => `<li class="${t.level === 'warn' ? 'warn' : ''}">${esc(t.text)}</li>`).join('')}</ul>` : '';
  const areas = d.shifts[shift] || [];
  el.innerHTML = `<div class="ck">
    <div class="ck-head"><b id="ckStore">${esc(d.store.name)}</b><span id="ckDay">${esc(mdw(d.bday))}</span><span class="hint">清晨 5 點換日</span></div>
    ${ro}<div class="ck-shifts">${SHIFTS.map(shiftBtn).join('')}</div>${closed}${todos}
    <div id="ckAreas">${areas.length ? areas.map(a => areaHtml(a, { open: !closed && areaOpen(a), role, shift, saving: S.saving, readonly: !!closed })).join('') : `<div class="ck-empty card">今天${SHIFT_LABEL[shift]}沒有要檢查的項目${role.settings ? '，可以到「設定」新增' : ''}。</div>`}</div>
  </div>`;
  el.querySelectorAll('[data-act=shift]').forEach(b => { b.onclick = () => { S.shift = b.dataset.shift; try { sessionStorage.setItem(SHIFT_KEY, S.shift); } catch (e) { /* 無痕 */ } paint(ctx); }; });
  el.querySelectorAll('[data-act=tog]').forEach(b => { b.onclick = () => { const sec = b.closest('.ck-area'); const k = sec.dataset.shift + '|' + sec.dataset.area; S.open[k] = !sec.classList.contains('open'); sec.classList.toggle('open', S.open[k]); b.setAttribute('aria-expanded', String(S.open[k])); }; });
  el.querySelectorAll('[data-act=tap]').forEach(b => { b.onclick = () => onTap(ctx, Number(b.closest('.ck-area').dataset.area), Number(b.dataset.item)); });
  el.querySelectorAll('[data-act=more]').forEach(b => { b.onclick = () => onMore(ctx, Number(b.closest('.ck-area').dataset.area), Number(b.dataset.item)); });
  el.querySelectorAll('[data-act=pass]').forEach(b => { b.onclick = () => onPass(ctx, Number(b.dataset.area), b); });
  const sw = el.querySelector('#ckSwitch');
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
function later() { clearTimeout(S.refreshT); S.refreshT = setTimeout(() => { load().then(() => { const el = document.querySelector('#modBody'); if (el && el.querySelector('#ckAreas')) paint({ el }); }, () => {}); }, 1200); }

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

function onTap(ctx, areaId, itemId) {
  const a = findArea(areaId), role = S.data.role;
  if (!a || !role.tick) return;
  const i = a.items.find(x => x.id === itemId);
  if (!i) return;
  if (a.pass) return toast(`這一區已由 ${a.pass.name} 檢查通過，要改請檢查人先退回那一項`, true);
  if (!i.state) return send(ctx, a, i, 'done');
  if (i.byMe || role.manager) return send(ctx, a, i, '');
  toast(`已由 ${i.by ? i.by.name : '別人'} ${i.state === 'abn' ? '標異常' : '完成'}`);
}

async function onMore(ctx, areaId, itemId) {
  const a = findArea(areaId), role = S.data.role;
  const i = a && a.items.find(x => x.id === itemId);
  if (!i) return;
  const mineOrMgr = i.byMe || role.manager;
  const btns = [];
  if (!a.pass && (!i.state || mineOrMgr)) btns.push({ id: 'abn', label: i.state === 'abn' ? '改寫異常說明' : '標「異常」並寫一句說明' });
  if (!a.pass && i.state === 'abn' && mineOrMgr) btns.push({ id: 'done', label: '改回「完成」' });
  if (!a.pass && i.state && mineOrMgr) btns.push({ id: 'undo', label: '取消勾選', cls: 'ghost' });
  if (i.state && (a.iCheck || role.manager)) btns.push({ id: 'reject', label: '退回這一項（寫原因）', cls: 'ghost' });
  if (!btns.length) return toast(a.pass ? '這一區已檢查通過' : `這一項是 ${i.by ? i.by.name : '別人'} 勾的，只有他本人或店長可以改`);
  const pick = await sheet({ title: i.text, buttons: btns });
  if (!pick) return;
  if (pick.id === 'undo') return send(ctx, a, i, '');
  if (pick.id === 'done') return send(ctx, a, i, 'done');
  if (pick.id === 'abn') {
    const v = await sheet({ title: `異常：${i.text}`, input: { label: '一句說明（例：冷藏 9 度偏高）', max: 60 }, buttons: [{ id: 'ok', label: '存成異常', need: true }] });
    if (v) return send(ctx, a, i, 'abn', v.value);
    return;
  }
  if (pick.id === 'reject') {
    const v = await sheet({ title: `退回：${i.text}`, input: { label: '退回原因（例：桌面沒擦乾）', max: 60 }, buttons: [{ id: 'ok', label: '退回', need: true }] });
    if (!v) return;
    try { await writeApi(api, '/m/checklist/reject', { bday: S.data.bday, shift: S.shift, itemId: i.id, reason: v.value }); toast('已退回，請同仁重做'); await load(); }
    catch (e) { fail(e); }
    if (ctx.el.isConnected) paint(ctx);
  }
}

async function onPass(ctx, areaId, btn) {
  const a = findArea(areaId);
  if (!a) return;
  btn.disabled = true;
  try {
    const r = await writeApi(api, '/m/checklist/pass', { bday: S.data.bday, shift: S.shift, areaId });
    a.pass = r.pass; recount(a);
    S.open[S.shift + '|' + a.id] = false;
    toast(r.pass.proxy ? '已代檢查通過（紀錄寫你的名字）' : '檢查通過');
  } catch (e) { fail(e); }
  if (ctx.el.isConnected) paint(ctx);
  later();
}
