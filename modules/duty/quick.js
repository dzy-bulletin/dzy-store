// 考勤管理「手機一頁核定」（核定工時分頁在手機寬度 ≤860px 的新畫面；規格 docs/duty-quick/requirements.md，2026-11-09 Eason 定案）。
// 一頁完成：沒問題的人一鍵核定、有異常的人一人一張卡按一下完成、少打卡又沒單的人先擋住。舊畫面（approve.js）完整保留當退路。
// 規則都在 quick-calc.js（純函式，有單元測試）；這裡只負責讀資料、畫畫面、依序呼叫既有的 mgr_approve／mgr_req_decide／mgr_req_proxy。
import { S, cancelSyncWaits, call, callAll, writesSettled, carry, UNSURE_MSG, h, failBar, failedStores, supportTag, loadLeave, staleLeave, leaveFor, canWriteRow, brk, brkOf, dutyManager, dutyHours, viewNoHoursStore, snapLabel, checkOnce, reqShown, dropChecks, readPend, pendTake, pendDrop } from './state.js';
import { refreshReqBadge } from './state.js';      // 審完單「申請審核」的紅色數字重抓（2026-12-30）
import { dirProxyHere } from './state.js';      // 總監代開不受 4 天限制（2026-12-01，另起一行）
import { isSyncCancelled } from './sync-wait.js';      // 資料更新中被取消（換頁、換日期）：不顯示結果（2026-11-21）
import * as T from './timeline-calc.js';
import { fineCard, checkCards, pendingPanel, returnsPanel, reopensPanel, elsewhereCards, FULL_UNTIL, leaveFreshOk, leaveCopyOf, TRIP_PLACES, TRIP_OTHER } from './approve.js';
import * as RT from './reopen-text.js';      // 補單核准後打回待核定（2026-11-26）
import * as C from './calc.js';
import * as Q from './quick-calc.js';
import { batchLeaveDecide, leaveIncrements, leaveShort } from './leave-batch.js';
import * as UX from './ux-b1.js';      // 考勤第 1 批（2026-12-02）：新流程店不重讀、額度看副本、灰組可一鍵、全部門市只停讀不到的那家（另起一行）
import { canBg, watchJob, refreshJobs, rejectBar } from './bg.js';
import { mirrorLine, mirrorFlags } from './mirror-line.js';      // 「資料更新於」那一行＋只讀 mini 的過期黃條（第 1 階段）
import { corePeriods, OVER_BLOCK_MIN, otSuggestText, cardDiffs, cardLabel, cardReasonText } from './core-calc.js';
import { MOCK, EMBED } from '../../js/config.js';
import { guideEl } from './dq-head.js';      // 考勤頁首一排的「操作手冊」（2026-12-15）
import { isRecent, RECENT_TEXT } from './check-nowait.js';      // 核定前檢查不等副本（2026-12-04）：剛有異動的人卡片多一行提示
import { capLockMark } from './cap-note.js';
import * as XT from './xdoc-text.js';      // 跨店出差重疊補強（2026-12-10）：別家這天的單、要重核；伺服器沒附就一個字都不多      // 系統鎖卡標示（2026-11-23）
import { otBoxEl } from './ot-text.js';
import * as KT from './kuangzhi-text.js';      // 曠職（2026-11-26）：伺服器開關開著才會附 emp.kz
import { roText } from './ro-text.js';      // 按不到「重新核定」的人看到的指示句（2026-12-28）
import { reasonDefault, relaxNote, fillReasonDefault } from './ux4.js';      // 考勤第 4 批（2026-12-02）：A03 原因預設、A01 先放行的那句
import { confirmBox } from '../../js/ui.js';      // 審單出勤試算（2026-11-25，伺服器開關開著才有 ot_check）
import { sortUnits } from '../../js/unit-order.js';

// 總開關：改成 false、重新發布網站，手機也回到舊畫面（不必動別的）
export const QUICK_ON = true;

// 卡片按鈕「請同仁補單」（wait）、「先跳過」（skip）不畫出來（2026-12-06 主管指示）：背後功能全部保留（addWait／duty_wait_add、skipSet／sessionStorage、「等同仁補單」分組、
//   「已跳過」區與「取消跳過」、同仁補單後自動結案）。要恢復顯示：把下面這個 Set 清空（new Set()）就好，只有這一處。
//   __DQ_SHOW_ACTS＝測試用開關（e2e 用 add_init_script 設成 true，讓原本測 wait／skip 功能的案例照跑；正式環境不會有這個值）。
export const HIDE_ACTS = new Set(['wait', 'skip']);
const actHidden = (a) => HIDE_ACTS.has(a && a.id) && !(typeof window !== 'undefined' && window.__DQ_SHOW_ACTS === true);
const SKIP_KEY = 'dzystore_dutyquick_skip';     // 「先跳過」只存在這個分頁（sessionStorage），不寫任何資料
// 完整頁都只進去這一次，不記住（2026-11-09 Eason：切分頁不該跑回舊畫面）。這個值只有示範模式看：其他 e2e 用它預設停在舊畫面，正式網站不讀
// e2e 舊測試（示範模式）照舊分組：localStorage dzystore_core＝'0' 時不套「打卡＋單」（2026-11-14；正式網站一律套）
export const isMock = () => !!MOCK;      // 示範模式（e2e 掛鉤只在這裡有用）
export const e2eNoCore = () => { if (!MOCK) return false; try { return localStorage.getItem('dzystore_core') === '0'; } catch (e) { return false; } };
const e2eFull = () => { if (!MOCK) return false; try { return localStorage.getItem('dzystore_dutyview') === 'full'; } catch (e) { return false; } };
const skipGet = () => { try { return JSON.parse(sessionStorage.getItem(SKIP_KEY) || '{}') || {}; } catch (e) { return {}; } };
const skipPut = (m) => { try { sessionStorage.setItem(SKIP_KEY, JSON.stringify(m)); } catch (e) {} };
const skipSet = (k) => { const m = skipGet(); m[k] = 1; skipPut(m); };
const skipDel = (keys) => { const m = skipGet(); keys.forEach((k) => delete m[k]); skipPut(m); };

// 這個人、這個畫面能不能用一頁核定：不是管理者代看、有核定工時的對象。
// 2026-11-14 考勤管理好上手第 3 項（Eason 全照推薦）：電腦也預設一頁核定、全部門市也能用（按門市分組）；系統管理員「各店總覽」維持舊畫面。
// 2026-11-15 合成一頁（docs/duty-timeline/）：所有人都用這頁（系統管理員選了門市之後也是；只看名單、沒有核定工時的人看到的是唯讀卡）
export function quickAvailable(ctx) {
  const s = ctx && ctx.session;
  return QUICK_ON && !!s;
}
// 全部門市：讀取改走合併讀（callAll），回來的列都帶 store
const rd = (op, body) => (S.all ? callAll(op, body) : call(op, body));
export const quickWanted = (ctx) => quickAvailable(ctx) && !S.dqFull && !e2eFull();

const REQ_CLS = { leave: 'leave', ot: 'ot', trip: 'trip', miss: 'miss' };
const taipeiMin = () => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':'); return Number(p[0]) * 60 + Number(p[1]); };
const hid = (it) => String(it.id) + '|' + (it.store || '');

const MODE_KEY = 'dzystore_dutymode';
function modeGet() { try { return localStorage.getItem(MODE_KEY) === 'detail'; } catch (e) { return false; } }
function modePut(d) { try { localStorage.setItem(MODE_KEY, d ? 'detail' : 'simple'); } catch (e) {} }
// 只看重點下，四個收合行（現在不能核定、未出勤、已核定、其他申請）展開／收起的選擇記在這台裝置（2026-12-06 瘦身；讀寫失敗＝收起）
const FOLD_KEY = 'dzystore_dutyfold';
function foldGet() { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; } catch (e) { return {}; } }
function foldPut(k, on) { try { const m = foldGet(); m[k] = on ? 1 : 0; localStorage.setItem(FOLD_KEY, JSON.stringify(m)); } catch (e) {} }      // 2026-12-15：關著也記（0）；讀取時 0 和沒記一樣當收起（已核定、相符等收合列預設都收起）
const foldOn = (k, dflt) => { const m = foldGet(); return Object.prototype.hasOwnProperty.call(m, k) ? !!m[k] : dflt; };
const isMobile = () => { try { return !!(window.matchMedia && window.matchMedia('(max-width: 860px)').matches); } catch (e) { return false; } };
// 時間軸：一個人那天的班表（虛線）、打卡（灰條）、單（框）、差異（色塊）。資料由 timeline-calc.js 算，這裡只畫
const TL_KIND = { short: '遲到、早退或缺勤', miss: '忘打卡（還沒補單）', missok: '忘打卡（已補單）', leave: '請假', leavepend: '請假（假單待審）', trip: '出差', trippend: '出差（出差單待審）', comp: '補休', comppend: '補休（假單待審）', extra: '班表外多做（全天合計沒超過 8 小時，不用加班單）', ot: '加班、沒有加班單（超過 8 小時）', otok: '加班（有加班單）', rest: '兩段班中間的空檔' };
// 全店共用時間軸（2026-12-15 考勤重新設計）：shared＝{ from, to, step }（分鐘）。每列照同一個範圍畫、不再各畫各的刻度；刻度數字只在表頭畫一次（quick.js axisEl），
//   這裡只畫跟表頭對齊的整點淡格線（step 分鐘一條）。只動畫法，m 裡的資料與判斷一字不動
export function sharedRange(models) {
  const ms = (models || []).filter(Boolean);
  if (!ms.length) return null;
  const from = Math.min(...ms.map((m) => m.from)), to = Math.max(...ms.map((m) => m.to));
  return { from, to, step: to - from > 16 * 60 ? 240 : 120 };
}
export function timelineEl(m, label, slim, shared) {
  if (shared) m = Object.assign({}, m, { from: shared.from, to: shared.to });
  const wrap = h('div', 'tl' + (slim ? ' tl-slim' : '') + (shared ? ' tl-shared' : ''));      // slim（只看重點，2026-12-06 瘦身）：不畫小時格線、班表括號與刻度數字列，只留打卡起訖時間
  const track = h('div', 'tl-track', null, { role: 'img', 'aria-label': label || '時間軸' });
  const W = m.to - m.from, pct = (t) => ((t - m.from) / W * 100).toFixed(2) + '%', wid = (a, b) => ((b - a) / W * 100).toFixed(2) + '%';
  const box = (cls, a, b, title) => { const d = h('div', cls, null, title ? { title } : null); d.style.left = pct(a); d.style.width = wid(a, b); track.append(d); return d; };
  const marks = m.planTicks && m.planTicks.length ? m.planTicks : m.ticks.filter((t) => t > m.from && t < m.to);
  m.plan.forEach((s) => box('tl-plan', s.a, s.b, '班表 ' + T.hhmm(s.a) + '–' + T.hhmm(s.b)));      // 班表時段＝淡色帶（2026-11-15 不用虛線）
  // A 版精準刻度（2026-11-16 Eason 選）：每小時一條淡格線、班表畫成上方括號並標起訖
  const hours = []; for (let t = Math.ceil(m.from / 60) * 60; t < m.to; t += 60) if (t > m.from) hours.push(t);
  if (shared) { for (let t = shared.from + shared.step; t < shared.to; t += shared.step) { const g = h('div', 'tl-grid h'); g.style.left = pct(t); track.append(g); } }
  else if (!slim) hours.forEach((t) => { const g = h('div', 'tl-grid' + ((t / 60) % 2 ? '' : ' h')); g.style.left = pct(t); track.append(g); });
  if (!slim && !shared) m.plan.forEach((s) => {
    box('tl-brk', s.a, s.b, null);
    [s.a, s.b].forEach((t, i) => { const l = h('span', 'tl-blab' + (i ? ' en' : ' st'), T.hhmm(t)); l.style.left = pct(t); track.append(l); });
  });
  m.forms.forEach((f) => box('tl-form tl-f-' + f.kind + (f.comp ? ' tl-f-comp' : '') + (f.pending ? ' pend' : ''), f.a, f.b, (f.pending ? '待審 ' : '') + f.label + ' ' + T.hhmm(f.a) + '–' + T.hhmm(f.b)));
  m.devs.filter((d) => d.kind === 'rest').forEach((d) => box('tl-dev tl-rest', d.a, d.b, '兩段班中間的空檔 ' + T.hhmm(d.a) + '–' + T.hhmm(d.b)));
  const ck = (t) => capLockMark(T.hhmm(t), m.capSys);      // 系統鎖卡：那一筆打卡時間後面加「（系統鎖定）」（2026-11-23 Eason；m.capSys 由 modelOf 帶 mgr_day 的 cap_sys）
  m.punch.forEach((s) => box('tl-punch', s.a, s.b, '打卡 ' + T.hhmm(s.a) + '–' + T.hhmm(s.b) + ck(s.b)));
  (m.away || []).forEach((s) => box('tl-away', s.a, s.b, '在' + s.label + '打卡 ' + T.hhmm(s.a) + '–' + T.hhmm(s.b) + '（由' + s.label + '核定）'));      // 同一人別家店的打卡（2026-11-17）
  (m.docs || []).forEach((s) => box('tl-xdoc' + (s.pending ? ' pend' : ''), s.a, s.b, s.label + ' ' + T.hhmm(s.a) + '–' + T.hhmm(s.b) + (s.pending ? '（審核中）' : '（已核准）')));      // 別家這天的出差／請假單（2026-12-10）：斜線底、審核中虛線框
  m.open.forEach((x) => { const t = x.a != null ? x.a : x.b; box('tl-dot', t, t, (x.side === 'out' ? '只有上班卡 ' : '只有下班卡 ') + T.hhmm(t)); });
  m.devs.filter((d) => d.kind !== 'rest').forEach((d) => box('tl-dev tl-' + d.kind, d.a, d.b, TL_KIND[d.kind] + ' ' + T.hhmm(d.a) + '–' + T.hhmm(d.b)));
  // 多做、少做的段落直接在條下寫分鐘數（+94、−40）；太窄放不下就不寫（滑過去看提示）
  m.devs.filter((d) => /^(ot|otok|extra|short)$/.test(d.kind) && (d.b - d.a) / W * 100 >= 5).forEach((d) => {
    const n = h('span', 'tl-ann' + (d.kind === 'short' ? ' neg' : ''), (d.kind === 'short' ? '−' : '+') + Math.round(d.b - d.a)); n.style.left = pct((d.a + d.b) / 2); track.append(n);
  });
  // 實際打卡時間直接標在打卡條兩端（2026-11-16 Eason：更直觀）；太短的段落合成一個標籤，少一張卡的標「?」
  // 先全部放第一排；畫到畫面上之後量實際位置，真的疊到前面的標籤才放第二排（2026-11-17 Eason：13:25 往左寫、13:52 往右寫，根本不會碰到，原本用「位置差不到 13%」就往下放）
  const plab = (t, cls, txt) => { const l = h('span', 'tl-plab ' + cls, txt); l.style.left = pct(t); track.append(l); };
  let tries = 0;
  const placeLabels = () => {
    if (!track.isConnected || !track.getBoundingClientRect().width) { if (tries++ < 30) requestAnimationFrame(placeLabels); return; }
    const ls = [...track.querySelectorAll('.tl-plab')], top = [], low = [];
    const hit = (list, r) => list.some((p) => r.left < p.right + 4 && r.right > p.left - 4);
    ls.forEach((l) => {
      const r = l.getBoundingClientRect();
      if (!hit(top, r)) top.push(r);
      else { l.classList.add('low'); track.classList.add('tl-two'); low.push(r); }
    });
  };
  requestAnimationFrame(placeLabels);
  m.punch.forEach((s) => {
    if ((s.b - s.a) / W * 100 < 16) plab((s.a + s.b) / 2, 'mid', T.hhmm(s.a) + '–' + T.hhmm(s.b) + ck(s.b));
    else { plab(s.a, 'st', T.hhmm(s.a)); plab(s.b, 'en', T.hhmm(s.b) + ck(s.b)); }
  });
  m.open.forEach((x) => { if (x.a != null) plab(x.a, 'st', T.hhmm(x.a) + '–？'); else plab(x.b, 'en', '？–' + T.hhmm(x.b) + ck(x.b)); });
  (m.away || []).forEach((s) => plab((s.a + s.b) / 2, 'mid away', s.label + ' ' + T.hhmm(s.a) + '–' + T.hhmm(s.b)));
  const ax = h('div', 'tl-axis');
  // 刻度：每兩小時標一次整點（班表起訖已經標在上方括號）
  void marks;
  hours.filter((t) => (t / 60) % 2 === 0).forEach((t) => {
    const x = (t - m.from) / W * 100, hh = Math.floor(t / 60);
    const sp = h('span', null, String(hh >= 24 ? hh - 24 : hh).padStart(2, '0')); sp.style.left = x.toFixed(2) + '%';
    if (x < 4) sp.classList.add('tl-axl'); else if (x > 96) sp.classList.add('tl-axr');
    ax.append(sp);
  });
  if (slim || shared) wrap.append(track); else wrap.append(track, ax);
  return wrap;
}
export function renderQuick(ctx) {
  const el = ctx.el;
  const root = h('div', 'dq');
  el.innerHTML = ''; el.append(root);
  const live = () => el.isConnected;
  // 這一頁還在畫面上：換門市、換分頁會整頁換新（舊頁的 root 被拿掉，el 還在，所以 live() 仍是 true）。
  //   送出寫入前的最後一道（2026-12-16 fix/duty-allstore-race）：舊頁不再開始新的送出（例：一鍵核定途中換門市，舊頁不再接著送下一位）
  const shown = () => root.isConnected;
  const goneErr = () => Object.assign(new Error('畫面已換，這次沒有送出'), { gone: true });
  const todayNow = () => C.taipeiToday();      // 每次用都重算（頁面開過午夜也不會差一天）
  const skipKey = (date, key) => ((ctx.session && ctx.session.code) || '') + '|' + ((S.meta && S.meta.clockStore) || '') + '|' + date + '|' + key;      // 加店別：同一分頁換店，別家同員編的人不會被跳過
  const st = { tok: 0, busy: false, loading: true, error: null, date: null, emps: [], people: [], appr: {}, pending: [], handled: new Set(),
    failed: [], capped: false, manual: null, skipN: 0, loadedAt: Date.now(), loadedToday: '',
    toast: '', failLine: '', extra: [], progress: '', showReq: foldOn('req', false), ui: {}, reqMsg: {}, reqReject: {},
    // 時間軸（2026-11-15）：detail＝詳細模式（每張卡的細調都攤開，每人自己選、記在這台裝置）；fine＝簡潔模式下按了「細調」的人；
    // fineEls＝細調卡片本身（重畫時搬回去，裡面填到一半的欄位不會不見）；waits＝等同仁補單（伺服器記，null＝讀不到或還沒上線）
    detail: modeGet(), fine: new Set(), fineEls: new Map(), fineNew: [], waits: null, elsewhere: [], mirrorAt: 0, mirrorRo: false, mirrorFeed: false, freshAt: 0, freshBusy: false, freshErr: false, okOpen: true, doneOpen: foldOn('done', false), openKey: null, blockOpen: foldOn('block', false), absentOpen: foldOn('absent', false), legendOpen: false, headMore: false,
    // 檢查完才顯示時數（2026-11-18，docs/approve-once/）：checking＝正在跟打卡系統只檢查；ckKeys＝這次送去檢查的人；ckFail＝'fail' 讀不到、'slow' 等超過 CHECK_WAIT_MS 先照班表顯示
    checking: false, ckKeys: null, ckFail: '',
    // 一次只處理一筆（2026-11-23 #382 第三輪，見 holdOn）：holds＝正在處理的那一筆（卡片或核定後重讀的記號 → 次數）；navAfter＝處理中按的換日期，放開時才換
    holds: new Map(), navAfter: null, holdRendered: false };
  const U = (k) => st.ui[k] || (st.ui[k] = {});
  const empOf = (key) => st.emps.find((e) => Q.keyOf(e) === key);
  const emp0 = (p) => empOf(p.key) || {};
  const firstStart = (pay) => { const ps = pay && Array.isArray(pay.periods) ? pay.periods : []; let m = null; ps.forEach((x) => { const r = /^(\d{1,2}):(\d{2})/.exec(String(x && x.start || '')); if (r) { const v = Number(r[1]) * 60 + Number(r[2]); if (m == null || v < m) m = v; } }); return m; };

  // ---------- 資料 ----------
  function reqsFor(emp, date, approved) {
    const key = Q.keyOf(emp);
    const appr = ((approved && approved[key]) || []).map((r) => Object.assign({}, r, { pending: false, decidable: true }));
    const pend = st.pending.filter((it) => it.date === date && Q.keyOf(it) === key && !st.handled.has(hid(it)))
      .map((it) => Object.assign({}, it, { pending: true, decidable: Q.reqDecidable(it, canWriteRow) }));
    return appr.concat(pend);
  }
  function classifyAt(emp, date, approved, u) {
    const key = Q.keyOf(emp);
    u = u || {};
    const p = Q.classify({ emp, date, today: todayNow(), nowMin: taipeiMin(), brk: brkOf(emp), LO: leaveFor(emp.store), canHours: (canWriteRow('hours', emp.emp_id, emp.store) || Q.approveOnly(emp)) && !Q.leftView(emp),      // 離職隔天起的列（left_view）一律只能看（2026-11-22）
      reqs: reqsFor(emp, date, approved), skipped: !!skipGet()[skipKey(date, key)], mismatch: u.mismatch || '', person: !!(ctx.session && ctx.session.person), director: dirProxyHere(emp.store, emp.emp_id) });
    // 薪資鎖月（2026-11-15 鎖月後不可再動）：這個月薪資鎖了就列在「現在不能核定」、不給核定鈕，寫清楚要先到薪資頁解鎖（重新載入這天會再問一次）
    if (u.locked && (p.status === 'ok' || p.status === 'abnormal')) return Object.assign(p, { status: 'blocked', tag: '薪資已鎖定', note: u.locked, actions: [] });
    // 本來就「現在不能核定」的卡（沒打卡、疑似曠職…）鎖月了：代開鈕也要收掉（上面那行只管原本能核的）
    if ((u.locked || (emp.redo && emp.redo.locked)) && p.actions.some((a) => a.id === 'proxy')) Object.assign(p, { actions: p.actions.filter((a) => a.id !== 'proxy') }, u.locked ? { tag: '薪資已鎖定', note: u.locked } : {});
    if (p.status === 'ok' && u.failed) {                      // 一鍵核定沒成功的人、送出前檢查說會被擋的人（u.pre）：回到異常區
      const main = Object.assign({}, p.actions[0] || { id: 'plan', hours: p.hours, payload: p.payload });
      main.primary = true; main.askReason = !!u.failedDiff;
      main.label = (u.pre ? (u.failedDiff ? '核定 ' : '仍要核定 ') : '再核定一次 ') + C.round2(p.hours) + ' 小時' + (u.failedDiff ? '（選原因）' : '');
      Object.assign(p, { status: 'abnormal', tag: u.pre ? (u.failedDiff ? '要寫原因' : '還不能核定') : '沒核定成功', note: u.failed, actions: [main, { id: 'full', label: '手動修改', primary: false }] });
    }
    // 考勤第 1 批 A13／A14：送出前不再重讀 → 版本不符改在送出後被退（「你打開之後…」等）：主要按鈕換成「重新載入這天」（照舊資料再核一次只會再被退）
    if (u.failed && UX.isVerReject(u.failed) && p.status === 'abnormal') p.actions = [{ id: 'reload', label: UX.RELOAD_DAY, primary: true }, { id: 'full', label: '手動修改', primary: false }];
    // 打卡＋單＝核定時數（2026-11-14）：檢查會過＝照算好的時段核定；異常的人也移到「核定通過」；不會過＝寫出要補齊的單
    // 這家自己不滿 8、打卡系統說可以（2026-11-25 主管裁示 A，#409）：營運系統在副本也要看得到別家夠（C.ft8Seen）才升進核定通過／一鍵；
    //   看不到＝留在「未滿 8 小時（待確認）」（副本看得到別家有打卡還沒核定＝寫這個原因；其他＝只寫營運系統看不到，不猜原因），只有手動修改、先跳過
    //   這家的合計口徑同打卡端 reqFt8_：上班（這次送檢查的時段）＋出差（登記的出差）＋這家這天已核准的假單（不看登記，送檢查的內容可能沒帶假別）
    //   只在打卡系統這次會檢查滿 8 時（C.ft8Live：個人登入＋正職上班日，支援帳號看原單位；#409 審查第 2、3 項）
    const own8 = u.pass && !u.failed && !emp.approved ? C.ft8GuardOwn(emp, C.sumPeriods((u.pass.payload && u.pass.payload.periods) || []).total,
      ((u.pass.payload && u.pass.payload.leaves) || []).filter((x) => x && x.type === '出差')
        .concat(((approved && approved[key]) || []).filter((r) => r && r.kind === 'leave' && r.status !== 'pending' && Number(r.hours) > 0).map((r) => ({ type: String(r.leave_type || '假'), hours: Number(r.hours) }))), date) : null;      // date：投票日不檢查不滿 8（2026-11-29）
    const seen8 = own8 && own8.gap ? C.ft8Seen(emp, own8.sum) : null;
    if (seen8 && !seen8.ok && !p.noCheck && !p.pendReq && !p.hasPend && !e2eNoCore() && (p.status === 'ok' || p.status === 'abnormal')) {
      Object.assign(p, { status: 'abnormal', tag: C.FT8_WAIT_TAG, note: C.ft8GuardNote(own8.sum, seen8.why), ft8Wait: own8.sum, ft8Guard: seen8.why, hours: null, payload: null,
        ft8Base: p.ft8Base || { hours: C.round2(own8.work + own8.trip), payload: u.pass.payload },
        actions: [{ id: 'full', label: '手動修改', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
    } else if (p.holPunch && u.pass && !u.failed && !emp.approved) {
      // 國定假日出勤（2026-12-26）：檢查通過也不升進「核定通過」、不放一鍵（單人按鈕）；打卡系統要選原因＝那顆按鈕改成先選
      if (u.cards && u.cards.length && p.actions[0] && p.actions[0].id !== 'full') p.actions = [Object.assign({}, p.actions[0], { askReason: true, cards: u.cards, label: p.actions[0].label + '（選原因）' })].concat(p.actions.slice(1));
    } else if (u.pass && !u.failed && !emp.approved && !p.noCheck && !p.pendReq && !p.hasPend && !e2eNoCore() && (p.status === 'ok' || p.status === 'abnormal')) {      // noCheck＝不送檢查的卡（已核定但加班單比核定多等）：同一天重讀時舊的 u.pass 不能把他升進一鍵核定（2026-11-23）；已核定又有待審單：維持「有待審單」（2026-11-16）；還沒核定、有待審單（hasPend）也不升（2026-11-18 第 7 題，第二道）
      const cards = u.cards && u.cards.length ? u.cards : null;
      const act = { id: 'plan', label: '核定 ' + C.round2(u.pass.hours) + ' 小時' + (cards ? '（選原因）' : ''), primary: true, hours: u.pass.hours, payload: u.pass.payload, askReason: !!cards, cards };
      Object.assign(p, cards ? { status: 'abnormal', tag: '要選原因', note: '打卡跟核定差超過 30 分鐘：' + cards.map(cardLabel).join('、') }
        : { status: 'ok', tag: '核定通過', note: C.crossNotes(emp, u.pass.notes, u.pass.hours, firstStart(u.pass.payload)).join('；') },
        { hours: u.pass.hours, payload: u.pass.payload, actions: [act, { id: 'full', label: '手動修改', primary: false }] });
      // 這家自己不滿 8、打卡系統說可以、營運系統也看得到夠（2026-11-25 第 4 題＋裁示 A）：核定通過的卡多一行「連同同一天別家已滿 8 小時」（照這次送檢查的時段＋假別算這家；其他人沒有這一行）
      if (!cards && seen8 && seen8.ok) p.ft8Pass = C.ft8PassText();
      if (C.cap10On(emp)) Q.cap10Mark(emp, p);      // 單日滿 10 小時新定義（2026-11-23）：紅字改照打卡系統算的時數＋登記的請假重判；開關關著＝照舊（紅字留在換之前的判斷）
    } else if ((u.need || u.needMgr) && !emp.approved && !p.pendReq && !p.hasPend && !e2eNoCore() && p.status === 'abnormal') {      // 不會過：寫出要補齊的單，不再給「選原因」（2026-11-14 不再靠寫原因放行）
      // 核定登記假別（needMgr，2026-11-18）是主管在手動修改裡做的事，不寫成「請同仁補…」；同時缺同仁的單時兩句都寫
      const mgrOnly = !!u.needMgr && !u.need;
      // 打卡系統「正職上班日要滿 8 小時」「兩家上班合計…」的原句照原文顯示（2026-11-25），不接在「要補齊：」後面變成「請同仁補正職上班日…」；其餘要補的單照舊
      const ft8 = u.ft8 && u.ft8.length ? u.ft8.join('；') : '', needTxt = ft8 ? u.needRest : u.need;
      const note = [needTxt ? '要補齊：' + needTxt : '', ft8, u.needMgr].filter(Boolean).join('；') + (p.clashNote ? '；' + p.clashNote : '');      // 假單和上班時段重疊：提醒照留
      Object.assign(p, { tag: '還不能核定', note, mgrNote: !!u.needMgr, ft8Raw: !!ft8,
        actions: [{ id: 'full', label: mgrOnly || Q.approveOnly(emp) ? '手動修改' : '手動修改（幫同仁開單或改單）', primary: true }, { id: 'skip', label: '先跳過', primary: false }] });
    } else if (p.ft8Wait != null && p.tag === C.FT8_WAIT_TAG) {      // 打卡系統還沒給結論（2026-11-25 第 2 題）：照檢查狀態換句尾，仍不能一鍵核定
      const ck = st.ckKeys && st.ckKeys.has(key);
      p.note = C.ft8WaitNote(p.ft8Wait, ck && (st.checking || st.ckFail === 'slow') ? 'wait' : ck && st.ckFail === 'fail' ? 'fail' : '');
    }
    // 列進「核定通過」的人：打卡比班表晚到、早退達 15 分鐘，名單上標橘色「遲到 N 分／早退 N 分」（只提醒不擋，同完整頁的橘色標籤；2026-11-15 考勤驗收 B2-2b-4）
    if (p.status === 'ok') p.warn = Q.lateEarlyOf(emp, brkOf(emp), (approved && approved[key]) || []).tags;      // 帶已核准的單：有時段假單時遲到從假單結束算（2026-11-18，跟展開說明同一個數）
    // 請假卻有打卡（2026-11-15 開工確認第 5 題）：標紅提醒、不擋。維持請假要選理由；要算上班就到細調把假單作廢
    if ((p.status === 'ok' || p.status === 'abnormal') && !emp.approved && !p.hasPend) {      // 有待審單：先審單（不給「維持請假，核定」）
      const m = modelOf(emp, date, approved);
      if (m.leavePunch) {
        const base = mainAction(p);
        const acts = [];
        if (base && base.payload) acts.push(Object.assign({}, base, { primary: true, askReason: true, reasons: ['維持請假，打卡不算工時'], reasonTitle: '維持請假：選理由後核定（理由會留在核定紀錄）', label: '維持請假，核定 ' + C.round2(base.hours != null ? base.hours : p.hours) + ' 小時' }));
        acts.push({ id: 'full', label: '手動修改（要算上班：作廢假單）', primary: !acts.length });
        Object.assign(p, { status: 'abnormal', tag: '請假卻有打卡', note: '核准的假單時段裡有打卡。要算上班：按手動修改把假單作廢；維持請假：選理由後核定。', actions: acts });
      }
    }
    //   半天出差、別店也有打卡（2026-12-28）不接這句：別店時數照整天打卡估、含出差那段，會把出差算兩次、寫出多餘的「加班」
    // 跨店加班歸屬提醒（2026-11-18 Eason：總部不擋，但要寫出在金山上幾小時、其中幾小時是加班、單開在哪家）
    if ((p.status === 'ok' || p.status === 'abnormal') && !emp.approved && !p.halfTrip && !/今天也在/.test(p.note || '')) {
      if (p.ft8Wait != null && p.tag === C.FT8_WAIT_TAG) {
        // 待確認的卡（2026-11-25 #409 第 3 件）：確認前只寫別家看得到的時數，不寫「合計 N 小時…不用／要有加班單」這種像結論的話
        const ck = st.ckKeys && st.ckKeys.has(key);
        const fx = C.crossFact(emp, !p.ft8Guard && !!ck && (st.checking || st.ckFail === 'slow'));
        if (fx) p.note = (p.note ? p.note + '；' : '') + fx;
      } else {
        // 這家不滿 8 的卡（ft8Base，2026-11-25）被擋時沒有一鍵按鈕、hours 是空的：用這家要核定的上班＋出差算，不再把這家當 0 小時
        const base = p.ft8Base && p.hours == null ? p.ft8Base : (Array.isArray(p.actions) && p.actions.length ? mainAction(p) : null) || p;
        const x = C.crossOt(emp, base.hours != null ? base.hours : p.hours, firstStart(base.payload || p.payload));
        if (x && x.text) p.note = (p.note ? p.note + '；' : '') + x.text;
      }
    }
    if (p.leaveWarn && !String(p.note || '').includes(p.leaveWarn)) p.note = (p.note ? p.note + '；' : '') + p.leaveWarn;      // 假單沒填時段、上班＋假單比班表多（2026-11-18 第 5 題）：只提醒，前面換掉 note 的也補回來
    Q.keepHalfTripNote(p);      // 半天出差、別店也有打卡那句：上面換掉 note 的（請假卻有打卡…）補回來，接在最後（2026-12-28）
    // 在等同仁補單、還沒有新的單送來：不列在要處理的人裡（列在「等同仁補單」），不算「還剩幾人」；單送來了就回到原本的分類
    const w = waitOf(key, date);
    if (w && ['ok', 'abnormal', 'blocked'].includes(p.status) && !arrived(w)) p.status = 'waiting';
    return p;
  }
  // 那天這個人的時間軸資料（班表、打卡、已核准與待審的單）
  function modelOf(emp, date, approved) {
    const m = T.timelineModel({ segments: emp.segments, plan: emp.plan, reqs: reqsFor(emp, date, approved), brk: brkOf(emp), elsewhere: emp.elsewhere, xdocs: emp.xdocs });
    m.capSys = Array.isArray(emp.cap_sys) ? emp.cap_sys : [];      // 系統鎖卡的時間（只給 timelineEl 標字，不進任何計算）
    return m;
  }
  // 等同仁補單（伺服器記）：這個人這天有沒有在等；等的時候有沒有新的單送來（送來了＝回到正常流程讓主管核）
  const waitOf = (key, date) => (st.waits || []).find((w) => Q.keyOf(w) === key && w.date === date) || null;
  function arrived(w) {
    const had = new Set((w.req_ids || []).map(String));
    const emp = st.emps.find((e) => Q.keyOf(e) === Q.keyOf(w));
    const now = w.date === st.date && emp ? reqsFor(emp, w.date, st.appr) : st.pending.filter((it) => it.date === w.date && Q.keyOf(it) === Q.keyOf(w));
    return now.some((r) => r && r.id != null && !had.has(String(r.id)));
  }
  async function loadWaits() {
    try { const r = await rd('duty_wait_list'); st.waits = Array.isArray(r && r.items) ? r.items : []; }
    catch (e) { st.waits = null; }
  }
  function classifyOne(emp) { return classifyAt(emp, st.date, st.appr, U(Q.keyOf(emp))); }
  function peopleFor(date, day) { return day.emps.map((emp) => classifyAt(emp, date, day.appr, null)); }
  function recompute() { st.people = st.emps.map(classifyOne); }
  const secs = () => Q.sections(st.people);
  const storeOf = (p) => { const e = empOf(p.key); return (e && e.store) || ''; };

  function apprFrom(rq) {
    const appr = {};
    const put = (store, byEmp) => Object.keys(byEmp || {}).forEach((id) => { appr[Q.keyOf({ store, emp_id: id })] = byEmp[id]; });
    if (rq && rq.by_emp) put('', rq.by_emp);
    Object.keys((rq && rq.by_store) || {}).forEach((s) => put(s, rq.by_store[s] && rq.by_store[s].by_emp));
    return appr;
  }
  // 核准單回「已經處理過」（先前逾時其實成功了）：重讀這天的已核准與待審申請，卡片接到「核定 X 小時」
  async function readReqs(date, fresh) {                      // 確認用：有門市讀不到就丟錯，不拿殘缺的清單下結論；fresh＝直接問打卡（送出前重讀，2026-11-19）
    const f = fresh ? { fresh: true } : {};
    const [rq, pd] = await Promise.all([rd('mgr_req_day', Object.assign({ date }, f)), rd('mgr_req_pending', f)]);
    if (((rq && rq.failed) || []).length || ((pd && pd.failed) || []).length) throw new Error('部分門市讀不到');
    return { appr: apprFrom(rq), pending: Array.isArray(pd && pd.items) ? pd.items : [], stale: !!((rq && rq.mirror_stale) || (pd && pd.mirror_stale)) };
  }
  async function refreshReqs() { const r = await readReqs(st.date); st.appr = r.appr; st.pending = r.pending; if (r.stale && !S.all) st.reqStale = true; }      // 讀到副本舊值就記旗標（2026-11-23），送出前才會直接問打卡
  // 剛剛在這一頁核定成功的人（2026-11-23，交叉審查 #372 第二輪）：之後任何一次重讀（誰觸發、成功或失敗都一樣）回來的名單，
  // 如果顯示他「還沒核定」（已經顯示核定的不動）、而且那份資料是副本舊值（回應帶 mirror_stale），或打卡端版本（ver）跟核定當下送出時帶的一樣（＝不比核定當下新），
  // 就沿用剛才核定成功的內容，不改回未核定；回來的資料版本不一樣（確實較新，例如核定後又被別人作廢）、或超過 10 分鐘，就照回來的資料。
  // 版本是不透明字串，只能比「一不一樣」：核定會讓打卡端版本變，所以跟核定當下一樣＝還是核定之前的資料。
  const APPR_GUARD_MS = 10 * 60 * 1000;
  // 記錄以「登入身分＋店別＋日期」分開存（員工鍵 Q.keyOf：全部門市有 store、單店列沒有 store；不同日期、不同店、換身分都各是一份，互不影響）
  const apprReg = (date, create) => {
    const k = [S.key, S.asStore, S.all ? 'all' : '', date].join('|');
    if (!st.justAppr) st.justAppr = new Map();
    let m = st.justAppr.get(k);
    if (!m && create) st.justAppr.set(k, (m = new Map()));
    return m || null;
  };
  function noteApproved(date, emp, ap, ver0) {
    if (!date || !emp || !ap) return;
    const v = ver0 !== undefined ? ver0 : emp.ver;
    apprReg(date, true).set(Q.keyOf(emp), { ap, ver0: typeof v === 'string' ? v : '', at: Date.now() });
  }
  const dropApproved = (key) => { const m = apprReg(st.date, false); if (m) m.delete(key); };      // 背景送出被退回、薪資鎖月擋下：不是核定成功，不保護
  function guardApproved(date, emps, stale) {
    const m = apprReg(date, false);
    if (!m || !m.size || !Array.isArray(emps)) return emps;
    return emps.map((e) => {
      const key = Q.keyOf(e), j = m.get(key);
      if (!j) return e;
      if (e.approved) { j.ap = e.approved; return e; }      // 回來的資料已經是核定：照回來的（記著它，之後又來一份沒核定的舊資料才擋得住）
      if (Date.now() - j.at > APPR_GUARD_MS || !(stale || (j.ver0 && e.ver === j.ver0))) { m.delete(key); return e; }      // 確實較新（版本不一樣、沒標過期）或太久了：照回來的
      return Object.assign({}, e, { approved: j.ap });
    });
  }
  // 逾時後確認這張單現在的狀況：pending／approved／gone（不在待審也沒核准）
  async function reqFate(id, store, date) {
    const r = await readReqs(date);
    st.pending = r.pending; if (date === st.date) st.appr = r.appr;
    if (r.stale && date === st.date && !S.all) st.reqStale = true;
    if (r.pending.some((x) => String(x.id) === String(id) && (x.store || '') === (store || ''))) return 'pending';
    return Object.values(r.appr).some((list) => (list || []).some((x) => String(x.id) === String(id))) ? 'approved' : 'gone';
  }
  // 逾時或連線中斷：寫入可能其實成功了。先重讀當天的人與申請再判斷，已成功就當完成或接下一步，沒成功才讓主管重送
  const uncertain = (e) => !!e && (['TIMEOUT', 'UPSTREAM', 'NETWORK'].includes(e.code) || !e.code || /逾時|太久|沒有回應|連線|網路/.test(e.message || ''));
  async function reconcile(fresh, tk) {                       // 三份都讀到才一起換，中途失敗不留半套；fresh＝直接問打卡、不用副本；tk＝發起時的載入代次（之後重新載入過就不套，2026-11-23）
    const date = st.date;
    const [d, r] = await Promise.all([rd('mgr_day', Object.assign({ date }, fresh ? { fresh: true } : {})), readReqs(date, fresh)]);
    if (((d && d.failed) || []).length) throw new Error('部分門市讀不到');
    if (!Array.isArray(d && d.employees)) throw new Error('名單讀不到');      // 回了成功卻沒有名單：當作沒讀到最新資料（2026-11-24 獨立審查第 6 條），不拿舊名單當新的
    if (date !== st.date || (tk !== undefined && tk !== st.tok)) return;
    if (Array.isArray(d && d.employees)) st.emps = guardApproved(date, d.employees, !!(d && d.mirror_stale));
    st.appr = r.appr; st.pending = r.pending;
    if (!S.all) { st.mirrorStale = !!(d && d.mirror_stale) && !fresh; st.reqStale = r.stale && !fresh; }      // 全部門市：伺服器把各店的過期旗標併成整份一個，分不出是哪一家，記了會讓一家店讀不到時連別家店的一鍵核定也送不出；這條路徑沿用原本的做法（不更新旗標）。單店才記      // 這次讀到的是不是副本舊值（2026-11-23）：直接問打卡（fresh）一律不是；不然 freshEnough 會把剛重讀過的舊副本當最新放行
  }
  async function readDay(date) {
    if (st.dayPre && st.dayPre.has(date)) { const p = st.dayPre.get(date); st.dayPre.delete(date); return p; }      // 副本先算出要看哪一天，已經先向打卡讀了
    const [d, rq] = await Promise.all([rd('mgr_day', { date }), rd('mgr_req_day', { date })]);
    return { emps: guardApproved(date, Array.isArray(d.employees) ? d.employees : [], !!(d && d.mirror_stale)), appr: apprFrom(rq), failed: [].concat((d && d.failed) || [], (rq && rq.failed) || []), elsewhere: Array.isArray(d && d.elsewhere) ? d.elsewhere : [], mirrorAt: (d && d.mirror_at) || 0, mirrorStale: !!((d && d.mirror_stale) || (rq && rq.mirror_stale)), mf: mirrorFlags(d, rq) };
  }
  // Mac mini 記得的上次資料先顯示（2026-11-10 Eason）：灰色不能按，最新資料到了整份換掉。少任何一份就不顯示
  // 都核完時列出今天的出勤名單（2026-11-16 Eason「都核完時直接列出今天的出勤名單」）：只看、不能核定（今天的班還沒結束，隔天才列入待核定）。
  // 「都核完」的提示先畫出來，今天的名單背景再讀；讀不到只寫一行，不影響上面。
  async function loadTodayView(tok) {
    const date = todayNow();
    st.todayView = { date, loading: true }; render();
    try {
      const day = await readDay(date);
      if (tok !== st.tok || !live() || st.date || st.manual) return;
      st.todayView = { date, emps: day.emps, appr: day.appr, people: peopleFor(date, day), failed: day.failed.length > 0 };
    } catch (e) {
      if (tok !== st.tok || !live()) return;
      st.todayView = { date, error: true };
    }
    render();
  }
  function todaySection() {
    const tv = st.todayView, box = h('div', 'dq-today', null, { id: 'dqToday' });
    // 「核定今天」（2026-11-17 Eason）：都核完時上方日期欄本來就顯示今天，再選一次今天瀏覽器不會送出變更、「後一天」也是灰的＝進不了今天；那顆直接切到今天。
    // 2026-11-19 Eason：按鈕搬到最上面的日期列（navEl，「後一天 ›」右邊），這裡只留說明
    const head = h('div', 'dq-todayh');
    head.append(h('div', 'dq-sec', '今天 ' + C.shortDate(tv.date) + ' 的出勤（這裡只看；已下班的要先核定，請按最上面日期旁的「核定今天」）'));
    box.append(head);
    if (tv.loading) { box.append(h('div', 'dq-done', '讀取今天的出勤中…')); return box; }
    if (tv.error) { box.append(h('div', 'dq-done', '今天的出勤暫時讀不到，可以按「核定今天」再讀一次')); return box; }
    const byKey = new Map(tv.emps.map((e) => [Q.keyOf(e), e]));
    const seen = tv.people.filter((p) => { const e = byKey.get(p.key); return e && ((e.segments && e.segments.length) || p.status === 'done'); });
    const none = tv.people.filter((p) => !seen.includes(p));
    if (!seen.length) box.append(h('div', 'dq-done', '今天還沒有人打卡'));
    const tmods = seen.map((p) => modelOf(byKey.get(p.key), tv.date, tv.appr)), trng = tmods.length ? sharedRange(tmods) : null;      // 今天的出勤也一樣：共用一條時間軸、刻度在表頭畫一次（2026-12-15）
    if (trng) box.append(axisEl(trng));
    seen.forEach((p) => {
      const e = byKey.get(p.key), c = h('div', 'dq-card dq-mini dq-todayc', null, { 'data-key': p.key });
      const top = h('div', 'dq-ctop'), who = h('div', 'dq-who');
      who.append(h('div', 'dq-name', p.name));
      const sup = supportTag(e); if (sup) who.append(sup);
      who.append(h('span', 'dq-plantxt', p.planText ? '班表 ' + p.planText.replace(/^班表\s*/, '') : (e.plan && e.plan.work === false ? '班表 排休' : '沒有班表')));
      const open = (e.segments || []).some((x) => x.in && !x.out);
      top.append(who, h('div', 'dq-mright', p.status === 'done' ? '已核定 ' + C.round2(p.hours) + ' 小時' : open ? '上班中' : '已下班'));
      c.append(top);
      const w = h('div', 'dq-tlw');
      w.append(timelineEl(modelOf(e, tv.date, tv.appr), p.name + ' ' + (p.planText || '') + ' ' + (p.punchText || ''), !!trng, trng));
      c.append(w);
      box.append(c);
    });
    if (none.length) box.append(h('div', 'dq-done', '今天還沒打卡 ' + none.length + ' 人：' + none.map((p) => p.name).join('、')));
    if (tv.failed) box.append(h('div', 'dq-done', '有門市讀不到，名單可能不完整'));
    return box;
  }
  async function peekFirst(tok, isFresh, round1) {
    const stop = () => isFresh() || tok !== st.tok || !live();
    const [pend, rq] = await round1;
    if (stop() || (!st.manual && !(pend && pend.snapshot_at)) || !(rq && rq.snapshot_at)) return;
    const pending = Array.isArray(rq.items) ? rq.items : [];
    const wr = (it) => canWriteRow('hours', it.emp_id, it.store);
    const dates = st.manual ? [st.manual] : Q.candidateDates(((pend && pend.items) || []).filter(wr), todayNow(), pending.filter((it) => it.self !== true && wr(it)));
    for (const date of dates.slice(0, Q.MAX_DATES)) {
      const [d, r] = await Promise.all([rd('mgr_day', { date, peek: true }), rd('mgr_req_day', { date, peek: true })]);
      if (stop() || !(d && d.snapshot_at) || !(r && r.snapshot_at) || !Array.isArray(d.employees)) return;
      st.pending = pending; st.date = date; st.emps = d.employees; st.appr = apprFrom(r); recompute();
      if (st.manual || secs().left > 0) {
        st.peekAt = Math.min(d.snapshot_at, r.snapshot_at, rq.snapshot_at, pend ? pend.snapshot_at : Infinity);
        st.peekSaved = { pending, date, emps: st.emps, appr: st.appr, people: st.people };
        render();
        return;
      }
    }
    st.date = null; st.emps = []; st.people = [];
  }
  // 背景再問（2026-11-18 Eason「核定工時分頁 3 秒內」）：伺服器在打卡那邊還在更新時先給 Mac mini 副本（mirror_stale）；
  // 這裡隔幾秒再讀同一天，跟畫面上的不一樣才換（不顯示「載入中」、不清掉展開的卡片）。正在操作（細調開著、送出中、檢查中）不換，改顯示「有新的資料」讓主管自己按。
  // 送出核定仍由打卡端照最新資料判（核定帶 base_ver；核定前檢查一律問打卡），這裡只是讓畫面跟上。
  const REVAL_MS = [3000, 6000, 12000, 20000];
  const LEAVE_GATE_MS = 1500;
  // 有請假（核定登記了假別、或那天有已核准／待審的假單、出差單）的人：額度還沒到（或伺服器先給的是舊額度）時不能拿來判斷，放灰組等
  function leaveWaitKeys() {
    // 考勤第 1 批 A24：伺服器先給的副本額度（mirror_stale）也拿來分類，不再放灰組等；送出含請假時照 A09 判要不要即時重讀（背景再問照舊）
    if (!st.leaveLate && !S.leaveErr) return new Set();      // leaveErr：額度讀不到（2026-11-19）：有請假的人也先等，可以按「重試」
    const out = new Set();
    st.people.forEach((p) => {
      const e = empOf(p.key); if (!e) return;
      const rs = (st.appr[p.key] || []).concat((st.pending || []).filter((x) => x && x.date === st.date && Q.keyOf(x) === p.key));      // 待審單只看這一天的
      if (C.leavesOf(e).length || rs.some((r) => r && (r.kind === 'leave' || r.kind === 'trip'))) out.add(p.key);
    });
    return out;
  }
  // 只讀 mini（第 1 階段）：回應帶 mirror_ro 才換字樣；mirror_state:'stale'＝過期黃條（mirror-line.js）
  function setRo(f) { if (!f) return; st.mirrorRo = !!f.ro; st.mirrorFeed = !!(f.ro && f.feed); if (f.ro) st.roSeen = true; }
  // 黃條上的「直接向打卡系統讀取」：這一頁這一次直接問打卡（fresh，最多約 15 秒），成功後灰色一行 3 秒再收回
  async function freshNow() {
    if (st.freshBusy || st.busy || !st.date) return;
    const tok = st.tok;
    st.freshBusy = true; st.freshErr = false; render();
    let ok = false;
    try { await reconcile(true); ok = true; } catch (e) { ok = false; }
    if (tok !== st.tok || !live()) return;
    st.freshBusy = false;
    if (!ok) { st.freshErr = true; render(); return; }
    const at = Date.now();
    st.freshAt = at; st.freshDone = true; st.mirrorFeed = false; st.mirrorStale = false; st.reqStale = false; st.loadedAt = at; st.fineEls = new Map(); dropLocks(); recompute(); startCheck(tok); render();
    setTimeout(() => { if (tok !== st.tok || !live() || st.freshAt !== at) return; st.mirrorAt = at; st.freshAt = 0; if (!busyHere()) render(); }, 3000);
  }
  function revalidateSoon(tok, n) {
    if (n >= REVAL_MS.length) return;
    setTimeout(() => { revalidate(tok, n).catch(() => {}); }, REVAL_MS[n]);
  }
  // 主管正在操作嗎：送出中、檢查中、手動修改開著、退回理由／選原因／幫同仁開單開著、對話框開著、輸入框或下拉有焦點（2026-11-19 驗收第 2 點）
  function busyHere() {
    if (st.busy || st.checking || st.fine.size || document.querySelector('.modal')) return true;
    if (Object.values(st.ui || {}).some((u) => u && (u.rejecting || u.ask || u.proxyOpen))) return true;
    const a = document.activeElement;
    return !!(a && root.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName));
  }
  function showNewer() {      // 固定在畫面下方的一條（不佔版面、捲到哪都看得到），不呼叫 render()
    if (root.querySelector('#dqNewer')) return;
    const nb = h('div', 'dq-newer', '打卡系統有更新的資料 ', { id: 'dqNewer', role: 'status' });
    const go = btn('btn ghost sm', '更新', () => {
      if (st.busy) return;      // 送出中、處理中不換資料（處理中這條是 inert，按不到）
      const c = [...root.querySelectorAll('.dq-card[data-key]')].find((x) => x.getBoundingClientRect().bottom > 60);      // 記住正在看的那張卡，更新後讓它留在畫面同一個位置
      st.anchor = c ? { key: c.dataset.key, top: c.getBoundingClientRect().top, until: Date.now() + 10000 } : null;
      const f = st.newerData; st.newer = false; st.newerData = null; if (f) { f(); render(); } else load();
    }, { id: 'dqNewerGo' });
    if (st.holds.size) go.disabled = false;      // 處理中：整條 inert（holdMark），放開後就能按，不靠 disabled（放開時不一定重畫）
    nb.append(go);
    root.append(nb);
    if (st.holds.size) holdMark();
  }
  async function revalidate(tok, n) {
    if (tok !== st.tok || !live() || !st.date || st.freshDone) return;      // 剛按「直接向打卡系統讀取」拿到最新的：不再拿副本來比（副本可能還是舊的）
    if ((st.busy && !st.holds.size) || st.loading) return revalidateSoon(tok, n + 1);      // 一鍵核定寫入中：等。處理中（手動修改送出、確認框開著、核定後重讀）照舊讀來比，有變只插「有更新的資料」那條（busyHere），不換資料
    const date = st.date, wantLeave = !!S.leaveMirrorStale;
    let lp = null;
    if (wantLeave) { const old = S.leave; S.leave = null; S.leaveP = null; lp = loadLeave().catch(() => null); S.leave = old; }      // 舊額度留著用到新的回來（中途重畫不會變成沒有額度）
    const [d, rq, r] = await Promise.all([rd('mgr_day', { date }), rd('mgr_req_pending'), rd('mgr_req_day', { date }), lp]);
    if (tok !== st.tok || !live() || st.date !== date) return;
    const emps = Array.isArray(d && d.employees) ? guardApproved(date, d.employees, !!(d && d.mirror_stale)) : null, pending = Array.isArray(rq && rq.items) ? rq.items : null, appr = apprFrom(r);
    if (!emps || !pending) return revalidateSoon(tok, n + 1);
    const changed = JSON.stringify(emps) !== JSON.stringify(st.emps) || JSON.stringify(pending) !== JSON.stringify(st.pending) || JSON.stringify(appr) !== JSON.stringify(st.appr);
    const stillStale = !!(d.mirror_stale || rq.mirror_stale || r.mirror_stale || S.leaveMirrorStale);
    const roNow = mirrorFlags(d, rq, r);
    const apply = () => { st.emps = emps; st.pending = pending; st.appr = appr; st.mirrorAt = d.mirror_at || 0; st.mirrorStale = stillStale; setRo(roNow); st.fineEls = new Map(); st.newerData = null; dropLocks(); recompute(); startCheck(tok); };
    if ((changed || wantLeave) && busyHere()) { st.newerData = apply; showNewer(); }      // 主管正在操作：不重畫（輸入、對話框、捲動都不動），只插一行「有更新的資料［更新］」
    else if (changed || wantLeave) apply();
    else { st.mirrorAt = d.mirror_at || st.mirrorAt; const fd = st.mirrorFeed; setRo(roNow); if (st.mirrorStale !== stillStale || fd !== st.mirrorFeed) { st.mirrorStale = stillStale; if (!busyHere()) render(); } }      // 操作中只改狀態、不重畫
    if (stillStale) revalidateSoon(tok, n + 1);
  }
  async function load() {
    if (st.holds.size) { st.navAfter = 'reload'; holdMark(); return; }      // 處理中：排到放開那一刻再載入；以最後一次按的為準（蓋掉先前排的換日期，2026-11-24 獨立審查第 8 條）
    if (st.busy) return;                                      // 一鍵核定寫入途中不換資料（含「重新載入」鈕）
    st.advAfter = false;
    const tok = ++st.tok;
    st.loading = true; st.error = null; st.ui = {}; st.peekAt = 0; st.peekSaved = null; st.checking = false; st.ckKeys = null; st.ckFail = '';
    // 已核定：電腦版與手機都預設收起（同改版前；原型電腦版是攤開，但改版前的行為與 e2e 期望是收起，不在「只改外觀」範圍內改動）；主管點開後記在這台裝置
    st.fine = new Set(); st.fineEls = new Map(); st.okOpen = false; st.doneOpen = !!foldGet().done; st.todayView = null; st.slowLoad = false; st.newer = false; st.newerData = null; st.leaveLate = false; st.freshAt = 0; st.freshErr = false; st.freshBusy = false; st.freshDone = false; render();
    setTimeout(() => { if (tok === st.tok && st.loading && live()) { st.slowLoad = true; render(); } }, 2500);      // 2.5 秒還沒好＝副本沒有、直接問打卡（冷資料）：說清楚在等什麼
    dropChecks();
    const waitsP = loadWaits();
    retPanel.load();      // 重新載入這天時，人資退回一起重讀；本月待核定提醒沿用下面讀到的那份（不多問一次打卡系統）
    reoPanel.load();      // 補單後打回（2026-11-26）：上方那一框一起重讀
    refreshJobs();
    let fresh = false;
    st.dayPre = new Map();
    const opt = { peek: true };
    const round1 = Promise.all([st.manual ? null : readPend(opt), rd('mgr_req_pending', opt)]).catch(() => [null, null]);
    peekFirst(tok, () => fresh, round1).catch(() => {});
    // 副本已經知道要看哪一天：同時向打卡確認那天的名單，不等申請清單回來才開始（2026-11-10）
    const preRead = (date) => { if (!date || st.dayPre.has(date)) return; const p = (async () => { const [d, rq2] = await Promise.all([rd('mgr_day', { date }), rd('mgr_req_day', { date })]); return { emps: guardApproved(date, Array.isArray(d.employees) ? d.employees : [], !!(d && d.mirror_stale)), appr: apprFrom(rq2), failed: [].concat((d && d.failed) || [], (rq2 && rq2.failed) || []), elsewhere: Array.isArray(d && d.elsewhere) ? d.elsewhere : [], mirrorAt: (d && d.mirror_at) || 0, mirrorStale: !!((d && d.mirror_stale) || (rq2 && rq2.mirror_stale)), mf: mirrorFlags(d, rq2) }; })(); p.catch(() => {}); st.dayPre.set(date, p); };
    if (st.manual) preRead(st.manual);
    else round1.then(([p, r]) => {
      if (tok !== st.tok || !live() || !p || p.snapshot_kind !== 'replica' || !r || !r.snapshot_at) return;
      const wr = (it) => canWriteRow('hours', it.emp_id, it.store), items = Array.isArray(r.items) ? r.items : [];
      Q.candidateDates((p.items || []).filter(wr), todayNow(), items.filter((it) => it.self !== true && wr(it))).slice(0, Q.READ_BATCH_DAYS).forEach(preRead);      // 跟正式讀取同一批，整批一起等
    });
    try {
      const leaveReady = loadLeave({ now: true }).catch(() => null);          // 不等額度才去抓名單；分類前（下面 readDay 那裡）才要到齊；now：副本收到假別變動也先給（A24）
      let leaveDone = false; leaveReady.then(() => { leaveDone = true; });
      // 待核定的日子只用來決定先看哪一天：有副本就用副本；申請清單要最新，不用副本
      const pendP = st.manual ? Promise.resolve(null) : round1.then(([p]) => (p && p.snapshot_kind === 'replica' ? p : readPend()));      // 副本有就用副本；月初上個月不在這裡等：本月先畫，prev_due 由 pendTake 另外問、晚到補進清單（2026-11-20）
      const [pend, rq] = await Promise.all([pendP, rd('mgr_req_pending')]);
      fresh = true;
      st.reqStale = !!(rq && rq.mirror_stale);
      if (pend && Array.isArray(pend.items) && tok === st.tok) { pendTake(pend, () => { if (live()) { pendPanel.draw(); render(); } }); pendPanel.draw(); }      // 本月待核定提醒：用同一份（月初上個月另外讀、晚到補進來）
      else if (tok === st.tok) pendPanel.load();
      if (tok !== st.tok || !live()) return;
      st.pending = Array.isArray(rq && rq.items) ? rq.items : [];
      st.handled = new Set(); st.date = null; st.emps = []; st.people = []; st.appr = {}; st.extra = []; st.reopenNote = null; st.capped = false; st.skipN = 0;
      st.loadedAt = Date.now(); st.loadedToday = todayNow();
      const failedAll = [].concat((pend && pend.failed) || [], (rq && rq.failed) || []);
      const wr = (it) => canWriteRow('hours', it.emp_id, it.store);      // 先依可核工時權限過濾再找日期（唯讀的人不佔名額）
      const dates = Q.candidateDates(((pend && pend.items) || []).filter(wr), todayNow(), st.pending.filter((it) => it.self !== true && wr(it)));
      const scanDates = st.manual ? [st.manual] : dates.slice(0, Q.MAX_DATES);
      let selected = null;
      for (let from = 0; from < scanDates.length; from += Q.READ_BATCH_DAYS) {
        const batchDates = scanDates.slice(from, from + Q.READ_BATCH_DAYS);
        const batch = await Promise.all(batchDates.map((date) => readDay(date).then((day) => ({ date, day }), (error) => ({ date, error }))));
        if (tok !== st.tok || !live()) return;
        // 假別額度比名單晚到（2026-11-09 規則，舊畫面搬來）：名單先畫出來看、整塊不能按，額度到了才分類成可操作的卡片
        if (!leaveDone) {
          const first = batch.find((x) => !x.error);
          if (first && from === 0 && !st.peekAt) { st.date = first.date; st.emps = first.day.emps; st.appr = first.day.appr; st.people = peopleFor(first.date, first.day); st.leaveWait = true; render(); }
          // 額度最多等 LEAVE_GATE_MS（2026-11-18 Eason「額度不該擋住主畫面」）：之後先分類，有請假的人放灰組「等假別額度」，額度到了再重新分類
          await Promise.race([leaveReady, new Promise((r) => setTimeout(r, LEAVE_GATE_MS))]);
          if (tok !== st.tok || !live()) return;
          if (!leaveDone) { st.leaveLate = true; leaveReady.then(() => { if (tok !== st.tok || !live()) return; st.leaveLate = false; st.fineEls = new Map(); recompute(); render(); if (S.leaveMirrorStale) revalidateSoon(tok, 0); }); }      // 晚到的額度是副本舊值：背景再問      // 額度到了：手動修改的卡片重建（才有額度標示與硬擋）
        }
        st.leaveWait = false;
        const ready = batch.map((x) => (x.error ? x : Object.assign(x, { people: peopleFor(x.date, x.day) })));
        const choice = Q.selectDateResult(ready.map((x) => (x.error ? { error: x.error } : Q.sections(x.people))), !!st.manual);
        if (choice.error) throw choice.error;
        ready.slice(0, choice.consumed).forEach((x) => failedAll.push(...x.day.failed));
        st.skipN += choice.skipN;
        if (choice.index >= 0) { selected = ready[choice.index]; break; }
      }
      await waitsP;
      if (tok !== st.tok || !live()) return;
      st.fineEls = new Map(); st.fineNew = [];      // 先顯示（上次資料、額度還沒到）時建的細調卡不能沿用：最新資料、額度到了重建
      if (selected) {
        st.date = selected.date; st.emps = selected.day.emps; st.appr = selected.day.appr; st.people = selected.people;
        st.elsewhere = S.all ? [] : (selected.day.elsewhere || []); st.mirrorAt = selected.day.mirrorAt || 0; st.mirrorStale = !!selected.day.mirrorStale; setRo(selected.day.mf);
      } else if (!st.manual && dates.length > scanDates.length) st.capped = true;
      const ok0 = st.openKey && st.people.find((p) => p.key === st.openKey);
      if (ok0) { st.fine.add(st.openKey); U(st.openKey).fold = false; st.scrollTo = st.openKey; if (ok0.status === 'ok') st.okOpen = true; if (ok0.status === 'done') st.doneOpen = true; if (ok0.status === 'blocked') st.blockOpen = true; }      // 點提醒名字跳來：核定通過、已核定的人也要看得到他的卡
      st.openKey = null;
      st.failed = failedAll.filter((f, i, a) => a.findIndex((x) => x.store === f.store) === i);      // 任一讀取有門市讀不到：不可一鍵、不可顯示完成
      st.peekAt = 0; st.peekSaved = null;
      st.loading = false;
      startCheck(tok);      // 會被檢查影響的人先放灰色「檢查中」，第一次畫面就不顯示班表時數（2026-11-18）
      if (selected && (st.mirrorStale || st.reqStale || S.leaveMirrorStale)) revalidateSoon(tok, 0);      // 伺服器先給的副本（打卡那邊還在更新）：背景再問、有差才換（2026-11-18 Eason：核定工時 3 秒內）
      if (!selected && !st.manual && !st.capped && !st.failed.length) loadTodayView(tok);      // 都核完了：下面列出今天的出勤（只看）（2026-11-16 Eason）
    } catch (e) {
      fresh = true;
      if (tok !== st.tok || !live()) return;
      if (st.peekSaved) Object.assign(st, st.peekSaved);      // 讀不到最新的：舊資料留著看，仍然不能按
      st.loading = false; st.error = e; render();
    }
  }
  // 送出前先檢查（2026-11-14 考勤管理好上手第 1 項）：「沒問題」那群先用打卡系統的只檢查跑一次，會被擋的移到異常區、寫出原因；
  // 檢查中一鍵核定先停用（最多幾秒）；讀不到就照舊（按了才知道）
  // 只檢查回的錯誤代碼 → 白話；null＝格式類錯誤，不當成「要補齊」（照原本分類）
  const CHECK_WAIT_MS = (MOCK && Number(window.__dqCheckWaitMs)) || 30000;      // 灰組最多等多久（2026-11-18：正式機 11/10–11/18 只檢查 p95 23.9 秒、p99 46.6 秒）；示範模式 e2e 可縮短
  const CHECK_CODE = { bad_periods: null, bad_items: null, bad_item: null, invalid_emp_id: '名冊找不到這位同仁', future_date: '還沒到的日子不能核定', home_review: '這位同仁由所屬部門核定', unauthorized: '沒有權限核定這位同仁' };
  // 誰會被檢查（2026-11-18 抽出來，checkOk 與灰色「檢查中」群組共用）：店 → [[p, 要送的內容, corePeriods 結果]]
  function checkPlan() {
    const by = new Map();
    if (!st.date) return by;
    // 挑人與組內容在 quick-calc.js checkPlanItems（班表休假沒有出勤證明：跟核定卡片送出時同一個判斷，2026-12-18，不送檢查、不會被升成核定通過，只剩手動修改）
    Q.checkPlanItems(st.people, st.date, { empOf, reqsOf: (key) => st.appr[key] || [], brkOf }).forEach(({ p, emp, it, core }) => {
      const k = emp.store || ''; if (!by.has(k)) by.set(k, []); by.get(k).push([p, it, core]);
    });
    return by;
  }
  // 灰色群組的人：phase＝'run' 檢查中（這次送出的人）、'pre' 還沒開始（上次資料、等假別額度）、'err' 上次資料而且最新的讀不到。
  // 示範模式舊測試（dzystore_core＝0）檢查只會影響核定通過的人（有異常的人照原本分類），灰組只放核定通過的人
  function grayKeys(phase) {
    if (!phase || !st.date) return new Set();
    const keys = phase === 'run' && st.ckKeys ? st.ckKeys : new Set([].concat(...[...checkPlan().values()]).map((x) => x[0].key));
    const now = new Set(Q.checkTargets(st.people).filter((p) => p.status === 'ok' || !e2eNoCore()).map((p) => p.key));
    return new Set([...keys].filter((k) => now.has(k)));
  }
  function startCheck(tok, only) {
    const plan = checkPlan();
    if (only) for (const [k, pairs] of [...plan]) { const keep = pairs.filter((x) => only.has(x[0].key)); if (keep.length) plan.set(k, keep); else plan.delete(k); }      // 卡片上審完單：只重新檢查那個人（2026-11-18 第 8 題）
    st.checking = plan.size > 0; st.ckFail = '';
    st.ckKeys = new Set([].concat(...[...plan.values()]).map((x) => x[0].key));
    render();
    checkOk(tok, plan);
  }
  async function checkOk(tok, plan) {
    // 打卡＋單＝核定時數（2026-11-14 Eason 定案，docs/punch-plus-req/）：「沒問題」與「有異常」的人都先照原則算好時段（core-calc.js）再只檢查——
    //   會過：異常的人移到「核定通過」一起一鍵核定；沒問題的人照算好的時段送。不會過：寫出要補齊的單（會被擋的人移到異常區）。
    //   有待審申請要先核准的人不動（照原本「核准單，核定 X 小時」）。已核准、有填時段的假單（Q2，2026-11-18）帶假別一起檢查。
    const date = st.date;
    if (!date || !plan || !plan.size) { st.checking = false; return; }
    let miss = false;
    // 等太久（2026-11-18）：超過 CHECK_WAIT_MS 先解散灰組、照班表分類（同改之前：照班表先顯示可以按）；之後才回來的結果照樣套上
    const timer = setTimeout(() => { if (tok !== st.tok || !live() || !st.checking) return; st.checking = false; st.ckFail = 'slow'; recompute(); render(); }, CHECK_WAIT_MS);
    try {
      await Promise.all([...plan].map(async ([store, pairs]) => {
        const rs = await checkOnce(date, store, pairs.map((x) => x[1]));
        if (tok !== st.tok || st.date !== date) return;
        if (!rs) { miss = true; return; }
        pairs.forEach(([p, it, core]) => {
          const r = rs.find((x) => x.emp_id === String(it.emp_id));
          if (!r) return;
          const pe = empOf(p.key); if (pe && pe.approved) return;      // 檢查送出後、結果回來前這個人已經核定了：結果不套（2026-11-23；晚到的薪資鎖月結果不然會把已核定的卡片改成「薪資已鎖定」、清空按鈕）
          if (isRecent(r)) U(p.key).recent = true; else if (U(p.key).recent) U(p.key).recent = false;      // 剛有異動（伺服器沒等資料更新就先判）：卡片標一行；伺服器開關關著＝永遠不會設
          if (r.error === 'pay_locked') { U(p.key).locked = String(r.message || '這個月薪資已鎖定，請先到薪資頁解鎖這個月'); return; }      // 薪資鎖月：不是缺單，不列「要補齊」
          const pay = Object.assign({}, it); delete pay.emp_id;
          // 打卡超出班表＋加班單合計達 30 分鐘（2026-11-14 Eason 選 B）：不放進核定通過，到完整頁補加班單或主管自己調確認
          if (r.ok && core && core.overMin >= OVER_BLOCK_MIN) {
            const t = '要補加班單 ' + otSuggestText(core.over, core.overMin);      // 15 分鐘內不列、以 15 分為單位建議（2026-11-16 Eason）
            if (p.status === 'ok') Object.assign(U(p.key), { failed: '還不能核定：' + t, failedDiff: false, pre: true }); else Object.assign(U(p.key), { need: t });
            return;
          }
          const rn = relaxNote(r);      // 考勤第 4 批 A01：打卡系統說單據不符先放行的，卡片寫一句（沒有＝空字串、不加）
          if (r.ok) { Object.assign(U(p.key), { pass: { payload: pay, hours: r.approved_hours, notes: (core ? core.notes : []).concat(rn ? [rn] : []) }, cards: null }); return; }
          // 每張卡跟核定差超過 30 分（2026-11-16 Eason）：單都齊了，只差每張卡選原因 → 列「要選原因」，選完就核定
          if (r.error === 'need_diff_reason') {
            const cards = Array.isArray(r.cards) && r.cards.length ? r.cards : cardDiffs(emp0(p).segments, it.periods);
            Object.assign(U(p.key), { pass: { payload: pay, hours: core ? core.hours : p.hours, notes: (core ? core.notes : []).concat(rn ? [rn] : []) }, cards });
            return;
          }
          const probs = Array.isArray(r.probs) ? r.probs : [];
          if (!probs.length && !r.message && CHECK_CODE[r.error] === null) return;      // 格式類錯誤（不是缺單）：不標，照原本分類
          const ps = (Array.isArray(it.periods) ? it.periods : []).filter((x) => x && x.start && x.end).map((x) => x.start + '–' + x.end).join('、');
          // 核定登記假別（打卡端 rule＝leave）是主管在手動修改裡做的事：另外寫，不混進「請同仁補…」（2026-11-18）
          const mgr = Q.mgrNeedText(probs), rest = probs.filter((x) => !x || (x.rule !== 'leave' && x.rule !== 'ot_gap'));      // ot_gap（加班單沒接上，2026-11-18）也是主管改時段或請同仁改單，不寫「請同仁補」
          const text = rest.length ? rest.map((x) => C.fixText(x, ps)).join('；') : probs.length ? '' : String(r.message || CHECK_CODE[r.error] || '打卡系統不接受，請按「手動修改」核對').replace(/^這天還不能核定：/, '');
          // 打卡系統「正職上班日要滿 8 小時」「兩家上班合計…要開加班單」原句另外記（2026-11-25）：卡片照原文顯示，不接在「要補齊：」後面變成「請同仁補…」；
          //   need 照舊（判斷要不要給「請同仁補單」等按鈕不變）
          //   打卡系統這次不檢查滿 8（門市共用登入、舊伺服器；C.ft8Live）：照主線，不另記原句（#409 審查第 3 項）
          const raw8 = C.ft8Live(emp0(p)) ? C.isFt8Raw : () => false;
          const ft8 = rest.filter(raw8).map((x) => String(x.text)), needRest = rest.filter((x) => !raw8(x)).map((x) => C.fixText(x, ps)).join('；');
          if (p.status === 'ok') Object.assign(U(p.key), { failed: '還不能核定：' + [text, mgr].filter(Boolean).join('；'), failedDiff: false, pre: true });
          else Object.assign(U(p.key), { need: text, needMgr: mgr, ft8, needRest });
        });
      }));
    } catch (e) { miss = true; }      // 不讓一個意外卡住灰組：當成這次沒檢查到
    clearTimeout(timer);
    if (tok !== st.tok || !live()) return;
    st.checking = false; st.ckFail = miss ? 'fail' : ''; recompute(); render();
    if (st.ckAgain && st.ckAgain.size) { const again = st.ckAgain; st.ckAgain = null; startCheck(tok, again); }      // 檢查中在卡片上審了單：這次跑完再檢查那些人
  }
  // 卡片上審完待審單（2026-11-18 第 8 題）：核准的單算進已核准，重新分類，那個人自己再跟打卡系統檢查一次
  function afterDecide(it, decision) {
    const key = Q.keyOf(it);
    if (decision === 'approve' && it.date === st.date) { const list = st.appr[key] || (st.appr[key] = []); if (!list.some((x) => String(x.id) === String(it.id))) list.push(Object.assign({}, it, { status: 'approved' })); }
    if (it.date !== st.date) return;
    st.fineEls.delete(key);      // 細調卡片照新的單重建
    const u = U(key); u.pass = null; u.cards = null; u.need = ''; u.needMgr = ''; u.ft8 = null; u.needRest = ''; u.mismatch = '';
    if (u.recent) u.recent = false;      // 剛有異動的提示跟著這次重新檢查的結果
    recompute();
    if (st.checking) { (st.ckAgain || (st.ckAgain = new Set())).add(key); return; }
    if (Q.checkTargets(st.people).some((p) => p.key === key)) startCheck(st.tok, new Set([key]));
  }
  // 這天都處理完了 → 自動換下一天（一次只處理一筆之後，這裡被叫到時不會有送出或重讀在途：核定成功的重讀放開「處理中」之後才叫）
  async function afterChange() {
    if (reoPanel.has()) reoPanel.load();      // 補單後打回那一框正畫著：這一輪核定可能已結案（一鍵核定、卡片核定走這裡）→ 重讀；沒畫著（含開關沒開）不多發請求
    recompute();
    if (st.date && secs().left === 0) { st.manual = null; await load(); } else render();
  }

  // 資料放超過 2 分鐘才在送出前重讀；重讀後要核定的內容變了就停下來請主管再看一次（回傳 true＝可以送）
  const FRESH_MS = 2 * 60 * 1000;
  const snap = (p) => [p.key, p.status, p.hours, JSON.stringify(p.payload)].join('|');
  // 畫面資料是伺服器先給的副本舊值（2026-11-19 驗收）：2 分鐘內也不放行，一律先直接向打卡重讀（不用副本）；讀不到就不送，不拿舊值硬送
  const fromStale = () => !!(st.mirrorStale || st.reqStale || S.leaveMirrorStale);
  const verOfKey = (k) => { const e = empOf(k); return e ? String(e.ver || '') + '|' + String(e.calc_ver || '') : 'gone'; };
  async function freshEnough(list0) {
    // 考勤第 1 批 A14：新流程店（auth_mini）的人不整批重讀——每人都帶版本，mini 引擎逐人比（資料變了照樣被退「你打開之後…」）；瑞光等 google 店的人照舊
    const list = list0.filter((p) => !UX.miniRow(empOf(p.key)));
    if (!list.length) return true;
    const stale = fromStale();
    if (!stale && Date.now() - st.loadedAt <= FRESH_MS) return true;
    const before = list.map(snap).join(','), vBefore = list.map((p) => verOfKey(p.key)).join(',');
    try { await reconcile(stale); }
    catch (e) { st.failLine = stale ? '讀不到打卡系統的最新資料，這次沒有送出，請稍後再試' : '讀不到最新資料，這次沒有送出，請再按一次'; return false; }
    st.loadedAt = Date.now(); if (stale) { st.mirrorStale = false; st.reqStale = false; st.fineEls = new Map(); } recompute();
    const after = list.map((p) => { const q = st.people.find((x) => x.key === p.key); return q ? snap(q) : p.key + '|gone'; }).join(',');
    // 第二輪審查：只要這幾位的打卡端版本或營運系統班表版本變了，一律不送（不只看預設那個核定方式），換成最新卡片讓主管再看一次
    if (before === after && vBefore === list.map((p) => verOfKey(p.key)).join(',')) return true;
    st.toast = stale ? '資料剛更新，請確認後再送' : '資料剛更新過，請看過再按一次';
    return false;
  }
  // 手動修改卡片送出前（approve.js 的 __beforeSubmit）：畫面是副本舊值時，直接向打卡重讀這位同仁這天，資料（打卡、核定、申請、版本）有變就不送
  async function freshEmp(key, emp0) {
    // 這張卡是用舊版本建的（頁面已經讀到這位同仁這天的新版本，例如核定成功後的重讀回來了）：不送，照最新資料重建（2026-11-23 #382 第三輪擋項 1；不然會帶舊 base_ver 被打卡端擋下）
    const cur = empOf(key), vOf = (e) => (e ? String(e.ver || '') + '|' + String(e.calc_ver || '') : 'gone');
    if (emp0 && vOf(cur) !== vOf(emp0)) {
      st.fineEls.delete(key); st.toast = '資料剛更新，請確認後再送（' + ((cur || emp0).name || '') + ' 的打卡、申請、待審單或核定有變動）'; recompute(); render();
      return '資料剛更新，請確認後再送';
    }
    if (UX.miniRow(empOf(key))) return true;      // 考勤第 1 批 A13：新流程店不重讀這位同仁這天（靠版本；被退時卡片有「重新載入這天」）
    if (!fromStale()) return true;
    const strip = (e) => (e ? JSON.stringify(Object.assign({}, e, { __mirror: undefined })) : '');
    // 第三輪審查：這位同仁這天的待審單也要前後一樣（只有待審單變了也不送）
    const pendOfKey = () => JSON.stringify(st.pending.filter((it) => it && it.date === st.date && Q.keyOf(it) === key).map((it) => [String(it.id), it.store || '', it.kind, it.start, it.end, it.hours, it.leave_type]).sort());
    const date0 = st.date, before = strip(empOf(key)), apBefore = JSON.stringify(st.appr[key] || []), pdBefore = pendOfKey();
    try { await reconcile(true); } catch (e) { return '讀不到打卡系統的最新資料，這次沒有送出，請稍後再試'; }
    if (st.date !== date0 || !live()) return '畫面剛換了日期，這次沒有送出';
    st.loadedAt = Date.now(); st.mirrorStale = false; st.reqStale = false;
    const same = strip(empOf(key)) === before && JSON.stringify(st.appr[key] || []) === apBefore && pendOfKey() === pdBefore;
    // 一樣：這張卡留著（送出接著用它，畫面重畫後它仍在頁面上）；別人的卡照最新資料重建。不一樣：全部重建，舊卡的送出會因為不在畫面上而停下
    const keep = same ? st.fineEls.get(key) : null;
    st.fineEls = new Map(); if (keep) st.fineEls.set(key, keep);
    if (!same) st.toast = '資料剛更新，請確認後再送（' + ((empOf(key) || {}).name || '') + ' 的打卡、申請、待審單或核定有變動）'; recompute(); render();
    return same ? true : '資料剛更新，請確認後再送';
  }

  // 主管自己選日期（前一天／後一天）：最多到今天；這天處理完回到自動找下一個待處理的日子
  function gotoDate(date) {
    if (st.holds.size) { st.navAfter = date; holdMark(); return; }      // 處理中：排到這一筆處理完才換（holdOff）。不在這裡取消「資料更新中」（2026-11-24 獨立審查第 1 條：自動重送那一趟可能已寫入，取消就看不到結果）；放開後真的換日期時才取消（下一行）
    if (date !== st.date) cancelSyncWaits(); st.manual = date; st.toast = ''; st.failLine = ''; load();
  }      // 換日期（換一批同仁）：正在等的「資料更新中」取消（#354）
  function backToAuto() { if (st.holds.size) { st.navAfter = 'auto'; holdMark(); return; } st.manual = null; st.toast = ''; st.failLine = ''; load(); }
  function navEl() {
    const cur = st.manual || st.date || todayNow();
    const off = (st.busy && !st.holds.size) || (st.loading && !st.manual);      // 處理中（holds）可以按：排到處理完才換（gotoDate）
    const to = () => (st.navAfter && st.navAfter !== 'auto' && st.navAfter !== 'reload' ? st.navAfter : cur);      // 處理中連按：從排好的那天再往前／往後
    const nav = h('div', 'dq-nav');
    const prev = btn('dq-navb', '‹ 前一天', () => gotoDate(C.addDaysStr(to(), -1)), { id: 'dqPrev' });
    const next = btn('dq-navb', '後一天 ›', () => { if (to() < todayNow()) gotoDate(C.addDaysStr(to(), 1)); }, { id: 'dqNext' });
    prev.disabled = off; next.disabled = off || cur >= todayNow();
    // 手機窄螢幕只留箭頭（「前一天」「後一天」收進 dq-navt，CSS 窄的時候藏起來；讀螢幕照樣念得到）
    prev.textContent = ''; prev.append(h('span', null, '‹'), h('span', 'dq-navt', ' 前一天')); prev.setAttribute('aria-label', '前一天');
    next.textContent = ''; next.append(h('span', 'dq-navt', '後一天 '), h('span', null, '›')); next.setAttribute('aria-label', '後一天');
    nav.append(prev);
    const di = h('input', 'dq-date', null, { type: 'date', id: 'dqDate', 'aria-label': '選日期', max: todayNow() });
    di.value = cur; di.disabled = off; di.onchange = () => { if (di.value && di.value <= todayNow()) gotoDate(di.value); };
    nav.append(di);
    if (st.manual) { const b = btn('dq-navb', '回待處理', backToAuto, { id: 'dqAuto' }); b.disabled = off; nav.append(b); }
    nav.append(next);
    // 「核定今天」（2026-11-19 Eason 搬到日期列）：出現條件同下方「今天的出勤」那塊（都核完、沒有讀不到的門市、沒有超出可看的日子、今天的名單已開始讀），停用條件同原本（送出中）
    if (!st.date && !st.failed.length && !st.capped && st.todayView) {
      const go = btn('dq-navb dq-todaygo', '核定今天', () => gotoDate(st.todayView.date), { id: 'dqTodayGo' }); go.disabled = !!st.busy;
      nav.classList.add('dq-nav-go'); nav.append(go);
    }
    return nav;
  }

  // ---------- 動作 ----------
  // 細調（2026-11-15 合成一頁）：原本「到完整頁核對」改成在這張卡片下面展開舊畫面的整張卡片（時段、假別、遲到分鐘、重複打卡、原因、作廢、代開…）
  function goFull(p) {
    if (!p) return;
    if (st.detail) { const u = U(p.key); u.fold = !u.fold; }
    else if (st.fine.has(p.key)) st.fine.delete(p.key); else st.fine.add(p.key);
    st.scrollTo = fineShown(p.key) ? p.key : null;
    render();
  }
  const fineShown = (key) => (st.detail ? !U(key).fold : st.fine.has(key));
  // 一次只處理一筆（2026-11-23 #382 第三輪；取代第一、二輪的「送出在途保留卡片、延後重新載入與換天」）：
  //   手動修改卡的送出（從按下送出，含確認框、送出前重讀、查額度，到送出結束）、卡上會送出的動作（審單與審完重讀、作廢、幫同仁開單、人資退回），
  //   以及核定成功後的重讀（直接問打卡，回來才放開），都要先拿到「處理中」。拿著的時候：
  //   (1) st.busy＝true：一鍵核定、重新載入、背景再問都不動（原本一鍵核定就是這樣）；別張卡按送出會被拒絕（卡上寫「前一筆還在處理中」）；
  //   (2) 日期列以外整頁 inert（不能點、不能填），上方寫「處理中」；(3) 換日期只記一個 navAfter，放開的那一刻才換（holdOff）。
  //   所以送出途中頁面不重新載入、不換天、細調卡不被換掉；重讀回來之前也按不到下一筆（不會拿舊版本送）。
  //   不變量：holds 空的 ⇔ 這套沒有拿著 st.busy；navAfter 只在放開的那一刻被拿來用一次；其他地方都不延後東西。
  //   owner＝哪一筆（卡片本身，或核定成功後重讀的記號）；同一張卡在自己的送出途中再拿（例如審完單接著重讀）算同一筆。force＝頁面自己接手（核定成功後的重讀）。
  const HOLD_SLOW_MS = 10000;
  // 處理中超過 10 秒補的一句：A4 主管 2026-11-26 維持現行（版本一）
  const HOLD_SLOW_TEXT = '打卡系統回應比較慢，最多等 45 秒；超過會停下來告訴你結果。';
  const HOLD_SLOW_SYNC = '打卡系統還在更新這位同仁的資料，最久可能要等到 1 分半鐘；超過會停下來告訴你結果。';      // A4 維持現行（主管 2026-11-26）：遇到「資料更新中」自動等待時（最久 90 秒）改用這句
  // B1 沿用（主管 2026-11-26 沒改）：核定成功、但之後重新讀取沒有完成（逾時或連不上）
  const REREAD_FAIL = '已核定，但重新讀取這天的資料沒有完成。請重新整理頁面確認後再繼續。';
  // 這一筆失敗或結果不確定（2026-11-24 第五版，獨立審查第 3 條）：結果可能寫在送出結果（.du-result）、卡上審單（.du-rq-msg）、人資退回／作廢（.du-reqnote）三處；
  //   放開時把「這一筆新出現的」記下來：排了換日期就帶到新畫面上方；結果不確定另記在 carry.unsure（上方獨立一行）；頁面已被換掉（換門市）就交給新頁面（carry.fails）
  const FAIL_CARRY = '換日期前，這幾位沒有完成（原因寫在括號）：';      // A2 版本三（主管 2026-11-26「全部照推薦」）
  const PREV_CARRY = '剛才換門市前，這幾位沒有完成（原因寫在括號）：';      // A3 版本二（主管 2026-11-26）
  const UNSURE_LINE = '這幾位不確定有沒有送到打卡系統，請重新整理頁面確認核定狀態：';      // A1 版本三（主管 2026-11-26）
  const pfx = () => ((ctx.session && ctx.session.code) || '') + '|' + ((S.meta && S.meta.clockStore) || '') + '|' + (S.all ? 'all' : '') + '|';
  const cardBad = (card) => {
    const out = [], r = card.querySelector('.du-result.bad:not([hidden])');
    if (r && r.textContent) out.push(r.textContent);
    card.querySelectorAll('.du-rq-msg.bad, .du-reqnote').forEach((m) => { if (/^\s*✕/.test(m.textContent || '')) out.push(m.textContent); });
    return out.map((t) => t.replace(/^\s*✕\s*/, '').trim()).filter(Boolean);
  };
  function noteBad(card) {
    const before = card.__badBefore || []; card.__badBefore = null;
    const add = cardBad(card).filter((t) => !before.includes(t));
    if (!add.length) return false;
    const key = card.__dqKey, date = card.__dqDate || st.date, name = (empOf(key) || {}).name || key;
    if (add.some((t) => t.includes(UNSURE_MSG))) carry.unsure.set((card.__dqPfx || pfx()) + date + '|' + key, { label: Q.dayLabel(date, todayNow()) + ' ' + name, at: Date.now() });
    const line = name + '（' + add.join('；') + '）';
    if (live() && root.isConnected) { (st.failMsgs || (st.failMsgs = [])).push(line); st.fine.add(key); U(key).fold = false; }      // 送出途中被收起來的卡：打開，原因看得到
    else { carry.fails.push(line); if (carry.ping) carry.ping(); }
    return true;
  }
  function holdOn(owner, force) {
    if (!force && st.busy && !st.holds.has(owner)) return false;
    if (!st.holds.has(owner) && owner && owner.nodeType === 1) owner.__badBefore = cardBad(owner);      // 卡片上原本就有的錯誤字不算這一筆的
    st.holds.set(owner, (st.holds.get(owner) || 0) + 1);
    if (!st.busy) {
      st.busy = true; st.holdRendered = false;
      const since = st.holdSince = Date.now();
      setTimeout(() => { if (st.holds.size && st.holdSince === since) holdMark(); }, HOLD_SLOW_MS + 50);      // 等超過 10 秒：那一行補一句（holdMark）
    }
    holdMark();
    return true;
  }
  // 回 true＝放開時照 navAfter 換了日期（呼叫的人不用再換天或重畫）
  function holdOff(owner, defer) {
    const n = (st.holds.get(owner) || 0) - 1;
    if (n > 0) { st.holds.set(owner, n); return false; }
    if (!st.holds.delete(owner)) return false;
    const bad = owner && owner.nodeType === 1 ? noteBad(owner) : false;
    if (st.holds.size) return false;
    st.busy = false;
    if (!live() || !root.isConnected) return false;      // 這一頁已經被換掉（換門市整頁重建）：不動（失敗原因已交給新頁面，noteBad）
    holdMark();      // 拿掉 inert 與「處理中」那行（不搬動卡片，輸入框焦點留著）
    const fm = st.failMsgs || []; st.failMsgs = [];
    const om = st.okMsgs || []; st.okMsgs = [];
    clearHoldMsgs();      // 一鍵核定／別筆處理中時按卡片被擋的紅字：放開後清掉（驗收 C）
    if (st.navAfter) {      // 主管按的換日期（或重新載入）優先；這次失敗的原因寫在新畫面上方
      const d = st.navAfter; st.navAfter = null; st.advAfter = false;
      const line = [st.failLine, fm.length ? FAIL_CARRY + fm.join('；') : ''].filter(Boolean).join('　');
      if (d === 'auto') backToAuto(); else if (d === 'reload') load(); else gotoDate(d);
      if (line || om.length) { st.failLine = line; if (om.length) st.toast = [...new Set(om)].join('；'); render(); }
      return true;
    }
    if (st.advAfter) { st.advAfter = false; afterChange(); return true; }      // 核定成功放開時別的一筆還拿著（mini 店不重讀時可能同時結束）：最後放開的人做自動換天
    if (bad || (!defer && st.holdRendered)) render();      // 處理中重畫過（按鈕照 busy 停用了）、或這筆失敗（上方要多一行）：重畫一次
    return false;
  }
  // 卡片上「前一筆還在處理中」的紅字（approve.js／request.js 的 inflight 被擋時寫，標 data-hold）：處理中結束就清掉，不留著（2026-11-24 驗收 C）
  function clearHoldMsgs() {
    root.querySelectorAll('[data-hold-msg]').forEach((el) => {
      el.textContent = ''; delete el.dataset.holdMsg;
      if (el.classList.contains('du-result')) { el.hidden = true; el.className = 'du-result'; } else el.className = 'du-rq-msg';
    });
  }
  function holdMark() {
    if (!live()) return;
    const on = st.holds.size > 0, old = root.querySelector('#dqHold');
    if (old) old.remove();
    root.classList.toggle('dq-holding', on);
    for (const el of root.children) {
      if (el.classList.contains('dq-head')) continue;
      if (on && !el.inert) { el.inert = true; el.dataset.hold = '1'; } else if (!on && el.dataset.hold) { el.inert = false; delete el.dataset.hold; }
    }
    const di = root.querySelector('#dqDate'), cur = st.manual || st.date;
    if (di && cur && di.value !== cur) di.value = cur;      // 日期欄一律是名單那一天（處理中選的日期排在 navAfter，換了才顯示）
    if (!on) return;
    const to = st.navAfter === 'auto' ? '待處理的日子' : st.navAfter && st.navAfter !== 'reload' ? Q.dayLabel(st.navAfter, todayNow()) : '';
    const slow = Date.now() - (st.holdSince || Date.now()) >= HOLD_SLOW_MS;
    const line = h('div', 'dq-holdline', '處理中：' + (to ? '這一筆處理完後換到' + to + '…' : '等這一筆送出（和送出後重新讀取）完成，才能做下一筆…') + (slow ? (document.getElementById('du-syncwait') ? HOLD_SLOW_SYNC : HOLD_SLOW_TEXT) : ''), { id: 'dqHold', role: 'status' });
    const head = root.querySelector('.dq-head');
    if (head) head.after(line); else root.prepend(line);
  }
  function fineEl(p) {
    let c = st.fineEls.get(p.key);
    if (!c) {
      if (st.rereading && st.rereading.has(p.key)) return null;      // 剛核定成功、重讀還沒回來：這張細調卡的版本還是核定前的，先不建，等讀到新版本再建（2026-11-23）
      const emp = empOf(p.key); if (!emp) return null;
      const date = st.date;
      const pendAll = st.pending.filter((it) => it.date === date && Q.keyOf(it) === p.key && !st.handled.has(hid(it)));      // 連審不了的（本人的、要上層審的）也帶進去：細調卡擋核定要看全部待審單（2026-11-19）
      const pend = reqShown(pendAll);
      const tok = st.tok;
      // 鎖月只有一份 U(key).locked：一頁核定各處直接寫它，手動卡片透過這兩支讀寫（換日期、重新載入後的舊卡片寫不進來）
      const payLock = { get: () => (tok === st.tok && st.date === date ? U(p.key).locked || '' : ''), set: (msg) => setPayLock(p.key, msg, date, tok),
        current: (c) => st.fineEls.get(p.key) === c && !(empOf(p.key) || {}).approved };      // 檢查結果只收現用那張卡、而且人還沒核定（同 checkOk：送出後才核定的，結果不套）
      const card = c = fineCard(emp, date, { payLock, reqs: st.appr[p.key] || [], pending: pend, pendingAll: pendAll, current: () => live() && st.date === date, defer: true, beforeSubmit: () => freshEmp(p.key, emp), onSubmit: (on) => (on ? holdOn(card) : (holdOff(card), true)) });
      c.__dqKey = p.key; c.__dqDate = date; c.__dqPfx = pfx();      // 放開時記失敗與結果不確定用（noteBad）
      st.fineEls.set(p.key, c); st.fineNew.push(c);
    }
    if (c.__paySync) c.__paySync();      // 快取的卡片放回畫面：照目前的鎖月狀態收（或還原）代開鈕與表單
    const w = h('div', 'dq-fine'); w.append(c);
    return w;
  }
  // 手動修改只留一條路（2026-11-24 Eason 方案一）：手動區展開（簡潔按「手動修改」、詳細＝全部展開）的卡，上方的按鈕列、「申請／比對」兩行都收起，
  // 右上改寫「手動修改中」，只剩時間軸、「系統建議（參考）」一行，和手動區（approve.js fineCard：步驟說明、時段、檢查結果、更多、唯一的紅色「送出核定 N 小時」、取消連結）。
  // 沒權限核定的人（只看）不走這條，照舊「查看明細」。呈現集中在這三個函式，之後跟別的分支合併只要看這裡
  const manualOk = (p) => { const e = empOf(p.key); return !!e && !Q.leftView(e) && (canWriteRow('hours', e.emp_id, e.store) || Q.approveOnly(e)); };      // 離職隔天起、只能看的列（left_view）不走手動修改那條路（2026-12-16 新版面補的）
  const isManual = (p) => fineShown(p.key) && manualOk(p);
  const roHow = (p) => (Q.leftView(empOf(p.key)) ? 'left' : manualOk(p) ? '' : 'view');      // 指示句換不換（ro-text.js）；核得了＝'' 逐字照原句
  const MANUAL_TAG = '手動修改中';
  function manualBody(c, p) {
    const u = U(p.key);
    u.rejecting = false; u.proxyOpen = false; u.ask = null; u.other = false;      // 上方按鈕列開出來的輸入（退回理由、幫開單、選原因）在手動狀態沒有對應的鈕，收掉
    c.classList.add('dq-wide');      // 手動區展開的卡：電腦版兩欄排版時橫跨整列
    const f = fineEl(p); if (!f) return c;
    const fc = f.firstChild;
    if (fc && fc.__needRecheck) { fc.__needRecheck = false; if (fc.__recheck) fc.__recheck(); }      // 收起時沒檢查完（或取消手動修改還原了輸入）：打開時重新檢查
    if (fc && fc.__sysEl) c.append(fc.__sysEl);
    if (u.proxied) c.append(h('div', 'dq-info', '已幫同仁開單：' + u.proxied + '。等總監在「申請審核」核准後，再回來核定。'));
    if (u.msg) c.append(h('div', 'dq-msg bad', u.msg, { role: 'alert' }));
    if (u.locked && !f.textContent.includes('薪資已鎖定')) c.append(h('div', 'dq-msg bad', u.locked, { role: 'alert' }));      // 一頁核定先知道鎖月：卡片自己還沒寫原因
    c.append(f);
    return c;
  }
  // 手動卡片得知鎖月／解鎖：寫回同一份，等卡片這次畫完再重畫一頁核定
  function setPayLock(key, msg, date, tok) {
    if (tok !== st.tok || st.date !== date || (U(key).locked || '') === msg) return;
    U(key).locked = msg;
    queueMicrotask(() => { if (tok === st.tok && live()) { recompute(); render(); } });
  }
  const dropLocks = () => Object.values(st.ui).forEach((u) => { delete u.locked; });      // 重讀這天：鎖月照最新的回應重新認（解鎖了就恢復）
  // 「取消手動修改，回到系統建議」（approve.js 已經把輸入還原）：收起手動區
  function closeFine(key) {
    if (!fineShown(key)) return;
    if (st.detail) U(key).fold = true; else st.fine.delete(key);
    st.scrollTo = key;
    render();
  }
  // 等同仁補單：記到伺服器（能核這家店的人都看得到），這張卡先收到「等同仁補單」；單送來或核定了就回到正常流程
  async function addWait(p) {
    if (st.busy) return;
    const emp = empOf(p.key); if (!emp) return;
    const u = U(p.key);
    st.busy = true; u.msg = ''; render();
    try {
      const ids = reqsFor(emp, st.date, st.appr).map((r) => String(r.id)).filter((x) => x && x !== 'undefined');
      const what = (p.tag || '要補單') + (u.need ? '：' + u.need : p.note ? '：' + p.note : '');
      await call('duty_wait_add', { store: emp.store || undefined, emp_id: emp.emp_id, emp_name: emp.name, date: st.date, what: what.slice(0, 200), req_ids: ids.slice(0, 20) });
      await loadWaits(); recompute();
      st.toast = p.name + ' 放到「等同仁補單」，同仁補好單、核准後會回到這裡';
    } catch (e) { u.msg = '沒有記下來：' + ((e && e.message) || '請再試一次'); }
    st.busy = false; render();
  }
  async function cancelWait(w) {
    if (st.busy) return;
    st.busy = true; render();
    try { await call('duty_wait_cancel', { id: w.id, store: w.store || undefined }); await loadWaits(); }
    catch (e) { st.failLine = '取消等待沒成功：' + ((e && e.message) || '請再試一次'); }
    st.busy = false; recompute(); render();
  }
  // 一鍵核定（2026-11-19）：這一批含新請假的人，送出前整批只向打卡讀一次最新額度（每家店一次，同一個上游同時最多 2 個），用同一份依序判斷；
  // 同一人同一天幾個假別算到同一個額度（merge_into）時，前面的先扣掉再判斷後面的。額度是每人各自的（薪資 payLeaveUsage 以員編算），不同人不會互扣。
  // 回 Map(key → '' 可以送／原因)；讀不到額度的那家店：含請假的人都不送
  const newLeaves = (emp, payload) => leaveIncrements((payload && payload.leaves) || [], C.leavesOf(emp));      // 新假別，或同一假別時數增加的部分（第二輪審查）
  const lvAtBy = new Map();      // 考勤第 1 批：一鍵核定每人判額度用的資料時間（lv_at）
  async function batchLeaveCheck(list) {
    const res = new Map(), who = [];
    list.forEach((p) => { const e = empOf(p.key), pay = (mainAction(p).payload || p.payload); const lv = e ? newLeaves(e, pay) : []; if (lv.length) who.push([p, e, lv]); });
    if (!who.length) return res;
    const stores = [...new Set(who.map(([, e]) => e.store || ''))], got = new Map();
    // 考勤第 1 批 A09：每家店先用副本照順序扣（同 batchLeaveDecide）；副本太舊、或有人「這次之後剩不到 1 天」才整家店直接問一次；直接問讀不到＝照副本判
    const askS = [];
    for (const s of stores) {
      const copy = leaveCopyOf(s), copyLO = copy.LO && Array.isArray(copy.LO.types) ? copy.LO : null;
      let fresh = UX.leaveCopyOld(copy) || who.some(([, e]) => (e.store || '') === s && !UX.leaveTrust(e));      // 這家店有任何一位沒有序列化保護（google 店、跨店同仁）＝整家店直接問
      if (!fresh) { const used = new Map(); for (const [, e, lv] of who) { if ((e.store || '') !== s) continue; if (UX.leaveNear(copyLO, e.emp_id, lv, st.date, used)) { fresh = true; break; } const r = leaveShort(copyLO, e.emp_id, lv, st.date, used); r.add.forEach((v, k) => used.set(k, v)); } }
      got.set(s, copyLO);
      if (fresh) askS.push(s);
    }
    let i = 0;
    const worker = async () => { while (i < askS.length) { const s = askS[i++]; let r = null; try { r = await call('payroll_leave_options', { fresh: true, store: s || undefined }); } catch (e) { r = null; } got.set(s, UX.leavePick(r)); } };      // 讀不到＝這家含請假的人照舊不送（12/02「會影響薪資金額的都要擋」）
    await Promise.all([worker(), worker()]);      // 假別額度都打光復：同時最多 2 個
    const byStore = new Map();
    who.forEach(([p, e, lv]) => { const k = e.store || ''; if (!byStore.has(k)) byStore.set(k, []); byStore.get(k).push({ key: p.key, emp_id: e.emp_id, date: st.date, leaves: lv }); });
    for (const [s, ps] of byStore) for (const [k, v] of batchLeaveDecide(got.get(s), ps)) res.set(k, v);
    who.forEach(([p, e]) => { lvAtBy.set(p.key, UX.lvAtOf(got.get(e.store || ''))); });
    return res;
  }
  async function approveOne(p, a, reason, opt) {
    const emp = empOf(p.key);
    const viaDecide = !!a.decide;                            // 先核准申請再核定：核准後版本會變 → 審單成功後一定直接向打卡重讀、用最新資料重算再核定（帶新的 base_ver，前景送）
    if (a.decide) {
      if (!shown()) throw goneErr();
      try { await call('mgr_req_decide', { id: a.decide.id, decision: 'approve', store: a.decide.store || undefined }); } catch (e) { e.stage = 'decide'; throw e; }      // 失敗（逾時、斷線、伺服器拒絕）就留在原卡顯示原因、原按鈕可重試；不判成「對不上」
      badgeStale();
      delete S.dayCache[st.date];
      const it = st.pending.find((x) => String(x.id) === String(a.decide.id) && (x.store || '') === (a.decide.store || ''));
      st.pending = st.pending.filter((x) => x !== it);
      if (it) (st.appr[p.key] = st.appr[p.key] || []).push(it);
      a = Object.assign({}, a, { decide: null });            // 核准過了：重試時不再核准一次
      // 2026-11-19 驗收：用最新資料重算（原本直接拿審單前算好的時段送、不帶版本＝可能存進舊時數）
      try { await reconcile(true); } catch (e) { const x = new Error('申請已核准；讀不到打卡系統的最新資料，核定這次沒有送出，請稍後再按一次'); x.stage = 'refresh'; throw x; }
      st.mirrorStale = false; st.reqStale = false; recompute();
      const q = st.people.find((x) => x.key === p.key), qa = q && (q.actions.find((x) => x.id === a.id) || null);      // 主管選的那一個（同 id），不是預設那個（第二輪審查）
      const pay0 = JSON.stringify(a.payload || p.payload), pay1 = qa ? JSON.stringify(qa.payload || q.payload) : '';
      if (!q || !qa || qa.decide || pay0 !== pay1 || C.round2(q.hours) !== C.round2(p.hours)) { const x = new Error('申請已核准；資料剛更新，請確認後再送核定'); x.stage = 'refresh'; throw x; }
      p = q; a = qa;
    }
    const emp1 = empOf(p.key) || emp;
    const payload = Object.assign({ store: emp1.store, date: st.date, emp_id: emp1.emp_id }, a.payload || p.payload);
    if (reason) payload.diff_reason = reason;
    if (emp1.ver_req && !(typeof emp1.ver === 'string' && emp1.ver)) { const x = new Error('這位同仁這天的資料版本讀不到，這次沒有送出，請重新整理後再按一次'); x.stage = 'refresh'; throw x; }      // 一律要帶版本（審查 R2）
    if (typeof emp1.ver === 'string' && emp1.ver) payload.base_ver = emp1.ver;      // 所有送出核定一律帶版本（2026-11-19）：打卡端資料跟畫面不一樣就退回
    if (typeof emp1.calc_ver === 'string' && emp1.calc_ver) payload.calc_ver = emp1.calc_ver;      // 營運系統的班表版本（審查 R4）
    if (opt && opt.lvAt !== undefined) payload.lv_at = opt.lvAt;      // 考勤第 1 批：一鍵核定整批判額度用的資料時間
    if (!(opt && opt.leaveChecked)) { const lvo = {}; const lq = await leaveFreshOk(emp1, st.date, payload.leaves, C.leavesOf(emp1), lvo); if (lvo.lv_at !== undefined) payload.lv_at = lvo.lv_at; if (lq !== true) { const x = new Error(lq); x.stage = 'refresh'; throw x; } }      // 含請假：送出前直接問最新額度（審查 R5）；一鍵核定已整批讀過
    if (!viaDecide && canBg(emp1)) payload.bg = true;      // Mac mini 副本讀的：先顯示、背景送（2026-11-14）
    // 最後一個 await（額度）之後再看一次（第三輪審查）：這天這個人還有待審單（例：一鍵核定前面幾個人送出時清單重讀了）就不送；伺服器另有最後一道
    if (st.pending.some((it) => it && it.date === st.date && Q.keyOf(it) === p.key && !st.handled.has(hid(it)))) { const x = new Error('這天還有待審的申請，請先審單'); x.stage = 'refresh'; throw x; }
    if (!shown()) throw goneErr();      // 最後一個 await 之後：頁面已換就不送（一鍵核定的下一位、按下後重讀途中換門市）
    const res = await call('mgr_approve', payload);
    delete S.dayCache[st.date];
    if ((payload.leaves || []).length) staleLeave();
    if (res && res.queued) {
      const date = st.date;
      emp1.approved = { approved_hours: p.hours, status_text: '送出中', manager_name: '', periods: payload.periods, queued: res.job };
      watchJob(res.job, (it) => {
        if (st.date !== date || !emp1.approved || emp1.approved.queued !== res.job) return;
        st.fineEls.delete(p.key);      // 送出中建的細調卡不沿用（成功或被退回都照最新狀態重建）
        if (it.state === 'done') { emp1.approved = it.result && it.result.approved_hours !== undefined ? it.result : Object.assign({}, emp1.approved, { status_text: '已送出', queued: null }); recompute(); render(); return; }
        emp1.approved = null; dropApproved(Q.keyOf(emp1));
        if (/薪資已鎖定/.test(it.msg || '')) { U(p.key).locked = it.msg; st.toast = ''; }      // 薪資鎖月：背景被退回也照前景，列在「現在不能核定」、不給「再核定一次」；「已核定 N 人」的提示收掉（整個月都送不進去）
        else Object.assign(U(p.key), { failed: '被退回：' + (it.msg || '請重新核定'), failedDiff: /^核定和打卡差/.test(it.msg || '') });      // 要填原因：按鈕改「選原因」，跟前景一樣
        reconcile().catch(() => {}).then(() => { recompute(); render(); });      // 重讀這天：拿最新的資料（版本）才能重核
      });
    } else emp1.approved = res;
    st.fineEls.delete(p.key);      // 核定前建好的細調卡上面還是「送出核定 N 小時」：丟掉，照已核定重建（2026-12-30）
    if (!(res && res.queued)) noteApproved(payload.date, emp1, emp1.approved, payload.base_ver || '');      // 背景送出（queued）的暫記不當成核定成功的內容保護：它由背景工作結果接手
    U(p.key).failed = ''; U(p.key).ask = null; U(p.key).msg = '';
    return res;
  }
  // 審完單（核准、退回）後「申請審核」分頁的待審數字：60 秒快取歸零、重抓（完整卡 approve.js 同一做法）
  const badgeStale = () => { S.reqAt = 0; refreshReqBadge(); };
  const mainAction = (p) => p.actions[0] && p.actions[0].id !== 'full' ? p.actions[0] : { id: 'plan', payload: p.payload };
  async function approveAll(store) {
    if (st.busy) return;
    // 考勤第 1 批 A22（2026-12-02）：檢查中（灰組）裡核定通過的人也一起送——每人照樣送 mgr_approve、mini 引擎逐人判，會被擋的照樣被擋、移到異常區（檢查結果晚到再重分）。
    //   等假別額度的人、有待審單的人照舊不送（2026-11-18 第 7 題，再擋一次）；灰組裡「有異常」的人本來就不在核定通過，照舊等檢查
    const list0 = UX.okAllList(secs().ok.filter((p) => typeof store !== 'string' || storeOf(p) === store), leaveWaitKeys());
    // 檢查還沒回來就按（2026-11-14）：打卡超出班表＋加班單 30 分鐘以上的人先在這裡擋下（這條打卡系統不會擋），移到異常區
    let list = list0.filter((p) => {
      if (U(p.key).pass || e2eNoCore()) return true;
      const emp = empOf(p.key), core = emp && corePeriods({ segs: emp.segments, plan: emp.plan, reqs: st.appr[p.key] || [], brk: brkOf(emp) });
      if (!core || core.overMin < OVER_BLOCK_MIN) return true;
      Object.assign(U(p.key), { failed: '還不能核定：要補加班單 ' + otSuggestText(core.over, core.overMin), failedDiff: false, pre: true });
      return false;
    });
    if (!list.length) { recompute(); render(); return; }
    st.busy = true; st.toast = ''; st.failLine = ''; st.progress = list.some((p) => !UX.miniRow(empOf(p.key))) ? '確認最新資料…' : '核定中 1/' + list.length; render();      // A14：全是新流程店的人＝不重讀，不顯示「確認最新資料…」
    if (!(await freshEnough(list))) { st.busy = false; st.progress = ''; return render(); }
    let okN = 0, halted = false; const bad = [];
    { // 重讀過的話用最新資料重新找每個人與他的核定方式（同 id）；找不到或不再是可一鍵的就不送（第二輪審查）
      const fresh2 = [];
      for (const p of list) {
        const q = st.people.find((x) => x.key === p.key), qa = q && q.status === 'ok' ? mainAction(q) : null;
        if (!q || !qa || qa.id !== mainAction(p).id) { bad.push(p.name + '（資料剛更新，請確認後再送）'); continue; }
        fresh2.push(q);
      }
      list = fresh2;
    }
    lvAtBy.clear();
    const lvRes = await batchLeaveCheck(list);      // 含請假的人整批讀一次額度（2026-11-19）
    for (let i = 0; i < list.length; i++) {
      st.progress = '核定中 ' + (i + 1) + '/' + list.length; render();
      const p = list[i];
      const lvWhy = lvRes.get(p.key);
      if (lvWhy) { bad.push(p.name + '（' + lvWhy + '）'); Object.assign(U(p.key), { failed: lvWhy, failedDiff: false }); continue; }
      try { await approveOne(p, mainAction(p), undefined, { leaveChecked: lvRes.has(p.key), lvAt: lvAtBy.get(p.key) }); okN++; }
      catch (e) {
        if (isSyncCancelled(e) || (e && e.gone)) { st.busy = false; st.progress = ''; return; }      // 畫面已換（資料更新中被取消、或頁面已整頁換新）：不顯示、不套到新畫面，後面的人不送
        let msg = (e && e.message) || '沒有成功';
        if (uncertain(e)) {                                   // 逾時：資料已重讀，後面的人先停下，不拿舊清單繼續送
          halted = true;
          try { await reconcile(); const e2 = empOf(p.key); if (e2 && e2.approved) { st.fineEls.delete(p.key); okN++; break; } msg += '（已重讀確認：沒有寫入）'; } catch (e3) { msg += '（連線有問題，無法確認有沒有寫入）'; }
        }
        bad.push(p.name + '（' + msg + '）');
        if (UX.isLeaveRace(msg)) staleLeave();      // 同一人同一種假剛核定：額度副本清掉
        if (/薪資已鎖定/.test(msg)) U(p.key).locked = msg; else Object.assign(U(p.key), { failed: msg, failedDiff: /^核定和打卡差/.test(msg) });
        if (halted) break;
      }
    }
    st.busy = false; st.progress = '';
    st.toast = okN ? '已核定 ' + okN + ' 人，要改可在下面「已核定」按手動修改重新送出' : '';
    st.failLine = (bad.length ? '沒有核定成功 ' + bad.length + ' 人：' + bad.join('、') : '') + (halted ? (bad.length ? '。' : '') + '連線不穩，後面的人先停下，請看過再按一次' : '');
    await afterChange();
  }
  async function act(p, a, extra) {
    if (st.busy) return;
    const u = U(p.key);
    if (a.id === 'full') return goFull(p);
    { const ea = empOf(p.key); if (ea && ea.approved && a.id !== 'skip') { recompute(); render(); return; } }      // 已核定的人沒有任何要送出的按鈕（畫面還沒重畫時留著的舊按鈕也不送，2026-11-23）
    if (st.checking && grayKeys('run').has(p.key)) return;      // 檢查中（灰組）只能手動修改（2026-11-18）
    if (a.id === 'wait') return addWait(p);
    if (a.id === 'skip') { skipSet(skipKey(st.date, p.key)); u.ask = null; return afterChange(); }
    if (a.id === 'reload') return load();      // 考勤第 1 批：版本被退的「重新載入這天」
    if (a.id === 'reject') {                                  // 退回：第一次只打開理由欄，再按「確定退回」才送（現行規則）
      if (!u.rejecting) { u.rejecting = true; u.msg = ''; render(); const i = root.querySelector('.dq-card[data-key="' + p.key + '"] .dq-reason'); if (i) i.focus(); return; }
      const reason = (u.reason || '').trim();
      if (!reason) { u.msg = '請寫退回理由（會原文給同仁看）'; render(); return; }
      st.busy = true; u.msg = ''; render();
      const rejected = () => {
        badgeStale();
        delete S.dayCache[st.date];
        st.handled.add(String(a.reqId) + '|' + (a.reqStore || ''));
        st.extra.push(p.name + ' 退回單');
        u.rejecting = false; u.reason = ''; u.mismatch = '';
      };
      try {
        await call('mgr_req_decide', { id: a.reqId, decision: 'reject', reason, store: a.reqStore || undefined });
        rejected();
      } catch (e) {
        if (isSyncCancelled(e)) { st.busy = false; return; }
        u.msg = '退回沒成功：' + ((e && e.message) || '請再試一次');
        if (uncertain(e)) {                                   // 逾時：先重讀，單子已不在待審＝其實退回成功
          try {
            const fate = await reqFate(a.reqId, a.reqStore, st.date);
            if (fate === 'gone') { rejected(); u.msg = ''; }
            else { if (fate === 'approved') badgeStale(); u.msg = fate === 'approved' ? '這張單已被核准，沒有退回，請重新載入頁面再看' : '回應逾時，已重新讀取：沒有退回，可以再按一次'; }
          }
          catch (e2) { u.msg = '連線有問題，無法確認有沒有退回，請重新載入頁面再看'; }
        }
      }
      st.busy = false;
      return afterChange();
    }
    if (a.id === 'kz') return kzMark(p, a);
    if (a.id === 'proxy') {                                   // 超過 4 天：主管代開忘打卡單（沿用 approve.js 既有 mgr_req_proxy）
      if (!Q.proxyAllowed(empOf(p.key))) { u.proxyOpen = false; render(); return; }      // 離職隔天起的列不開代開表單（B4，2026-12-17；classify 已不給這顆鈕，這裡再擋一次）
      if (!u.proxyOpen) {
        u.proxyOpen = true; u.msg = ''; u.pa = u.pa || a.defStart; u.pb = u.pb || a.defEnd;
        if (a.kindDef === 'trip') u.pk = u.pk || 'trip';      // 出差班（2026-11-30）：單別預設出差單（時數、地點主管自己填）；忘打卡單從下拉改選
        render(); return;
      }
      const why = (u.pwhy || '').trim();
      const emp = empOf(p.key);
      if (a.kindDef === 'trip' && (u.pk || 'trip') === 'trip') {      // 出差單：送出的欄位同完整頁（approve.js proxyForm）：kind／hours／place／why＋reason
        const place = u.ppl === TRIP_OTHER ? (u.ppo || '').trim() : (u.ppl || '');
        if (!(Number(u.ph) > 0)) { u.msg = '請填出差時數'; render(); return; }
        if (!u.ppl) { u.msg = '請選出差地點'; render(); return; }
        if (!place) { u.msg = '請填出差地點'; render(); return; }
        if (!why) { u.msg = '幫同仁開單要寫原因'; render(); return; }
        return sendProxy(p, u, { store: emp.store, emp_id: emp.emp_id, date: st.date, kind: 'trip', hours: Number(u.ph), place, why, reason: why });
      }
      const needA = a.missType !== 'out', needB = a.missType !== 'in';
      if ((needA && !u.pa) || (needB && !u.pb)) { u.msg = '請填時間'; render(); return; }
      if (!why) { u.msg = '幫同仁開單要寫原因'; render(); return; }
      const body = { store: emp.store, emp_id: emp.emp_id, date: st.date, kind: 'miss', miss_type: a.missType, reason: why };
      if (needA) body.start = u.pa; if (needB) body.end = u.pb;
      return sendProxy(p, u, body);
    }
    // 核定（照班表／照打卡／核准單）
    if (a.askReason && !(extra && extra.reason)) { u.ask = a.id; u.msg = ''; u.askCards = a.cards || null; u.picks = {}; render(); return; }
    st.busy = true; st.toast = ''; u.msg = ''; render();
    if (!(await freshEnough([p]))) { st.busy = false; return render(); }
    { // 重讀過的話 p、a 是舊的：用最新資料重新找同一個人、同一個核定方式（id），找不到就不送（第二輪審查）
      const q = st.people.find((x) => x.key === p.key), qa = q && q.actions.find((x) => x.id === a.id && !!x.decide === !!a.decide);
      if (!q || !qa) { st.busy = false; st.toast = '資料剛更新，請確認後再送'; recompute(); return render(); }
      p = q; a = Object.assign({}, qa, a.label === '' ? { label: '' } : {});
    }
    try {
      await approveOne(p, a, extra && extra.reason);
      st.busy = false;
      st.toast = '已核定 ' + p.name + ' ' + C.round2(emp2hours(p)) + ' 小時';
      return afterChange();
    } catch (e) {
      st.busy = false;
      if (isSyncCancelled(e) || (e && e.gone)) return;      // 畫面已換：不套到新畫面
      const msg = (e && e.message) || '沒有成功，請再試一次';
      if (e && e.stage === 'decide') badgeStale();      // 核准單逾時或被擋（可能已寫入、已被別人處理）：數字照實際重抓
      if (uncertain(e) && !/^核定和打卡差/.test(msg)) {
        try {
          await reconcile(); recompute();
          const e2 = empOf(p.key);
          if (e2 && e2.approved) { st.fineEls.delete(p.key); st.toast = '已核定 ' + p.name + ' ' + C.round2(Number(e2.approved.approved_hours)) + ' 小時（回應逾時，重讀後確認已寫入）'; return afterChange(); }
          const q = st.people.find((x) => x.key === p.key);
          u.msg = '回應逾時，已重新讀取：' + (q && q.actions.some((x) => x.id === 'req' && !x.decide) && e.stage === 'decide' ? '申請其實已核准，可以直接核定' : '沒有寫入，可以再按一次');
          if (e.stage !== 'decide') u.failed = msg;
        } catch (e3) { u.msg = '連線有問題，無法確認有沒有寫入，請重新載入頁面再看'; }
        recompute(); render(); return;
      }
      if (/薪資已鎖定/.test(msg)) { u.locked = msg; u.msg = ''; }      // 薪資鎖月（核准單或核定被擋）：列在「現在不能核定」，不給「再核定一次」
      else if (/^核定和打卡差/.test(msg)) { u.ask = a.id; u.msg = msg; u.askCards = Array.isArray(e && e.cards) && e.cards.length ? e.cards : cardDiffs(emp0(p).segments, (a.payload || p.payload || {}).periods); u.picks = {}; }      // 打卡端有卡被出差單蓋掉時回剩下的卡（2026-12-07），沒有就照舊本地算
      else if (e && e.stage === 'decide') {
        if (/^申請和打卡對不上/.test(msg)) { u.mismatch = msg; u.msg = ''; }      // 伺服器明說對不上才只剩退回
        else if (/已經?處理過|已被處理/.test(msg)) { try { await refreshReqs(); u.msg = '這張申請已經處理過，已重新讀取，可以直接核定'; } catch (e2) { u.msg = '核准單沒成功：' + msg; } }
        else u.msg = '核准單沒成功：' + msg;
      }
      else { u.msg = '核定失敗：' + msg; u.failed = msg; }      // 核准成功、核定失敗的假單也要標失敗留在異常區（不然會掉進綠框、錯誤訊息消失）
      recompute(); render();
    }
  }
  // 認定曠職（2026-11-26，kickoff 第 1、4、5 題）：確認框（句 5–7）→ 前景送 mgr_approve：0 個時段＋假別曠職（時數＝班表時數；伺服器補已發布班表事實）。
  //   成功：句 8；打卡系統擋下：照它回的字（句 9–13）；那天已經有核定或登記：「這筆已經處理過了，請重新整理。」（既有的字，伺服器換）
  async function sendProxy(p, u, body) {      // 代開單送出（忘打卡單、出差單共用）
    st.busy = true; render();
    try { const res = await call('mgr_req_proxy', body); u.proxied = res.summary || '已幫同仁開單'; u.proxyOpen = false; u.msg = ''; }
    catch (e) {
      if (uncertain(e)) { u.proxyMaybe = true; u.proxyOpen = false; u.msg = '回應逾時，這張單可能已送出。請先到「申請審核」確認，不要重複開單'; }      // 代開人看不到送總監的單，無法重讀確認：收掉按鈕避免重複開單
      else if (/薪資已鎖定/.test((e && e.message) || '')) { u.locked = e.message; u.proxyOpen = false; u.msg = ''; recompute(); }      // 薪資鎖月：收掉表單與代開鈕，卡片寫鎖月原因
      else u.msg = '開單失敗：' + ((e && e.message) || '請再試一次');
    }
    st.busy = false; return render();
  }
  async function kzMark(p, a) {
    const u = U(p.key);
    if (a.disabled || st.busy) return;
    const emp1 = empOf(p.key);
    if (!emp1) return;
    if (!(await confirmBox(KT.confirmText(p.name, st.date, a.span), KT.TEXT.confirmOk))) return;
    st.busy = true; st.toast = ''; u.msg = ''; render();
    if (!(await freshEnough([p]))) { st.busy = false; return render(); }
    const q = st.people.find((x) => x.key === p.key), qa = q && q.actions.find((x) => x.id === 'kz' && !x.disabled);
    if (!q || !qa) { st.busy = false; st.toast = '資料剛更新，請確認後再送'; recompute(); return render(); }
    const payload = { store: emp1.store, date: st.date, emp_id: emp1.emp_id, periods: [], leaves: [{ type: KT.KZ_TYPE, hours: qa.hours }], late_min: '' };
    if (typeof emp1.ver === 'string' && emp1.ver) payload.base_ver = emp1.ver;
    if (typeof emp1.calc_ver === 'string' && emp1.calc_ver) payload.calc_ver = emp1.calc_ver;
    const date = st.date;
    // 同 approveOne：這天這個人還有待審單就不送（伺服器另有最後一道；duty-pend-block 測試）
    if (st.pending.some((it) => it && it.date === st.date && Q.keyOf(it) === p.key && !st.handled.has(hid(it)))) { st.busy = false; u.msg = '這天還有待審的申請，請先審單'; recompute(); return render(); }
    if (!shown()) { st.busy = false; return; }      // 重讀途中頁面已換：不送（同 approveOne）
    try {
      const res = await call('mgr_approve', payload);
      delete S.dayCache[date]; staleLeave();
      const h0 = res && res.kz && Number(res.kz.hours) > 0 ? Number(res.kz.hours) : qa.hours;
      emp1.approved = res && res.approved_hours !== undefined ? res : { approved_hours: 0, periods: [], status_text: '', manager_name: '' };
      st.fineEls.delete(p.key);
      emp1.leaves = [{ type: KT.KZ_TYPE, hours: h0 }];
      emp1.kz = { m: 1, h: h0, at: C.taipeiToday(), by: String((ctx.session && ctx.session.person && ctx.session.person.name) || '') };
      st.toast = KT.okText(date, h0);
      U(p.key).failed = ''; u.msg = '';
    } catch (e) {
      if (isSyncCancelled(e)) { st.busy = false; return; }
      const msg = (e && e.message) || '沒有成功，請再試一次';
      if (uncertain(e)) {
        try { await reconcile(); recompute(); const e2 = empOf(p.key); u.msg = e2 && e2.approved ? '' : '回應逾時，已重新讀取：沒有寫入，可以再按一次'; if (e2 && e2.approved) st.toast = '資料剛更新，請確認後再送'; }
        catch (e3) { u.msg = '連線有問題，無法確認有沒有寫入，請重新載入頁面再看'; }
      } else if (/薪資已鎖定/.test(msg)) { u.locked = msg; u.msg = ''; }
      else u.msg = msg;
    }
    st.busy = false;
    return afterChange();
  }
  const emp2hours = (p) => { const e = empOf(p.key); return e && e.approved ? Number(e.approved.approved_hours) : Number(p.hours); };

  // 其他申請（不屬於這天卡片上的）：核准／退回
  async function decideReq(it, decision, reason) {
    if (st.busy) return;
    const k = hid(it);
    st.busy = true; st.reqMsg[k] = ''; render();
    try {
      const r = await call('mgr_req_decide', { id: it.id, decision, store: it.store || undefined, reason: decision === 'reject' ? reason : undefined });
      delete S.dayCache[it.date];
      st.handled.add(k);
      if (decision === 'approve' && r && r.reopened === true) {      // 補單核准後打回（2026-11-26）：第 2 句＋「去核定這天」；那天就是畫面這天＝重讀，卡片照新的狀態（待核定）重分
        st.reopenNote = { text: RT.doneText(it.name, it.summary, r, it.date), date: RT.dateOf(r, it.date), key: Q.keyOf(it) };
        st.extra.push(it.name + ' 核准 ' + C.REQ_KIND_LABEL[it.kind] + '單');
        reoPanel.load();
        if (RT.dateOf(r, it.date) === st.date) { try { await reconcile(true); } catch (e2) { /* 讀不到：下面照舊重分，上方框與 08:50 提醒照列 */ } }
      } else if (decision === 'approve' && r && r.day_ok === true) st.extra.push(it.name + ' 核准 ' + C.REQ_KIND_LABEL[it.kind] + '單（' + (r.message || '') + '）');
      else st.extra.push(it.name + (decision === 'approve' ? ' 核准' : ' 退回') + ' ' + C.REQ_KIND_LABEL[it.kind] + '單' + (r && r.warn ? '（⚠ ' + (r.message || '那天已經核定過，請重新核定一次') + '）' : ''));      // 2026-11-13 a2
      afterDecide(it, decision);
    } catch (e) {
      if (isSyncCancelled(e)) { st.busy = false; return; }
      st.reqMsg[k] = '沒有成功：' + ((e && e.message) || '請再試一次');
      if (uncertain(e)) {                                     // 逾時：先重讀，單子已不在待審＝其實處理成功
        try {
          const fate = await reqFate(it.id, it.store, it.date);
          if (fate === (decision === 'approve' ? 'approved' : 'gone')) { st.handled.add(k); st.reqMsg[k] = ''; st.extra.push(it.name + (decision === 'approve' ? ' 核准' : ' 退回') + ' ' + C.REQ_KIND_LABEL[it.kind] + '單'); recompute(); }
          else if (fate === 'pending') st.reqMsg[k] = '回應逾時，已重新讀取：沒有寫入，可以再按一次';
          else { st.handled.add(k); st.extra.push(it.name + ' 的申請已被處理，結果請到申請審核看'); }
        } catch (e2) { st.reqMsg[k] = '連線有問題，無法確認有沒有寫入，請重新載入頁面再看'; }
      }
    }
    if (st.handled.has(k)) badgeStale();
    st.busy = false; render();
  }

  // ---------- 畫面 ----------
  function btn(cls, text, onclick, attrs) {
    const b = h('button', cls, text, Object.assign({ type: 'button' }, attrs || {}));
    b.disabled = st.busy; b.onclick = onclick; return b;
  }
  // 把一句話裡的「HH:MM–HH:MM」包成小標籤（文字不變，只換外觀）
  function timeChips(el) {
    if (!el || !el.textContent) return;
    const parts = el.textContent.split(/(\d{1,2}:\d{2}–\d{1,2}:\d{2}|（[^（）]{1,12}）)/);
    if (parts.length < 2) return;
    el.textContent = '';
    parts.forEach((t, i) => { if (t) el.append(i % 2 ? h('span', t[0] === '（' ? 'dq-nowrap' : 'dq-tchip', t) : document.createTextNode(t)); });
  }
  function line(label, text, cls) {
    if (!text) return null;
    return [h('span', 'dq-lb', label), h('span', cls || '', text)];
  }
  // 核定時數欄（2026-12-15 表格版）：只換顯示，數字就是這個人那顆主要按鈕會核定的時數（沒有＝—）；sub＝右上角原本的字（核定通過、已核定…）放在數字下面
  const hoursShown = (p) => { if (p.status === 'done') return p.hours; const a = Array.isArray(p.actions) && p.actions.length ? mainAction(p) : null; return a && a.hours != null ? a.hours : p.hours; };
  function hrsEl(p, sub, manual) {
    const d = h('div', 'dq-hrs');
    const v = manual ? null : hoursShown(p);
    if (!manual) d.append(h('b', 'dq-hv', v == null || v === '' || Number.isNaN(Number(v)) ? '—' : String(C.round2(v))));
    if (sub) d.append(h('div', 'dq-mright', sub));
    return d;
  }
  const recentShown = (p) => !!U(p.key).recent && (p.status === 'ok' || p.status === 'abnormal');      // 已核定、只能看的人不標
  // 補單核准後打回：這個人那天被打回、還沒重核＝一定要有卡片、卡片上寫原核定說明（2026-12-17：精簡列 miniCard／ckCard 與收合的群組原本沒有，主管看不到那一行）
  const reopenNoteEl = (p) => { const ro = emp0(p).reopen; return ro ? h('div', 'dq-info du-reopen-note', roText(RT.cardText(ro), roHow(p)), { role: 'note' }) : null; };
  const reopenedOf = (list) => list.filter((p) => !!emp0(p).reopen);
  function cardEl(p) {
    const u = U(p.key);
    const c = h('div', 'dq-card' + (p.status === 'blocked' ? ' blocked' : ''), null, { 'data-key': p.key });
    const top = h('div', 'dq-ctop');
    const manual = isManual(p);
    const who = whoEl(p);
    if (!manual) who.append(h('div', 'dq-tag' + (p.status === 'blocked' ? ' blocked' : '') + ' sev' + sevOf(p) + (p.tag === C.FT8_WAIT_TAG ? ' wait' : ''), p.tag));      // wait：未滿 8 小時（待確認）用黃色、不斷行（2026-11-25 確認頁示意）；表格版標籤放在姓名下面
    top.append(who, hrsEl(p, manual ? MANUAL_TAG : '', manual));
    c.append(top);
    const tl = tlFor(p); if (tl) c.append(tl);
    const ro = reopenNoteEl(p); if (ro) c.append(ro);      // 補單核准後打回（2026-11-26 第 3 題 A）：原本核了什麼、因為哪張單回來（細調卡 single 不再寫一次）
    if (manual) return manualBody(c, p);
    // 只看重點（slim，2026-12-06 瘦身）：左欄放結論句與所有條件式提醒（全部照舊畫出來、不收起），右欄放一顆主按鈕＋「⋯」；電腦版左右並排、手機上下排。詳細模式照舊（L 就是 c）
    const slim = !st.detail;
    const L = h('div', 'dq-cleft');
    const grid = h('div', 'dq-grid');
    const chkBad = p.tag === '申請和打卡對不上' ? ' bad' : '';      // 比對結果的顏色（2026-12-15）：相符綠字、不符紅字；只看已經算好的標籤，判斷相符與否的邏輯（quick-calc）一字不動
    // 要同仁補單的那句是建議，不是同仁送的申請（2026-11-16 Eason：「申請那句話改成建議」）
    const adv = !!p.mgrNote || !!p.ft8Raw || /^(要補齊|請同仁|還沒有|要有|要補)/.test(p.note || '');      // 核定登記假別（mgrNote）也是建議，但是主管要做的事（2026-11-18）；打卡系統「正職上班日要滿 8 小時」原句（ft8Raw，2026-11-25）也放在建議框
    const noteTxt = adv ? String(p.note).replace(/^要補齊：\s*(要補)?/, '請同仁補').replace(/^要補/, '請同仁補')
      : roText(p.note, roHow(p));      // 按不到「重新核定」的人：指示句改寫或拿掉（只換畫面，p.note 不動）
    const waitLb = p.ft8Wait != null && p.tag === C.FT8_WAIT_TAG;      // 未滿 8 小時（待確認）那句是提醒，不是同仁送的申請（2026-11-25）
    const xw = !!(p.redo || p.xclash || p.halfTrip);      // 要重核、跟別家單據重疊（2026-12-10）：那句是提醒，不是同仁送的申請
    const plain = !adv && !waitLb && !xw && !/^(打卡跟核定差|班表 [\d.]+ 小時，超過)/.test(p.note || '');      // 「申請」那種：只看重點時「申請」「比對」兩行用原字併成一句（建議、提醒保留標籤與兩行，那是主管要做的事）
    if (slim && plain && (noteTxt || p.chk)) {
      const cl = h('div', 'dq-concl');
      if (noteTxt) cl.append(h('span', 'dq-cnote', noteTxt));
      if (noteTxt && p.chk) cl.append(h('span', 'dq-arrow', ' → ', { 'aria-hidden': 'true' }));
      if (p.chk) cl.append(h('span', 'dq-chk' + chkBad, p.chk));
      L.append(cl);
    } else {
      [line(adv ? '建議' : waitLb || xw || /^(打卡跟核定差|班表 [\d.]+ 小時，超過)/.test(p.note || '') ? '提醒' : '申請', noteTxt), line('比對', p.chk, 'dq-chk' + chkBad)].forEach((x) => { if (x) grid.append(...x); });
      if (adv && grid.firstChild) { grid.classList.add('adv'); timeChips(grid.childNodes[1]); }      // 建議補單：底色框＋時段做成小標籤，一眼看得出要補哪幾段（2026-11-16 Eason：更有質感、好辨識）
      if (grid.childNodes.length) L.append(grid);
    }
    if (recentShown(p)) L.append(h('div', 'dq-recent', RECENT_TEXT, { role: 'note' }));
    if (Q.overText(p)) L.append(h('div', 'du-total-over dq-over', Q.overText(p)));      // 超過單日 10 小時：紅字、不擋（2026-11-15）
    // 還沒核定、有待審單（2026-11-18 第 7、8 題）：標「有待審單：先審單再核定」，卡片直接列待審單給核准／退回（同「其他申請」那列），審完自動重新分類。
    //   按鈕已經有那張單的退回（申請和打卡對不上＝只給退回）就不重複列
    const pendList = p.hasPend && !(p.actions || []).some((a) => a.id === 'reject') ? reqShown(st.pending).filter((it) => it.date === st.date && Q.keyOf(it) === p.key && !st.handled.has(hid(it)) && Q.reqDecidable(it, canWriteRow)) : [];
    if (p.pendNote) L.append(h('div', 'dq-pendnote', p.pendNote, { role: 'note' }));
    if (pendList.length) { const box = h('div', 'dq-pendreqs'); pendList.forEach((it) => box.append(otherReqEl(it))); L.append(box); }
    const decA = pendList.length ? null : (p.actions || []).find((a) => a.decide);      // 「核准單，核定」：卡片上沒列待審單，試算框照那張單畫
    const decIt = decA ? reqShown(st.pending).find((it) => String(it.id) === String(decA.decide.id) && (!decA.decide.store || !it.store || it.store === decA.decide.store)) : null;
    const decOt = decIt ? otBoxEl(h, decIt.ot_check) : null;
    if (decOt) L.append(decOt);
    const pend = st.pending.filter((it) => it.date === st.date && Q.keyOf(it) === p.key && !st.handled.has(hid(it)) && it.attach_id && Q.reqDecidable(it, canWriteRow) && !pendList.includes(it));      // 不能審的單（含自己的）伺服器不給看附件，同 request.js；列在待審單裡的那張已有附件鈕
    pend.forEach((it) => L.append(attachEl(it)));
    if (u.proxied) L.append(h('div', 'dq-info', '已幫同仁開單：' + u.proxied + '。等總監在「申請審核」核准後，再回來核定。'));
    if (u.msg) L.append(h('div', 'dq-msg bad', u.msg, { role: 'alert' }));
    const acts = p.actions.filter((a) => !((u.proxied || u.proxyMaybe) && a.id === 'proxy'));
    const askA = u.ask ? p.actions.find((a) => a.id === u.ask) : null;
    const askCards = askA && !askA.reasonTitle && u.askCards && u.askCards.length ? u.askCards : null;
    if (askA && askCards) {                                   // 每張卡跟核定差超過 30 分鐘（2026-11-16 Eason）：每張卡各選一個原因，全選好就核定
      const box = h('div', 'dq-cardask');
      box.append(h('div', 'dq-ask', '打卡跟核定差超過 30 分鐘，每張卡選一個原因（會留在核定紀錄）'));
      const picks = u.picks || (u.picks = {});
      fillReasonDefault(picks, askCards.length, reasonDefault(), (i) => !!u['other' + i]);      // 考勤第 4 批 A03：原因先帶最常用的那個（還沒選、也不是「其他」的卡才帶；主管可以改）
      askCards.forEach((cd, i) => {
        const row = h('div', 'dq-cardrow');
        row.append(h('div', 'dq-cardlab', cardLabel(cd)));
        const chips = h('div', 'dq-chips');
        Q.REASONS.concat(['其他']).forEach((r) => {
          const on = r === '其他' ? u['other' + i] : picks[i] === r;
          const b = btn('dq-chip' + (on ? ' on' : ''), r, () => {
            if (r === '其他') { u['other' + i] = true; picks[i] = (u['otherText' + i] || '').trim(); }
            else { u['other' + i] = false; picks[i] = r; }
            render();
          });
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
          chips.append(b);
        });
        row.append(chips);
        if (u['other' + i]) {
          const inp = h('input', 'dq-reason', null, { type: 'text', maxlength: '40', placeholder: '這張卡的原因（必填）', 'aria-label': cardLabel(cd) + ' 的原因' });
          inp.value = u['otherText' + i] || ''; inp.oninput = () => { u['otherText' + i] = inp.value; picks[i] = inp.value.trim(); goBtn.disabled = !askCards.every((x, j) => picks[j]); };
          row.append(inp);
        }
        box.append(row);
      });
      const ready = askCards.every((x, j) => picks[j]);
      const goBtn = btn('dq-act primary', ready ? askA.label.replace('（選原因）', '') : '每張卡都選好原因才能核定', () => act(p, askA, { reason: cardReasonText(askCards, askCards.map((x, j) => picks[j])) }));
      goBtn.disabled = !ready || st.busy;
      box.append(goBtn, btn('dq-cancel', '取消', () => { u.ask = null; render(); }));
      L.append(box);
      if (L !== c) c.append(L);
      return c;
    }
    if (askA) {                                               // 核定和打卡差 30 分鐘以上：選一個原因就完成
      L.append(h('div', 'dq-ask', askA.reasonTitle || '和打卡差 30 分鐘以上，選一個原因就完成'));
      const chips = h('div', 'dq-chips');
      (askA.reasons || Q.REASONS).forEach((r) => chips.append(btn('dq-chip', r, () => act(p, askA, { reason: r }))));
      chips.append(btn('dq-chip', '其他', () => { u.other = !u.other; render(); }));
      L.append(chips);
      if (u.other) {
        const row = h('div', 'dq-inrow');
        const inp = h('input', 'dq-reason', null, { type: 'text', maxlength: '100', placeholder: '原因（必填）', 'aria-label': '核定和打卡不同的原因' });
        inp.value = u.otherText || ''; inp.oninput = () => { u.otherText = inp.value; };
        row.append(inp, btn('dq-chip-go', '確定', () => { const t = (u.otherText || '').trim(); if (!t) { u.msg = '請寫原因'; render(); return; } act(p, askA, { reason: t }); }));
        L.append(row);
      }
      L.append(btn('dq-cancel', '取消', () => { u.ask = null; u.other = false; render(); }));
      if (L !== c) c.append(L);
      return c;
    }
    if (u.rejecting) {
      const inp = h('input', 'dq-reason', null, { type: 'text', maxlength: '100', placeholder: '退回理由（必填，會原文給同仁看）', 'aria-label': '退回理由' });
      inp.value = u.reason || ''; inp.oninput = () => { u.reason = inp.value; };
      L.append(inp);
    }
    if (u.proxyOpen && !u.locked && !empOf(p.key)?.redo?.locked && Q.proxyAllowed(empOf(p.key))) {      // 離職隔天起的列（B4，2026-12-17）、薪資鎖月（沒有送出鈕）都不畫代開表單
      const a = p.actions.find((x) => x.id === 'proxy');
      const box = h('div', 'dq-proxy');
      box.append(h('div', 'dq-ask', '主管幫同仁開單（超過 4 天或沒綁 LINE 時可用）。幫同仁開的單要由總監核准。'));
      const tripKind = !!a && a.kindDef === 'trip';      // 出差班的代開：多一個單別下拉（出差單／忘打卡單），預設出差單
      const asTrip = tripKind && (u.pk || 'trip') === 'trip';
      if (tripKind) {
        const ks = h('select', 'dq-pkind', null, { 'aria-label': '單別' });
        [['trip', '出差單'], ['miss', '忘打卡單']].forEach(([v, t]) => { const o = h('option', null, t, { value: v }); ks.append(o); });
        ks.value = u.pk || 'trip'; ks.onchange = () => { u.pk = ks.value; render(); };
        box.append(ks);
      }
      const mk = (cls, label, key) => { const w = h('label', 'dq-tm'); w.append(h('span', null, label)); const i = h('input', cls, null, { type: 'time' }); i.value = u[key] || ''; i.oninput = () => { u[key] = i.value; }; w.append(i); return w; };
      if (asTrip) {
        const hr = h('input', 'dq-ph', null, { type: 'number', step: '0.25', min: '0.25', max: '24', placeholder: '出差時數', 'aria-label': '出差時數' });
        hr.value = u.ph || ''; hr.oninput = () => { u.ph = hr.value; };
        const pl = h('select', 'dq-ppl', null, { 'aria-label': '出差地點' });
        [['', '出差地點'], ...sortUnits(TRIP_PLACES).map((v) => [v, v]), [TRIP_OTHER, '其他（自己填）']].forEach(([v, t]) => pl.append(h('option', null, t, { value: v })));
        pl.value = u.ppl || ''; pl.onchange = () => { u.ppl = pl.value; render(); };
        box.append(hr, pl);
        if (u.ppl === TRIP_OTHER) { const po = h('input', 'dq-ppo', null, { type: 'text', maxlength: '40', placeholder: '其他地點（例如：廠商）', 'aria-label': '其他出差地點' }); po.value = u.ppo || ''; po.oninput = () => { u.ppo = po.value; }; box.append(po); }
      } else {
        if (a && a.missType !== 'out') box.append(mk('dq-pa', a.missType === 'both' ? '實際上班' : '補上班卡', 'pa'));
        if (a && a.missType !== 'in') box.append(mk('dq-pb', a.missType === 'both' ? '實際下班' : '補下班卡', 'pb'));
      }
      const why = h('input', 'dq-reason', null, { type: 'text', maxlength: '100', placeholder: '原因（必填）', 'aria-label': '幫開單的原因' });
      why.value = u.pwhy || ''; why.oninput = () => { u.pwhy = why.value; };
      box.append(why);
      L.append(box);
    }
    const row = h('div', 'dq-acts');
    const list = acts.slice();
    if (canWait(p) && !list.some((a) => a.id === 'wait')) list.splice(list.findIndex((a) => a.id === 'skip') >= 0 ? list.findIndex((a) => a.id === 'skip') : list.length, 0, { id: 'wait', label: '請同仁補單，先放到「等同仁補單」', primary: false });
    if (!list.some((a) => a.id === 'full')) list.push({ id: 'full', label: '手動修改', primary: false });
    // 表格版（2026-12-15）：主要按鈕（淡藍）與「退回」（白底）留在外面，「手動修改」改成最右欄的文字連結，其餘（退回單以外的現行按鈕、請同仁補單、先跳過、認定曠職、幫同仁開單…）收進「更多」。
    //   現行有的按鈕一顆不少、文字不變；退回理由欄、幫開單欄開著時（u.rejecting／u.proxyOpen）整排照舊攤開，免得「確定退回」「送出」找不到
    const shownActs = list.filter((a) => !actHidden(a));
    const fullA = shownActs.find((a) => a.id === 'full');
    const mainA = shownActs.find((a) => a.id !== 'full' && a.id !== 'reject');
    const rejA = shownActs.find((a) => a.id === 'reject');
    const inner = shownActs.filter((a) => a !== fullA);
    const fold = !u.rejecting && !u.proxyOpen && inner.some((a) => a !== mainA && a !== rejA);
    const moreRow = fold ? h('div', 'dq-morelist', null, { id: 'dqMore-' + String(p.key).replace(/[^\w-]/g, '_') }) : null;
    const mkBtn = (a) => {      // 隱藏「請同仁補單」「先跳過」：所有卡片狀態的動作列都從這裡畫（HIDE_ACTS）；只剩手動修改也照常顯示
      let label = a.id === 'full' ? fullLabel(a, p) : a.label;
      if (a.id === 'reject' && u.rejecting) label = '確定退回';
      if (a.id === 'proxy' && u.proxyOpen) label = '送出（幫同仁開單，等總監審核）';
      const b = btn('dq-act ' + (a.primary ? 'primary' : 'ghost') + (a.id === 'full' ? ' dq-finebtn' : '') + (a.id === 'kz' ? ' dq-kz' : '') + (a.id === 'reject' ? ' dq-rej' : ''), label, () => act(p, a));
      if (a.disabled) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }      // 認定曠職：同仁還在自補期限內是灰的（第 4 題 A）
      return b;
    };
    const outer = fold ? inner.filter((a) => a === mainA || a === rejA) : inner;
    if (rejA && outer.includes(rejA)) row.append(mkBtn(rejA));
    if (fold) { const mb = btn('dq-more', '更多', () => { u.more = !u.more; render(); }, { 'aria-label': '更多', title: '更多（其他處理方式）', 'aria-expanded': u.more ? 'true' : 'false', 'aria-controls': moreRow.id }); row.append(mb); inner.filter((a) => a !== mainA && a !== rejA).forEach((a) => moreRow.append(mkBtn(a))); }
    outer.filter((a) => a !== rejA).forEach((a) => row.append(mkBtn(a)));
    if (u.rejecting) row.append(btn('dq-cancel', '先不退回', () => { u.rejecting = false; u.msg = ''; render(); }));
    if (u.proxyOpen) row.append(btn('dq-cancel', '先不開單', () => { u.proxyOpen = false; u.msg = ''; render(); }));
    if (fullA) { const fc = h('div', 'dq-fcol'); fc.append(mkBtn(fullA)); c.append(fc); }
    const bot = h('div', 'dq-cbot' + (u.rejecting || u.proxyOpen ? ' dq-cbot-open' : '')); bot.append(L, row); c.append(bot); if (fold && u.more) c.append(moreRow);
    if (fineShown(p.key)) { const f = fineEl(p); if (f) c.append(f); }
    return c;
  }
  // 「到完整頁核對／補單」改成「細調」；已經展開的寫「收起細調」
  function fullLabel(a, p) {
    if (fineShown(p.key)) return '收起';
    if (!manualOk(p)) return '查看明細';      // 只能看的人也會看到列回待處理的已核定列（曠職後又有打卡或單、要重核）：點開是唯讀卡
    const l = String(a.label || '');
    if (Q.approveOnly(empOf(p.key))) return '手動修改';      // 離職同仁可核到完：不能幫同仁開單（2026-11-23）
    return /^手動修改/.test(l) ? l : /補單/.test(l) ? '手動修改（幫同仁開單或改單）' : '手動修改';
  }
  // 能不能「請同仁補單」：缺卡、缺單、排休有打卡、送出前檢查說要補齊（今天還沒下班、等上層審核這種不是缺單，不給）
  function canWait(p) {
    if (st.waits === null || !canWriteRow('hours', p.empId, p.store)) return false;
    if (Q.approveOnly(empOf(p.key))) return false;      // 離職同仁可核到完的列：只給核定，不給等補單（伺服器照擋，2026-11-23）
    if ((empOf(p.key) || {}).approved) return false;      // 已核定的人：頁面記著核定前的「要補齊」也不給「請同仁補單」（2026-11-23）
    if (p.status !== 'abnormal' && p.status !== 'blocked') return false;
    if (/今天還沒下班|跨夜班還沒下班|等上層審核/.test(p.tag || '')) return false;
    if (U(p.key).needMgr && !U(p.key).need) return false;      // 只差核定登記假別（主管在手動修改裡登記）：不是同仁補單（2026-11-18）
    const e = empOf(p.key);
    const rq = e ? reqsFor(e, st.date, st.appr) : [];
    if (rq.some((r) => r.pending)) return false;      // 同仁已經送了單在等審：該做的是審單，不是等補單
    if (rq.length && !U(p.key).need) return false;      // 單已經核准（例：忘打卡單），送出前檢查也沒說還要補：問題不是缺單
    if ((p.actions || []).some((a) => a.id === 'proxy') || /超過 \d+ 天|沒綁 LINE|代開要用個人帳號/.test(p.note || '')) return false;      // 超過 4 天或沒綁 LINE：同仁自己補不了單，該做的是代開（門市帳號要改用個人帳號），不是等
    return !!U(p.key).need || /少打卡|少上班卡|少下班卡|沒有打卡|排休有打卡|未符合|要補/.test((p.tag || '') + (p.note || ''));
  }
  const sevOf = (p) => { const e = empOf(p.key); return T.severity(p.tag, e ? modelOf(e, st.date, st.appr) : null); };
  function tlFor(p) {
    const e = empOf(p.key); if (!e) return null;
    const m = modelOf(e, st.date, st.appr);
    const w = h('div', 'dq-tlw');
    w.append(timelineEl(m, p.name + ' ' + (p.planText || '') + ' ' + (p.punchText || ''), st.range && st.emps.includes(e) ? true : !st.detail, st.range && st.emps.includes(e) ? st.range : null));      // 全店共用同一條時間軸（2026-12-15）
    const pt = p.punchText || (e.segments && e.segments.length ? e.segments.map(C.segmentText).join('、') : '');
    if (!pt) { const t = h('div', 'dq-tltxt'); t.append(h('span', null, '沒有打卡')); w.append(t); }
    // 別家這天的出差／請假單（2026-12-10，design §4）：灰字一行一張；已核定的卡跟核定時段重疊＝紅字（還沒核定的重疊已寫在卡片提醒，這裡只列灰字）
    XT.docLines(e, e.approved && !p.xclash ? (e.approved.periods || []) : [], st.date).forEach((x) => w.append(h('div', 'dq-xdoc' + (x.red ? ' red' : ''), x.text)));      // 打卡時間標在時間軸上（2026-11-16）、班表寫在姓名右邊（2026-11-16 Eason：省版面）
    const nt = Q.nightNoteOf({ emp: e, segs: e.segments, reqs: st.appr[p.key] || [], brk: brkOf(e), date: st.date }); if (nt) w.append(h('div', 'dq-xdoc dq-night', nt));      // 系統從 23:59 起算（2026-12-29）
    return w;
  }
  // 姓名列：姓名、支援標籤、班表時段（2026-11-16 Eason：「班表顯示的位置移到姓名的右側」）。.dq-name 只放姓名，測試與讀螢幕照舊
  function whoEl(p, where) {
    const box = h('div', 'dq-who');
    const nm = h('div', 'dq-name', p.name); box.append(nm);
    const e = empOf(p.key); const sup = e && supportTag(e); if (sup) box.append(sup);
    const lt = e && Q.leftTag(e); if (lt) box.append(h('span', 'dq-lefttag', lt));      // 離職隔天起、只能看（2026-11-22 Eason 第 4 題）：「已離職 M/D」
    if (where && S.all && e && (e.storeName || e.store)) box.append(h('span', 'du-where', e.storeName || e.store, { 'data-where': e.store || '' }));      // 全部門市：寫是哪一家店
    if (e) box.append(h('span', 'dq-plantxt', p.planText ? '班表 ' + p.planText.replace(/^班表\s*/, '') : (e.plan && e.plan.work === false ? '班表 排休' : '沒有班表')));
    return box;
  }
  // 摘要列、已核定與只能看的人（精簡卡：時間軸＋細調）
  function miniCard(p, right) {
    const c = h('div', 'dq-card dq-mini', null, { 'data-key': p.key });
    const top = h('div', 'dq-ctop');
    const manual = isManual(p);
    const who = whoEl(p, true);
    if (p.status === 'ok' && !manual) (p.warn || []).forEach((x) => who.append(h('span', 'dq-warn', x)));      // 核定通過的人遲到、早退標籤（原本在名單上，展開成列後放姓名下面）
    top.append(who, hrsEl(p, manual ? MANUAL_TAG : (right || ''), manual));
    c.append(top);
    const tl = tlFor(p); if (tl) c.append(tl);
    { const rn = reopenNoteEl(p); if (rn) c.append(rn); }      // 補單核准後打回：精簡列也寫原核定說明
    if (manual) return manualBody(c, p);
    if (recentShown(p)) c.append(h('div', 'dq-recent', RECENT_TEXT, { role: 'note' }));
    if (p.status === 'ok' && p.ft8Pass) c.append(h('div', 'dq-ft8pass', p.ft8Pass));
    if (p.redoNote) c.append(h('div', 'dq-redo', p.redoNote, { role: 'note' }));      // 要重核但薪資已鎖定（2026-12-10）：照已核定，寫鎖月那句
    if (p.kzMarked && p.note) c.append(h('div', 'dq-kznote', roText(p.note, roHow(p))));      // 已認定曠職（句 14）      // 這家自己不滿 8、打卡系統檢查通過（2026-11-25 第 4 題）；其他人這張卡照舊、不多這一行
    const lv = Q.leftView(empOf(p.key));      // 離職隔天起：不給「手動修改（重新核定）」，用既有的「查看明細」
    const fc = h('div', 'dq-fcol');
    // 已核定／未出勤、但不在你的核定工時名單（例：支援門市那筆店長核完，原單位主管只能看）：卡片本來就唯讀，按鈕寫「查看明細」
    fc.append(btn('dq-act ghost dq-finebtn', fineShown(p.key) ? '收起' : (lv || p.status === 'readonly' || ((p.status === 'done' || p.status === 'absent') && !manualOk(p)) ? '查看明細' : p.status === 'done' ? '手動修改（重新核定）' : p.status === 'absent' ? '補請假或出差' : '手動修改'), () => goFull(p)));
    c.append(fc);
    if (p.status === 'ok') {      // 表格版：這個人單獨核定的鈕收進「⋯」（一鍵核定在這組標題右側），點開在列下面展開
      const u = U(p.key), more = h('div', 'dq-morelist', null, { id: 'dqMore-' + String(p.key).replace(/[^\w-]/g, '_') });
      more.append(btn('dq-act primary', '核定 ' + C.round2(mainAction(p).hours != null ? mainAction(p).hours : p.hours) + ' 小時', () => act(p, Object.assign({}, mainAction(p), { label: '' }))));
      const mb = btn('dq-more', '更多', () => { u.more = !u.more; render(); }, { 'aria-label': '更多', title: '更多（其他處理方式）', 'aria-expanded': u.more ? 'true' : 'false', 'aria-controls': more.id });
      fc.append(mb);
      if (u.more) c.append(more);
    }
    if (fineShown(p.key)) { const f = fineEl(p); if (f) c.append(f); }
    return c;
  }
  // 灰色「檢查中」群組（2026-11-18 Eason 開工確認，docs/approve-once/）：會被打卡系統檢查結果影響的人先放這裡，不顯示班表時數、核定鈕停用，手動修改照常
  const CK = { lv: ['等假別額度', '這幾位有請假，假別額度還在跟打卡系統確認，確認完就能核定'], run: ['檢查中', '正在跟打卡系統確認時數，確認完會自動分到下面各區'], pre: ['待檢查', '讀到最新資料後會跟打卡系統確認時數，確認完會自動分到下面各區'], err: ['還沒檢查', '讀不到最新資料，還沒跟打卡系統確認，時數先不顯示'] };
  function ckCard(p, word) {
    const c = h('div', 'dq-card dq-mini dq-ckcard', null, { 'data-key': p.key });
    const top = h('div', 'dq-ctop');
    const manual = isManual(p);
    top.append(whoEl(p, true), (() => { const d = h('div', 'dq-hrs'); d.append(manual ? h('div', 'dq-mright', MANUAL_TAG) : h('span', 'dq-ckmark', word)); return d; })());
    c.append(top);
    const tl = tlFor(p); if (tl) c.append(tl);
    { const rn = reopenNoteEl(p); if (rn) c.append(rn); }
    if (manual) return manualBody(c, p);
    const go = btn('dq-act primary', word + '…', () => {}); go.disabled = true;
    const fc = h('div', 'dq-fcol');
    fc.append(btn('dq-act ghost dq-finebtn', fineShown(p.key) ? '收起' : '手動修改', () => goFull(p)));
    c.append(fc);
    const row = h('div', 'dq-acts two'); row.append(go); c.append(row);
    if (fineShown(p.key)) { const f = fineEl(p); if (f) c.append(f); }
    return c;
  }
  function ckBox(list, phase, go) {      // go（A22）：{ n, fn }＝檢查中也能一鍵核定（這一組可一鍵的總人數）；沒給＝照舊停用
    const [word, sub] = CK[phase];
    const box = h('div', 'dq-ckbox');
    const t = h('div', 'dq-cktop');
    t.append(h('b', null, word + ' ' + list.length + ' 人'), h('span', 'dq-sub' + (phase === 'run' ? ' dq-checking' : ''), sub));      // .dq-checking：既有 e2e 用它等檢查跑完
    const names = h('div', 'dq-names');
    list.forEach((p, i) => { if (i) names.append('、'); names.append(h('span', 'dq-nm', p.name)); });
    const all = h('button', 'dq-ckall', word + '…', { type: 'button' }); all.disabled = true;
    if (go && go.n > 0) { all.textContent = st.progress || '一鍵核定 ' + go.n + ' 人'; all.disabled = !!st.busy || !!go.off; if (go.off) all.textContent = '有門市讀不到，先重新載入'; all.onclick = go.fn; }
    const showOk = st.detail || st.okOpen;
    box.append(t, names, all, btn('dq-okopen', showOk ? '收起逐筆' : '展開逐筆看時間軸', () => { st.okOpen = !showOk; if (st.detail && !st.okOpen) { st.detail = false; modePut(false); } render(); }, { id: 'dqCkOpen' }));
    return { box, cards: showOk ? list.map((p) => ckCard(p, word)) : [] };
  }
  // 檢查讀不到、等太久：灰組解散、照班表分類，寫一行說明（2026-11-18）
  function ckFailEl() {
    const box = h('div', 'dq-ckfail', null, { role: 'status', id: 'dqCkFail' });
    box.append(h('span', null, st.ckFail === 'slow' ? '打卡系統檢查超過 ' + Math.round(CHECK_WAIT_MS / 1000) + ' 秒還沒回來，下面先照班表分類、顯示班表時數；檢查回來會自動更新，按核定時打卡系統也會再檢查，沒過的會列出原因'
      : '這次沒跟打卡系統檢查成功，下面先照班表分類、顯示班表時數；按核定時打卡系統會再檢查，沒過的會列出原因'));
    if (st.ckFail === 'fail') box.append(btn('dq-ckretry', '再檢查一次', () => { if (!st.busy && !st.checking) startCheck(st.tok); }, { id: 'dqCkRetry' }));
    return box;
  }
  // 時間軸顏色說明（2026-11-15 Eason：「班別的時段要有顏色說明，避免主管看不懂」）
  // 表頭：同仁｜全店共用的時間刻度（範圍＝當天所有人最早到最晚，跨夜會延伸；數字只畫這一次）｜核定時數｜（手動修改）
  function axisEl(range) {
    const r = range || st.range, ax = h('div', 'dq-ax');
    ax.append(h('div', null, '同仁'));
    const tk = h('div', 'dq-axt', null, { 'aria-hidden': 'true' });
    if (r) for (let t = r.from; t <= r.to; t += r.step) {
      const hh = Math.floor(t / 60), i = h('i', t === r.from ? 'f' : t + r.step > r.to ? 'l' : '', (t === 1440 && r.to > 1440 ? '隔天 ' : '') + (hh % 24) + ':00');      // 跨夜：午夜那一格標「隔天」，免得 0:00 看不出是哪一天
      i.style.left = ((t - r.from) / (r.to - r.from) * 100).toFixed(2) + '%'; tk.append(i);
    }
    ax.append(tk, h('div', 'dq-axh', '核定時數'), h('div'));
    return ax;
  }
  // 顏色說明放在表格下方，只列當天畫面上有出現的；另留「全部顏色」（點了展開完整 14 項，#dqLegend）
  const LG_FOR_DEV = { extra: 'tl-extra', otok: 'tl-otok', ot: 'tl-ot', trip: 'tl-trip', missok: 'tl-missok', miss: 'tl-miss', short: 'tl-short', leave: 'tl-leave', comp: 'tl-comp', rest: 'tl-rest', trippend: 'tl-lg-pend', leavepend: 'tl-lg-pend', comppend: 'tl-lg-pend' };
  function legendNowEl() {
    if (!st.date || !st.people.length) return null;
    const used = new Set();
    st.emps.forEach((e) => { const m = modelOf(e, st.date, st.appr); if (m.plan.length) used.add('tl-lg-plan'); if (m.punch.length || m.open.length) used.add('tl-punch'); if ((m.away || []).length) used.add('tl-away'); if (m.forms.some((f) => f.pending)) used.add('tl-lg-pend'); m.devs.forEach((d) => { if (LG_FOR_DEV[d.kind]) used.add(LG_FOR_DEV[d.kind]); }); });
    const box = h('div', 'dq-lgnow', null, { 'aria-label': '時間軸顏色說明' });
    LG_ALL.filter(([cls]) => used.has(cls)).forEach(([cls, t]) => { const it = h('span', 'dq-lgi'); it.append(h('i', 'dq-sw ' + cls, null, { 'aria-hidden': 'true' }), h('span', null, t)); box.append(it); });
    const lg = btn('dq-lgbtn', '全部顏色', () => { st.legendOpen = !st.legendOpen; render(); }, { id: 'dqLgBtn', 'aria-expanded': String(st.legendOpen), 'aria-controls': 'dqLegend' }); lg.disabled = false;
    box.append(lg);
    const wrap = h('div', 'dq-lgwrap'); wrap.append(box); if (st.legendOpen) wrap.append(legendEl());
    return wrap;
  }
  const LG_ALL = [['tl-lg-plan', '班別（班表）'], ['tl-punch', '出勤'], ['tl-away', '在別店打卡（由那家店核定）'], ['tl-extra', '班表外多做（沒超過 8 小時，不用單）'], ['tl-otok', '加班（有單）'], ['tl-ot', '加班沒單（要補單）'],
    ['tl-trip', '出差'], ['tl-missok', '忘打卡（已補單）'], ['tl-miss', '忘打卡（還沒補單）'], ['tl-short', '遲到、早退、缺勤'], ['tl-leave', '請假'], ['tl-comp', '補休'], ['tl-rest', '兩段班中間的空檔'], ['tl-lg-pend', '斜線＝單還在審']];
  function legendEl() {
    const box = h('div', 'dq-legend', null, { id: 'dqLegend', 'aria-label': '時間軸顏色說明' });
    [['tl-lg-plan', '班別（班表）'], ['tl-punch', '出勤'], ['tl-away', '在別店打卡（由那家店核定）'], ['tl-extra', '班表外多做（沒超過 8 小時，不用單）'], ['tl-otok', '加班（有單）'], ['tl-ot', '加班沒單（要補單）'],
      ['tl-trip', '出差'], ['tl-missok', '忘打卡（已補單）'], ['tl-miss', '忘打卡（還沒補單）'], ['tl-short', '遲到、早退、缺勤'], ['tl-leave', '請假'], ['tl-comp', '補休'], ['tl-rest', '兩段班中間的空檔'], ['tl-lg-pend', '斜線＝單還在審']].forEach(([cls, t]) => {
      const it = h('span', 'dq-lgi'); it.append(h('i', 'dq-sw ' + cls, null, { 'aria-hidden': 'true' }), h('span', null, t)); box.append(it);
    });
    return box;
  }
  function summaryEl(s, gray, phase) {
    const box = h('div', 'dq-sum');
    const tile = (k, v, cls) => { const t = h('div', 'dq-sumt' + (cls ? ' ' + cls : '')); t.append(h('div', 'dq-sumk', k), h('div', 'dq-sumv', v)); box.append(t); };
    const hs = T.hoursSummary(st.emps.map((e) => modelOf(e, st.date, st.appr)));
    tile('要你處理', (s.abnormal.filter((p) => !gray.has(p.key)).length + s.blocked.length) + ' 人', 'bad');      // 灰組（檢查中）的人還不知道要不要處理，不算
    if (st.waits !== null) tile('等同仁補單', st.waits.length + ' 筆', 'warn');
    tile('可一鍵核定', gray.size && phase ? CK[phase][0] : s.ok.filter((p) => !gray.has(p.key)).length + ' 人', 'ok');      // 檢查中不寫人數（2026-11-18）
    tile('排班工時｜實際工時｜請假時數', C.round2(hs.plan) + '｜' + C.round2(hs.work) + '｜' + C.round2(hs.leave) + ' 小時');      // 2026-11-17 Eason 改名；排班扣班內休息分鐘
    return box;
  }
  function waitSection() {
    const ws = (st.waits || []).filter((w) => !(w.date === st.date && st.people.some((p) => p.key === Q.keyOf(w) && p.status === 'done')));
    if (!st.detail && !ws.length) return null;      // 只看重點：0 筆整塊不顯示，有單才出現（內容照舊）
    const sec = h('div', 'dq-waits');
    sec.append(h('div', 'dq-sec muted', '等同仁補單 ' + ws.length + ' 筆'));
    if (!ws.length) { sec.append(h('div', 'dq-done', '沒有在等同仁補的單。在等同仁補單的人會放在這裡，同仁補好單、核准後會回到上面讓你核定。')); return sec; }
    ws.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((w) => {
      const row = h('div', 'dq-wait', null, { 'data-key': Q.keyOf(w), 'data-date': w.date });
      const ok = arrived(w);
      const t = h('div', 'dq-wtop');
      t.append(h('b', null, (w.emp_name || w.emp_id) + (w.storeName ? '・' + w.storeName : '')), h('span', 'dq-rd', C.shortDate(w.date)), h('span', 'dq-wtag' + (ok ? ' ok' : ''), ok ? '單送來了' : '等同仁補單'));
      row.append(t, h('div', 'dq-rs', w.what || ''), h('div', 'dq-wby', (w.by_name || '') + ' ' + String(w.created_at || '').slice(5, 16).replace('T', ' ') + ' 記下'));
      const acts = h('div', 'dq-acts two');
      acts.append(btn('dq-act ' + (ok ? 'primary' : 'ghost'), ok ? '去核定' : '看那天', () => { cancelSyncWaits(); st.openKey = Q.keyOf(w); gotoDate(w.date); }));
      if (w.can_cancel !== false) acts.append(btn('dq-act ghost', '不等了', () => cancelWait(w)));
      row.append(acts);
      sec.append(row);
    });
    return sec;
  }
  // 看證明（同申請審核的「看附件」：line_hub_attach_get）
  function attachEl(it) {
    const wrap = h('div', 'dq-attwrap');
    const b = h('button', 'dq-att', '📎 看附件（同仁上傳的證明）', { type: 'button' });
    b.onclick = async () => {
      b.disabled = true; b.textContent = '載入中…';
      try {
        const r = await call('line_hub_attach_get', { attach_id: it.attach_id, store: it.store });
        const mime = String(r.mime || ''), data = String(r.data || '');
        if (!data) throw new Error('empty');
        b.remove();
        if (/^image\/(png|jpe?g|gif|webp|heic|heif)$/i.test(mime)) { const img = h('img', 'dq-img', null, { alt: it.name + ' 的申請附件' }); img.src = 'data:' + mime + ';base64,' + data; wrap.append(img); }
        else { const a = h('a', 'dq-file', mime.toLowerCase() === 'application/pdf' ? '下載附件（PDF）' : '下載附件（格式無法預覽，下載後用對應的程式開）', { download: 'attachment.' + (mime.toLowerCase() === 'application/pdf' ? 'pdf' : 'bin') }); a.href = 'data:' + (mime.toLowerCase() === 'application/pdf' ? mime : 'application/octet-stream') + ';base64,' + data; wrap.append(a); }
      } catch (e) { b.disabled = false; b.textContent = '附件讀不到，再試一次'; }
    };
    wrap.append(b);
    return wrap;
  }
  function otherReqEl(it) {
    const k = hid(it);
    const c = h('div', 'dq-rq', null, { 'data-id': String(it.id) });
    const t = h('div', 'dq-rtop');
    t.append(h('b', null, it.name), h('span', 'dq-rk ' + (REQ_CLS[it.kind] || ''), C.REQ_KIND_LABEL[it.kind] || it.kind), h('span', 'dq-rd', C.shortDate(it.date)));
    c.append(t, h('div', 'dq-rs', (it.summary || '') + (it.reason ? '\n原因：' + it.reason : '')));
    const ot = otBoxEl(h, it.ot_check); if (ot) c.append(ot);
    if (it.attach_id) c.append(attachEl(it));
    if (st.reqMsg[k]) c.append(h('div', 'dq-msg bad', st.reqMsg[k], { role: 'alert' }));
    const rej = st.reqReject[k];
    if (rej && rej.open) {
      const inp = h('input', 'dq-reason', null, { type: 'text', maxlength: '100', placeholder: '退回理由（必填，會原文給同仁看）', 'aria-label': '退回理由' });
      inp.value = rej.text || ''; inp.oninput = () => { rej.text = inp.value; };
      c.append(inp);
    }
    const row = h('div', 'dq-acts two');
    row.append(btn('dq-req-ok primary', '核准', () => decideReq(it, 'approve')),
      btn('dq-req-no ghost', rej && rej.open ? '確定退回' : '退回', () => {
        if (!rej || !rej.open) { st.reqReject[k] = { open: true, text: '' }; render(); return; }
        if (!(rej.text || '').trim()) { st.reqMsg[k] = '請寫退回理由'; render(); return; }
        decideReq(it, 'reject', rej.text.trim());
      }));
    c.append(row);
    return c;
  }

  function render() {
    if (!live()) return;
    const keepScroll = window.scrollY;
    if (!st.busy) clearHoldMsgs();      // 一鍵核定做完（或換畫面）：卡片上「前一筆還在處理中」的紅字不留（驗收 C）
    root.innerHTML = '';
    const stale = (!!st.peekAt && (st.loading || !!st.error)) || (st.loading && !!st.leaveWait);      // 正在顯示上次資料（或名單到了、假別額度還沒到）
    const s = st.loading && !stale ? null : secs();
    // 頁首一排（2026-12-15 重新設計）：門市｜‹ 日期 ›｜還剩 N 人沒核定｜本月還有 N 天沒核定｜（⋯）｜操作手冊。三顆膠囊拿掉；「顏色說明」移到表格下方；只看重點／全部展開與工時合計收進「⋯」
    //   這一排放在 ctx.barEl（index.js 先放好的頁首，每次重畫整排重放），沒有 barEl（單獨呼叫）就放在自己裡面
    st.range = st.date && st.emps.length ? sharedRange(st.emps.map((e) => modelOf(e, st.date, st.appr))) : null;      // 全店共用時間軸的範圍（當天所有人最早到最晚）
    const head = ctx.barEl || h('div', 'dq-head');
    head.innerHTML = ''; head.className = 'du-hdr dq-head dq-headslim';
    const hl = h('div'); hl.append(h('div', 'dq-store', S.all ? '全部門市' : (S.meta && S.meta.label) || (ctx.session && ctx.session.name) || ''), h('div', 'dq-title', st.date ? Q.dayLabel(st.date, todayNow()) : '考勤管理'));
    const seg = h('div', 'dq-mode', null, { role: 'group', 'aria-label': '顯示方式' });
    [['只看重點', false], ['全部展開', true]].forEach(([t, d]) => { const b = btn('dq-modeb', t, () => { if (st.detail === d) return; st.detail = d; st.headMore = false; modePut(d); st.ui && Object.values(st.ui).forEach((u) => { u.fold = false; }); render(); }, { 'aria-pressed': String(st.detail === d), id: d ? 'dqModeDetail' : 'dqModeSimple' }); b.disabled = false; seg.append(b); });
    const leftEl = h('div', 'dq-left', st.date && s ? '還剩 ' + s.left + ' 人沒核定' : '');
    const slim = !st.detail;      // 只看重點＝瘦身版（2026-12-06 Eason 選設計 A）；全部展開＝每個人的手動修改都攤開
    root.classList.toggle('dq-slim', slim); root.classList.add('dq-tbl');
    hl.className = 'dq-hleft'; hl.querySelector('.dq-store').classList.add('dq-sr');
    if (ctx.storeEl) { const sn = ctx.storeEl.querySelector('.du-store1n'); if (sn && S.meta && S.meta.label) sn.textContent = S.meta.label; head.append(ctx.storeEl); }
    else head.append(h('div', 'du-store1', S.all ? '全部門市' : (S.meta && S.meta.label) || (ctx.session && ctx.session.name) || ''));
    head.append(navEl(), hl.querySelector('.dq-title'), leftEl, pendEl, h('span', 'du-hsp'));
    const moreB = btn('dq-hmore', '⋯', () => { st.headMore = !st.headMore; render(); }, { id: 'dqHeadMore', 'aria-label': '更多', title: '更多（顯示方式、工時合計）', 'aria-expanded': String(st.headMore), 'aria-controls': 'dqHeadMenu' }); moreB.disabled = false;
    head.append(moreB);
    if (EMBED) head.append(guideEl());
    head.append(hl.querySelector('.dq-store'));
    { const menu = h('div', 'dq-hmenu', null, { id: 'dqHeadMenu' });      // 收著時用 hidden（不顯示、讀螢幕也略過），不是不畫
      menu.hidden = !st.headMore;
      menu.append(seg);
      if (st.date && s) {
        const hs = T.hoursSummary(st.emps.map((e) => modelOf(e, st.date, st.appr)));
        const wt = h('div', 'dq-hmw'); wt.append(h('span', 'dq-sumk', '排班工時｜實際工時｜請假時數'), h('span', 'dq-sumv', C.round2(hs.plan) + '｜' + C.round2(hs.work) + '｜' + C.round2(hs.leave) + ' 小時'));
        menu.append(wt);
      }
      head.append(menu); }
    if (!ctx.barEl) root.append(head);
    root.append(rejectBar((date) => gotoDate(date)));      // 背景送出被打卡系統退回的（考勤副本，2026-11-14）
    root.append(reoEl, retEl);      // 補單後打回（2026-11-26）、人資退回（舊畫面搬來，2026-11-15）；本月待核定提醒已放進頁首
    retPanel.paint(); reoPanel.paint();      // 說明行照目前名單能不能核再判一次（2026-12-28）
    if (st.loading && !stale) { root.append(h('div', 'card du-center', st.slowLoad ? (st.roSeen ? '還在讀取：這天的資料比較舊，要直接向打卡系統讀，最多約 15 秒…' : '還在讀取：這天的資料 Mac mini 沒有存，要直接向打卡系統讀，最多約 15 秒…') : '載入中…', { id: 'dqLoading' })); return; }
    if (st.error && !stale) { const c = h('div', 'card'); root.append(c); failBar(c, '考勤資料', st.error, load); return; }
    if (stale) {
      root.append(h('div', 'du-stale-note', st.leaveWait && !st.peekAt ? '假別額度還在讀取，讀到後就可以核定…' : st.error ? '讀不到最新資料，下面是' + snapLabel(st.peekAt) + '的舊資料，不能核定' : '這是' + snapLabel(st.peekAt) + '的資料，正在讀取最新資料，讀到後就可以核定…', { id: 'dqStale' }));
      if (st.error) { const c = h('div', 'card'); root.append(c); failBar(c, '考勤資料', st.error, load); }
    }
    const staleFrom = root.children.length;
    let phase = !s ? '' : st.checking ? 'run' : stale ? (st.error ? 'err' : 'pre') : '';
    const gray = grayKeys(phase);
    const lvk = s ? leaveWaitKeys() : new Set();      // 有請假的人等最新假別額度（2026-11-18：額度不擋其他人）
    lvk.forEach((k) => gray.add(k));

    if (st.failed.length) failedStores(root, st.failed, load);
    { const ml = mirrorLine({ at: st.mirrorAt, stale: st.mirrorStale, ro: st.mirrorRo, feed: st.mirrorFeed, freshAt: st.freshAt, freshBusy: st.freshBusy, freshErr: st.freshErr, onFresh: freshNow, id: 'dqMirrorAt' }); if (ml) root.append(ml); }
    if (st.newerData) requestAnimationFrame(showNewer);
    if (S.leaveErr && s && leaveWaitKeys().size) {      // 額度讀不到：說清楚、可以重試（2026-11-19）
      const lb = h('div', 'du-mirror-at', '假別額度讀不到：有請假的人先不能核定 ', { id: 'dqLeaveFail', role: 'status' });
      lb.append(btn('btn ghost sm', '重試', () => { S.leave = null; S.leaveP = null; S.leaveErr = false; st.leaveLate = true; render(); const tk = st.tok; loadLeave().catch(() => null).then(() => { if (tk !== st.tok || !live()) return; st.leaveLate = false; st.fineEls = new Map(); recompute(); render(); if (S.leaveMirrorStale) revalidateSoon(tk, 0); }); }, { id: 'dqLeaveRetry' }));
      root.append(lb);
    }      // 別的原因重畫了：提示行補回來
    if (st.elsewhere.length) root.append(elsewhereCards(st.elsewhere));
    if (st.toast) root.append(h('div', 'dq-toast', st.toast, { role: 'status' }));
    if (carry.fails.length) st.failLine = [st.failLine, PREV_CARRY + carry.fails.splice(0).join('；')].filter(Boolean).join('　');      // 換門市前送出、換了才結束的那幾筆
    if (st.failLine) root.append(h('div', 'dq-fails', st.failLine, { role: 'alert' }));
    { const us = [...carry.unsure].filter(([k]) => k.startsWith(pfx())).map(([, v]) => v.label);      // 結果不確定：收起卡片、換日期再換回都還在
      if (us.length) root.append(h('div', 'dq-fails', UNSURE_LINE + us.join('、'), { id: 'dqUnsure', role: 'alert' })); }
    if (st.ckFail && st.date && s) root.append(ckFailEl());
    // ===== 一張白底表（2026-12-15 重新設計）=====
    // 欄位：同仁＋班別時段｜時間軸（全店共用一條，刻度只在表頭畫一次）｜核定時數｜手動修改。由上到下：要你處理 → 打卡和班表相符（一鍵核定在標題右側）→ 已核定 → 未出勤 → 現在不能核定 → 其他申請；0 筆的不畫。
    //   全部門市：同一張表依門市分段、共用時間軸。每個人的列、按鈕、提醒都還是原本那些（cardEl／miniCard），只換排法。
    const board = h('div', 'dq-board', null, { id: 'dqBoard' });
    const sect = (cls) => h('div', 'dq-sectn' + (cls ? ' ' + cls : ''));
    const foldHead = (key, id, text, open, extra) => {      // 收合列：同一顆切換鈕（id、展開狀態記在這台裝置都照舊），長得像表裡的一列標題
      const tg = btn('dq-toggle dq-foldtg' + (extra ? ' ' + extra : ''), null, () => {
        const on = !open;
        // 外審 B3／N3：全部展開（詳細模式）的操作跟改前一樣——其他申請獨立展開收起、已核定只動記憶體裡的狀態、現在不能核定與未出勤本來就收不起；都不改寫「只看重點」模式存在這台裝置的展開偏好
        if (st.detail) { if (key === 'req') st.showReq = on; else if (key === 'done') st.doneOpen = on; render(); return; }
        if (key === 'block') st.blockOpen = on; else if (key === 'absent') st.absentOpen = on; else if (key === 'done') st.doneOpen = on; else st.showReq = on;
        foldPut(key, on); render();
      }, { id, 'aria-expanded': String(open) });
      tg.append(h('span', null, text), h('span', null, open ? '收起' : '›')); tg.disabled = false;
      return tg;
    };
    // 全部門市：按門市分組，每家一個「一鍵核定」（第 3 項）；單一門市照舊
    const groups = [], blockedGroups = [];
    if (S.all) {
      const seen = new Map();
      st.people.forEach((p) => { const k = storeOf(p); if (!seen.has(k)) { const e = empOf(p.key); seen.set(k, { store: k, name: (e && e.storeName) || k, people: [] }); groups.push(seen.get(k)); } seen.get(k).people.push(p); });
    } else groups.push({ store: null, name: '', people: st.people });
    groups.forEach((g) => {
      const gs0 = S.all ? Q.sections(g.people) : s;
      if (S.all && !(gs0.ok.length || gs0.abnormal.length || gs0.blocked.length)) return;
      if (S.all) board.append(h('div', 'dq-grp', g.name));
      // 灰組（檢查中）：核定通過、有異常裡會被檢查影響的人，照原本順序放同一組；其他區照常、位置不動（2026-11-18）
      const ck = gs0.ok.concat(gs0.abnormal).filter((p) => gray.has(p.key));
      const gs = Object.assign({}, gs0, { ok: gs0.ok.filter((p) => !gray.has(p.key)), abnormal: gs0.abnormal.filter((p) => !gray.has(p.key)) });
      const ckLv = ck.filter((p) => lvk.has(p.key)), ckRun = ck.filter((p) => !lvk.has(p.key));      // 等假別額度的人另一組（2026-11-19）
      // A22：檢查中（run）灰組裡核定通過的人可以一起按；一鍵的人數＝這組核定通過（含灰組）；A23：全部門市只停用讀不到的那家
      const okN = UX.okAllList(gs0.ok, lvk).length, off = UX.okAllOff(st.failed, S.all, g.store);
      const go = (phase || 'run') === 'run' && ckRun.some((p) => p.status === 'ok') ? { n: okN, off, fn: () => approveAll(S.all ? g.store : undefined) } : null;
      if (ckRun.length) { const cb = ckBox(ckRun, phase || 'run', go); const sc = sect(); sc.append(cb.box, ...cb.cards); board.append(sc); }
      if (ckLv.length) { const cb = ckBox(ckLv, 'lv'); const sc = sect(); sc.append(cb.box, ...cb.cards); board.append(sc); }
      // 要你處理：依嚴重程度排（缺卡 → 缺勤沒單 → 假單對不上 → 單待審 → 加班 → 遲到；2026-11-15 開工確認），同級照原順序
      const sorted = gs.abnormal.map((p, i) => [sevOf(p), i, p]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
      if (sorted.length) {
        const sc = sect('dq-sect-todo');
        sc.append(h('div', 'dq-sec dq-sech', '要你處理 ' + sorted.length + ' 人'));
        sorted.forEach((p) => sc.append(cardEl(p)));
        board.append(sc);
      }
      if (gs.ok.length) {
        const sc = sect('dq-sect-ok');
        const ok = h('div', 'dq-okbox');
        const t = h('div', 'dq-oktop'); t.append(h('b', null, (e2eNoCore() ? '沒問題 ' : '打卡和班表相符 ') + gs.ok.length + ' 人'));
        t.append(h('span', 'dq-sub', e2eNoCore() ? '打卡和班表差在 15 分鐘內' : st.ckFail ? '照班表算的時數，還沒跟打卡系統檢查' : '打卡＋單對得上、已先跟打卡系統檢查'));      // 照線上版 1a4899a1：只看重點也顯示這句（條件、字都不變）
        const showOk = st.detail || st.okOpen;
        const names = h('div', 'dq-names');
        gs.ok.forEach((p, i) => {
          if (i) names.append('、');
          const w = p.warn || [], nm = h('span', 'dq-nm' + (w.length ? ' warn' : ''), p.name);
          w.forEach((x) => nm.append(h('span', 'dq-warn', x)));
          names.append(nm);
        });
        const okb = btn('dq-ok-all', st.progress || '一鍵核定 ' + (go ? go.n : gs.ok.length) + ' 人', () => approveAll(S.all ? g.store : undefined));      // A22：灰組裡核定通過的人一起算
        if (off) { okb.disabled = true; okb.textContent = '有門市讀不到，先重新載入'; }      // A23：全部門市只停用讀不到的那家（單一門市照舊）
        // 2026-11-14「檢查中也可以先按」已由 2026-11-18 Eason 推翻：檢查中的人在灰組、鈕停用；這裡只剩檢查完（或讀不到、等太久解散後）的人
        const okOpenB = btn('dq-okopen', showOk ? '收起逐筆' : '展開逐筆看時間軸', () => { st.okOpen = !showOk; if (st.detail && !st.okOpen) { st.detail = false; modePut(false); } render(); }, { id: 'dqOkOpen', 'aria-expanded': String(showOk) });
        t.append(okOpenB, okb);      // 一鍵核定放在這組標題右側
        ok.append(t); if (!showOk) ok.append(names);
        sc.append(ok);
        if (showOk) gs.ok.forEach((p) => sc.append(miniCard(p, '')));
        else reopenedOf(gs.ok).forEach((p) => sc.append(miniCard(p, '')));      // 收合時，被打回還沒重核的人仍要有卡片（其他人照舊只列名字）
        board.append(sc);
      }
      if (gs.blocked.length) blockedGroups.push({ name: S.all ? g.name : '', list: gs.blocked });
    });
    // 已核定的人：精簡列（時間軸＋手動修改可重新核定）。舊畫面「依日期查看、重新送出核定」搬到這裡。電腦版與手機都預設收起（點開後記在這台裝置；原型電腦版畫成攤開，見與原型不同處第 13 條）
    if (s.done.length) {
      const sc = sect('dq-sect-done');
      sc.append(foldHead('done', 'dqDoneToggle', '已核定 ' + s.done.length + ' 人', st.detail || st.doneOpen, 'dq-donetg'));
      if (st.detail || st.doneOpen) {
        sc.append(h('div', 'dq-done dq-donelist', s.done.map((p) => p.name + ' ' + C.round2(p.hours) + ' 小時').join('、')));
        s.done.forEach((p) => { const e = empOf(p.key), ap = e && e.approved; sc.append(miniCard(p, p.kzMarked ? p.tag : (ap && ap.manager_name ? ap.manager_name + '核定' : '已核定'))); });      // 已認定曠職：右上角標「曠職」（句 15）
      } else reopenedOf(s.done).forEach((p) => sc.append(miniCard(p, '已核定')));      // 被打回還沒重核的人，收合時也要有卡片
      board.append(sc);
    }
    // 未出勤（沒打卡、也沒排上班）：一行列姓名與原因；要核整天請假或出差按「補請假或出差」展開（舊畫面有列，要能在手動修改核整天請假或出差；2026-11-15 e2e 抓到新頁漏了）
    const absent = st.people.filter((p) => p.status === 'absent');
    if (absent.length) {
      const sc = sect('dq-sect-abs');
      const ln = h('div', 'dq-absline');
      const absOpen = st.detail || st.absentOpen, mob = isMobile();      // 手機（≤860px）預設收起：只有「未出勤 N 人　展開」，姓名與原因點開才有；電腦版一行列姓名與原因
      const absWord = absent.some(manualOk) ? '補請假或出差' : '查看明細';      // 整區都是只能看的人＝沒有可以補的
      ln.append(h('b', null, '未出勤 ' + absent.length + ' 人'));
      if (!mob || absOpen) ln.append(h('span', 'dq-absnames', absent.map((p) => { const e = empOf(p.key); return p.name + ' ' + (e && e.plan && e.plan.work === false ? '排休' : '沒有班表'); }).join('、')));
      const tg = foldHead('absent', 'dqAbsentToggle', mob ? (absOpen ? '收起' : '展開') : absWord, absOpen, 'dq-abstg'); tg.querySelector('span:last-child').remove();
      if (mob) tg.setAttribute('aria-label', absWord);
      if (!st.detail) ln.append(tg);      // 全部展開：改前沒有這顆鈕（內容本來就攤開），不畫按了不會動的鈕
      sc.append(ln);
      if (st.detail || st.absentOpen) { sc.append(h('div', 'dq-sec muted', absent.some(manualOk) ? '沒打卡、沒排上班；要核整天請假或出差按手動修改' : '沒打卡、沒排上班')); absent.forEach((p) => sc.append(miniCard(p, '未出勤'))); }
      else reopenedOf(absent).forEach((p) => sc.append(miniCard(p, '未出勤')));      // 被打回還沒重核的人，收合時也要有卡片
      board.append(sc);
    }
    if (st.waits !== null && st.date) { const ws = waitSection(); if (ws) board.append(ws); }
    if (blockedGroups.length) {      // 現在不能核定：收成一列（有人時字用深色提醒），點了展開，展開後內容照現行
      const nb = blockedGroups.reduce((n, g) => n + g.list.length, 0);
      const sc = sect('dq-sect-blk');
      if (st.detail) sc.append(h('div', 'dq-sec muted', '現在不能核定 ' + nb + ' 人'));      // 全部展開：改前這一行是純標題、內容攤開、沒有收合鈕（二修 #3：不畫按了不會動的「收起」）
      else sc.append(foldHead('block', 'dqBlockToggle', '現在不能核定 ' + nb + ' 人', st.blockOpen, 'dq-foldwarn'));
      if (st.detail || st.blockOpen) blockedGroups.forEach((g) => { if (g.name) sc.append(h('div', 'dq-grp', g.name)); g.list.forEach((p) => sc.append(cardEl(p))); });
      board.append(sc);
    }
    if (s.readonly.length) { const sc = sect(); sc.append(h('div', 'dq-sec muted', '只能看 ' + s.readonly.length + ' 人（不在你的核定名單）')); s.readonly.forEach((p) => sc.append(miniCard(p, '只能看'))); board.append(sc); }
    const tail = [];      // 表格後面的說明列（已處理、取消跳過、全部核完、今天的出勤…）
    const doneBits = s.skipped.map((p) => p.name + ' 先跳過').concat(st.extra);
    if (doneBits.length) tail.push(h('div', 'dq-done', '已處理：' + doneBits.join('、')));
    if (st.reopenNote) {      // 補單核准後打回（2026-11-26）：第 2 句＋「去核定這天」（那天就是畫面這天時按鈕不出現）
      const rn = st.reopenNote, box = h('div', 'dq-info du-reopen-done', null, { role: 'status' });
      box.append(h('div', null, rn.text));
      if (rn.date !== st.date) { const b = btn('btn sm du-reopen-go', RT.GO_TEXT, () => { st.reopenNote = null; pick(rn.date, rn.key); }); b.disabled = st.busy; box.append(b); }
      tail.push(box);
    }
    if (s.skipped.length) tail.push(btn('dq-unskip', '取消跳過 ' + s.skipped.length + ' 人，重新顯示', () => { skipDel(s.skipped.map((p) => skipKey(st.date, p.key))); recompute(); render(); }));
    if (st.manual && st.date && !s.left && !doneBits.length && !s.readonly.length && !s.done.length) tail.push(h('div', 'dq-done', '這天沒有要處理的人'));
    if (!st.date && !st.failed.length && !st.capped) {
      // 月初：上個月的待核定還在讀、讀不到、或讀回來還有——都不能只說「都核定完了」（2026-11-20 驗收）；有人先跳過時照舊那句
      let pk = '', pn = 0;
      if (!st.skipN) {
        if (S.pendPrevWait) pk = 'wait';
        else if (S.pendPrevFail) pk = 'miss';
        else if (S.pendPrev) { pn = C.pendGroups(S.pend || [], it => canWriteRow('hours', it.emp_id, it.store)).mine.filter(g => String(g.date).slice(0, 7) === S.pendPrev).length; if (pn) pk = 'has'; }
      }
      const note = C.prevNoteText(pk, pn);
      if (pk === 'wait' || pk === 'has') tail.push(h('div', 'dq-prevnote', note, { role: 'status' }));
      else { tail.push(h('div', 'dq-alldone', Q.allDoneText(st.skipN))); if (pk === 'miss') tail.push(h('div', 'dq-prevnote', note, { role: 'status' })); }
      if (st.todayView) tail.push(todaySection());
    }
    if (st.capped) tail.push(h('div', 'dq-done', '還有更早的日期沒看完，按上方「前一天」繼續'));

    // 其他申請：沒有掛在今天卡片上的待審申請（0 筆不畫）
    const onCard = new Set(st.people.filter((p) => ['ok', 'abnormal', 'blocked'].includes(p.status)).map((p) => p.key));
    const others = st.pending.filter((it) => !it.self && !st.handled.has(hid(it)) && !(it.date === st.date && onCard.has(Q.keyOf(it))) && !(it.date < todayNow() && canWriteRow('hours', it.emp_id, it.store)) && Q.reqDecidable(it, canWriteRow));      // 過去日期、可核工時的人：申請要連同工時一起在那天的卡片處理，不能只核准申請
    if (others.length) {
      const sc = sect('dq-sect-req');
      sc.append(foldHead('req', 'dqReqToggle', '其他申請 ' + others.length + ' 筆', st.showReq));      // 詳細模式也看 st.showReq（改前行為：可獨立展開收起）
      if (st.showReq) others.forEach((it) => sc.append(otherReqEl(it)));
      board.append(sc);
    }
    if (board.children.length) {
      board.prepend(axisEl());
      root.append(board);      // 表放在提醒列（資料更新時間、額度讀不到、失敗名單…）後面、其他說明前面
      const lg = legendNowEl(); if (lg) root.append(lg);
    }
    root.append(...tail);

    const foot = h('div', 'dq-foot');
    // 舊畫面只留系統管理員當緊急備用，到 FULL_UNTIL 為止（2026-11-15 Eason 定 14 天）
    if (ctx.session && ctx.session.role === 'admin' && todayNow() <= FULL_UNTIL) {
      const fl = h('button', 'dq-fulllink', '舊畫面（管理員緊急備用，' + C.shortDate(FULL_UNTIL) + ' 下架）', { type: 'button', id: 'dqFullLink' });
      fl.disabled = st.busy;      // 核定進行中不離開，免得看不到失敗名單
      fl.onclick = () => { if (st.date) S.date = st.date; S.dqFull = true; ctx.rerender(); };
      foot.append(fl);
    }
    root.append(foot);
    if (stale) [...root.children].slice(staleFrom).forEach((el) => { el.inert = true; el.classList.add('dq-stale'); });
    if (st.holds.size) st.holdRendered = true;
    holdMark();      // 處理中（一次只處理一筆）：日期列以外 inert、上方一行；沒在處理就確定都拿掉
    window.scrollTo(0, keepScroll);
    if (st.fineNew.length) {      // 這次重畫新開的細調卡：一起送檢查（卡片已經放回畫面上了）
      const list = st.fineNew.splice(0), date = st.date;
      // checkCards 會把卡片暫時搬進自己的盒子：先記下原本的位置，檢查送出後放回去
      const spots = list.map((c) => [c, c.parentNode, c.nextSibling]);
      checkCards(list, date, () => live() && st.date === date);
      spots.forEach(([c, par, nx]) => { if (par) par.insertBefore(c, nx); });
    }
    if (st.anchor) {      // 按「更新」之後幾秒內（檢查結果回來還會重畫）：正在看的那張卡留在畫面同一個位置（2026-11-19）
      const an = st.anchor, c = Date.now() < an.until ? root.querySelector('.dq-card[data-key="' + (window.CSS && CSS.escape ? CSS.escape(an.key) : an.key) + '"]') : null;
      if (c) window.scrollTo(0, window.scrollY + c.getBoundingClientRect().top - an.top); else st.anchor = null;
    }
    if (st.scrollTo) { const k = st.scrollTo; st.scrollTo = null; const c = root.querySelector('.dq-card[data-key="' + (window.CSS && CSS.escape ? CSS.escape(k) : k) + '"]'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'start' }); }
  }

  // 人資退回、本月待核定提醒：舊畫面搬來（2026-11-15），點名字跳到那天並打開那個人的細調
  const pendEl = h('div', 'dq-pend'), retEl = h('div', 'dq-ret'), reoEl = h('div', 'dq-reopen');
  const pick = (date, key) => { cancelSyncWaits(); st.openKey = key; gotoDate(date); };      // 點名字跳到別的同仁：正在等的取消（#354）
  const pendPanel = pendingPanel(pendEl, pick);
  // 本月待核定提醒在新頁預設只留一行（2026-11-15）：點標題展開名單，詳細模式一律展開
  pendEl.classList.add('fold');
  pendEl.addEventListener('click', (e) => { if (e.target.closest('.du-pa-title')) { pendEl.classList.toggle('fold'); } });
  const dayCan = () => st.people.some(manualOk);      // 當天名單有沒有一列是他能核的（彙總框說明行用）
  const retPanel = returnsPanel(retEl, pick, (date) => { if (date === st.date) load(); }, live, dayCan);
  const reoPanel = reopensPanel(reoEl, pick, live, dayCan);      // 補單核准後打回（2026-11-26 第 3 題 A）：沒有就整塊不畫
  // 申請審核按了「去核定這天」（補單核准後打回，2026-11-26）：直接看那天、打開那位同仁
  if (S.goReopen) { const g = S.goReopen; S.goReopen = null; st.manual = g.date; st.openKey = Q.keyOf({ store: g.store || '', emp_id: g.emp_id }); }
  // 細調裡送出核定成功（或背景送出被退回）：重讀這天、收起細調，名單照新的狀態重分
  root.addEventListener('emp-approved', (e) => {
    const d = e.detail || {}, key = Q.keyOf({ store: d.store || '', emp_id: d.emp_id });
    if (d.queued) {      // 細調裡背景送出（考勤副本）：這張細調卡要留著接背景結果（被退回會在卡上標紅、給重新載入），不重建
      const emp = empOf(key);
      if (emp) emp.approved = { approved_hours: d.hours, status_text: '送出中', manager_name: '', periods: d.periods || [], queued: true };
      st.fine.add(key); U(key).fold = false; st.doneOpen = true;
      retPanel.load(); reoPanel.load();
      st.toast = '已核定 ' + ((emp || {}).name || '') + '，正在背景送到打卡系統';
      recompute(); render(); return;
    }
    retPanel.load(); reoPanel.load();
    if (pendDrop(d)) pendPanel.draw();
    // 前景送出成功（2026-11-23）：馬上把這個人標成已核定、清掉頁面記著的舊檢查結果，不等重讀；事件帶的是後端實際接受並回傳的核定內容（approve.js 的 res），不從畫面反推。
    // 重讀失敗、或讀到核定前的副本時也維持已核定（guardApproved）；重讀成功且資料確實較新才以重讀為準
    const ap = d.approved && typeof d.approved === 'object' && d.approved.approved_hours !== undefined ? Object.assign({}, d.approved) : null;      // 回應內容不足以更新卡片（沒有 approved_hours）：下面不走 mini 快路徑，照原本重讀（2026-11-24 驗收 B）
    { const emp = empOf(key);
      if (emp && ap) {
        emp.approved = ap;
        noteApproved(d.date, emp, ap);
        Object.assign(U(key), { pass: null, cards: null, need: '', needMgr: '', failed: '', failedDiff: false, pre: false });
        recompute();
      } }
    st.toast = '已核定 ' + ((empOf(key) || {}).name || '') + '（手動修改送出）';
    (st.okMsgs || (st.okMsgs = [])).push(st.toast);      // 放開時若排了換日期，新畫面上方照樣寫「已核定」（2026-11-24 驗收 D）
    carry.unsure.delete(pfx() + d.date + '|' + key);      // 這位同仁之後核定成功：不再是結果不確定
    // 核定成功後的重讀（直接問打卡，最多約 15 秒）拿著「處理中」（holdOn）：回來、而且主管至少看了 1.2 秒結果，才放開、收起這張卡、照新資料重建或換天。
    // 這段時間整頁不能做下一筆（不會拿核定前的版本再送，也不會在下一筆送出途中換天）。tk：這一次載入的頁面；處理中不會重新載入，頁面被整個換掉（換門市）才會不一樣
    // mini 店（回應帶 mini:true，2026-11-24 #382 第五版）：核定由 mini 判、mini 寫，回應就是核定的正本；寫回 Google 中位數 15 秒，這時直接問 Google 只會讀到核定前的列，
    //   重讀換不到新版本號（同一位同仁再送，伺服器在寫回前回「資料更新中」、寫回後比版本擋下），所以不重讀、不等 1.2 秒，照本機已核定的內容（上面 emp.approved）馬上重建並放開。
    //   別的同仁的版本不受這一筆影響。沒帶 mini（google 模式的店）照原本：重讀完才放開
    const tk = st.tok, owner = { reread: key }, mini = !!(ap && ap.mini === true), t0 = Date.now();
    holdOn(owner, true);
    (st.rereading || (st.rereading = new Set())).add(key);      // 這段時間若要重建這張細調卡（例如額度晚到），版本還是核定前的：先不建（fineEl）
    let rereadFail = false;
    // 等同仁補單清單（duty_wait_list）不在放開前等（獨立審查第 5 條：它卡住會讓整頁一直處理中）：讀到再重畫
    // 送出途中換了門市（這一頁已經被換掉）：不重讀。讀回來的沒有地方可放，而且這時用的是切換後那一家的身分；新頁面自己讀（2027-01-01）
    const reread = mini || !shown() ? Promise.resolve() : reconcile(true, tk).then(() => { loadWaits().then(() => { if (live() && root.isConnected && tk === st.tok && !st.busy) { recompute(); render(); } }); }).catch(() => { rereadFail = true; });      // 讀不到（逾時、連不上、沒有名單）：照樣放開，上方寫出來
    Promise.all([reread, new Promise((r) => setTimeout(r, mini ? 0 : 1200))]).then(() => {
      st.rereading.delete(key);
      const here = live() && root.isConnected && tk === st.tok;
      if (here) {
        st.fine.delete(key); st.fineEls.delete(key);
        if (rereadFail) st.failLine = REREAD_FAIL;
        else if (!mini) { const p0 = pfx() + st.date + '|'; for (const [k, v] of [...carry.unsure]) if (k.startsWith(p0) && v.at < t0) carry.unsure.delete(k); }      // 直接問打卡讀到這天最新的：只清這次重讀開始之前加入的（獨立審查第 2 條）
      }
      if (!holdOff(owner, here) && here) { if (st.holds.size) st.advAfter = true; else afterChange(); }      // 放開時有排好的換日期就照那個換，不再自動換天；別的一筆還拿著就交給最後放開的人
    });
  });
  // 細調裡送出被薪資鎖月擋下（前景失敗、背景被退回）：名單也照一鍵核定被擋的做法，這個人列在「現在不能核定」，不留在核定通過／已核定（送出中）
  root.addEventListener('emp-pay-locked', (e) => {
    const d = e.detail || {}, key = Q.keyOf({ store: d.store || '', emp_id: d.emp_id });
    if (d.date !== st.date) return;
    const emp = empOf(key);
    if (emp && emp.approved && emp.approved.queued) { emp.approved = null; st.toast = ''; dropApproved(key); }      // 背景送出中的假結果拿掉；原本就核定過的（重新核定被擋）照舊列在已核定
    U(key).locked = d.msg; U(key).fold = false; st.fine.add(key);      // 細調留著：卡片上的紅字原因還在
    recompute(); render();
  });
  carry.ping = () => { if (live() && root.isConnected && !st.loading) render(); };      // 換門市前的那一筆在這一頁開了之後才結束：失敗原因寫上來
  root.addEventListener('duty-reload-day', () => { if (!st.busy || st.holds.size) load(); });      // 處理中：load 排到放開那一刻（以最後一次按的為準）
  root.addEventListener('duty-manual-cancel', (e) => { const d = e.detail || {}; closeFine(Q.keyOf({ store: d.store || '', emp_id: d.emp_id })); });      // 手動區的「取消手動修改，回到系統建議」
  root.addEventListener('hr-returned', () => retPanel.load());
  // e2e（mod_duty_interleave）讀頁面狀態用：不改任何東西。pend＝還掛著的協調旗標（全部送出、重讀都結束後應該是空的）
  root.__dqDebug = () => ({ date: st.date, manual: st.manual, navAfter: st.navAfter, loading: !!st.loading, busy: !!st.busy, vers: Object.fromEntries((st.emps || []).map((e) => [Q.keyOf(e), String(e.ver || '')])),
    pend: [st.holds.size && 'holds', st.navAfter && 'navAfter', st.busy && 'busy', (st.rereading && st.rereading.size) && 'rereading'].filter(Boolean) });
  render();
  // 上一頁（離開考勤管理、換門市之前）送出的核定還在路上：先等它回來再讀，畫面才看得到那一筆的結果（2026-11-23）；等的時候一樣是「處理中」
  { const prev = writesSettled(), owner = { prevWrites: true };
    if (prev) { holdOn(owner, true); prev.then(() => { if (!holdOff(owner, true)) load(); }); }
    else load(); }      // load() 會順便讀上方兩個提醒
  // 頁面回到前景：台北日期變了、或離開超過 5 分鐘就重新載入（資料與「昨天」都會更新）
  const onVis = () => {
    if (!live()) { document.removeEventListener('visibilitychange', onVis); return; }
    if (document.visibilityState !== 'visible' || st.busy || st.loading) return;
    if (todayNow() !== st.loadedToday || Date.now() - st.loadedAt > 5 * 60 * 1000) load();
  };
  document.addEventListener('visibilitychange', onVis);
}

// 舊畫面（完整頁）上的「回到一頁核定」：手機才有
export function backBar(ctx) {
  const wrap = h('div', 'dq-back');
  const b = h('button', 'btn ghost sm', '回到新畫面', { type: 'button', id: 'duQuickBack' });
  b.onclick = () => { S.dqFull = false; ctx.rerender(); };
  wrap.append(b);
  return wrap;
}
