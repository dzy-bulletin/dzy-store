// 自動排班：前端狀態與呼叫。每次修改後整包重讀（伺服器回來的就是最新的檢查結果與版本；存檔回應直接附上，不用再讀一次），不在前端自己拼。
import { api } from '../../js/api.js';
import { periodOf, todayTaipei, shiftPeriod, parseLabel } from './period.js';
import { LEAVES } from './rules.js';
import { createPeriodCache, cacheGet, cachePut, cacheClear, noteAction, prefetch, serial } from './pcache.js';
import { startTiming } from './timing.js';
import { pendingCells, optimisticCell } from './autosave.js';

export const S = { key: null, period: null, data: null, loading: null, sel: null, view: null, day: null, msg: '', err: '', annual: undefined, annualP: null };

/** 能不能排班（hr-move-spec §3、§10.1-2）：只有個人登入且是本店店長同等職、人資主管、管理員（scheduleAdmin）；門市帳號與其他看得到的主管都只能看。伺服器另外擋（schedule.js mod()），這裡只決定畫面 */
export const canEdit = (ses) => !!(ses && ses.person && ses.scheduleAdmin);

const PC = createPeriodCache();      // 期別快取（pcache.js，S14）：整包班表，切回去不用再讀
const PEND = pendingCells();         // 樂觀更新還沒回來的格子（autosave.js，排班批次 2・B1）
/** 換上伺服器那一包：S.raw＝原樣（快取裡也是原樣）、S.data＝疊上還沒回來的格子（畫面用） */
function setData(D) { S.raw = D || null; S.data = PEND.apply(D || null); }
export function reset(key) {
  cacheClear(PC); PEND.clear(); S.raw = null;
  S.key = key; S.nav = null; S.period = null; S.data = null; S.loading = null; S.sel = null; S.view = null; S.day = null; S.msg = ''; S.err = ''; S.msgNotes = null; S.goTab = null;
  S.annual = undefined; S.annualP = null; S.ckOpen = false; S.noteSel = null;      // 排班前檢查清單的展開狀態、打開中的備註框都不跨店
}
/** 剩餘特休（薪資系統，{emp_id: 天}）：班表畫好後另外抓、抓到再重畫；整個登入期間抓一次，抓不到就不顯示（2026-10-12 Eason） */
export function loadAnnual(rerender) {
  if (S.annual !== undefined || S.annualP) return;
  const k = S.key;
  S.annualP = call('annual').then((r) => { if (S.key !== k) return; S.annual = (r && r.annual) || null; S.annualP = null; if (S.annual) rerender(); },
    () => { if (S.key === k) { S.annual = null; S.annualP = null; } });
}
export const call = (action, body) => { noteAction(action); return api('POST', '/m/schedule/' + action, body || {}); };      // 寫入一送出，所有期別的快取作廢（pcache.js）

export function defaultPeriod() {
  const p = periodOf(todayTaipei());
  return p || 'T00';
}
export function movePeriod(k) {
  const n = parseLabel(S.period) + k;
  if (n < 0) return;
  S.period = shiftPeriod(S.period, k);
  setData(cacheGet(PC, S.period));      // 讀過、還沒過期、之後沒有寫入過的期別直接拿來畫（0 等待、沒有請求）；沒有就 null，畫面照舊去讀
  S.nav = startTiming('period:store', { hit: !!S.data });      // 計時到畫完為止（index.js 畫完收尾）
  S.sel = null; S.day = null; S.noteSel = null; S.ckOpen = false;   // 換期：備註框不跟過去、清單回到預設收合（2026-10-27 補審）
  if (S.data) prefetchNeighbors();
}
const fetchPeriod = async (period) => {
  const d = await call('load', { period });
  if (d && d.shifts) d.shifts.sort(byShiftName);   // 班別一律照名稱 A、B、C 排（C、C2、C3、D、D1…；2026-10-31 Eason：下方說明、下拉選單都照這個順序）
  return d;
};
/** 前後各一期背景預讀（pcache.js prefetch）：只補還沒有的、一個一個讀 */
function prefetchNeighbors(delay) {
  const p = S.period, k = S.key;
  if (!p) return;
  const ps = [shiftPeriod(p, 1)];
  if (parseLabel(p) >= 1) ps.push(shiftPeriod(p, -1));
  prefetch(PC, ps, fetchPeriod, () => S.key === k && S.period === p, delay);
}
export async function load() {
  if (!S.period) S.period = defaultPeriod();
  const period = S.period;
  const pr = fetchPeriod(period); const g = PC.gen;      // 發出請求之後立刻記下世代：回來前若有寫入，這包就不放進快取
  const D = await pr;
  cachePut(PC, period, D, g);
  setData(D);
  prefetchNeighbors();
  return S.data;
}
/** 帶版本的修改：成功後重讀；別人剛改過（CONFLICT）時也重讀並提示。
 *  寫入排隊（排班批次 1・S12，2026-12-02）：一次只送一筆、依序送，每一筆「送出時」才取上一筆回來的新版本——指定休假連點時，前一筆還沒回來、下一筆帶舊版本自己撞自己（近 30 天 22 次 CONFLICT，全部是同一秒內連點）。
 *  前面那筆失敗不會卡住後面的（各自成功或失敗）。 */
const writeQ = serial();
// 還在排隊或送出中的寫入（第 1 輪補修，2026-12-03）：鎖定、自動排班、清空這一期要等它們都回來再做（board.js settle）；換店、離開頁面前也要等／提示
let inflight = 0, lastW = Promise.resolve();
export const savesPending = () => inflight > 0;
/** 等排隊中的寫入全部回來（等的時候又有新的也一起等） */
export async function writesIdle() { while (inflight > 0) await lastW.then(() => {}, () => {}); }
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('beforeunload', (e) => { if (inflight > 0) { e.preventDefault(); e.returnValue = ''; } });      // 還沒送出的格子關掉頁面就沒了：瀏覽器問一下
export function mutate(action, body) {
  const period0 = S.period, ver0 = S.data && S.data.meta ? S.data.meta.version : undefined;
  inflight++;
  const p = writeQ(() => mutateNow(action, body, period0, ver0));
  lastW = p;
  p.then(() => { inflight--; }, () => { inflight--; });
  return p;
}
async function mutateNow(action, body, period0, ver0) {
  try {
    const period = period0 || S.period;
    const version = S.data && S.data.period === period && S.data.meta ? S.data.meta.version : ver0;      // 現在畫面上這期的版本（前一筆剛存完的新版本）；畫面已換期就用排隊當下的
    const pr = call(action, Object.assign({ period, version, withLoad: true }, body || {})); const g = PC.gen;
    const r = await pr;
    if (r && r.load && r.load.meta && r.load.period === period) {   // 伺服器存完順便回整包班表（2026-11-02），少等一趟網路；沒附就照舊自己讀
      const D = r.load; delete r.load;
      if (D.shifts) D.shifts.sort(byShiftName);
      cachePut(PC, period, D, g);
      if (S.period === period) { setData(D); prefetchNeighbors(1500); }
    } else if (S.period === period) await load();
    return r;
  } catch (e) {
    if (e.code === 'CONFLICT' || e.code === 'LOCKED') { try { await load(); } catch (e2) { /* 留原畫面 */ } }
    throw e;
  }
}

/** 門市存一格（排班批次 2・B1 樂觀更新）：本機先把格子改掉（呼叫端接著重畫就看得到），寫入照 mutate 排隊在背景送；
 *  回來後畫面換成伺服器那一包（含最新規則檢查結果）；沒存成（含別人剛改過 CONFLICT）就退回伺服器的值、照樣丟出錯誤給呼叫端顯示原因。整期操作（自動排班、清空、匯入）不走這裡、照舊等回來。 */
export function saveCellOpt(cell) {
  const period = S.period;
  const prev = S.data && S.data.period === period ? (S.data.days[cell.emp_id] || {})[cell.date] : undefined;
  const D0 = S.data && S.data.period === period ? S.data : null;
  const guoDay = !!(D0 && D0.meta && D0.meta.ptGuo && ((D0.ptGuoDays || {})[cell.emp_id] || []).includes(cell.date));      // 計時國定日：選休／例先畫成國定假日假
  const id = PEND.put(period, cell.emp_id, cell.date, optimisticCell(cell, prev, guoDay));
  if (S.raw && S.raw.period === period) S.data = PEND.apply(S.raw);
  const fin = () => { PEND.done(period, cell.emp_id, cell.date, id); if (S.raw && S.raw.period === S.period) S.data = PEND.apply(S.raw); };
  return mutate('saveDays', { cells: [cell] }).then((r) => { fin(); return r; }, (e) => { fin(); throw e; });
}

const DUTY_KEY = 'dzystore_dutyok';
export const dutyFlag = () => { try { return sessionStorage.getItem(DUTY_KEY) || ''; } catch (e) { return ''; } };
export const setDutyFlag = (v) => { try { if (v) sessionStorage.setItem(DUTY_KEY, v); else sessionStorage.removeItem(DUTY_KEY); } catch (e) { /* 無痕模式 */ } };

export const WD = ['日', '一', '二', '三', '四', '五', '六'];
export const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
export const hm = (min) => { const h = Math.floor(min / 60), r = min % 60; return r ? `${h}:${String(r).padStart(2, '0')}` : String(h); };
export const DAY_LABEL = { R: '例', H: '休' };
export const byShiftName = (a, b) => String(a.name || '').replace(/班$/, '').localeCompare(String(b.name || '').replace(/班$/, ''), 'en', { numeric: true }) || String(a.id).localeCompare(String(b.id));
export const LEAVE_LABEL = Object.assign(Object.fromEntries(LEAVES), { '國': '國定' });
