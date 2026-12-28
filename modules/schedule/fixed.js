// 央廚固定排班：「央廚班表」（四週一期的總表，人×日；廠長可改格子、重新產生這一期）與「固定班別」（每人平日上哪個班）。
// 規格 docs/schedule-hq/spec.md §4、§5、§10.1：平日＝固定班別、週六休息日、週日例假、國定假日／補假（平日）＝國定假日假；手改的格子重新產生時不會被蓋掉；
// 廠長改格子立即生效，系統約 1 分鐘內合併重送 LINE。2026-10-27 Eason 改「央廚用 T01」：畫面跟門市排班一樣 ‹ T01 › 一期 28 天，跨月那欄標月份。
import { esc, busy, confirmBox } from '../../js/ui.js';
import { timeText, shiftCode } from './hours.js';
import { call, serial, cellInfo, cellOptions, cellOfValue, valueOfCell, otTag, md, resultsHtml, WD, noRHAt, ptNoRHKind } from './hq.js';
import { weekday, periodOf, periodNo, periodStart, periodEnd, periodDates, shiftPeriod, parseLabel, label, todayTaipei, addDays } from './period.js';
import { stHidden, setStHidden, stToggleHtml } from './stview.js';
import { moduleResetKey } from '../../js/auth.js';
import { createPeriodCache, cacheGet, cachePut, cacheClear, prefetch } from './pcache.js';
import { onPick, saveNotice, markFails } from './autosave.js';
import { startTiming } from './timing.js';
import { saveBlockOn } from './rules.js';
import { rosterNotesHtml } from './cleared.js';

export const F = { key: null, period: null, data: null, loading: null, sel: null, msg: '', err: '' };
// 設定頁（班別、站別）改了東西後，央廚班表／固定班別的快取要作廢，下次進去重讀（不然新站別、新班別要換期才看得到）
export function staleFixed() { F.data = null; }
const FC = createPeriodCache();      // 期別快取（pcache.js，S14）
const NOTICE = saveNotice();      // 存檔失敗提示（連點時不被下一格的「已存」蓋掉，autosave.js）
const enqueue = serial();      // 存檔排隊（S12/S13）：選了就存之後連續點格子，一筆一筆依序送、每筆用上一筆回來的新版本
export function resetFixed(key) { cacheClear(FC); Object.assign(F, { key, period: null, data: null, loading: null, sel: null, msg: '', err: '', nav: null }); }

// 今天所在的期（最早 T01）；往後最多看到再兩期（還沒產生＝空白），同原本「當月＋兩個月」
const curPeriod = () => label(Math.max(1, periodNo(todayTaipei()) || 0));
const ymd = (d) => `${d.slice(0, 4)}/${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
async function load() {
  if (!F.period) F.period = curPeriod();
  let p = F.period, pr = call('fixedLoad', { period: p }), g = FC.gen;      // 發出請求之後立刻記世代：回來前有寫入就不放進快取
  let d = await pr;
  const lo = d.mode_from ? periodOf(d.mode_from) : null;
  if (lo && parseLabel(F.period) < parseLabel(lo)) { F.period = p = lo; pr = call('fixedLoad', { period: p }); g = FC.gen; d = await pr; }
  F.data = d;
  cachePut(FC, p, d, g);
  prefetchFixed(d, 400);
  return d;
}
/** 期別可切的範圍（head 的上一期／下一期鈕與背景預讀共用） */
const boundsOf = (D) => ({ n: parseLabel(F.period), lo: D.mode_from ? parseLabel(periodOf(D.mode_from)) : 1, hi: parseLabel(curPeriod()) + 2 });
/** 前後各一期背景預讀（只在能切的範圍內） */
function prefetchFixed(D, delay) {
  const { n, lo, hi } = boundsOf(D), p = F.period, k = F.key, ps = [];
  if (n + 1 <= hi) ps.push(shiftPeriod(p, 1));
  if (n - 1 >= lo) ps.push(shiftPeriod(p, -1));
  prefetch(FC, ps, (x) => call('fixedLoad', { period: x }), () => F.key === k && F.period === p, delay);
}
/** 存完同一趟附回來的整包（S11）：換成畫面資料並放進快取；沒附（舊伺服器）就照舊自己讀 */
async function takeLoad(r, period, g) {
  const D = r && r.load; if (r) delete r.load;
  if (D && D.period === period && F.period === period) { F.data = D; cachePut(FC, period, D, g); prefetchFixed(D, 1500); }
  else if (F.period === period) await reload();
}
const say = (m, isErr) => { F.msg = isErr ? '' : m; F.err = isErr ? m : ''; };
const reload = async () => { F.data = null; await load(); };

// nav＝false：固定班別頁不分期，不畫換期鈕
function head(D, title, extra, nav) {
  const { n, lo, hi } = boundsOf(D);
  const start = periodStart(F.period), end = periodEnd(F.period);
  const bar = nav === false ? `<div class="sc-period"><div><b>${esc(title)}</b></div></div>`
    : `<div class="sc-printtitle" id="fxPrintTitle">央廚班表　${esc(F.period)}　${ymd(start)}–${+end.slice(5, 7)}/${+end.slice(8, 10)}　<small>列印日期 ${ymd(todayTaipei())}</small></div>
    <div class="sc-period"><button type="button" class="btn ghost sm" id="fxPrev" aria-label="上一期" ${n <= lo ? 'disabled' : ''}>‹</button>
    <div><b id="fxPeriod">${esc(F.period)}</b><span class="sc-range" id="fxRange">${md(start)}（日）– ${md(end)}（六）・${esc(title)}</span></div>
    <button type="button" class="btn ghost sm" id="fxNext" aria-label="下一期" ${n >= hi ? 'disabled' : ''}>›</button></div>`;
  return `<div class="card sc-head">${bar}${extra || ''}${rosterNotesHtml(D.rosterNotes, esc)}
    <div id="fxMsg" class="${F.err ? 'err' : 'okmsg'}" role="status">${esc(F.err || F.msg || '')}</div></div>`;
}
function bindPeriod(ctx, el) {
  const go = (k) => { F.period = shiftPeriod(F.period, k); F.data = cacheGet(FC, F.period); F.nav = startTiming('period:fixed', { hit: !!F.data }); F.sel = null; say(''); if (F.data) prefetchFixed(F.data, 400); ctx.rerender(); };
  const p = el.querySelector('#fxPrev'), n = el.querySelector('#fxNext');
  if (p) p.onclick = () => go(-1);
  if (n) n.onclick = () => go(1);
}
function shell(ctx, draw0) {
  const key = moduleResetKey(ctx.session);
  if (F.key !== key) resetFixed(key);
  const draw = () => { draw0(); if (F.nav) { F.nav(true); F.nav = null; } };      // 切期別計時：按下去到畫完
  if (F.data && F.period && F.data.period === F.period) return draw();
  ctx.el.innerHTML = '<div class="card"><p class="hint" style="margin:0">讀取中…</p></div>';
  if (!F.loading) F.loading = load().finally(() => { F.loading = null; });
  return F.loading.then(draw, (e) => {
    if (F.nav) { F.nav(false); F.nav = null; }
    if (!ctx.el.isConnected) return;
    ctx.el.innerHTML = `<div class="card"><div class="err" id="fxLoadErr" role="alert">${esc(e.message)}</div><button class="btn mt" id="fxRetry" type="button">重新讀取</button></div>`;
    ctx.el.querySelector('#fxRetry').onclick = () => ctx.rerender();
  });
}

// ---------------------------------------------------------------- 央廚班表
export function renderFixed(ctx) {
  return shell(ctx, () => { if (ctx.el.isConnected) drawFixed(ctx); });
}

function drawFixed(ctx) {
  const el = ctx.el, D = F.data;
  const shiftMap = Object.fromEntries(D.shifts.map((s) => [s.id, s]));
  const dates = periodDates(F.period);
  // 換月：每月 1 號（不是這期第一天）那欄左邊粗線、日期上標「12月」（Eason 2026-10-27 選 3A）
  const mb = (d, i) => (i > 0 && d.slice(8) === '01' ? ' mb' : '');
  // 工作站別（station-spec §7）：店裡沒有任何站別就完全不畫站別相關的東西。stMap 含停用的站（舊格子照樣顯示）。
  const stList = D.stations || [], stMap = Object.fromEntries(stList.map((x) => [x.id, x]));
  const stActive = stList.filter((x) => x.active);
  const hideSt = stHidden();   // 「隱藏工作站」：只藏格子小標與各站人數列，改站別的面板照常
  const stTag = (c) => {
    if (hideSt || !c || c.t === 'L' || !c.s) return '';
    const x = c.w && stMap[c.w];
    if (x) return `<small class="sc-sn${x.active ? '' : ' off'}" data-station="${esc(x.id)}"${x.color ? ` style="color:${esc(x.color)}"` : ''}>${esc(x.name)}</small>`;
    return '';   // 沒選站＝空白（2026-10-31 Eason：只顯示有指定的工作站；2026-11-01 起也不列入提醒）
  };
  const stCount = (d, id) => D.staff.filter((st) => { const c = (D.cells[st.emp_id] || {})[d]; return c && c.s && c.w === id; }).length;
  const byCell = {};
  for (const r of D.results) if (r.emp_id && r.date) byCell[r.emp_id + '|' + r.date] = r.level;
  const th = dates.map((d, i) => `<th class="${[0, 6].includes(weekday(d)) || D.holidays[d] ? 'we' : ''}${D.holidays[d] ? ' hol' : ''}${mb(d, i)}" title="${esc(D.holidays[d] || '')}">${mb(d, i) ? `<span class="sc-mlab">${+d.slice(5, 7)}月</span>` : ''}${md(d)}<small>${WD[weekday(d)]}${D.holidays[d] ? '・休' : ''}</small></th>`).join('');
  const rows = D.staff.map((st) => {
    const tds = dates.map((d, i) => {
      const c = (D.cells[st.emp_id] || {})[d], x = cellInfo(c, shiftMap), lv = byCell[st.emp_id + '|' + d];
      const sel = F.sel && F.sel.emp === st.emp_id && F.sel.date === d;
      const cls = `sc-c ${x.cls}${x.color ? ' shc' : ''}${[0, 6].includes(weekday(d)) || D.holidays[d] ? ' we' : ''}${lv ? ' i-' + lv : ''}${sel ? ' sel' : ''}${c && c.src === 'manual' ? ' man' : ''}${mb(d, i)}`;
      return `<td class="${cls}"${x.color ? ` style="--shc:${x.color}"` : ''} data-emp="${esc(st.emp_id)}" data-date="${d}">${esc(x.t)}${otTag(x)}${stTag(c)}</td>`;
    }).join('');
    return `<tr><th class="sc-name" scope="row">${esc(st.name)}${st.fixed_shift ? `<small class="sc-al">${esc(shiftCode((shiftMap[st.fixed_shift] || {}).name) || st.fixed_shift)}</small>` : '<small class="sc-al">未設固定班別</small>'}</th>${tds}</tr>`;
  }).join('');
  // 各站人數：每個使用中的站一列（有設最少人數才顯示「1/2」，不足紅字）
  const stRows = (hideSt ? [] : stActive).map((x) => `<tr class="sc-stcnt" data-station="${esc(x.id)}"><th scope="row">${esc(x.name)}</th>${dates.map((d, i) => {
    const n = stCount(d, x.id), need = ((D.stationNeed || {})[d] || {})[x.id] || 0;
    return `<td class="${need && n < need ? 'short' : ''}${[0, 6].includes(weekday(d)) || D.holidays[d] ? ' we' : ''}${mb(d, i)}" title="${esc(x.name)}${need ? `至少要 ${need} 人` : '沒有設人數'}">${n}${need ? '/' + need : ''}</td>`;
  }).join('')}</tr>`).join('');
  const tog = stList.length ? stToggleHtml('fxStToggle') : '';
  const acts = (D.canEdit ? `<div class="row sc-acts mt"><button type="button" class="btn" id="fxGen">重新產生這一期（明天起；手改的不會被蓋掉）</button><button type="button" class="btn ghost" id="fxClear">清空這一期（明天起）</button>${tog}</div><p class="hint fx-genhint" id="fxGenHint">清空的格子按「重新產生」會補回固定班別；要那天不上班，請改成「休」或請假。「清空這一期」會把這一期明天起所有人的格子清成空白（請假、手改的也清），之後再按「重新產生」重排。</p>`
    : `<p class="hint mt">你只能查看央廚班表，修改請找廠長。</p>${tog ? `<div class="row sc-acts mt">${tog}</div>` : ''}`);
  el.innerHTML = head(D, `央廚 ${D.staff.length} 位同仁`, `<p class="hint mt fx-hint">平日＝固定班別、週六休息日、週日例假、國定假日／補假＝國定假日假。每期開始前 10 天自動排好下一期。廠長改格子立即生效，系統約 1 分鐘內合併送到 LINE。有「・」的是手改過的格子。${saveBlockOn(periodDates(F.period)[0]) ? '<b>這一期起，改了格子後那位同仁還有紅字（還沒填完的天數不算）就不能存檔，請先改到合規定再存。</b>' : ''}</p>${acts}`)
    + resultsHtml(D.results)
    + `<div class="card sc-gridcard"><div class="scroll"><table class="sc-grid fx-grid"><thead><tr><th class="sc-name">同仁</th>${th}</tr></thead><tbody>${rows}${stRows}</tbody></table></div></div>`;
  if (F.sel && D.canEdit) {
    const st = D.staff.find((x) => x.emp_id === F.sel.emp), c = (D.cells[F.sel.emp] || {})[F.sel.date];
    el.insertAdjacentHTML('beforeend', `<div class="card sc-editor" id="fxEditor"><b>${esc(st ? st.name : '')}　${md(F.sel.date)}（${WD[weekday(F.sel.date)]}）</b>
      <div class="row mt"><select id="fxCellSel" aria-label="這一格要排什麼">${cellOptions(D.shifts, valueOfCell(c), true, undefined, noRHAt(D, F.sel.date, ptNoRHKind(D, F.sel.emp)))}</select>
      <button type="button" class="btn" id="fxCellOk">套用</button><button type="button" class="btn ghost" id="fxCellX">取消</button></div>
      ${c && c.s && (stActive.length || c.w) ? `<div class="row mt"><label for="fxStationSel">工作站</label><select id="fxStationSel" aria-label="這一格的工作站"><option value="">不選</option>${
        stList.filter((x) => x.active || x.id === c.w).map((x) => `<option value="${esc(x.id)}"${x.id === c.w ? ' selected' : ''}>${esc(x.name)}${x.active ? '' : '（已停用）'}</option>`).join('')}</select>
        <button type="button" class="btn" id="fxStationOk">儲存站別</button></div>` : ''}</div>`);
  }
  const q = (s) => el.querySelector(s);
  bindPeriod(ctx, el);
  markFails(el, NOTICE, (k) => { const [e, d] = k.split('|'); return `td.sc-c[data-emp="${e}"][data-date="${d}"]`; });      // 沒存成的格子標紅框（維持原值）
  const after = async (okMsg) => { try { await reload(); say(okMsg); } catch (e) { say(e.message, true); } ctx.rerender(); };
  if (D.canEdit) el.querySelectorAll('td.sc-c[data-emp]').forEach((td) => { td.onclick = () => { F.sel = { emp: td.dataset.emp, date: td.dataset.date }; say(''); ctx.rerender(); }; });
  if (q('#fxCellX')) q('#fxCellX').onclick = () => { F.sel = null; ctx.rerender(); };
  // 存檔（S11 存完同一趟附回整包、不再另外讀；S12/S13 排隊依序送，輪到才取最新版本）。early＝選了就存：編輯框先收起來，馬上可以點下一格
  const saveFixed = (cellsIn, okMsg, early, reason) => {
    const period = F.period, sel0 = F.sel, stop = startTiming('save:fixed');
    const pairs = Object.keys(cellsIn).flatMap((e) => Object.keys(cellsIn[e]).map((d) => [e, d]));
    const lab = pairs.length === 1 ? ((D.staff.find((x) => x.emp_id === pairs[0][0]) || {}).name || pairs[0][0]) + ' ' + md(pairs[0][1]) : pairs.length + ' 格';
    NOTICE.begin();
    if (early) { F.sel = null; say('存檔中…'); ctx.rerender(); }
    return enqueue(async () => {
      let ok = true;
      try {
        const ver = F.data && F.data.period === period ? F.data.version : D.version;      // 前一筆剛存完的新版本
        const pr = call('fixedSave', Object.assign({ period, version: ver, cells: cellsIn, withLoad: true }, reason ? { reason } : {})); const g = FC.gen;
        await takeLoad(await pr, period, g);
        if (F.sel === sel0) F.sel = null;
        say(NOTICE.has() ? NOTICE.text() : okMsg, NOTICE.has());      // 前面有失敗的就一直顯示失敗（那格畫面維持原值、標紅框）
      } catch (e) { ok = false; pairs.forEach(([em, d]) => NOTICE.fail(em + '|' + d, lab, e.message)); say(NOTICE.text(), true); if (e.code === 'CONFLICT') { try { await reload(); } catch (e2) { /* 留原畫面 */ } } }
      NOTICE.end();
      ctx.rerender(); stop(ok);
    });
  };
  const fxCellNow = () => { const { emp, date } = F.sel; return { [emp]: { [date]: cellOfValue(q('#fxCellSel').value) } }; };
  if (q('#fxCellOk')) q('#fxCellOk').onclick = () => busy(q('#fxCellOk'), () => saveFixed(fxCellNow(), '已存，立即生效，約 1 分鐘內送到 LINE'));
  // 排班批次 1・S13（2026-12-02）：央廚格子沒有第二班、也不用同時選站（站別在下面另一排、有自己的按鈕）→ 下拉選好就存
  if (q('#fxCellSel') && q('#fxCellOk')) onPick(q('#fxCellSel'), () => busy(q('#fxCellOk'), () => saveFixed(fxCellNow(), '已存，立即生效，約 1 分鐘內送到 LINE', true)));
  if (q('#fxStationOk')) q('#fxStationOk').onclick = () => busy(q('#fxStationOk'), async () => {
    const { emp, date } = F.sel;
    try { await call('fixedStation', { period: F.period, version: D.version, cells: [{ emp_id: emp, date, station_id: q('#fxStationSel').value || null }] }); F.sel = null; await after('已存站別，立即生效，約 1 分鐘內送到 LINE'); }
    catch (e) { say(e.message, true); if (e.code === 'CONFLICT') { try { await reload(); } catch (e2) { /* 留原畫面 */ } } ctx.rerender(); }
  });
  if (q('#fxStToggle')) q('#fxStToggle').onclick = () => { setStHidden(!stHidden()); ctx.rerender(); };
  // 清空這一期（2026-11-17 Eason：央廚、總部也要有清除）：明天起（同「重新產生」，過去的日子已經上過班、考勤要比對，不動）所有人的格子清成空白，含請假與手改的
  if (q('#fxClear')) q('#fxClear').onclick = () => busy(q('#fxClear'), async () => {
    const from = addDays(todayTaipei(), 1), out = {};
    let n = 0;
    for (const st of D.staff) {
      for (const d of dates) {
        const c = (D.cells[st.emp_id] || {})[d];
        if (d < from || (D.mode_from && d < D.mode_from) || !c || !c.t) continue;
        (out[st.emp_id] = out[st.emp_id] || {})[d] = { t: '' }; n++;
      }
    }
    if (!n) { say('這一期明天起已經是空白的'); return ctx.rerender(); }
    if (!(await confirmBox(`把 ${F.period} 這一期 ${md(from)} 起所有同仁的班表清空（共 ${n} 格）？請假、手改的也會一起清掉，清完按「重新產生這一期」重排。`, '全部清空'))) return;
    await saveFixed(out, `已清空 ${n} 格，按「重新產生這一期」可以重排；約 1 分鐘內送到 LINE`, false, 'fixedClear');      // reason：伺服器也只動明天起（主管 2026-12-03）
  });
  if (q('#fxGen')) q('#fxGen').onclick = () => busy(q('#fxGen'), async () => {
    try { const r = await call('fixedGenerate', { period: F.period }); await after(`產生了 ${r.generated} 格，保留 ${r.kept} 格${r.generated ? '，正在送到 LINE' : '（沒有需要改的）'}`); }
    catch (e) { say(e.message, true); ctx.rerender(); }
  });
}

// ---------------------------------------------------------------- 固定班別
/** 正職／計時勾選（2026-11-13 Eason：正職上班日滿 8 小時）。兩個框擇一；再點已勾的那個＝清掉（未設）。總部 self.js 也用。 */
export function kindBox(st, canEdit, pre) {
  const box = (v, label) => `<label class="sc-kind"><input type="checkbox" class="${pre}-kind" data-emp="${esc(st.emp_id)}" value="${v}" ${st.emp_kind === v ? 'checked' : ''} ${canEdit ? '' : 'disabled'} aria-label="${esc(st.name)} ${label}">${label}</label>`;
  return `<span class="sc-kinds">${box('ft', '正職')}${box('pt', '兼職（計時）')}</span>`;
}
export function bindKind(el, pre, action, ctx, cb2) {
  el.querySelectorAll('input.' + pre + '-kind').forEach((cb) => {
    cb.onchange = async () => {
      const kind = cb.checked ? cb.value : '';
      el.querySelectorAll(`input.${pre}-kind[data-emp="${CSS.escape(cb.dataset.emp)}"]`).forEach((x) => { x.disabled = true; if (x !== cb) x.checked = false; });
      try { await call(action, { emp_id: cb.dataset.emp, kind }); await cb2.reload(); cb2.say(kind === 'ft' ? '已設為正職：上班日要滿 8 小時才能核定' : kind === 'pt' ? '已設為計時' : '已清掉正職／計時'); }
      catch (e) { cb2.say(e.message, true); }
      ctx.rerender();
    };
  });
}
export function renderFixedStaff(ctx) {
  return shell(ctx, () => { if (ctx.el.isConnected) drawFixedStaff(ctx); });
}

function drawFixedStaff(ctx) {
  const el = ctx.el, D = F.data;
  const stList = D.stations || [];
  const showSt = stList.some((x) => x.active) || D.staff.some((st) => st.default_station);
  const stSel = (st) => `<select class="fx-station" data-emp="${esc(st.emp_id)}" aria-label="${esc(st.name)} 預設站別" ${D.canEdit ? '' : 'disabled'}><option value="">預設站別：不設</option>${
    stList.filter((x) => x.active || x.id === st.default_station).map((x) => `<option value="${esc(x.id)}" ${st.default_station === x.id ? 'selected' : ''}>${esc(x.name)}${x.active ? '' : '（已停用）'}</option>`).join('')}</select>`;
  const rows = D.staff.map((st) => `<div class="sc-drow fx-row"><span class="sc-dn">${esc(st.name)}<small class="sc-al">${esc(st.emp_id)}</small></span>
      <span class="sc-dv"><select class="fx-shift" data-emp="${esc(st.emp_id)}" aria-label="${esc(st.name)} 平日上哪個班" ${D.canEdit ? '' : 'disabled'}>
        <option value="">未設定（平日不排班）</option>${D.shifts.map((s) => `<option value="${esc(s.id)}" ${st.fixed_shift === s.id ? 'selected' : ''}>${esc(shiftCode(s.name))} ${esc(timeText(s))}</option>`).join('')}</select>${showSt ? ' ' + stSel(st) : ''} ${kindBox(st, D.canEdit, 'fx')}</span></div>`).join('');
  const lack = D.staff.filter((st) => !st.fixed_shift).length;
  const noKind = D.staff.filter((st) => !st.emp_kind).length;
  const warn = (lack ? `<p class="hint mt err" id="fxLack">${lack} 位同仁還沒設固定班別，他們的平日班表是空白的</p>` : '')
    + (noKind ? `<p class="hint mt err" id="fxNoKind">${noKind} 位同仁還沒勾正職或計時，考勤核定不會檢查他們上班日有沒有滿 8 小時</p>` : '');
  el.innerHTML = head(D, '固定班別', `${warn}<p class="hint mt">每個人平日上的班。設定或更改後，系統會自動重產他從明天起的平日班表（手改的格子與請假不會被蓋掉），並送到 LINE。</p><p class="hint">勾「正職」的同仁，上班日核定＋出差＋請假要滿 8 小時才能核定。</p>`, false)
    + `<div class="card"><div class="sc-dlist" id="fxStaff">${rows || '<p class="hint" style="margin:0">還沒有同仁。</p>'}</div>${D.canEdit ? '' : '<p class="hint mt">只有廠長可以設定固定班別。</p>'}</div>`;
  el.querySelectorAll('select.fx-station').forEach((sel) => {
    sel.onchange = async () => {
      sel.disabled = true;
      try { await call('fixedDefaultStation', { emp_id: sel.dataset.emp, station_id: sel.value || null }); await reload(); say('已設定預設站別，之後新產生的上班格會帶入；已經排好的格子不變'); }
      catch (e) { say(e.message, true); }
      ctx.rerender();
    };
  });
  bindKind(el, 'fx', 'fixedKind', ctx, { reload, say });
  el.querySelectorAll('select.fx-shift').forEach((sel) => {
    sel.onchange = async () => {
      sel.disabled = true;
      try { await call('fixedShift', { emp_id: sel.dataset.emp, shift_id: sel.value || null }); await reload(); say('已設定，他從明天起的平日班表已更新'); }
      catch (e) { say(e.message, true); }
      ctx.rerender();
    };
  });
}
