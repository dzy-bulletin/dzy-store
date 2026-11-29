// 總部同仁出差單清單（2026-11-27；設計 ~/加盟名單平台/_brain_out/hq-trip-storeops/design.md 第 2、3 節）：申請單總表「只看總部同仁」的畫面零件。
// 只有伺服器在申請單總表回應帶 hq_trip:1（開關 HQ_TRIP_ON 開、個人登入）才用得到；沒帶＝summary.js 一行都不走這裡，畫面跟主線一樣。
// 勾選與備註：req_mark_list（30 秒輪詢，只帶 since 版本號）、req_mark_set（勾選＝直接寫值；備註帶 base_note，別人剛改過會回 CONFLICT）。
// 所有使用者打的字、伺服器回的字一律 textContent／value 放進畫面。
import { api } from '../../js/api.js';
import { getSession } from '../../js/auth.js';
import { S, h, NET_MSG_DUTY } from './state.js';
import { HQ_TEXT as T, HQ_POLL_MS, HQ_ROWS_MS, acctKey, markKeyOf, canMark, hqOf, mergeMarks, hqMapOf, byLine, noteClip } from './summary-hq-calc.js';

export const avail = d => !!d && typeof d === 'object' && d.hq_trip === 1;
const LS = 'dzystore_sm_hq';
// 開關記在這台瀏覽器（同一個人）；讀寫失敗＝關
export function savedOn() {
  try { const v = JSON.parse(localStorage.getItem(LS) || 'null'), s = getSession(); return !!(v && s && s.person && v.sub === s.person.sub && v.on === true); } catch (e) { return false; }
}
export function saveOn(on) {
  try { const s = getSession(); localStorage.setItem(LS, JSON.stringify({ sub: (s && s.person && s.person.sub) || '', on: !!on })); } catch (e) { /* 存不了就算了 */ }
}
// 單一門市時列上沒有門市代號：用目前這家店（個人登入的 session 就是這家）
export const curStore = () => { const s = getSession(); return (s && s.code) || ''; };
const mockMs = (name, dflt) => (typeof window !== 'undefined' && typeof location !== 'undefined' && /[?&]mode=mock\b/.test(location.search) && Number(window[name]) > 0 ? Number(window[name]) : dflt);      // e2e 可縮短（只有示範模式）

export function init() { return { map: new Map(), marks: new Map(), ver: 0, src: null, loaded: false, cells: new Map(), timer: null, fails: 0, rowsAt: 0, gen: 0 }; }
const call = (action, body) => api('POST', '/m/duty/' + action, Object.assign({}, body), undefined, { read: action === 'req_mark_list', netMsg: NET_MSG_DUTY });

/** 讀勾選（full＝從頭讀）；伺服器說還沒給過申請單（reload）就回 'reload'。回有變的勾選鍵 */
export async function fetchMarks(st, full) {
  const hq = st.hq, ym = st.ym, gen = hq.gen;
  const r = await call('req_mark_list', Object.assign({ ym, since: full ? 0 : hq.ver }, S.all ? { all: 1 } : {}));      // 伺服器當下照同一個範圍重讀申請單總表（全部門市／登入的那家）
  if (hq.gen !== gen || st.ym !== ym) return [];
  if (r && r.reload === 1) return 'reload';
  hq.map = hqMapOf(r && r.hq);
  hq.src = r && r.src && typeof r.src === 'object' ? r.src : null;
  if (full) hq.marks = new Map();
  const changed = mergeMarks(hq.marks, r && r.marks);
  if (r && Number.isSafeInteger(r.ver)) hq.ver = Math.max(full ? 0 : hq.ver, r.ver);
  hq.loaded = true;
  return changed;
}
const typing = () => typeof document !== 'undefined' && !!document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('sm-note');

/**
 * 輪詢：ctl.active()＝這一頁還在、開關開著；ctl.update(changedKeys)＝只換那幾格；ctl.reloadRows()＝重讀申請單（每 5 分鐘、或伺服器說要）
 * 背景、正在打備註時不問；連續失敗改 60、120 秒。
 */
export function startPoll(st, ctl) {
  const hq = st.hq;
  stopPoll(st);
  const gen = hq.gen;
  const next = () => { const base = mockMs('__hqPollMs', HQ_POLL_MS); hq.timer = setTimeout(tick, hq.fails >= 2 ? base * 4 : hq.fails === 1 ? base * 2 : base); };
  async function tick() {
    hq.timer = null;
    if (hq.gen !== gen || !ctl.active()) return;
    if ((typeof document !== 'undefined' && document.hidden) || typing()) return next();
    try {
      if (Date.now() - hq.rowsAt >= mockMs('__hqRowsMs', HQ_ROWS_MS)) { await ctl.reloadRows(); return; }      // reloadRows 讀完會自己重新開始輪詢
      const ch = await fetchMarks(st, false);
      if (hq.gen !== gen) return;
      if (ch === 'reload') { await ctl.reloadRows(); return; }
      hq.fails = 0;
      if (ch.length) ctl.update(ch);
    } catch (e) { hq.fails = Math.min(2, hq.fails + 1); }
    if (hq.gen === gen) next();
  }
  next();
}
export function stopPoll(st) { if (st.hq && st.hq.timer) { clearTimeout(st.hq.timer); st.hq.timer = null; } }

// ---- 畫面零件 ----
/** 篩選列「總部」：只看總部同仁（單一門市時下面多一行灰字） */
export function toggleField(on, single, onChange) {
  const f = h('div', 'fld sm-f'); f.append(h('label', null, T.FIELD, { for: 'smHq' }));
  const box = h('div', 'sm-checks');
  const lab = h('label', 'sm-chk sm-hq'), c = h('input', null, null, { type: 'checkbox', id: 'smHq' });
  c.checked = !!on;
  c.onchange = () => onChange(c.checked);
  lab.append(c, document.createTextNode(T.TOGGLE)); box.append(lab); f.append(box);
  if (on && single) f.append(h('div', 'sm-hq-hint', T.ONE_STORE, { id: 'smHqHint' }));
  return f;
}
/** 篩選列「確認」：全部｜未確認｜已確認 */
export function okField(val, onChange) {
  const f = h('div', 'fld sm-f'); f.append(h('label', null, T.OK_FIELD));
  const seg = h('div', 'sm-seg', null, { role: 'group', 'aria-label': T.OK_FIELD, id: 'smOkSeg' });
  [['all', T.ALL], ['no', T.NO], ['yes', T.YES]].forEach(([v, l]) => {
    const b = h('button', null, l, { type: 'button', 'data-ok': v, 'aria-pressed': val === v ? 'true' : 'false' });
    b.onclick = () => onChange(v);
    seg.append(b);
  });
  f.append(seg);
  return f;
}
/** 黃字（名冊／對照讀不到）＋上方那一行（人數、張數、已確認、未確認） */
export function topLines(st, c) {
  const out = [];
  const src = st.hq.src || {};
  const y = [];
  if (src.roster === 'fallback') y.push(T.Y_ROSTER);
  if (src.xmap === 'stale') y.push(T.Y_XMAP);
  if (y.length) out.push(h('div', 'du-pa sm-hq-warn', y.join('；'), { role: 'alert', id: 'smHqWarn' }));
  const line = h('div', 'sm-hqline', null, { id: 'smHqLine' });
  line.append(h('b', null, '總部同仁 ' + c.people + ' 位'), h('span', null, '出差 ' + c.trips + ' 張'), h('span', 'ok', T.YES + ' ' + c.yes), h('span', 'no', T.NO + ' ' + c.no), h('span', 'sm-muted', T.SHARED));
  out.push(line);
  return out;
}

const markOf = (st, r, cur) => st.hq.marks.get(markKeyOf(r, cur)) || null;
function paintOk(td, k, editable) {
  const lab = td.querySelector('.sm-ok'), c = td.querySelector('input'), by = td.querySelector('.sm-ok-by');
  const on = !!(k && k.checked);
  c.checked = on; c.disabled = !editable;
  lab.className = 'sm-ok' + (on ? ' on' : '');
  lab.lastChild.textContent = on ? T.YES : T.NO;
  by.textContent = on ? byLine(k) : '';      // 小字只在已確認時顯示（同預覽圖）
}
function paintNote(td, k) {
  const i = td.querySelector('input');
  if (!i || document.activeElement === i) return;      // 正在打字：不蓋掉
  i.value = k ? k.note : ''; i.dataset.base = k ? k.note : '';
}
/** 換掉有變的那幾格（輪詢、別人改了） */
export function updateCells(st, keys) {
  for (const key of keys) {
    const c = st.hq.cells.get(key);
    if (!c || !c.ok.isConnected) continue;
    const k = st.hq.marks.get(key) || null;
    paintOk(c.ok, k, true); paintNote(c.note, k);
    if (c.tr) c.tr.classList.toggle('sm-ok-row', !!(k && k.checked));
  }
}

/**
 * 表格兩格：確認、備註。不能勾的列（不是出差申請單）兩格都是「—」。
 * opt.msg(text, bad)＝在按鈕下面那行顯示；opt.changed()＝勾選數字變了（重畫上方那一行）
 */
export function cells(st, r, cur, tr, opt) {
  const okTd = h('td', 'sm-c-ok', null, { 'data-l': T.OK_FIELD }), noteTd = h('td', 'sm-c-note', null, { 'data-l': T.NOTE });
  if (!canMark(r) || !hqOf(r, st.hq.map, cur)) { okTd.textContent = '—'; noteTd.textContent = '—'; return [okTd, noteTd]; }
  const key = markKeyOf(r, cur), store = r.store || cur;
  const lab = h('label', 'sm-ok'), c = h('input', null, null, { type: 'checkbox', 'aria-label': T.OK_FIELD + ' ' + r.name + ' ' + r.date });
  lab.append(c, document.createTextNode(T.NO));
  okTd.append(lab, h('span', 'sm-ok-by'));
  const ni = h('input', 'sm-note', null, { type: 'text', maxlength: '200', placeholder: T.NOTE_PH, 'aria-label': T.NOTE + ' ' + r.name + ' ' + r.date });
  noteTd.append(ni);
  const k0 = markOf(st, r, cur);
  paintOk(okTd, k0, true);
  ni.value = k0 ? k0.note : ''; ni.dataset.base = k0 ? k0.note : '';
  st.hq.cells.set(key, { ok: okTd, note: noteTd, tr });
  if (k0 && k0.checked) tr.classList.add('sm-ok-row');
  const ym = st.ym;
  c.onchange = async () => {
    const want = c.checked;
    c.disabled = true;
    try {
      const res = await call('req_mark_set', { ym, store, req_id: r.id, checked: want });
      mergeMarks(st.hq.marks, [res && res.mark]);
      opt.msg('', false);
    } catch (e) {
      opt.msg(T.SAVE_FAIL + ((e && e.message) || ''), true);
    }
    updateCells(st, [key]);
    opt.changed();
  };
  let saving = false;
  const save = async () => {
    if (saving) return;
    const v = noteClip(ni.value.trim()), base = ni.dataset.base || '';
    if (v === base) return;
    saving = true;
    try {
      const res = await call('req_mark_set', { ym, store, req_id: r.id, note: v, base_note: base });
      mergeMarks(st.hq.marks, [res && res.mark]);
      const k = st.hq.marks.get(key);
      ni.dataset.base = k ? k.note : v;
      if (document.activeElement !== ni) ni.value = ni.dataset.base;
      opt.msg('', false);
      updateCells(st, [key]);
    } catch (e) {
      if (e && e.code === 'CONFLICT') {      // 別人剛改過：讀最新的當基準，自己打的字留在框裡（不動共用的 api.js，所以另外讀一次勾選）
        try { const ch = await fetchMarks(st, false); if (Array.isArray(ch)) updateCells(st, ch.filter(x => x !== key)); } catch (e2) { /* 讀不到就先用舊的，下一次存再比 */ }
        const k = st.hq.marks.get(key);
        ni.dataset.base = k ? k.note : '';
        paintOk(okTd, k, true);
        opt.msg(e.message || '', true);
      } else opt.msg(T.SAVE_FAIL + ((e && e.message) || ''), true);
    }
    saving = false;
  };
  ni.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); save(); } });
  ni.addEventListener('blur', () => { save(); });
  return [okTd, noteTd];
}

/** Excel 多四欄（已確認、確認人、確認時間、備註）的表頭與值 */
export const XLS_HEAD = [T.YES, '確認人', '確認時間', T.NOTE];
export function xlsCells(st, r, cur) {
  if (!canMark(r) || !hqOf(r, st.hq.map, cur)) return ['—', '', '', ''];
  const k = markOf(st, r, cur);
  const on = !!(k && k.checked), by = on ? byLine(k) : '';      // 確認人、確認時間只在已確認時寫（同畫面）
  return [on ? T.YES : T.NO, by ? k.by_name : '', by ? by.slice(k.by_name.length + 1) : '', k ? k.note : ''];
}
export { acctKey };
export const hqUnmapped = (st, r, cur) => { const x = hqOf(r, st.hq.map, cur); return !!(x && x.unmapped); };
