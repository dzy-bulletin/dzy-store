// 申請單彙整（2026-11-02，docs/req-print/spec.md §4–§5）：一個月的請假、加班、出差、忘打卡申請＋核定結果，篩選、對帳、合計，
// 印一覽表（A4 橫）、印單張（A4 直，一筆一頁）、匯出 Excel。這一頁不能核准、退回；唯一能動單據的是「作廢」（2026-12-07）：已核准的單（含日期還沒到的）按該列的「作廢」、寫理由，
// 走跟核定工時同一個動作 mgr_req_void（void-req.js 兩頁共用；誰能作廢、鎖月、上一層主管的規則都在伺服器，這裡只決定要不要畫鈕、把後端訊息原文顯示出來）。
// 資料：mgr_req_month {ym}（全部門市走 callAll）；換月份才重讀，其他篩選只在前端。對帳與合計的規則在 summary-calc.js（純函式）。
import { S, call, callAll, h, tipText } from './state.js';
import { sortUnits } from '../../js/unit-order.js';
import { voidReq, canVoidReqRow, VOID_PLACEHOLDER, VOID_NEED_REASON, VOID_DAY_WARN, VOID_DAY_MAYBE, VOID_UPPER_BTN, VOID_UPPER_TIP } from './void-req.js';      // 作廢已核准的單（核定工時同一套，2026-12-07）
import { xLine, MONTH_TAIL } from './mirror-line.js';      // 資料更新於（整月申請從副本給時，2026-11-20）
import { taipeiToday, tsLabel, shortDate } from './calc.js';
import { buildRows, filterRows, sortRows, totals, empKey, empOptions, empResolve, ALL_EMP, numbered, defaultYm, ymAdd, ymLabel, xlsSafe, CAT_LABEL, CAT_ORDER, SLIP_TITLE, MERGED, OT_NOTE, compBankRows, compSheet, compNoneText, COMP_HEAD, COMP_CARD_NOTE, compOver, compBalText, otReqNote, otReqHoursBy } from './summary-calc.js';
// 總部同仁出差單（2026-11-27）：伺服器帶 hq_trip:1 才用得到（開關 HQ_TRIP_ON）；沒帶時下面所有 hq 分支都不走，畫面跟以前一樣
import * as HQ from './summary-hq.js';
import { hqFilter, hqCounts, hqEmpOptions, hqEmpResolve, HQ_TEXT } from './summary-hq-calc.js';

// 樣式另放 summary.css（畫面、手機卡片、列印），第一次進來才掛上（同耗損登記 loss.css 的掛法）
export function css() {
  if (document.getElementById('smCss')) return;
  const l = document.createElement('link');
  l.id = 'smCss'; l.rel = 'stylesheet'; l.href = new URL('./summary.css', import.meta.url).href;
  document.head.append(l);
}

// 這一頁的狀態：換登入、換門市、換模式（全部門市／單一）就重來
let SM = null;
const ctxKey = () => [S.key, S.all ? 'ALL' : '', S.asStore].join('|');
function state() {
  if (!SM || SM.ck !== ctxKey()) {
    SM = { ck: ctxKey(), ym: defaultYm(taipeiToday()), data: null, rows: [], err: null, tok: 0,
      f: { stores: null, kinds: CAT_ORDER.slice(), status: 'approved', empText: '', check: false }, picked: new Set(),
      hqAvail: false, hq: HQ.init(), hqWant: HQ.savedOn(), hqOk: 'all', hqPrev: null, jv: new Set() };      // 總部同仁（hq_trip）：hqAvail＝伺服器有帶；hqWant＝使用者打開了
  }
  return SM;
}

// 舊營運系統不認得這個動作（NOT_FOUND「找不到這個功能」）、或全部門市不支援這個動作：網站先上、伺服器還沒更新（spec §7）
const notReady = e => !!e && ((e.code === 'NOT_FOUND' && /找不到這個功能/.test(e.message || '')) || e.code === 'BAD_ACTION' || (e.code === 'BAD_INPUT' && /不支援全部門市/.test(e.message || '')));

const H = v => (v == null || v === '' ? '—' : String(Math.round(v * 100) / 100));          // 時數文字（沒有＝—）
const dash = v => (v == null || v === '' ? '—' : String(v));
const empText = r => r.name + (r.emp_id ? '（' + r.emp_id + '）' : '（對不到同仁）');
const finalCell = r => (r.finalText ? r.finalText : r.finalHours != null ? H(r.finalHours) : '—');
const attachText = r => (r.attach === true ? '有' : r.attach === false ? '無' : '—');
const ts = v => (v ? tsLabel(v) : '');
const storeNameOf = () => (S.asStore ? S.asName : (SM && SM.defName) || '');
// 同仁搜尋框打的字 → 篩選條件（完全等於清單某一項＝那一位；其他＝姓名或員編的一部分）；畫面、要確認筆數、列印、Excel 都用同一份
const empFilter = st => (hqActive(st) ? { emp: '', q: '' } : empResolve(empOptions(st.rows, empText), st.f.empText));
const filt = (st, extra) => {
  if (!hqActive(st)) return filterRows(st.rows, Object.assign({}, st.f, empFilter(st), extra));
  // 只看總部同仁：同仁選單是「同一人多帳號一項」；確認篩選只在畫面列表用（noOk＝算上方那一行時不套）
  const cur = HQ.curStore(), hr = hqEmpResolve(hqEmpOptions(st.rows, st.hq.map, cur, empText), st.f.empText, ALL_EMP);
  const base = filterRows(st.rows, Object.assign({}, st.f, { emp: '', q: hr.q }, extra));
  return hqFilter(base, { hqMap: st.hq.map, cur, person: hr.person, ok: extra && extra.noOk ? 'all' : st.hqOk, marks: st.hq.marks });
};
const hqActive = st => !!(st && st.hqAvail && st.hqWant);

// 一覽表欄位（需求 6A）：畫面、列印、Excel 共用同一份
const COLS = [
  ['date', '日期', r => shortDate(r.date)], ['emp', '同仁', empText], ['kind', '單別', r => r.catLabel || r.kindLabel], ['type', '假別／忘打卡類型', r => dash(r.type)],
  ['time', '時段', r => dash(r.time)], ['req', '申請時數', r => H(r.reqHours)], ['fin', '核定時數', finalCell], ['place', '出差地點', r => dash(r.place)],
  ['reason', '事由', r => dash(r.reason)], ['att', '證明', attachText], ['st', '狀態', r => r.statusLabel], ['flag', '標示', r => dash(r.flagLabel)],
  ['at', '送出時間', r => dash(ts(r.created_at))], ['by', '核准人', r => dash(r.decided_by)], ['dat', '核准時間', r => dash(ts(r.decided_at))],
];

export function renderSummary(ctx) {
  css();
  const st = state();
  st.defName = ctx.session && ctx.session.name || '';
  const el = ctx.el;
  el.innerHTML = '';
  const bar = h('div', 'card sm-bar'), comp = h('div', 'card sm-comp', null, { id: 'smComp' }), out = h('div', 'sm-out', null, { id: 'smOut' });
  el.append(bar, comp, out);
  compLoad(comp);
  drawBar(bar, out);
  if (st.data || st.err) { drawOut(out); if (hqActive(st) && st.hq.loaded) hqPoll(out); } else load(out);
}

function load(out) {
  const st = SM, tok = ++st.tok, ck = st.ck;
  { const c = document.getElementById('smComp'); if (c) compLoad(c); }      // 換月份：補休帳一起換
  out.innerHTML = '';
  out.append(h('div', 'card du-center', '載入中…'));
  (S.all ? callAll('mgr_req_month', { ym: st.ym }) : call('mgr_req_month', { ym: st.ym })).then(r => {
    if (!SM || SM.ck !== ck || tok !== st.tok) return;
    st.err = null; st.data = r || {}; st.jv = new Set();      // 重讀：剛作廢的那幾列不再特別留著
    const prevEmp = empFilter(st).emp;      // 原本選定的那一位（從清單點選的）
    st.rows = buildRows(st.data, { store: '', storeName: storeNameOf() });
    st.hqAvail = HQ.avail(st.data); st.hq.rowsAt = Date.now();
    if (hqActive(st) && !st.hqPrev) { st.hqPrev = { kinds: st.f.kinds.slice(), status: st.f.status }; st.f.kinds = ['trip']; st.f.status = 'all'; }      // 上次開著（這台瀏覽器記得）：一樣套出差＋全部狀態
    st.storeList = S.all ? (Array.isArray(st.data.stores) ? st.data.stores.filter(x => x && x.ok).map(x => ({ code: x.store, name: x.storeName })) : []) : [];
    if (st.f.stores) st.f.stores = st.f.stores.filter(c => st.storeList.some(x => x.code === c));
    if (prevEmp && !st.rows.some(r => empKey(r) === prevEmp)) st.f.empText = '';      // 換月份後這位沒有申請單了：回「全部同仁」
    st.picked = new Set([...st.picked].filter(k => st.rows.some(r => r.key === k)));
    if (out.isConnected) { const bar = out.parentNode && out.parentNode.querySelector('.sm-bar'); if (bar) drawBar(bar, out); drawOut(out); }
    { const c = document.getElementById('smComp'); if (c && st.comp && st.comp.stores) compDraw(c); }      // 補休帳：用申請單姓名補名冊沒有的人
    if (hqActive(st)) hqStart(out);
  }, e => {
    if (!SM || SM.ck !== ck || tok !== st.tok) return;
    st.err = e; st.data = null; st.rows = [];
    if (out.isConnected) drawOut(out);
  });
}

// ---- 總部同仁（hq_trip）：打開／關掉、讀勾選、輪詢、重讀申請單 ----
function hqToggle(on, bar, out) {
  const st = SM;
  st.hqWant = !!on; HQ.saveOn(on);
  if (on) {      // 打開的那一刻套一次：只看出差、全部狀態（之後使用者可以再改）；關掉時回到打開前的單別與狀態
    st.hqPrev = { kinds: st.f.kinds.slice(), status: st.f.status };
    st.f.kinds = ['trip']; st.f.status = 'all'; st.f.empText = ''; st.hqOk = 'all';
    drawBar(bar, out); drawOut(out); hqStart(out);
  } else {
    HQ.stopPoll(st); st.hq.gen++;
    if (st.hqPrev) { st.f.kinds = st.hqPrev.kinds; st.f.status = st.hqPrev.status; st.hqPrev = null; }
    st.f.empText = '';
    drawBar(bar, out); drawOut(out);
  }
}
// quiet＝每 5 分鐘重讀後：不先畫「載入中…」，讀完再換；正在打備註就只換勾選那幾格
function hqStart(out, quiet) {
  const st = SM;
  HQ.stopPoll(st);
  const gen = ++st.hq.gen, ym = st.ym;
  if (!quiet) { st.hq.loaded = false; st.hq.ver = 0; if (out.isConnected) drawOut(out); }
  HQ.fetchMarks(st, true).then(ch => {
    if (SM !== st || st.hq.gen !== gen || st.ym !== ym) return;
    if (ch === 'reload') { if (!st.hq.reloaded) { st.hq.reloaded = true; load(out); } return; }      // 伺服器還沒給過這個月的申請單：重讀一次申請單（只試一次）
    st.hq.reloaded = false;
    const typing = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('sm-note');
    if (out.isConnected && quiet && typing) { HQ.updateCells(st, [...st.hq.marks.keys()]); hqTop(out); }
    else if (out.isConnected) { const bar = out.parentNode && out.parentNode.querySelector('.sm-bar'); if (bar) drawBar(bar, out); drawOut(out); }
    hqPoll(out);
  }, e => {
    if (SM !== st || st.hq.gen !== gen) return;
    st.hq.loaded = true; st.hq.src = null;
    if (out.isConnected) { drawOut(out); const m = document.getElementById('smMsg'); if (m) { m.className = 'sm-msg bad'; m.textContent = '✕ ' + HQ_TEXT.SAVE_FAIL + ((e && e.message) || ''); } }
    hqPoll(out);
  });
}
function hqPoll(out) {
  const st = SM;
  HQ.startPoll(st, {
    active: () => SM === st && hqActive(st) && out.isConnected,
    update: keys => { HQ.updateCells(st, keys); hqTop(out); },
    reloadRows: () => hqRows(out),
  });
}
// 上方那一行重算（勾選數字變了）
function hqTop(out) {
  const st = SM;
  if (!hqActive(st) || !st.hq.loaded) return;
  const old = [...out.querySelectorAll('#smHqWarn, #smHqLine')];
  const fresh = HQ.topLines(st, hqCounts(filt(st, { noOk: true }), st.hq.map, HQ.curStore(), st.hq.marks));
  if (!old.length) return;
  old[0].before(...fresh); old.forEach(x => x.remove());
}
// 每 5 分鐘重讀申請單（新單、狀態變了）：不清畫面；正在打備註就等下一輪
async function hqRows(out) {
  const st = SM, ym = st.ym, ck = st.ck;
  try {
    const r = await (S.all ? callAll('mgr_req_month', { ym }) : call('mgr_req_month', { ym }));
    if (SM !== st || st.ck !== ck || st.ym !== ym) return;
    st.data = r || {}; st.err = null;
    st.rows = buildRows(st.data, { store: '', storeName: storeNameOf() });
    st.hqAvail = HQ.avail(st.data); st.hq.rowsAt = Date.now();
    st.picked = new Set([...st.picked].filter(k => st.rows.some(x => x.key === k)));
  } catch (e) { st.hq.rowsAt = Date.now(); }      // 讀不到：照舊用手上那份，5 分鐘後再試
  if (SM !== st) return;
  if (hqActive(st)) hqStart(out, true); else if (out.isConnected) drawOut(out);
}

// ---- 篩選列 ----
function drawBar(bar, out) {
  const st = SM;
  bar.innerHTML = '';
  bar.append(h('h2', 'sm-h', '申請單總表'));
  { const t = h('p', 'hint'); t.append(tipText('一個月的申請與核定結果（可看、印、匯出；已核准的單可作廢）', '包含請假、加班、出差、忘打卡申請，以及核定工時送出的核定結果（薪資讀的是核定結果）。核准或退回請到「申請審核」；已核准的單（包括日期還沒到的）要作廢，按該列最右邊的「作廢」。')); bar.append(t); }
  const g = h('div', 'sm-filters');
  // 月份：往前兩年到下個月（伺服器最遠收到下個月）
  const fm = h('div', 'fld sm-f'); fm.append(h('label', null, '月份', { for: 'smYm' }));
  const ym = h('select', null, null, { id: 'smYm' });
  const cur = taipeiToday().slice(0, 7);
  for (let i = 1; i >= -24; i--) { const v = ymAdd(cur, i); const o = h('option', null, ymLabel(v), { value: v }); if (v === st.ym) o.selected = true; ym.append(o); }
  if (![...ym.options].some(o => o.value === st.ym)) { const o = h('option', null, ymLabel(st.ym), { value: st.ym }); o.selected = true; ym.append(o); }
  ym.onchange = () => { st.ym = ym.value; st.data = null; st.err = null; load(out); };
  fm.append(ym); g.append(fm);
  if (st.hqAvail) g.append(HQ.toggleField(st.hqWant, !S.all, on => hqToggle(on, bar, out)));
  // 門市：全部門市＝多選（讀得到的店）；單一門市＝目前這家
  const fs = h('div', 'fld sm-f sm-f-wide'); fs.append(h('label', null, '門市'));
  if (S.all) {
    const box = h('div', 'sm-checks');
    for (const x of sortUnits(st.storeList, (x) => x.code)) {
      const lab = h('label', 'sm-chk'), c = h('input', 'sm-store', null, { type: 'checkbox', 'data-k': x.code });
      c.checked = !st.f.stores || st.f.stores.indexOf(x.code) >= 0;
      c.onchange = () => { const on = [...box.querySelectorAll('.sm-store')].filter(i => i.checked).map(i => i.dataset.k); st.f.stores = on.length === (st.storeList || []).length ? null : on; drawOut(out); };
      lab.append(c, document.createTextNode(x.name)); box.append(lab);
    }
    if (!(st.storeList || []).length) box.append(h('span', 'sm-muted', st.data ? '沒有讀得到的門市' : '讀取中…'));
    fs.append(box);
  } else fs.append(h('div', 'sm-store-one', storeNameOf() || '目前這家店'));
  g.append(fs);
  // 單別：五個勾選（請假、補休、加班、出差、忘打卡；補休＝請假單裡假別是「補休」的）
  const fk = h('div', 'fld sm-f sm-f-wide'); fk.append(h('label', null, '單別'));
  const kb = h('div', 'sm-checks');
  for (const k of CAT_ORDER) {
    const lab = h('label', 'sm-chk'), c = h('input', 'sm-kind', null, { type: 'checkbox', 'data-k': k });
    c.checked = st.f.kinds.indexOf(k) >= 0;
    c.onchange = () => { st.f.kinds = [...kb.querySelectorAll('.sm-kind')].filter(i => i.checked).map(i => i.dataset.k); drawOut(out); };
    lab.append(c, document.createTextNode(CAT_LABEL[k])); kb.append(lab);
  }
  fk.append(kb); g.append(fk);
  // 狀態
  const ft = h('div', 'fld sm-f'); ft.append(h('label', null, '狀態', { for: 'smStatus' }));
  const ss = h('select', null, null, { id: 'smStatus' });
  ss.append(h('option', null, '已核准（含已核定）', { value: 'approved' }), h('option', null, '全部（含待審、退回、取消、作廢）', { value: 'all' }));
  ss.value = st.f.status;
  ss.onchange = () => { st.f.status = ss.value; drawOut(out); };
  ft.append(ss); g.append(ft);
  // 同仁：可以直接打字找（姓名或員編的一部分），也可以從清單點選；選項依讀到的資料產生，空白＝全部同仁
  const fe = h('div', 'fld sm-f'); fe.append(h('label', null, '同仁', { for: 'smEmp' }));
  const ei = h('input', null, null, { id: 'smEmp', type: 'search', list: 'smEmpList', placeholder: ALL_EMP + '（可打姓名或員編）', autocomplete: 'off', 'aria-label': '同仁：打姓名或員編找人，空白＝全部同仁' });
  ei.value = st.f.empText;
  const dl = h('datalist', null, null, { id: 'smEmpList' });
  dl.append(h('option', null, null, { value: ALL_EMP }));
  (hqActive(st) ? hqEmpOptions(st.rows, st.hq.map, HQ.curStore(), empText) : empOptions(st.rows, empText)).forEach(o => dl.append(h('option', null, null, { value: o.label })));
  let composing = false;      // 注音、拼音選字中的半成品不要拿去篩
  const apply = () => { if (ei.value.trim() === ALL_EMP) ei.value = ''; st.f.empText = ei.value; drawOut(out); };
  ei.addEventListener('compositionstart', () => { composing = true; });
  ei.addEventListener('compositionend', () => { composing = false; apply(); });
  ei.addEventListener('input', () => { if (!composing) apply(); });
  fe.append(ei, dl); g.append(fe);
  if (hqActive(st)) g.append(HQ.okField(st.hqOk, v => { st.hqOk = v; drawBar(bar, out); drawOut(out); }));
  // 只看要確認
  const fc = h('label', 'sm-chk sm-only');
  const cc = h('input', null, null, { type: 'checkbox', id: 'smCheck' }); cc.checked = st.f.check;
  cc.onchange = () => { st.f.check = cc.checked; drawOut(out); };
  fc.append(cc, document.createTextNode('只看要確認'));
  g.append(fc);
  bar.append(g);
}

// ---- 結果：缺店、要確認、合計卡、按鈕、表格 ----
function drawOut(out) {
  const st = SM;
  out.innerHTML = '';
  if (st.err) {
    if (notReady(st.err)) { out.append(h('div', 'card du-center sm-updating', '系統還在更新，請稍後再試', { id: 'smUpdating' })); return; }
    const bar = h('div', 'du-fail');
    bar.append(h('span', 'du-fail-msg', '申請單總表沒載入成功：' + (st.err.message || '網路或伺服器忙碌')));
    const b = h('button', 'btn sm ghost', '重新載入', { type: 'button', id: 'smRetry' });
    b.onclick = () => { st.err = null; load(out); };
    bar.append(b); out.append(bar); return;
  }
  const failed = Array.isArray(st.data && st.data.failed) ? st.data.failed : [];
  if (failed.length) {
    const fb = h('div', 'sm-failed', null, { role: 'alert' });
    fb.append(h('span', null, missText(failed)));
    const b = h('button', 'btn sm ghost', '重新載入', { type: 'button', id: 'smRetry' });
    b.onclick = () => { st.data = null; load(out); };
    fb.append(b); out.append(fb);
  }
  { const xl = xLine(st.data, 'smAt', MONTH_TAIL); if (xl) out.append(xl); }
  if (hqActive(st)) {
    if (!st.hq.loaded) { out.append(h('div', 'card du-center', '載入中…')); return; }
    HQ.topLines(st, hqCounts(filt(st, { noOk: true }), st.hq.map, HQ.curStore(), st.hq.marks)).forEach(x => out.append(x));
  }
  const rows = filt(st), t = totals(rows);
  // 剛作廢的列（狀態變已作廢）在「只看已核准」時也先留在畫面上，讓主管看到它變了；合計、列印、匯出照一般篩選（不含它），重讀或換月份才消失
  if (st.jvKeep) st.jvKeep = false; else st.jv = new Set();      // 剛作廢的列只留到下一次重畫（換篩選、換月份、重讀）；連續作廢時 voidAsk 會先標 jvKeep
  const kept = st.jv.size ? filt(st, { status: 'all' }).filter(r => st.jv.has(r.key) && !rows.some(x => x.key === r.key)) : [];
  const shown = kept.length ? sortRows(rows.concat(kept)) : rows;
  const nCheck = filt(st, { check: true }).length;
  const top = h('div', 'sm-top');
  const cb = h('button', 'sm-checkbtn' + (nCheck ? ' warn' : ''), '要確認 ' + nCheck + ' 筆', { type: 'button', id: 'smCheckBtn' });
  cb.disabled = !nCheck;
  cb.title = '時數不同、還沒核定、申請已作廢但核定還在、沒有申請單、對不到同仁';
  cb.onclick = () => { st.f.check = true; const c = document.getElementById('smCheck'); if (c) c.checked = true; drawOut(out); };
  top.append(cb, h('span', 'sm-muted', ymLabel(st.ym) + '・目前列出 ' + rows.length + ' 筆' + (st.f.check ? '（只看要確認）' : '')));
  out.append(top);
  out.append(totCards(t));
  // 按鈕
  const acts = h('div', 'sm-acts');
  const pl = h('button', 'btn', '列印一覽表', { type: 'button', id: 'smPrintList' });
  const picked = rows.filter(r => st.picked.has(r.key));
  const ps = h('button', 'btn ghost', '列印單張（' + (picked.length ? '已勾 ' + picked.length + ' 筆' : '全部 ' + rows.length + ' 筆') + '）', { type: 'button', id: 'smPrintSlip' });
  const pc = h('button', 'btn ghost', '列印補休明細', { type: 'button', id: 'smPrintComp' });
  const xl = h('button', 'btn ghost', '匯出 Excel', { type: 'button', id: 'smXlsx' });
  pl.disabled = ps.disabled = xl.disabled = !rows.length && !failed.length;
  if (!rows.length) ps.disabled = true;
  const msg = h('div', 'sm-msg', null, { role: 'status', id: 'smMsg' });
  pl.onclick = () => doPrint('list', listDoc(rows, failed));
  ps.onclick = () => doPrint('slip', slipDoc(picked.length ? picked : rows));
  xl.onclick = () => exportXlsx(rows, failed, xl, msg);
  pc.onclick = () => {      // 補休帳：用畫面上那份（SM.comp），還沒載入或讀不到就提示、不印
    const v = compView();
    if (v.status !== 'ok') { msg.className = 'sm-msg bad'; msg.textContent = '✕ ' + compMsg(v); return; }
    msg.className = 'sm-msg'; msg.textContent = '';
    doPrint('comp', compDoc(v));
  };
  acts.append(pl, ps, pc, xl);
  out.append(acts, msg);
  if (!shown.length) { out.append(h('div', 'card du-center sm-empty', st.rows.length ? '目前的篩選沒有符合的資料。' : ymLabel(st.ym) + '沒有申請單或核定結果。')); return; }
  out.append(table(shown, out));
}

// ---- 本月補休帳總表（2026-11-14 Eason）：每位正職本月已核准加班、已補休、加班扣掉補休後；數字是薪資系統的補休帳（同申請審核那句「本月補休帳」）----
function compLoad(box) {
  const st = SM, ym = st.ym, ck = st.ck;
  if (st.comp && st.comp.ym === ym && (st.comp.groups || st.comp.err)) return compDraw(box);
  const tok = (st.compTok = (st.compTok || 0) + 1);
  st.comp = { ym };
  box.innerHTML = ''; box.append(h('div', 'sm-comp-t', ymLabel(ym) + '補休明細（正職）'), h('div', 'sm-muted', '載入中…'));
  const get = S.all
    // 全部門市：員工名冊是整店功能、不走全部門市（2026-10-19 定）；姓名用核定工時的當天名單（mgr_day，在職同仁），沒有的再用申請單上的姓名
    // comp_book（2026-11-23）：伺服器照薪資所在單位放行（薪資在總部、打卡在央廚的人列在總部），總部那組另外問 MZTHQ／SSLHQ；pay_failed＝那幾家讀不到
    ? Promise.all([callAll('payroll_leave_options', { ym, comp_book: true }), callAll('mgr_day', { date: taipeiToday() }).catch(() => null)]).then(([lo, dy]) => {
      const okSt = (lo && Array.isArray(lo.stores) ? lo.stores : []).filter(x => x && x.ok);
      const roster = (dy && Array.isArray(dy.employees) ? dy.employees : []).map(e => ({ emp_id: e.emp_id, name: e.name, active: true, store: e.store }));
      const pf = okSt.flatMap(x => payFailedOf((lo.by_store || {})[x.store]));
      return { failed: ((lo && lo.failed) || []).concat(pf), payMiss: pf.length > 0, stores: okSt.map(x => ({ code: x.store, name: x.storeName, opts: (lo.by_store || {})[x.store] || null, roster: dy ? withHome(roster.filter(r => r.store === x.store), (lo.by_store || {})[x.store]) : [] })) };
    })
    : Promise.all([call('payroll_leave_options', { ym, comp_book: true }), call('mgr_roster').catch(() => null)]).then(([lo, ro]) => ({ failed: payFailedOf(lo), payMiss: payFailedOf(lo).length > 0, stores: [{ code: '', name: '', opts: lo, roster: ro && Array.isArray(ro.roster) ? withHome(ro.roster, lo) : ro && ro.roster }] }));
  get.then(r => {
    if (!SM || SM.ck !== ck || st.compTok !== tok) return;
    if (r.stores.some(x => x.opts && x.opts.ym && x.opts.ym !== ym)) { st.comp = { ym, err: { updating: true } }; return compDraw(box); }      // 伺服器還沒更新：只給得出本月
    st.comp = { ym, stores: r.stores, failed: r.failed, payMiss: r.payMiss };
    compDraw(box);
  }, e => {
    if (!SM || SM.ck !== ck || st.compTok !== tok) return;
    st.comp = { ym, err: e }; compDraw(box);
  });
}
// 補休帳目前的狀態（畫面、列印、Excel 共用同一份）：status＝loading／updating／err／none／ok
function compView() {
  const st = SM, c = (st && st.comp) || {}, ym = c.ym || (st && st.ym);
  if (c.err) return { status: c.err.updating || notReady(c.err) ? 'updating' : 'err', ym, err: c.err };
  if (!c.stores || c.ym !== st.ym) return { status: 'loading', ym };
  // 名冊沒有的人（離職、全部門市名單外）用這個月申請單上的姓名（申請單載入後重畫就補上）
  const names = new Map((st.rows || []).filter(r => r.emp_id && r.name).map(r => [(r.store || '') + '|' + r.emp_id, r.name]));
  const all = compBankRows(c.stores.map(x => Object.assign({}, x, { names: new Map([...names].filter(([k]) => k.startsWith((S.all ? x.code : (st.rows[0] && st.rows[0].store) || '') + '|')).map(([k, v]) => [k.split('|')[1], v])) })));
  const groups = all.filter(g => g.rows !== null);
  { const ot = otReqHoursBy(st.rows), sk = g => (S.all ? g.code : (st.rows[0] && st.rows[0].store) || '') + '|';      // 加班單合計（只拿來在數字下面對照，不改任何數字）
    groups.forEach(g => g.rows.forEach(r => { const v = ot.get(sk(g) + r.emp_id); if (v != null) r.req_ot_h = v; })); }
  // 總部另外問的薪酬單位有讀不到的、其他也沒有補休帳：不能說「還沒有同仁」，改顯示「缺：…（讀不到）」（2026-11-23）
  return { status: groups.length ? 'ok' : 'none', ym, groups, noneText: !groups.length && c.payMiss ? missText(c.failed) : compNoneText(all), failed: c.failed || [] };
}
// 「可用補休抵的加班」那格：數字；這位的加班單合計不同時，下面小字寫「加班單 N 小時」（對照用，說明在表上方 COMP_CARD_NOTE）
function otCell(r) {
  const td = h('td', 'num', H(r.ot_h) + ' 小時'), n = otReqNote(r.ot_h, r.req_ot_h, H);
  if (n) td.append(h('div', 'sm-comp-reqot', n));
  return td;
}
function compMsg(v) {
  if (v.status === 'loading') return '補休明細還在載入，請等上面的補休明細出來再按';
  if (v.status === 'updating') return '系統還在更新，補休明細暫時讀不到，請稍後再試';
  if (v.status === 'err') return '補休明細讀不到（' + ((v.err && v.err.message) || '網路或伺服器忙碌') + '），請先在上面按重新載入';
  if (v.status === 'none') return v.noneText.replace(/。$/, '');
  return '';
}
function compDraw(box) {
  if (!box.isConnected) return;
  const v = compView();
  box.innerHTML = '';
  box.append(h('div', 'sm-comp-t', ymLabel(v.ym) + '補休明細（正職）'));
  if (v.status === 'loading') { box.append(h('div', 'sm-muted', '載入中…')); return; }
  if (v.status === 'updating') { box.append(h('div', 'sm-muted', '系統還在更新，暫時只看得到本月，請稍後再試')); return; }
  if (v.status === 'err') {
    const b = h('button', 'btn sm ghost', '重新載入', { type: 'button', id: 'smCompRetry' });
    b.onclick = () => { SM.comp = null; compLoad(box); };
    const f = h('div', 'du-fail'); f.append(h('span', 'du-fail-msg', '補休明細讀不到：' + (v.err.message || '網路或伺服器忙碌')), b); box.append(f); return;
  }
  if (v.status === 'none') { box.append(h('div', 'sm-muted', v.noneText)); if (v.failed.length) box.append(compMissBar(box, v.failed)); return; }
  // 長說明（2026-12-15 改版）：畫面上收成一行、點「看完整說明」才展開；文字本身一字不改（列印、Excel 共用同一份）
  { const nt = h('div', 'sm-muted sm-comp-note', COMP_CARD_NOTE), tg = h('button', 'sm-comp-more', '看完整說明', { type: 'button', 'aria-expanded': 'false' });
    tg.onclick = () => { const on = nt.classList.toggle('open'); tg.textContent = on ? '收起說明' : '看完整說明'; tg.setAttribute('aria-expanded', on ? 'true' : 'false'); };
    const w = h('div', 'sm-comp-notebox'); w.append(nt, tg); box.append(w); }
  if (v.failed.length) box.append(compMissBar(box, v.failed));
  const multi = v.groups.length > 1 || S.all;
  v.groups.forEach(g => {
    if (multi) box.append(h('div', 'sm-comp-store', g.name || g.code));
    if (!g.rows.length) { box.append(h('div', 'sm-muted', '本月沒有正職同仁的加班或補休。')); return; }
    const tb = h('table', 'sm-comp-tb'), hd = h('tr');
    COMP_HEAD.forEach(x => hd.append(h('th', null, x)));
    const thead = h('thead'); thead.append(hd); tb.append(thead);
    const body = h('tbody');
    g.rows.forEach(r => {
      const tr = h('tr', compOver(r.balance_h) ? 'neg' : null);
      tr.append(h('td', null, r.name + (r.active ? '' : '（離職）')), otCell(r), h('td', 'num', H(r.used_h) + ' 小時'), h('td', 'num bal', compBalText(r.balance_h, H)));
      body.append(tr);
    });
    tb.append(body); box.append(tb);
  });
}

// 補休明細有單位讀不到（多半是薪資系統忙、逾時；偶發）：紅字旁邊給重新載入，只重讀補休明細（2026-12-03）
function compMissBar(box, failed) {
  const f = h('div', 'sm-failed', null, { role: 'alert' });
  const b = h('button', 'btn sm ghost', '重新載入', { type: 'button', id: 'smCompMissRetry' });
  b.onclick = () => { SM.comp = null; compLoad(box); };
  f.append(h('div', 'sm-comp-miss-t', missText(failed) + '。多半是薪資系統忙、逾時，按右邊重新載入再讀一次；讀不到的單位，同仁不會出現在下表。'), b);
  return f;
}
const missText = failed => '缺：' + failed.map(f => f.storeName || f.store).join('、') + '（讀不到）';
const payFailedOf = o => (o && Array.isArray(o.pay_failed) ? o.pay_failed.filter(f => f && typeof f === 'object') : []);
// 補休明細：伺服器放行的個人例外（薪資在這組、打卡在別家，home_people）不在這組名冊上：補進名冊，免得被當成離職、姓名只剩員編（名冊讀不到時不補，照舊一律當在職）
const withHome = (roster, o) => {
  const hp = (o && Array.isArray(o.home_people) ? o.home_people : []).filter(p => p && typeof p.emp_id === 'string' && p.emp_id);
  if (!hp.length) return roster;
  // self＝登入者本人那筆（只補姓名）：名冊已有本人就不加；帶著 self 讓 compBankRows 不把它算成「有名冊」
  const have = new Set(roster.map(r => String(r.emp_id)));
  const add = hp.filter(p => !(p.self === true && have.has(p.emp_id)));
  const ids = new Set(add.map(p => p.emp_id));
  return roster.filter(r => !ids.has(String(r.emp_id))).concat(add.map(p => Object.assign({ emp_id: p.emp_id, name: p.name || p.emp_id, active: p.active !== false }, p.self === true ? { self: true } : {})));
};

function totCards(t) {
  const wrap = h('div', 'sm-tots');
  const card = (cls, title, big, lines) => {
    const c = h('div', 'sm-tot ' + cls); c.append(h('div', 'sm-tot-t', title), h('div', 'sm-tot-n', big));
    (lines || []).forEach(x => c.append(h('div', 'sm-tot-l', x))); wrap.append(c);
  };
  const types = Object.keys(t.leaveByType).sort();
  card('leave', '請假（核定時數）', H(t.leaveHours) === '—' ? '0' : H(t.leaveHours) + ' 小時', [t.count.leave + ' 筆'].concat(types.map(k => k + ' ' + H(t.leaveByType[k]) + ' 小時')));
  card('trip', '出差（核定時數）', H(t.tripHours) + ' 小時', [t.count.trip + ' 筆']);
  card('ot', '加班（已核准申請時數）', H(t.otHours) + ' 小時', [t.count.ot + ' 筆', OT_NOTE]);
  card('miss', '忘打卡', t.missCount + ' 筆', []);
  return wrap;
}

function table(rows, out) {
  const st = SM, multi = S.all || new Set(st.rows.map(r => r.store)).size > 1;
  const wrap = h('div', 'sm-tblwrap');
  const tbl = h('table', 'sm-tbl', null, { id: 'smTbl' });
  const thr = h('tr');
  thr.append(h('th', 'sm-c-seq', '序號'));      // 最前面：照目前畫面（篩選＋排序後）從 1 編到最後一筆
  const th0 = h('th', 'sm-c-pick'), all = h('input', null, null, { type: 'checkbox', id: 'smAll', 'aria-label': '全選目前列出的' });
  const hqOn = hqActive(st), cur = hqOn ? HQ.curStore() : '';
  if (hqOn) { th0.append(document.createTextNode(HQ_TEXT.PICK), h('br')); st.hq.cells = new Map(); }      // 總部同仁：這一欄是選來列印的，表頭寫「列印」，跟「確認」分開
  all.checked = rows.every(r => st.picked.has(r.key)); all.indeterminate = !all.checked && rows.some(r => st.picked.has(r.key));
  all.onchange = () => { rows.forEach(r => (all.checked ? st.picked.add(r.key) : st.picked.delete(r.key))); drawOut(out); };
  th0.append(all); thr.append(th0);
  if (multi) thr.append(h('th', null, '門市'));
  COLS.forEach(([k, label]) => thr.append(h('th', 'sm-c-' + k, label)));
  if (hqOn) thr.append(h('th', 'sm-c-ok', HQ_TEXT.OK_FIELD), h('th', 'sm-c-note', HQ_TEXT.NOTE));
  const voidOn = rows.some(voidKind);      // 這一頁有哪一列能作廢才多一欄「作廢」（沒有就跟以前完全一樣）
  if (voidOn) thr.append(h('th', 'sm-c-act', '作廢'));
  tbl.append(h('thead')); tbl.tHead.append(thr);
  const tb = h('tbody');
  for (const { seq, r } of numbered(rows)) {
    const tr = h('tr', 'sm-row' + (r.flag ? ' sm-flag-' + r.flag : '') + (r.src === 'final' ? ' sm-final' : ''), null, { 'data-key': r.key, 'data-kind': r.kind, 'data-status': r.status });
    if (r.flag) tr.setAttribute('data-flag', r.flag);
    tr.append(h('td', 'sm-c-seq', String(seq), { 'data-l': '序號' }));
    const td0 = h('td', 'sm-c-pick');
    const c = h('input', 'sm-pick', null, { type: 'checkbox', 'aria-label': '勾選 ' + r.name + ' ' + shortDate(r.date) + ' ' + (r.catLabel || r.kindLabel) });
    c.checked = st.picked.has(r.key);
    c.onchange = () => { if (c.checked) st.picked.add(r.key); else st.picked.delete(r.key); drawOut(out); };
    td0.append(c); tr.append(td0);
    if (multi) tr.append(h('td', 'sm-c-store', r.storeName || '—', { 'data-l': '門市' }));
    COLS.forEach(([k, label, f]) => {
      const td = h('td', 'sm-c-' + k, null, { 'data-l': label });
      if (k === 'flag' && r.flag) td.append(h('span', 'sm-flag ' + r.flag, r.flagLabel));
      else if (k === 'st') td.append(h('span', 'sm-st ' + r.status, r.statusLabel));
      else td.textContent = f(r);
      tr.append(td);
    });
    if (hqOn) {
      const msgEl = () => document.getElementById('smMsg');
      tr.append(...HQ.cells(st, r, cur, tr, { msg: (x, bad) => { const m = msgEl(); if (m) { m.className = 'sm-msg' + (bad ? ' bad' : ''); m.textContent = x ? (bad ? '✕ ' : '') + x : ''; } }, changed: () => hqTop(out) }));
      if (HQ.hqUnmapped(st, r, cur)) { const e = tr.querySelector('.sm-c-emp'); if (e) e.append(h('span', 'sm-unmapped', HQ_TEXT.UNMAPPED)); }
    }
    if (voidOn) tr.append(voidCell(r, out));
    tb.append(tr);
  }
  tbl.append(tb); wrap.append(tbl);
  return wrap;
}

// ---- 作廢已核准的單（2026-12-07，主管要能在總表作廢日期還沒到的單）----
// 只有「已核准」的申請列（不含核定列、待審、退回、取消、已作廢）、而且這個人有作廢或審核權限才畫鈕；值班主管本人的單畫停用的「交給上一層主管處理」。
// 沒有日期限制：日期還沒到的單照樣能作廢（打卡端 handleMgrReqVoid_ 與營運系統 mgr_req_void 都沒有擋未來日期，見 PR 說明）。
const voidKind = r => (r.src === 'req' && r.status === 'approved' && canVoidReqRow(r.emp_id, r.store) ? (r.self ? 'upper' : 'ok') : '');
const voidWhat = r => shortDate(r.date) + ' ' + r.name + ' ' + (r.catLabel || r.kindLabel);
function voidCell(r, out) {
  const td = h('td', 'sm-c-act', null, { 'data-l': '作廢' }), k = voidKind(r);
  if (!k) return td;      // 沒有鈕的列留空（手機卡片模式整格收掉）
  const b = h('button', 'btn sm ghost sm-void', '作廢', { type: 'button', title: '作廢＝這張單不算', 'aria-label': '作廢 ' + voidWhat(r) });
  if (k === 'upper') { b.disabled = true; b.textContent = VOID_UPPER_BTN; b.title = VOID_UPPER_TIP; }
  else b.onclick = () => voidAsk(r, b, out);
  td.append(b);
  return td;
}
// 理由框：就地開在那一列下面（同核定工時，不用 prompt）；同時只開一個，再按同一列的作廢＝收起
function voidAsk(r, btn, out) {
  const st = SM, tr = btn.closest('tr');
  const old = document.getElementById('smVoidBox');
  if (old) { const same = old.dataset.key === r.key; old.remove(); if (same) return; }
  const row = h('tr', 'sm-voidrow', null, { id: 'smVoidBox', 'data-key': r.key });
  const td = h('td', null, null, { colspan: String(tr.cells.length) });
  const box = h('div', 'du-voidbox sm-voidbox');
  box.append(h('div', 'sm-voidtitle', '作廢：' + voidWhat(r) + (r.time ? '（' + r.time + '）' : '')));
  box.append(h('div', 'du-voidwarn', r.finalHours != null || r.finalText === MERGED ? VOID_DAY_WARN : VOID_DAY_MAYBE));      // 作廢連動把那天的核定打回待核定（打卡端 2026-11-14）
  const inp = h('input', 'du-voidreason', null, { type: 'text', maxlength: '100', placeholder: VOID_PLACEHOLDER, 'aria-label': '作廢理由', id: 'smVoidWhy' });
  const go = h('button', 'btn sm du-voidgo', '確定作廢', { type: 'button', id: 'smVoidGo' });
  const no = h('button', 'btn sm ghost sm-voidno', '取消', { type: 'button', id: 'smVoidNo' });
  const msg = h('div', 'sm-voidmsg', null, { role: 'status', id: 'smVoidMsg' });
  const say = (t, bad) => { msg.className = 'sm-voidmsg' + (bad ? ' bad' : ''); msg.textContent = t; };
  box.append(inp, go, no, msg); td.append(box); row.append(td); tr.after(row); inp.focus();
  no.onclick = () => row.remove();
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go.click(); } });
  go.onclick = async () => {
    const why = inp.value.trim();
    if (!why) { say('✕ ' + VOID_NEED_REASON, true); inp.focus(); return; }
    go.disabled = btn.disabled = no.disabled = true; say('作廢中…');
    const ck = st.ck;
    try {
      const vr = await voidReq({ id: r.id, reason: why, date: r.date, store: r.store, onSlow: () => say('回應太慢，確認作廢結果中…') });
      voidApplied(st, r, why, vr);
      if (SM !== st || st.ck !== ck || !out.isConnected) return;      // 這段時間換了登入、門市或離開這一頁：只更新資料，不動畫面
      st.jvKeep = true; drawOut(out);
      const m = document.getElementById('smMsg'), rv = vr && vr.revoked, n = rv ? (Number(rv.approved) || 0) + (Number(rv.leave) || 0) : 0;
      if (m) {
        m.className = 'sm-msg';
        m.textContent = '✓ 已作廢：' + voidWhat(r) + '。' + (vr && vr.confirmed ? '（剛才回應太慢，已向打卡系統確認作廢成功。）' : '')
          + (n ? '這天的核定已打回「待核定」，請到「核定工時」重新核定這天。' : '');
      }
    } catch (e) {
      go.disabled = btn.disabled = no.disabled = false;
      say('✕ ' + ((e && e.message) || '沒有成功，請再試一次'), true);      // 後端訊息原文（鎖月、沒權限、已經作廢…）
    }
  };
}
// 作廢成功：照伺服器的樣子改手上這份資料再重算每一列（對帳標示、核定欄跟著變）；那天的核定被打回（revoked.leave）就拿掉那天那位的核定紀錄
function voidApplied(st, r, why, vr) {
  const d = st.data || {}, it = (Array.isArray(d.items) ? d.items : []).find(x => x && String(x.id) === r.id && (typeof x.store === 'string' ? x.store : '') === r.store);
  if (it) { it.status = 'voided'; it.void_reason = why; }
  const lv = vr && vr.revoked ? Number(vr.revoked.leave) || 0 : 0;
  if (lv && Array.isArray(d.leaves)) d.leaves = d.leaves.filter(x => !(x && String(x.emp_id || '') === r.emp_id && String(x.date) === r.date && (typeof x.store === 'string' ? x.store : '') === r.store));
  if (it) st.rows = buildRows(d, { store: '', storeName: storeNameOf() }); else { r.status = 'voided'; r.statusLabel = '已作廢'; }
  st.jv.add(r.key);
  st.picked = new Set([...st.picked].filter(k => st.rows.some(x => x.key === k)));
  delete S.dayCache[r.date];      // 核定工時那邊記著這天的畫面，不能還是作廢前的樣子
}

// ---- 列印（spec §5 A、B）：把列印內容放在 body 底下的 #smPrint，body 加 class 讓列印時只印它；@page 動態插入，印完（afterprint）全部移掉 ----
function cleanupPrint() {
  document.body.classList.remove('sm-print-list', 'sm-print-slip', 'sm-print-comp');
  const a = document.getElementById('smPrint'); if (a) a.remove();
  const b = document.getElementById('smPageStyle'); if (b) b.remove();
}
function doPrint(mode, node) {
  cleanupPrint();
  document.body.append(node);
  const stl = document.createElement('style');
  stl.id = 'smPageStyle';
  stl.textContent = '@page{size:A4 ' + (mode === 'list' ? 'landscape' : 'portrait') + ';margin:10mm}';
  document.head.append(stl);
  document.body.classList.add('sm-print-' + mode);
  const done = () => { window.removeEventListener('afterprint', done); if (node.isConnected) cleanupPrint(); };
  window.addEventListener('afterprint', done);
  // 印不出來，或 afterprint 不會來（部分手機內嵌瀏覽器）：也要收掉列印內容，免得之後用瀏覽器自己的列印印到舊資料（2026-11-02 審查）
  try { window.print(); } catch (e) { done(); return; }
  setTimeout(done, 60000);
}
const printDate = () => { const d = taipeiToday(); return d.slice(0, 4) + '/' + d.slice(5, 7) + '/' + d.slice(8, 10); };
const statusWord = () => (SM.f.status === 'all' ? '全部' : '已核准');

// 依門市分節（列是依日期排的、不同門市混在一起；這裡把同一家店的列挑在一起，每家店內仍是日期順序）；全部門市時每家店另起新頁
// 全部門市：先照勾選、讀得到的門市開節（篩選後零筆的店也要有一節「這個月沒有符合的資料」，2026-11-03 審查）
function byStore(rows) {
  const m = new Map();
  if (S.all) for (const x of SM.storeList || []) if (!SM.f.stores || SM.f.stores.indexOf(x.code) >= 0) m.set(x.code, { name: x.name, rows: [] });
  for (const r of rows) { if (!m.has(r.store)) m.set(r.store, { name: r.storeName || storeNameOf(), rows: [] }); m.get(r.store).rows.push(r); }
  return [...m.values()];
}
function totLines(t) {
  const types = Object.keys(t.leaveByType).sort();
  return [
    ['筆數', '請假 ' + t.count.leave + '、加班 ' + t.count.ot + '、出差 ' + t.count.trip + '、忘打卡 ' + t.count.miss],
    ['請假核定時數', types.length ? types.map(k => k + ' ' + H(t.leaveByType[k]) + ' 小時').join('、') + '（合計 ' + H(t.leaveHours) + ' 小時）' : '0 小時'],
    ['出差核定時數', H(t.tripHours) + ' 小時'],
    ['加班申請時數（已核准）', H(t.otHours) + ' 小時（' + OT_NOTE + '）'],
    ['要確認', t.check + ' 筆'],
  ];
}
function listDoc(rows, failed) {
  const doc = h('div', 'sm-print sm-print-listdoc', null, { id: 'smPrint' });
  const secs = byStore(rows);
  if (!secs.length) secs.push({ name: S.all ? '全部門市' : storeNameOf(), rows: [] });
  secs.forEach(sec => {
    const s = h('section', 'sm-p-sec');
    const hd = h('div', 'sm-p-head');
    hd.append(h('div', 'sm-p-title', '申請單總表表'));
    hd.append(h('div', 'sm-p-meta', '門市：' + (sec.name || '—') + '　' + ymLabel(SM.ym) + '　狀態：' + statusWord() + '　列印日期：' + printDate()));
    if (failed.length) hd.append(h('div', 'sm-p-miss', missText(failed)));
    s.append(hd);
    const tbl = h('table', 'sm-p-tbl'), cg = h('colgroup');
    cg.append(h('col', 'sm-pc-seq')); COLS.forEach(([k]) => cg.append(h('col', 'sm-pc-' + k)));
    tbl.append(cg);
    const thr = h('tr'); thr.append(h('th', null, '序號')); COLS.forEach(([, label]) => thr.append(h('th', null, label)));
    tbl.append(h('thead')); tbl.tHead.append(thr);
    const tb = h('tbody');
    if (!sec.rows.length) { const tr = h('tr'); tr.append(h('td', 'sm-p-none', '這個月沒有符合的資料', { colspan: String(COLS.length + 1) })); tb.append(tr); }
    // 序號：每一節（一家店一張）各自從 1 連續編，列印出來的每張都不跳號；單一門市就是畫面上的序號
    numbered(sec.rows).forEach(({ seq, r }) => { const tr = h('tr', r.flag ? 'sm-flag-' + r.flag : null); tr.append(h('td', 'sm-p-seq', String(seq))); COLS.forEach(([k, , f]) => tr.append(h('td', 'sm-p-' + k, f(r)))); tb.append(tr); });
    tbl.append(tb); s.append(tbl);
    const end = h('div', 'sm-p-end');
    const tt = h('table', 'sm-p-tot');
    totLines(totals(sec.rows)).forEach(([a, b]) => { const tr = h('tr'); tr.append(h('th', null, a), h('td', null, b)); tt.append(tr); });
    end.append(h('div', 'sm-p-subt', '合計'), tt, signs(['店長', '人資']));
    s.append(end);
    doc.append(s);
  });
  return doc;
}
function signs(who) {
  const w = h('div', 'sm-p-signs');
  who.forEach(x => { const b = h('div', 'sm-p-sign'); b.append(h('div', 'sm-p-sign-l', x + '簽名'), h('div', 'sm-p-sign-box')); w.append(b); });
  return w;
}
// 補休帳（2026-11-14 Eason）：A4 直式，一家門市一頁；同仁、加班、已補休、加班扣掉補休後（補休超用的在前、粗體灰底「補休超用 N 小時」），下面店長、人資簽名
function compDoc(v) {
  const doc = h('div', 'sm-print sm-print-compdoc', null, { id: 'smPrint' });
  v.groups.forEach(g => {
    const s = h('section', 'sm-p-sec');
    const hd = h('div', 'sm-p-head');
    const nNeg = g.rows.filter(r => r.balance_h < 0).length;
    hd.append(h('div', 'sm-p-title', '補休明細（正職）'));
    hd.append(h('div', 'sm-p-meta', '門市：' + (g.name || storeNameOf() || g.code || '—') + '　' + ymLabel(v.ym) + '　共 ' + g.rows.length + ' 人' + (nNeg ? '，補休超用 ' + nNeg + ' 人（列在最前面）' : '') + '　列印日期：' + printDate()));
    if (v.failed.length) hd.append(h('div', 'sm-p-miss', missText(v.failed)));
    s.append(hd);
    const tbl = h('table', 'sm-p-tbl sm-p-comp'), cg = h('colgroup');
    ['name', 'ot', 'used', 'bal'].forEach(k => cg.append(h('col', 'sm-pcc-' + k)));
    tbl.append(cg);
    const thr = h('tr'); COMP_HEAD.forEach(x => thr.append(h('th', null, x)));
    tbl.append(h('thead')); tbl.tHead.append(thr);
    const tb = h('tbody');
    if (!g.rows.length) { const tr = h('tr'); tr.append(h('td', 'sm-p-none', '本月沒有正職同仁的加班或補休', { colspan: '4' })); tb.append(tr); }
    g.rows.forEach(r => {
      const tr = h('tr', compOver(r.balance_h) ? 'neg' : null);
      tr.append(h('td', null, r.name + (r.emp_id && r.emp_id !== r.name ? '（' + r.emp_id + '）' : '') + (r.active ? '' : '（離職）')),
        otCell(r), h('td', 'num', H(r.used_h) + ' 小時'), h('td', 'num bal', compBalText(r.balance_h, H)));
      tb.append(tr);
    });
    tbl.append(tb); s.append(tbl);
    const end = h('div', 'sm-p-end');
    end.append(h('div', 'sm-p-note', COMP_CARD_NOTE), signs(['店長', '人資']));
    s.append(end);
    doc.append(s);
  });
  return doc;
}
function slipDoc(rows) {
  const doc = h('div', 'sm-print sm-print-slipdoc', null, { id: 'smPrint' });
  rows.forEach(r => {
    const s = h('section', 'sm-slip');
    s.append(h('div', 'sm-s-org', '鼎兆元餐飲集團｜' + (r.storeName || storeNameOf() || '—')));
    s.append(h('div', 'sm-s-title', (SLIP_TITLE[r.kind] || r.kindLabel) + (r.standalone ? '（核定紀錄）' : '')));
    const tbl = h('table', 'sm-s-tbl');
    const add = (a, b) => { const tr = h('tr'); tr.append(h('th', null, a), h('td', null, b == null || b === '' ? '—' : String(b))); tbl.append(tr); };
    add('同仁', empText(r));
    add('日期', r.date ? r.date.replace(/-/g, '/') : '');
    add('時段', r.time);
    add(r.kind === 'miss' ? '忘打卡類型' : '假別', r.kind === 'trip' ? '出差' : r.type);
    add('申請時數', r.reqHours != null ? H(r.reqHours) + ' 小時' : '');
    add('核定時數', r.finalText === MERGED ? MERGED : r.finalHours != null ? H(r.finalHours) + ' 小時' : '');
    add('出差地點', r.place);
    add('事由', r.reason);
    add('證明', attachText(r) === '—' ? '' : attachText(r) === '有' ? '有附證明' : '無');
    add('狀態', r.statusLabel + (r.reject_reason ? '（退回理由：' + r.reject_reason + '）' : '') + (r.void_reason ? '（作廢理由：' + r.void_reason + '）' : ''));
    add('標示', r.flagLabel);
    add('送出時間', ts(r.created_at));
    add('核准人', r.decided_by);
    add('核准時間', ts(r.decided_at));
    s.append(tbl, signs(['申請人', '主管', '人資']));
    s.append(h('div', 'sm-s-foot', '列印日期：' + printDate()));
    doc.append(s);
  });
  return doc;
}

// ---- 匯出 Excel（spec §5 C）：SheetJS mini 版按了才載入；明細＋合計兩個分頁；讀不到的店寫在兩個分頁第一列；文字開頭 = + - @ 補單引號 ----
let xlsxP = null;
export function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (xlsxP) return xlsxP;
  xlsxP = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../../vendor/xlsx.mini.min.js', import.meta.url).href;
    s.onload = () => (window.XLSX ? res(window.XLSX) : rej(new Error('Excel 元件載入失敗')));
    s.onerror = () => rej(new Error('Excel 元件載入失敗，請檢查網路後再試'));
    document.head.append(s);
  }).catch(e => { xlsxP = null; throw e; });
  return xlsxP;
}
async function exportXlsx(rows, failed, btn, msg) {
  btn.disabled = true; msg.className = 'sm-msg'; msg.textContent = '產生中…';
  try {
    const X = await loadXlsx();
    const safe = a => a.map(v => xlsSafe(v));
    const miss = failed.length ? [[missText(failed)]] : [];
    const hqOn = hqActive(SM), cur = hqOn ? HQ.curStore() : '';      // 總部同仁：多「已確認、確認人、確認時間、備註」四欄
    const head = ['序號', '門市'].concat(COLS.map(c => c[1]), hqOn ? HQ.XLS_HEAD : []);
    const body = numbered(rows).map(({ seq, r }) => safe([seq, r.storeName || storeNameOf(), r.date].concat(COLS.slice(1).map(([k, , f]) => (k === 'req' ? (r.reqHours != null ? r.reqHours : '—')
      : k === 'fin' ? (r.finalText ? r.finalText : r.finalHours != null ? r.finalHours : '—') : f(r))), hqOn ? HQ.xlsCells(SM, r, cur) : [])));
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(miss.concat([head], body)), '明細');
    const tot = [['申請單總表合計'], ['月份', ymLabel(SM.ym)], ['狀態篩選', statusWord()]];
    const secs = byStore(rows);
    const block = (title, rs) => { tot.push([]); tot.push(safe([title])); totLines(totals(rs)).forEach(x => tot.push(safe(x))); };
    if (secs.length > 1) secs.forEach(sec => block(sec.name || '—', sec.rows));
    block(secs.length > 1 ? '全部合計' : (secs[0] ? secs[0].name : storeNameOf()) || '合計', rows);
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(miss.concat(tot)), '合計');
    // 補休帳（2026-11-14 Eason）：用畫面上那份；還沒載入或讀不到就在分頁裡寫明，不另外算
    const cv = compView();
    const cmiss = cv.status === 'ok' && cv.failed.length ? [[missText(cv.failed)]] : [];
    const comp = cv.status === 'ok' ? cmiss.concat(compSheet(cv.groups, storeNameOf())) : [['讀不到補休明細。' + compMsg(cv) + '。']];
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(comp), '補休明細');
    const buf = X.write(wb, { bookType: 'xlsx', type: 'array' });
    const one = S.all ? (secs.length === 1 && SM.f.stores && SM.f.stores.length === 1 ? secs[0].name : '全部') : storeNameOf() || '門市';
    const name = '申請單總表_' + String(one).replace(/[\\/:*?"<>|]/g, '') + '_' + SM.ym + '.xlsx';
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = h('a', null, null, { href: url, download: name }); a.style.display = 'none';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    msg.textContent = '已匯出：' + name;
  } catch (e) { msg.className = 'sm-msg bad'; msg.textContent = '✕ ' + ((e && e.message) || '匯出沒有成功，請再試一次'); }
  btn.disabled = false;
}
