// 總部自填排班：「我的班表」（同仁每期自己選班，存了就生效）與「部屬班表」（主管唯讀看部屬每一期）。2026-11-03 起四週一期、不用核准。
// 規格 docs/schedule-hq/spec.md §3、§5、§10.1。資料一律整包重讀（selfLoad 回來的就是最新的狀態、版本與檢查結果），畫面不自己拼。
import { esc, busy, confirmBox } from '../../js/ui.js';
import { timeText, shiftCode } from './hours.js';
import { call, serial, calHtml, resultsHtml, issueMap, cellOptions, cellOfValue, valueOfCell, secondHtml, isExt, md, defaultSelfPeriod, WD, noRHAt, ptNoRHKind } from './hq.js';
import { weekday, periodOf, periodNo, periodStart, periodEnd, periodDates, shiftPeriod, parseLabel, diffDays, todayTaipei, addDays } from './period.js';
import { canEdit } from './state.js';
import { kindBox, bindKind } from './fixed.js';
import { moduleResetKey } from '../../js/auth.js';
import { createPeriodCache, cacheGet, cachePut, cacheClear, prefetch } from './pcache.js';
import { onPick, saveNotice, markFails } from './autosave.js';
import { startTiming } from './timing.js';
import { saveBlockOn } from './rules.js';
import { rosterNotesHtml } from './cleared.js';

const DIR_NOTE = '總監的班表由系統從管理系統的總監名單自動帶入：週六休息日、週日例假、國定假日、其他平日出差（只顯示，不算工時）。';
export const H = { key: null, period: null, data: null, loading: null, who: null, emp: null, sel: null, shEdit: null, shErr: '', msg: '', err: '', list: null, listAt: 0, listLoading: null, stMsg: '', stErr: '' };
const HC = createPeriodCache();      // 期別快取（pcache.js，S14）：切回去、背景預讀好的那一期不用再讀
const NOTICE = saveNotice();      // 存檔失敗提示（連點時不被下一格的「已存」蓋掉，autosave.js）
const enqueue = serial();      // 存檔排隊（S12/S13）：選了就存之後連續點格子，一筆一筆依序送、每筆用上一筆回來的新版本
export function resetSelf(key) { cacheClear(HC); Object.assign(H, { key, period: null, data: null, loading: null, who: null, emp: null, sel: null, shEdit: null, shErr: '', msg: '', err: '', list: null, listAt: 0, listLoading: null, stMsg: '', stErr: '', nav: null }); }

async function load() {
  if (!H.period) H.period = defaultSelfPeriod();
  let p = H.period, pr = call('selfLoad', { period: p }), g = HC.gen;      // 發出請求之後立刻記世代：回來前有寫入就不放進快取
  let d = await pr;
  const lo = d.mode_from ? periodOf(d.mode_from) : null;
  if (lo && parseLabel(H.period) < parseLabel(lo)) { H.period = p = lo; pr = call('selfLoad', { period: p }); g = HC.gen; d = await pr; }       // 起用日以前的期別不在這套排班
  H.data = d;
  cachePut(HC, p, d, g);
  prefetchSelf(d, 400);
  return d;
}
/** 期別可切的範圍（head 的上一期／下一期鈕與背景預讀共用）：最早起用那期、最晚下一期 */
function boundsOf(D) {
  const n = parseLabel(H.period);
  return { n, lo: D.mode_from ? parseLabel(periodOf(D.mode_from)) : Math.max(1, n - 1), hi: Math.max(1, periodNo(todayTaipei()) || 0) + 1 };
}
/** 前後各一期背景預讀（只在能切的範圍內） */
function prefetchSelf(D, delay) {
  const { n, lo, hi } = boundsOf(D), p = H.period, k = H.key, ps = [];
  if (n + 1 <= hi) ps.push(shiftPeriod(p, 1));
  if (n - 1 >= lo) ps.push(shiftPeriod(p, -1));
  prefetch(HC, ps, (x) => call('selfLoad', { period: x }), () => H.key === k && H.period === p, delay);
}
/** 存完同一趟附回來的整包（S11）：換成畫面資料並放進快取；沒附（舊伺服器）就照舊自己讀 */
async function takeLoad(r, period, g) {
  const D = r && r.load; if (r) delete r.load;
  if (D && D.period === period && H.period === period) { H.data = D; cachePut(HC, period, D, g); prefetchSelf(D, 1500); }
  else if (H.period === period) await reload();
}
const say = (m, isErr) => { H.msg = isErr ? '' : m; H.err = isErr ? m : ''; H.shErr = ''; };
const reload = async () => { H.data = null; await load(); };

/** 期別切換（兩個分頁共用；2026-11-03 起四週一期）：最早起用那期、最晚下一期 */
function head(D, title, extra) {
  const { n, lo, hi } = boundsOf(D);
  const start = periodStart(H.period), end = periodEnd(H.period);
  return `<div class="card sc-head"><div class="sc-period"><button type="button" class="btn ghost sm" id="hqPrev" aria-label="上一期" ${n <= lo ? 'disabled' : ''}>‹</button>
    <div><b id="hqMonth">${esc(H.period)}</b><span class="sc-range" id="hqRange">${md(start)}（日）– ${md(end)}（六）・${esc(title)}</span></div>
    <button type="button" class="btn ghost sm" id="hqNext" aria-label="下一期" ${n >= hi ? 'disabled' : ''}>›</button></div>${extra || ''}${rosterNotesHtml(D.rosterNotes, esc)}
    <div id="hqMsg" class="${H.err ? 'err' : 'okmsg'}" role="status">${esc(H.err || H.msg || '')}</div></div>`;
}
function bindMonth(ctx, el) {
  const go = (k) => { H.period = shiftPeriod(H.period, k); H.data = cacheGet(HC, H.period); H.nav = startTiming('period:hq', { hit: !!H.data }); H.sel = null; H.who = null; say(''); if (H.data) prefetchSelf(H.data, 400); ctx.rerender(); };
  const p = el.querySelector('#hqPrev'), n = el.querySelector('#hqNext');
  if (p) p.onclick = () => go(-1);
  if (n) n.onclick = () => go(1);
}

/** 資料載入外殼：沒資料先讀；讀不到顯示白話＋重新讀取 */
function shell(ctx, draw0) {
  const draw = () => { draw0(); if (H.nav) { H.nav(true); H.nav = null; } };      // 切期別計時：按下去到畫完
  if (H.data && H.data.period === H.period) return draw();
  ctx.el.innerHTML = '<div class="card"><p class="hint" style="margin:0">讀取中…</p></div>';
  if (!H.loading) H.loading = load().finally(() => { H.loading = null; });
  return H.loading.then(draw, (e) => {
    if (H.nav) { H.nav(false); H.nav = null; }
    if (!ctx.el.isConnected) return;
    ctx.el.innerHTML = `<div class="card"><div class="err" id="hqLoadErr" role="alert">${esc(e.message)}</div><button class="btn mt" id="hqRetry" type="button">重新讀取</button></div>`;
    ctx.el.querySelector('#hqRetry').onclick = () => ctx.rerender();
  });
}

// ---------------------------------------------------------------- 總部班別卡（新增、修改）
// 誰能用：能排整個總部的人（canEdit＝人資主管、管理員，放在「部屬核准」）＋總部總監 shiftAdmin（2026-10-30 Eason：hm、odir 都能新增、修改，放在「我的班表」；沒有我的班表才放部屬核准）。
// 總部班別是共用的一份清單；2026-11-09 Eason：所有總部同仁都能停用、刪除（沒用過才能刪，用過的只能停用；規則同門市「班別與設定」）。伺服器 schedule.js mod() 對 shiftAdmin 只放行 SHIFT_ACTIONS。
const allShiftsOf = (D) => D.allShifts || D.shifts;      // 舊伺服器沒有 allShifts
const stoppedOf = (s) => s.active === false || s.active === 0;
const shiftAdminOf = (ses) => !!(ses && ses.person && ses.shiftAdmin);
const shiftsInApprove = (ses) => canEdit(ses) || (shiftAdminOf(ses) && !ses.schedSelfOn);
const shiftsInSelf = (ses) => shiftAdminOf(ses) && !canEdit(ses) && !!ses.schedSelfOn;
function shiftCardHtml(D) {
  const all = allShiftsOf(D);
  const ed = H.shEdit ? all.find((s) => s.id === H.shEdit) : null;
  if (H.shEdit && !ed) H.shEdit = null;
  const desc = (s) => `<i class="hq-swatch"${/^#[0-9A-Fa-f]{6}$/.test(s.color || '') ? ` style="background:${s.color}"` : ''}></i>${esc(shiftCode(s.name))} ${esc(timeText(s))}（${s.segs ? '分段班' : `休息 ${s.break_min} 分`}）`;
  const list = all.length ? `<div class="sc-dlist" id="hqShList">${all.map((s) => `<div class="row hq-shrow"><span class="grow">${desc(s)}${stoppedOf(s) ? ' <span class="tag">已停用</span>' : ''}</span><button type="button" class="hq-shEdit btn sm ghost" data-id="${esc(s.id)}">修改</button><button type="button" class="hq-shDel btn sm ghost" data-id="${esc(s.id)}">刪除</button></div>`).join('')}</div>`
    : '<p class="hint">還沒有班別，同仁沒有班可以選。</p>';
  // 中間休息不打卡（2026-11-02 Eason：財務 09–18、14–15 吃飯不打卡）＝填「中間休息」就存成兩段（09:00–14:00＋15:00–18:00），核定頁才會預填兩段、空檔不算工時。
  // 兩段、各段沒有另外的休息＝這裡改得到；三段或段內另有休息的分段班仍只能改名稱（在門市排班「班別與設定」頁改時段）
  const gapOf = (s) => (s && s.segs && s.segs.length === 2 && s.segs.every((x) => !Number(x.break_min)) ? { start: s.segs[0].start, end: s.segs[1].end, gs: s.segs[0].end, ge: s.segs[1].start } : null);
  const g = gapOf(ed);
  const v = g ? Object.assign({}, ed, { start: g.start, end: g.end, break_min: 0 }) : ed || { name: '', start: '09:00', end: '18:00', break_min: 60 };
  const segLock = ed && ed.segs && !g ? ' disabled' : '';
  return `<div class="card" id="hqShifts"><h2>總部班別</h2>${list}
      ${ed ? `<p class="hint mt" id="hqShEditing">修改「${esc(ed.name)}」${segLock ? '（分段班：這裡只能改名稱）' : ''}；已經用在今天以前班表的班別不能改時間，請新增一個班別。</p>` : '<p class="hint mt">總部班別是大家共用的一份清單，新增、修改、刪除都會留紀錄。還沒排進班表的班別可以刪除；用過的不能刪，不用的請按「修改」取消「使用中」：停用後選單不會再出現，舊班表照樣顯示。</p>'}
      <div class="row"><input id="hqShName" placeholder="班別名稱" maxlength="12" aria-label="班別名稱" style="width:110px" value="${esc(v.name)}"><input id="hqShStart" type="time" value="${esc(v.start)}" aria-label="上班時間"${segLock}><input id="hqShEnd" type="time" value="${esc(v.end)}" aria-label="下班時間"${segLock}>
      <input id="hqShBrk" type="number" min="0" max="600" value="${Number(v.break_min) || 0}" aria-label="休息分鐘" style="width:70px"${segLock || (g ? ' disabled' : '')}><input id="hqShColor" type="color" value="${esc(/^#[0-9A-Fa-f]{6}$/.test(v.color || '') ? v.color : '#FFF4CC')}" aria-label="班別顏色（班表上的底色）" title="班別顏色">${ed ? `<label class="sc-chk"><input type="checkbox" id="hqShActive"${stoppedOf(ed) ? '' : ' checked'}> 使用中</label>` : ''}${ed ? '<button type="button" class="btn sm" id="hqShSave">儲存修改</button><button type="button" class="btn sm ghost" id="hqShCancel">取消</button>' : '<button type="button" class="btn sm" id="hqShAdd">新增班別</button>'}</div>
      ${H.shErr ? `<p class="err" id="hqShErr" role="status">${esc(H.shErr)}</p>` : ''}
      ${segLock ? '' : `<div class="row mt"><span>中間休息不打卡（選填）</span><input id="hqShGapS" type="time" value="${esc(g ? g.gs : '')}" aria-label="中間休息開始"><span>到</span><input id="hqShGapE" type="time" value="${esc(g ? g.ge : '')}" aria-label="中間休息結束"></div>
      <p class="hint">填了＝存成兩段（例：09:00–14:00＋15:00–18:00），核定頁預填兩段、中間不算工時，休息分鐘不用填。</p>`}</div>`;
}
function bindShiftCard(ctx, el, D) {
  const q = (s) => el.querySelector(s);
  if (!q('#hqShifts')) return;
  const done = async (okMsg) => { H.shEdit = null; try { await reload(); say(okMsg); } catch (e) { say(e.message, true); } ctx.rerender(); };
  const fail = (m) => { say(m, true); H.shErr = m; ctx.rerender(); };      // 班別卡在頁面下方，#hqMsg 在最上面：卡片裡也顯示一次（下一次 say() 清掉）
  const form = () => {
    const f = { name: q('#hqShName').value.trim(), start: q('#hqShStart').value, end: q('#hqShEnd').value, break_min: Number(q('#hqShBrk').value) || 0, color: q('#hqShColor').value };      // 顏色：2026-11-03 起班表依班別上色
    const gs = q('#hqShGapS') ? q('#hqShGapS').value : '', ge = q('#hqShGapE') ? q('#hqShGapE').value : '';
    if (!gs && !ge) return f;
    if (!gs || !ge) throw new Error('中間休息的開始、結束都要填（不分兩段就兩格都清空）');
    return Object.assign(f, { break_min: 0, segs: [{ start: f.start, end: gs, break_min: 0 }, { start: ge, end: f.end, break_min: 0 }] });
  };
  const syncBrk = () => { if (q('#hqShGapS') && !q('#hqShStart').disabled) q('#hqShBrk').disabled = !!(q('#hqShGapS').value || q('#hqShGapE').value); };
  ['#hqShGapS', '#hqShGapE'].forEach((id) => { if (q(id)) q(id).oninput = syncBrk; });
  el.querySelectorAll('button.hq-shEdit').forEach((b) => { b.onclick = () => { H.shEdit = b.dataset.id; say(''); ctx.rerender(); }; });
  // 刪除：先問伺服器用在哪裡；用過就說明（請改停用），沒用過才跳確認視窗（同 shifts.js）
  el.querySelectorAll('button.hq-shDel').forEach((b) => { b.onclick = () => busy(b, async () => {
    const cur = allShiftsOf(D).find((s) => s.id === b.dataset.id);
    if (!cur) return ctx.rerender();
    try {
      const r = await call('shiftUses', { id: cur.id });
      if (r.uses && r.uses.length) return fail(`不能刪除：這個班別已經用在 ${r.uses.join('；')}。不用的話請按「修改」取消「使用中」再儲存，舊班表照樣顯示。`);
      if (!(await confirmBox(`刪除班別「${cur.name}」（${timeText(cur)}）？\n這個班別還沒排進任何班表，刪除後會從清單消失、不能復原；之後要用請重新新增。`, '刪除'))) return;
      await call('deleteShift', { id: cur.id }); await done(`已刪除班別「${cur.name}」`);
    } catch (e) { fail(e.message); }
  }); });
  if (q('#hqShCancel')) q('#hqShCancel').onclick = () => { H.shEdit = null; say(''); ctx.rerender(); };
  if (q('#hqShAdd')) q('#hqShAdd').onclick = () => busy(q('#hqShAdd'), async () => {
    try { await call('saveShift', { shift: form() }); await done('已新增班別'); } catch (e) { fail(e.message); }
  });
  if (q('#hqShSave')) q('#hqShSave').onclick = () => busy(q('#hqShSave'), async () => {
    const cur = allShiftsOf(D).find((s) => s.id === H.shEdit);
    if (!cur) { H.shEdit = null; return ctx.rerender(); }
    // 只送畫面上改得到的欄位，顏色、排序原樣送回（不送會被清成預設）；只能改名稱的分段班照原本的分段（伺服器由分段推算上下班）
    try {
      const f = form();
      const shift = Object.assign({ id: cur.id, color: cur.color || '', sort: cur.sort || 0, active: q('#hqShActive').checked }, q('#hqShStart').disabled ? { name: f.name, start: cur.start, end: cur.end, break_min: cur.break_min, segs: cur.segs, color: f.color } : f);
      await call('saveShift', { shift }); await done(`已修改班別「${f.name}」`);
    } catch (e) { fail(e.message); }
  });
}

// ---------------------------------------------------------------- 我的班表
// 2026-12-21 起 T03（12/27）以後的期別：改完還有紅字（不含還沒填完）伺服器不給存（rules.js SAVE_BLOCK_FROM）；以前的期照下面這條
// 2026-11-03 Eason：總部改四週一期、存檔就生效（跟央廚一樣不用主管核准）；違反規定照存，上方提醒清單紅字
export function renderSelf(ctx) {
  const key = moduleResetKey(ctx.session);
  if (H.key !== key) resetSelf(key);
  return shell(ctx, () => { if (ctx.el.isConnected) drawSelf(ctx); });
}

/** 固定規則的一格：週六休息日、週日例假、平日國定假日（含補假）國定假日假、其他平日上 sid */
const patternCell = (d, sid) => { const w = weekday(d); return w === 6 ? { t: 'H' } : w === 0 ? { t: 'R' } : (H.data.holidays || {})[d] ? { t: 'L', l: '國' } : { t: 'W', s: sid }; };

/** 部屬班表代改總監：不能點的日子（到職前、離職後、起用日前、在別家打卡切換日前） */
const dirOff = (row, d) => !!((row.hire_date && d < row.hire_date) || (row.leave_date && d > row.leave_date) || (H.data && H.data.mode_from && d < H.data.mode_from) || (row.lockBefore && d < row.lockBefore));

/** 這一期能不能改：本期（起用期以後）與下一期（同伺服器 selfWindow）。2026-12-02 S16：拿掉「下一期開始前 14 天起才能填」，下一期隨時可以先填 */
function canFill(D) {
  const n = parseLabel(H.period), cur = parseLabel(D.curPeriod || 'T01');
  const lo = Math.max(cur, D.mode_from ? parseLabel(periodOf(D.mode_from)) : 1);
  return n >= lo && n <= cur + 1;
}

function drawSelf(ctx) {
  const el = ctx.el, D = H.data;
  // 「同仁」開關關掉的員編（D.off）：不排進總部班表，只顯示提示、不能存（伺服器 selfSave 也擋）。一人有多個總部員編時，其餘開著的照常用
  const offMe = D.off || [], meOn = D.me.filter((x) => !offMe.includes(x));
  const emp = H.emp && meOn.includes(H.emp) ? H.emp : (meOn[0] || D.me[0]);      // 一人有多個總部員編：上方可切換（H.emp）
  const row = D.staff.find((s) => s.emp_id === emp);
  if (!row) {
    el.innerHTML = (offMe.includes(emp) ? '<div class="card"><p class="hint" style="margin:0" id="hqOff">你目前不在總部班表中，請洽排班負責人。</p></div>'
      : '<div class="card"><p class="hint" style="margin:0" id="hqNoMe">你在這家店還沒有打卡員編，請洽總部。</p></div>')
      + (shiftsInSelf(ctx.session) ? `<div class="card"><div id="hqMsg" class="${H.err ? 'err' : 'okmsg'}" role="status">${esc(H.err || H.msg || '')}</div></div>` + shiftCardHtml(D) : '');
    bindShiftCard(ctx, el, D);
    return;
  }
  const shifts = D.shifts, shiftMap = Object.fromEntries(allShiftsOf(D).concat(D.extShifts || []).map((s) => [s.id, s]));      // 停用的班別舊格子要顯示得出來
  // 這一天原本排的班已停用：選單照列（標已停用），不然畫面會跳成別的選項
  const shiftsFor = (c) => shifts.concat(allShiftsOf(D).filter((s) => stoppedOf(s) && c && (c.s === s.id || c.s2 === s.id)).map((s) => Object.assign({}, s, { name: s.name + '（已停用）' })));
  const cells = D.cells[emp] || {};
  // 總監（2026-12-02 主管「都照推薦」A）：班表由系統自動排；本人可以改自己的某一天（改過的不會被蓋回），但不能清空（系統會再補回）
  const dirMe = !!row.dir;
  const editable = canFill(D);
  // 能改的日子：在職（到職日～離職日）、起用日以後、在別家打卡的人切換日以後
  const off = (d) => (row.hire_date && d < row.hire_date) || (row.leave_date && d > row.leave_date) || (D.mode_from && d < D.mode_from);
  const openDay = (d) => !off(d) && !(row.lockBefore && d < row.lockBefore);
  const fillTag = `<span class="tag ${row.filled >= row.days ? 'on' : ''}" id="hqStatus">${row.filled >= row.days ? '這一期填完了' : `已填 ${row.filled}／${row.days} 天`}</span>`;
  const acts = editable && shifts.length ? `<div class="row sc-acts"><label class="sc-chk" for="hqFillShift">平日上</label><select id="hqFillShift" aria-label="平日上哪個班">${shifts.map((s) => `<option value="${esc(s.id)}">${esc(shiftCode(s.name))} ${esc(timeText(s))}</option>`).join('')}</select><button type="button" class="btn ghost" id="hqFill">填入空白的天</button>${dirMe ? '' : '<button type="button" class="btn ghost" id="hqRedo">清空這一期</button>'}</div><p class="hint">填入：週六休息日、週日例假、平日國定假日放假。${dirMe ? '' : '「清空這一期」會把這一期清成空白（請假也清），再用「填入空白的天」重填。'}填入、清空都只動明天起，今天和之前的格子不會動。</p>` : '';
  const hint = (dirMe ? `<p class="hint mt" id="hqDirSelf">${esc(DIR_NOTE)}你可以點日期改自己的某一天，改過的不會被系統蓋回；不能清空。</p>` : '') + (editable
    ? '<p class="hint mt">點日期選班別或休假，存了就生效，約 1 分鐘內送到 LINE。四週變形：這一期（28 天）要有 4 天例假、4 天休息日，每兩週至少 2 天例假、最多連上 12 天；不合規定的地方會在上面紅字提醒。' + (saveBlockOn(periodDates(H.period)[0]) ? '<b>這一期起，你改的班只要還有紅字（還沒填完的天數不算）就不能存檔，請先改到合規定再存。</b>' : '') + '</p>'
    : `<p class="hint mt" id="hqLocked">${parseLabel(H.period) < parseLabel(D.curPeriod || 'T01') ? '這一期已經過了，只能看不能改。' : '這一期現在還不能改。'}</p>`);
  const empPick = meOn.length > 1 ? `<div class="row mt"><label class="sc-chk" for="hqEmpSel">員編</label><select id="hqEmpSel" aria-label="要看哪個員編的班表">${meOn.map((x) => `<option value="${esc(x)}" ${x === emp ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>` : '';
  const lockNote = row.lockBefore && periodDates(H.period)[0] < row.lockBefore ? `<p class="hint" id="hqLockNote">${md(row.lockBefore)} 以前的班在${esc(row.lockStore || '打卡的店')}，這裡只能看。</p>` : '';
  el.innerHTML = head(D, `${row.name}・${emp}`, `${empPick}<div class="sc-state mt">${fillTag}</div>${acts}${hint}${lockNote}`)
    + resultsHtml(D.results, emp)
    + `<div class="card hq-calcard">${calHtml(periodDates(H.period), cells, shiftMap, D.holidays, { editable, sel: H.sel, issue: issueMap(D.results, emp), off: (d) => !openDay(d) })}</div>`
    + (shiftsInSelf(ctx.session) ? shiftCardHtml(D) : '');

  if (H.sel && editable) {
    el.insertAdjacentHTML('beforeend', `<div class="card sc-editor" id="hqEditor"><b>${md(H.sel)}（${WD[weekday(H.sel)]}）${D.holidays[H.sel] ? esc(D.holidays[H.sel]) : ''}</b>
      <div class="row mt"><select id="hqCellSel" aria-label="這一天要選什麼">${cellOptions(shiftsFor(cells[H.sel]), valueOfCell(cells[H.sel] || {}), !dirMe, D.stores, noRHAt(D, H.sel, ptNoRHKind(D, emp, true)))}</select>${slotExtra(cells[H.sel] || {}, '')}${secondHtml(shiftsFor(cells[H.sel]), (cells[H.sel] || {}).s2, valueOfCell(cells[H.sel] || {}), 'hqCellSel2', D.stores)}${slotExtra(cells[H.sel] || {}, '2')}
      <button type="button" class="btn" id="hqCellOk">套用</button><button type="button" class="btn ghost" id="hqCellX">取消</button></div></div>`);
  }
  const q = (s) => el.querySelector(s);
  bindMonth(ctx, el);
  markFails(el, NOTICE, (k) => { const [e, d] = k.split('|'); return e === emp ? `button.hq-day[data-date="${d}"]` : 'x-none'; });      // 沒存成的格子標紅框（維持原值）
  bindShiftCard(ctx, el, D);
  if (q('#hqEmpSel')) q('#hqEmpSel').onchange = () => { H.emp = q('#hqEmpSel').value; H.sel = null; say(''); ctx.rerender(); };
  // 存檔（S11 存完同一趟附回整包、不再另外讀；S12/S13 排隊依序送，輪到才取最新版本）。early＝選了就存：編輯框先收起來，馬上可以點下一格
  // reason：'hqFill'／'hqClear'＝整批（伺服器只動明天起，主管 2026-12-03「5 甲」）；okMsg 可以是函式（拿伺服器回應組訊息）
  const save = (cellsIn, okMsg, early, reason) => {
    const period = H.period, sel0 = H.sel, stop = startTiming('save:hq'), ds = Object.keys(cellsIn), lab = ds.length === 1 ? md(ds[0]) : ds.length + ' 格';
    NOTICE.begin();
    if (early) { H.sel = null; say('存檔中…'); ctx.rerender(); }
    return enqueue(async () => {
      let ok = true;
      try {
        const cur = (H.data && H.data.period === period ? H.data.staff.find((x) => x.emp_id === emp) : null) || row;      // 前一筆剛存完的新版本
        const pr = call('selfSave', Object.assign({ period, emp_id: emp, version: cur.dirVer !== undefined ? cur.dirVer : cur.version, cells: cellsIn, withLoad: true }, reason ? { reason } : {})); const g = HC.gen;      // dirVer：總監的人工格存小表時用（伺服器 sched-dir manualSink）
        const res = await pr;
        await takeLoad(res, period, g);
        if (H.sel === sel0) H.sel = null;
        if (NOTICE.has()) say(NOTICE.text(), true); else if (res && res.past) say(res.message, true); else if (okMsg) say(typeof okMsg === 'function' ? okMsg(res || {}) : okMsg);      // 前面有失敗的就一直顯示失敗（那格畫面維持原值、標紅框）
      } catch (e) { ok = false; ds.forEach((d) => NOTICE.fail(emp + '|' + d, lab, e.message)); say(NOTICE.text(), true); if (e.code === 'CONFLICT') { try { await reload(); } catch (e2) { /* 留原畫面 */ } } }
      NOTICE.end();
      ctx.rerender(); stop(ok);
    });
  };
  el.querySelectorAll('button.hq-day').forEach((b) => { b.onclick = () => { H.sel = b.dataset.date; say(''); ctx.rerender(); }; });
  if (q('#hqCellX')) q('#hqCellX').onclick = () => { H.sel = null; ctx.rerender(); };
  const cellNow = () => ({ [H.sel]: cellOfValue(q('#hqCellSel').value, q('#hqCellSel2') && !q('#hqCellSel2').disabled ? q('#hqCellSel2').value : '', slotMore(q)) });
  if (q('#hqCellOk')) q('#hqCellOk').onclick = () => busy(q('#hqCellOk'), () => save(cellNow(), '已存，約 1 分鐘內送到 LINE'));
  if (q('#hqCellSel') && q('#hqCellSel2')) {
    const sync = () => { const on = /^[SO]:/.test(q('#hqCellSel').value); q('#hqCellSel2').disabled = !on; if (!on) q('#hqCellSel2').value = ''; syncSlots(q, D.stores); };
    q('#hqCellSel').onchange = sync; q('#hqCellSel2').onchange = () => syncSlots(q, D.stores);
    syncSlots(q, D.stores);
  }
  // 排班批次 1・S13（2026-12-02）：下拉選好就存。有第二班、門市工作站、出差要另外選／勾時保留「套用」（autosave.js）
  if (q('#hqCellSel') && q('#hqCellOk')) onPick(q('#hqCellSel'), () => { if (pickNeedsApply(q)) return; busy(q('#hqCellOk'), () => save(cellNow(), '已存，約 1 分鐘內送到 LINE', true)); });
  if (q('#hqFill')) q('#hqFill').onclick = () => busy(q('#hqFill'), async () => {
    const sid = q('#hqFillShift').value, out = {};
    if (!sid) { say('還沒有總部班別，請先請主管新增班別', true); return ctx.rerender(); }
    // 只填明天起（主管 2026-12-03「5 甲」；伺服器同樣過濾）：今天和之前的空白不補
    const from = D.editFrom || addDays(todayTaipei(), 1), part = from > periodDates(H.period)[0];
    if (from > periodDates(H.period).slice(-1)[0]) { say('這一期的日子都已經到了，填入不會更動今天和之前的格子', true); return ctx.rerender(); }
    for (const d of periodDates(H.period)) {
      if (!openDay(d) || d < from) continue;
      const c = cells[d] || {};
      if (c.t && !(c.t === 'W' && !c.s)) continue;      // 上班但沒選班別（2026-11-02 錢甲：總部還沒建班別時按填入，平日全是沒班別的「班」）也當空白補上
      out[d] = patternCell(d, sid);
    }
    if (!Object.keys(out).length) { say(part ? `${md(from)} 起沒有空白的天（今天和之前的格子不會填）` : '沒有空白的天'); return ctx.rerender(); }
    await save(out, (r) => (r.from ? `已填入 ${md(r.from)} 起空白的天（今天和之前的沒有動），約 1 分鐘內送到 LINE；檢查一下上面的提醒` : '已填入空白的天，約 1 分鐘內送到 LINE；檢查一下上面的提醒'), false, 'hqFill');
  });
  // 清空這一期（2026-11-03 Eason：重排要能整個清空）：能改的日子全部清成空白（含請假），再用「填入空白的天」重填；平日國定假日畫面照樣預填國定假日假
  if (q('#hqRedo')) q('#hqRedo').onclick = () => busy(q('#hqRedo'), async () => {
    // 只清明天起（主管 2026-12-03「5 甲」；伺服器同樣過濾）：今天和之前的格子不動
    const from = D.editFrom || addDays(todayTaipei(), 1), part = from > periodDates(H.period)[0];
    if (from > periodDates(H.period).slice(-1)[0]) { say('這一期的日子都已經到了，清空不會更動今天和之前的格子；要改請一格一格改', true); return ctx.rerender(); }
    const out = {};
    for (const d of periodDates(H.period)) if (d >= from && openDay(d) && cells[d] && cells[d].t) out[d] = { t: '' };
    if (!Object.keys(out).length) { say(part ? `這一期 ${md(from)} 起已經是空白的（今天和之前的格子不會清）` : '這一期已經是空白的'); return ctx.rerender(); }
    if (!(await confirmBox(`把 ${H.period} 這一期${part ? ` ${md(from)} 起的格子清空？今天和之前的格子不會動。` : '全部清空？'}請假也會一起清掉，清完再用「填入空白的天」重新填。`, part ? `清空 ${md(from)} 起` : '全部清空'))) return;   // 跟門市同一種確認框（2026-11-05 Fable 審查）
    await save(out, (r) => (r.from ? `已清空 ${md(r.from)} 起的格子（今天和之前的沒有動），用「填入空白的天」重新填；約 1 分鐘內送到 LINE` : '已清空這一期，用「填入空白的天」重新填；約 1 分鐘內送到 LINE'), false, 'hqClear');
  });
}

// ---------------------------------------------------------------- 同仁（誰排進總部班表）
// 2026-11-20 Eason：每位總部在職同仁一個開關，開＝排進總部班表、關＝從總部班表拿掉（部屬班表、「班表空白」提醒都不再列他；本人的「我的班表」只顯示提示）。
// 只有排班負責人（scheduleAdmin：主管、人資主管、管理員）看得到這個分頁，伺服器也擋。只是顯示開關：已排的班留著、不動打卡帳號、不設離職日；再打開原樣回來。
const loadList = async () => { H.list = await call('selfStaffList', {}); H.listAt = Date.now(); return H.list; };
export function renderHqStaff(ctx) {
  const key = ctx.session.token || ctx.session.code;
  if (H.key !== key) resetSelf(key);
  const draw = () => { if (ctx.el.isConnected) drawHqStaff(ctx); };
  if (H.list && Date.now() - (H.listAt || 0) < 30000) return draw();      // 30 秒內重畫直接用；回到這個分頁超過 30 秒就重讀（名冊同步可能帶進新同仁）
  ctx.el.innerHTML = '<div class="card"><p class="hint" style="margin:0">讀取中…</p></div>';
  if (!H.listLoading) H.listLoading = loadList().finally(() => { H.listLoading = null; });
  return H.listLoading.then(draw, (e) => {
    if (!ctx.el.isConnected) return;
    ctx.el.innerHTML = `<div class="card"><div class="err" id="hqStLoadErr" role="alert">${esc(e.message)}</div><button class="btn mt" id="hqStRetry" type="button">重新讀取</button></div>`;
    ctx.el.querySelector('#hqStRetry').onclick = () => ctx.rerender();
  });
}
function drawHqStaff(ctx) {
  const el = ctx.el, L = H.list, staff = L.staff || [];
  const nOn = staff.filter((s) => s.on).length;
  // 總監（2026-12-01 主管「都照建議」）：一律排進總部班表、不受這個開關控制——開關鎖住並寫明原因（伺服器也擋，開關原本的值不動）
  const rows = staff.map((s) => `<div class="sc-drow fx-row hq-strow${s.on ? '' : ' hq-stoff'}${s.dir ? ' hq-stdir' : ''}" data-emp="${esc(s.emp_id)}"><span class="sc-dn">${esc(s.name)}<small class="sc-al">${s.dir && s.dirSrc === 'dzy' ? '管理系統帶入' : esc(s.emp_id)}${s.away ? `・班表在${esc(s.away)}` : ''}</small></span>
      <span class="sc-dv">${s.dir ? `<label class="sc-chk"><input type="checkbox" class="hq-on" data-emp="${esc(s.emp_id)}" checked disabled aria-label="${esc(s.name)} 是總監，一律排進總部班表">總監・系統帶入</label><small class="hint hq-dirnote">總監一律排進總部班表，不受這個開關控制</small>`
        : `<label class="sc-chk"><input type="checkbox" class="hq-on" data-emp="${esc(s.emp_id)}" ${s.on ? 'checked' : ''} aria-label="${esc(s.name)} 排進總部班表">${s.on ? '排進總部班表' : '不排班'}</label>`}</span></div>`).join('');
  el.innerHTML = `<div class="card"><h2>總部同仁</h2><p class="hint" id="hqStSum">${staff.length} 位在職，${nOn} 位排進總部班表${staff.length - nOn ? `、${staff.length - nOn} 位不排` : ''}。</p>
      <p class="hint">打開＝這位同仁出現在總部班表（部屬班表、「班表空白」提醒）；關掉＝從總部班表拿掉，他自己的「我的班表」會顯示「你目前不在總部班表中」、不能填。只是顯示開關：他已經排好的班不會刪，打卡帳號也不動；再打開，班表原樣回來。</p>
      <div id="hqStMsg" class="${H.stErr ? 'err' : 'okmsg'}" role="status">${esc(H.stErr || H.stMsg || '')}</div>
      <div class="sc-dlist" id="hqStaffList">${rows || '<p class="hint" style="margin:0" id="hqStEmpty">還沒有同仁。</p>'}</div></div>`;
  el.querySelectorAll('input.hq-on:not([disabled])').forEach((cb) => {
    cb.onchange = async () => {
      cb.disabled = true;
      const name = (staff.find((x) => x.emp_id === cb.dataset.emp) || {}).name || cb.dataset.emp, on = cb.checked;
      try {
        await call('selfStaffSet', { emp_id: cb.dataset.emp, on });
        H.data = null;      // 部屬班表要重讀
        await loadList();
        H.stErr = ''; H.stMsg = on ? `已把 ${name} 排進總部班表` : `已把 ${name} 從總部班表拿掉（已排的班保留，再打開就回來）`;
      } catch (e) { H.stMsg = ''; H.stErr = e.message; try { await loadList(); } catch (e2) { /* 留原畫面 */ } }
      ctx.rerender();
    };
  });
}

// ---------------------------------------------------------------- 部屬班表（唯讀）
// 2026-11-03 起不用核准：主管（考勤核定他工時的人）、人資主管、管理員看部屬每一期填了多少、哪裡不合規定
export function renderApprove(ctx) {
  const key = moduleResetKey(ctx.session);
  if (H.key !== key) resetSelf(key);
  return shell(ctx, () => { if (ctx.el.isConnected) drawApprove(ctx); });
}

function drawApprove(ctx) {
  const el = ctx.el, D = H.data;
  const subs = D.staff.filter((s) => !D.me.includes(s.emp_id));
  const shiftMap = Object.fromEntries(allShiftsOf(D).concat(D.extShifts || []).map((s) => [s.id, s]));      // 門市班（MZTGF.S1）也要查得到名稱，才會顯示「光復 S1」（2026-11-10 Eason：原本顯示代號）
  const bad = (e) => D.results.filter((r) => r.emp_id === e && r.level === 'block').length;
  const notDone = subs.filter((s) => s.filled < s.days).length;
  const list = subs.length ? subs.map((s) => {
    const n = bad(s.emp_id);
    const tag = s.filled < s.days ? `<span class="tag">已填 ${s.filled}／${s.days} 天</span>` : '<span class="tag on">填完了</span>';
    const dirTag = s.dir ? '<small class="tag hq-dirtag">總監・系統帶入</small>' : '';
    return `<button type="button" class="sc-drow hq-emp${H.who === s.emp_id ? ' sel' : ''}" data-emp="${esc(s.emp_id)}"><span class="sc-dn">${esc(s.name)}${dirTag}</span><span class="sc-dv">${tag}${n ? `<small class="err">${n} 處不合規定</small>` : ''}</span></button>`;
  }).join('') : '<p class="hint" style="margin:0" id="hqNoSubs">沒有部屬。</p>';
  const ses = ctx.session;
  const shiftCard = shiftsInApprove(ses) ? shiftCardHtml(D) : '';
  const dirHint = D.canDirEdit && subs.some((s) => s.dir) ? `<p class="hint" id="hqDirHint">標「總監・系統帶入」的是總監：${esc(DIR_NOTE)}人資主管、管理員可以點日期代改，改過不會被系統蓋回。</p>` : '';
  el.innerHTML = head(D, `${subs.length} 位部屬・${notDone} 位還沒填完`, '<p class="hint mt">同仁存了就生效、送到 LINE，不用核准；這裡只能看。</p>' + dirHint)
    + `<div class="card"><h2>部屬</h2><div class="sc-dlist" id="hqSubs">${list}</div></div>` + shiftCard;

  const who = subs.find((s) => s.emp_id === H.who);
  // 人資主管、管理員代改總監（selfDirSave）：只限總監列、這一期還沒過、能填的期（同我的班表 canFill）
  const dirEdit = !!(who && who.dir && D.canDirEdit && canFill(D) && periodEnd(H.period) >= todayTaipei());
  if (!dirEdit) H.sel = null;
  if (who) {
    // 正職／計時（2026-11-13 Eason A）：只有人資主管、管理員能改；沒勾＝正職（上班日要滿 8 小時才能核定）
    const kindRow = D.canSetKind ? `<p class="mt" id="hqKind">${kindBox(who, true, 'hq')} <small class="hint">沒勾＝正職</small></p>`
      : `<p class="hint mt" id="hqKind">${who.emp_kind === 'pt' ? '兼職（計時）' : '正職'}</p>`;
    el.insertAdjacentHTML('beforeend', `<div class="card" id="hqDetail"><h2>${esc(who.name)}　已填 ${who.filled}／${who.days} 天</h2>${kindRow}
      ${resultsHtml(D.results, who.emp_id).replace('class="card sc-sum" id="hqSum"', 'class="sc-sum" id="hqSum"')}
      <div class="hq-calcard mt">${calHtml(periodDates(H.period), D.cells[who.emp_id] || {}, shiftMap, D.holidays, { editable: dirEdit, sel: H.sel, issue: issueMap(D.results, who.emp_id), off: (d) => dirOff(who, d) })}</div>${dirEdit ? '<p class="hint" id="hqDirEditHint">點日期代改這位總監的班；不能清空（系統每天會補回空白的日子）。</p>' : ''}</div>`);
    if (dirEdit && H.sel) {
      const c0 = (D.cells[who.emp_id] || {})[H.sel] || {}, sh = D.shifts;
      el.insertAdjacentHTML('beforeend', `<div class="card sc-editor" id="hqEditor"><b>${esc(who.name)} ${md(H.sel)}（${WD[weekday(H.sel)]}）${D.holidays[H.sel] ? esc(D.holidays[H.sel]) : ''}</b>
        <div class="row mt"><select id="hqCellSel" aria-label="這一天要選什麼">${cellOptions(sh, valueOfCell(c0), false, D.stores)}</select>${slotExtra(c0, '')}${secondHtml(sh, c0.s2, valueOfCell(c0), 'hqCellSel2', D.stores)}${slotExtra(c0, '2')}
        <button type="button" class="btn" id="hqCellOk">套用</button><button type="button" class="btn ghost" id="hqCellX">取消</button></div></div>`);
    }
  }
  bindMonth(ctx, el);
  markFails(el, NOTICE, (k) => { const [e, d] = k.split('|'); return who && e === who.emp_id ? `#hqDetail button.hq-day[data-date="${d}"]` : 'x-none'; });      // 沒存成的格子標紅框
  el.querySelectorAll('button.hq-emp').forEach((b) => { b.onclick = () => { H.who = b.dataset.emp; H.sel = null; say(''); ctx.rerender(); }; });
  if (dirEdit) {
    const q = (s) => el.querySelector(s);
    el.querySelectorAll('#hqDetail button.hq-day').forEach((b) => { b.onclick = () => { H.sel = b.dataset.date; say(''); ctx.rerender(); }; });
    if (q('#hqCellX')) q('#hqCellX').onclick = () => { H.sel = null; ctx.rerender(); };
    // 人資代改總監：存完同一趟附回整包（S11）、排隊依序送（S12/S13）；選了就存的條件同「我的班表」
    const saveDir = (early) => {
      const period = H.period, sel0 = H.sel, stop = startTiming('save:hq-dir'), cells = { [H.sel]: cellOfValue(q('#hqCellSel').value, q('#hqCellSel2') && !q('#hqCellSel2').disabled ? q('#hqCellSel2').value : '', slotMore(q)) };
      const lab = who.name + ' ' + md(Object.keys(cells)[0]);
      NOTICE.begin();
      if (early) { H.sel = null; say('存檔中…'); ctx.rerender(); }
      return enqueue(async () => {
        let ok = true;
        try {
          const cur = (H.data && H.data.period === period ? H.data.staff.find((x) => x.emp_id === who.emp_id) : null) || who;
          const pr = call('selfDirSave', { period, emp_id: who.emp_id, version: cur.dirVer !== undefined ? cur.dirVer : cur.version, cells, withLoad: true }); const g = HC.gen;
          await takeLoad(await pr, period, g);
          if (H.sel === sel0) H.sel = null;
          if (NOTICE.has()) say(NOTICE.text(), true); else say(`已代改 ${who.name} 的班，之後系統不會蓋回`);
        } catch (e) { ok = false; Object.keys(cells).forEach((d) => NOTICE.fail(who.emp_id + '|' + d, lab, e.message)); say(NOTICE.text(), true); if (e.code === 'CONFLICT') { try { await reload(); } catch (e2) { /* 留原畫面 */ } } }
        NOTICE.end();
        ctx.rerender(); stop(ok);
      });
    };
    if (q('#hqCellOk')) q('#hqCellOk').onclick = () => busy(q('#hqCellOk'), () => saveDir(false));
    if (q('#hqCellSel') && q('#hqCellSel2')) {
      const sync = () => { const on = /^[SO]:/.test(q('#hqCellSel').value); q('#hqCellSel2').disabled = !on; if (!on) q('#hqCellSel2').value = ''; syncSlots(q, D.stores); };
      q('#hqCellSel').onchange = sync; q('#hqCellSel2').onchange = () => syncSlots(q, D.stores);
      syncSlots(q, D.stores);
    }
    if (q('#hqCellSel') && q('#hqCellOk')) onPick(q('#hqCellSel'), () => { if (pickNeedsApply(q)) return; busy(q('#hqCellOk'), () => saveDir(true)); });
  }
  bindShiftCard(ctx, el, D);
  bindKind(el, 'hq', 'selfKind', ctx, { reload, say });
}

// 總部出差＋門市班（2026-11-07 Eason）：每一班旁邊一個「出差」勾選（只有總部的班能勾）與門市工作站選單（選了門市的班才出現，列那家門市的站）
function slotExtra(c, n) {
  return `<label class="sc-two hq-trip" for="hqTrip${n}"><input type="checkbox" id="hqTrip${n}"${c['tr' + n] ? ' checked' : ''}> 出差</label>`
    + `<select id="hqSt${n}" aria-label="門市的工作站" data-cur="${esc(c['w' + n] || '')}" hidden></select>`;
}
/** 選了就存（S13）：第二班有選、門市工作站要選（選單有顯示）、出差有勾的時候不自動存，等按「套用」 */
function pickNeedsApply(q) {
  const two = q('#hqCellSel2'), tr = q('#hqTrip'), tr2 = q('#hqTrip2'), st = q('#hqSt'), st2 = q('#hqSt2');
  return !!((two && !two.disabled && two.value) || (st && !st.hidden) || (st2 && !st2.hidden) || (tr && !tr.disabled && tr.checked) || (tr2 && !tr2.disabled && tr2.checked));
}
const slotVal = (q, n) => { const el = q(n ? '#hqCellSel2' : '#hqCellSel'); if (!el || el.disabled) return ''; return n ? el.value : el.value.replace(/^[SO]:/, ''); };
function syncSlots(q, stores) {
  for (const n of ['', '2']) {
    const id = slotVal(q, n), ext = isExt(id), trip = q('#hqTrip' + n), st = q('#hqSt' + n);
    if (trip) { trip.disabled = !id || ext; if (trip.disabled) trip.checked = false; trip.parentElement.hidden = !id || ext; }
    if (!st) continue;
    const x = ext ? (stores || []).find((s) => s.code === id.slice(0, id.indexOf('.'))) : null;
    st.hidden = !x || !x.stations.length;
    if (x) { const cur = st.value || st.dataset.cur; st.innerHTML = '<option value="">不選站</option>' + x.stations.map((w) => `<option value="${esc(w.id)}"${w.id === cur ? ' selected' : ''}>${esc(x.name)} ${esc(w.name)}</option>`).join(''); }
  }
}
function slotMore(q) {
  const o = {};
  for (const n of ['', '2']) {
    const tr = q('#hqTrip' + n), st = q('#hqSt' + n);
    if (tr && !tr.disabled && tr.checked) o['tr' + n] = 1;
    if (st && !st.hidden && st.value) o['w' + n] = st.value;
  }
  return o;
}
