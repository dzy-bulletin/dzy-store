// 自動排班「班表」分頁：整期格子（桌機）／單日清單（手機）、營業額與工時比、每班人數、檢查結果、自動排班、鎖定與發布。
import { esc, busy, confirmBox } from '../../js/ui.js';
import { timeText, segsOf, shiftMinutes, shiftCode, cellShift, cellShiftIds, isExtId, localCell, isEarlyShift as isEarly, isLateShift as isLate, daySide, needBySide } from './hours.js';
import { api } from '../../js/api.js';
import { sortUnits } from '../../js/unit-order.js';
import { S, canEdit, loadAnnual, load, mutate, saveCellOpt, savesPending, writesIdle, movePeriod, WD, md, hm, DAY_LABEL, LEAVE_LABEL, call } from './state.js';
import { weekday, periodEnd, todayTaipei, addDays } from './period.js';
import { termAt, ptHolMove, LEAVES, NOTE_COLORS, noRHFor, pastBlankHint } from './rules.js';
import { stHidden, setStHidden, stToggleHtml } from './stview.js';
import { setupChecklist, inputGoTabs, GO_LABEL } from './checklist.js';
import { getSession, ssoSwitch, setSession, toSession } from '../../js/auth.js';
import { EMBED, ONLY } from '../../js/config.js';
import { movedNote, ptNote, withPtNote } from './holsub.js';
import { importButtons, bindImport } from './importui.js';
import { onPick, saveNotice, markFails } from './autosave.js';
import { clearedText, restoredText, unlockNameSkippedText, rosterNotesHtml } from './cleared.js';
import { startTiming } from './timing.js';
import { gapNote } from './calc.js';

const PEND_TITLE = '存檔中，提醒清單稍後更新';      // 樂觀更新：格子先畫好、還沒存回來（排班批次 2・B1）
const NOTICE = saveNotice();      // 存檔失敗提示（連點時不被下一格的「已存」蓋掉，autosave.js）
const PUB_TEXT = { pending: '等待送 LINE', sent: '已送 LINE', failed: '送 LINE 失敗', stale: '已被較新版本取代' };      // 狀態合成一個標籤「已鎖定・已送 LINE」（排班改版 2026-12-16）
const fmtN = (n) => Number(n).toLocaleString();
const banTxt = (t) => (/班$/.test(t) ? t : t + ' 班');      // 單日副標：班名已經以「班」結尾（早班、晚班）就不再加「班」；代號（E、F1）照舊顯示「E 班」

const shColor = (sh) => (sh && /^#[0-9A-Fa-f]{6}$/.test(sh.color || '') ? sh.color : '');      // 班別顏色（2026-11-03 Eason：三個班表都依班別上色，取代 10/12「班別不分顏色」）
// 支援別家門市的班（門市互相支援排班）：班名是「新竹光復店 C班」，格子上顯示「光復C」（門市簡稱去掉縣市與「店」＋班別代碼）；本店自己的班照舊顯示代碼
const extCode = (x) => { const t = String(x.name).split(' '); return t[0].replace(/店$/, '').replace(/^(新竹|台中|員林|台北)/, '') + shiftCode(t.slice(1).join(' ')); };
const extLocalName = (x) => String(x.name).split(' ').slice(1).join(' ');
function cellText(c, shifts) {
  if (!c) return { t: '', cls: 'empty' };
  if (c.shift_id) {
    const s = shifts[c.shift_id], s2 = c.shift2_id ? shifts[c.shift2_id] : null;
    const code = (x, id) => (x ? (isExtId(id) ? extCode(x) : shiftCode(x.name)) : id);
    return { t: code(s, c.shift_id) + (c.shift2_id ? '＋' + code(s2, c.shift2_id) : ''), cls: 'work' + (c.day_type === 'H' ? ' ot' : '') + (c.shift2_id ? ' two' : [...code(s, c.shift_id)].length > 2 ? ' long' : ''), ot: c.day_type === 'H', color: shColor(s) };      // 一天兩班顯示「A＋C」（2026-11-07）
  }
  if (c.day_type === 'L') return { t: LEAVE_LABEL[c.leave] || '假', cls: 'leave' };
  if (c.day_type === 'W') return { t: '?', cls: 'empty' };
  return { t: DAY_LABEL[c.day_type] || '', cls: c.day_type === 'R' ? 'rest' : 'off' };
}
const LV_RANK = { block: 0, warn: 1, info: 2 };
// 畫面顏色（計時國定假日沒上班排國定假日假，design-v2 R25）：結果物件有 tone 就照 tone 上色（只有 C10＝擋但黃字），計數仍照 level（C10 算進「N 個要修正」）
const toneOf = (r) => r.tone || r.level;
/** 一格有好幾條提醒時用哪個顏色：最嚴重的 level 優先；同樣是「擋」時，真的紅字（沒有 tone）蓋過黃字的 C10。
 *  照原本的寫法就地排序 iss（格子 title 照這個順序列；沒有 tone 時排序結果跟改版前一樣） */
const topTone = (iss) => toneOf(iss.sort((a, b) => LV_RANK[a.level] - LV_RANK[b.level] || (a.tone ? 1 : 0) - (b.tone ? 1 : 0))[0]);
// 計時國定假日（design-v2 第 9 節逐字字串 S3、S4、S7）
const GUO_SAVED = '這天是國定假日，已改排國定假日假';
const GUO_HINT = '這天是國定假日：計時同仁不上班請選「國定假日假」；選休息日或例假，存檔時會自動改成國定假日假';
const guoAutoTail = (n) => `；有 ${n} 位計時同仁的國定假日排了國定假日假，那週還要再排一天休息日（黃字），請自己挑一天改成休息日才能鎖定`;
// 「排不出來」訊息旁的去設定連結（checklist.js inputGoTabs）：只有一種問題＝「去設定 ›」；同仁與指定都有＝各一個「去設定同仁 ›」「去設定指定休假 ›」
const goLinks = (ts) => (ts.length === 1 ? ` <a class="sc-ckgo" id="scMsgGo" href="#/schedule/${ts[0]}">去設定 ›</a>`
  : ts.map((t) => ` <a class="sc-ckgo" id="scMsgGo-${t}" href="#/schedule/${t}">去設定${GO_LABEL[t]} ›</a>`).join(''));
const WAIT_TXT = '等存檔完成…';
const CLEAR_PAST_MSG = '這一期的日子都已經到了，清空不會更動今天和之前的格子；要改請一格一格改';      // 同 server/schedule.js PAST_CLEAR_MSG
const waitAttr = (act) => (S.waitAct === act ? ' disabled' : '');      // 鎖定／自動排班／清空按下去時還有格子在存檔中：按鈕顯示 WAIT_TXT，等存完才做；期間重畫出來的那顆也停用，不會連按兩次（第 1 輪補修）
// 休息日加班特別標示（Eason 2026-10-27：正職連上 12 天裡含的休息日加班、計時第 6 天都要一眼看得出來）
const otTag = (x) => (x.ot ? '<i class="sc-ot">休加</i>' : '');

let moreBound = false;      // 「更多」選單點外面收起的監聽，整個頁面只掛一次

export function renderBoard(ctx) {
  const el = ctx.el, D = S.data;
  const shifts = Object.fromEntries(D.shifts.map((s) => [s.id, s]));
  const activeShifts = D.shifts.filter((s) => s.active);
  // 門市互相支援排班（2026-11-09）：allSh＝本店班別＋這家店的人支援別家門市的班（算個人工時、顯示格子）；shifts 只有本店的班（算當天人數、早晚、全店工時時，支援別店的班不算）
  const extStores = sortUnits(D.extStores, (x) => x.code), extStat = D.extStations || {};
  const allSh = Object.assign({}, shifts, Object.fromEntries((D.extShifts || []).map((s) => [s.id, s])));
  const extStationsOf = (sid) => Object.values(extStat[sid.slice(0, sid.indexOf('.'))] || {});
  // 總部支援（2026-11-07）：總部同仁排到這家店的班，另列一區、唯讀、算進人數；門市名冊裡對到的支援帳號（ext）不列在一般同仁
  // 門市來源的支援帳號（st.ext==='store'）若這期還留著手動排的班，照樣列出來（標「支援帳號」），店長才點得到、清得掉（提醒清單 X1）
  // 班表只在主要單位（server/sched-primary.js，2026-11-18）：st.ext==='away'＝這位同仁的班表在別家（st.away.name），這家不能排；
  //   這期還留著的舊格子在 D.awayDays（人數、工時都不算），有才列出來（標「支援・班表在○○」），點格子只能清空
  const cellsOf = (st) => (st.ext === 'away' ? (D.awayDays || {})[st.emp_id] : D.days[st.emp_id]) || {};
  const extTag = (st, tag) => (st.ext === 'away' ? `<${tag} class="sc-suptag sc-extacct sc-away">支援・班表在${esc((st.away && st.away.name) || '主要單位')}</${tag}>` : st.ext ? `<${tag} class="sc-suptag sc-extacct">支援帳號</${tag}>` : '');
  const heldExt = (st) => (st.ext === 'store' && D.dates.some((d) => ((D.days[st.emp_id] || {})[d] || {}).shift_id)) || (st.ext === 'away' && Object.keys(cellsOf(st)).length > 0);
  const staff = D.staff.filter((st) => (!st.ext || heldExt(st)) && D.dates.some((d) => (!st.hire_date || st.hire_date <= d) && (!st.leave_date || d <= st.leave_date)));
  const sup = D.support || [];
  const locked = D.meta.locked;
  const ses = ctx.session || getSession();
  const canLock = canEdit(ses);       // 個人登入：排班、鎖定、解鎖、重送都只有店長同等職、人資主管、管理員（伺服器另外擋，這裡只是不顯示）
  const byCell = {}, byDay = {};
  // 能排班的人才看得到「要手動補」那句；自動排班從哪天起排（伺服器給的 editFrom，舊伺服器沒給就自己算明天）
  const results = canLock ? pastBlankHint(D.results, D.editFrom || addDays(todayTaipei(), 1)) : D.results;
  for (const r of results) {
    if (r.emp_id && r.date) (byCell[r.emp_id + '|' + r.date] = byCell[r.emp_id + '|' + r.date] || []).push(r);
    else if (r.date && !r.emp_id) (byDay[r.date] = byDay[r.date] || []).push(r);
  }
  const counts = { block: 0, warn: 0, info: 0 };
  D.results.forEach((r) => { counts[r.level]++; });
  const target = D.cfg && D.cfg.ratio_target;
  const msgNotes = S.msgNotes && S.msgNotes.head === (S.err || S.msg) ? S.msgNotes.list : null;
  // 工作站別（station-spec §7）：店裡沒有任何站別就完全不畫站別相關的東西（現有畫面零變化）。stMap 含停用的站（舊格子照樣顯示）。
  const stList = D.stations || [], stMap = Object.fromEntries(stList.map((x) => [x.id, x]));
  const stActive = stList.filter((x) => x.active);
  // 「隱藏工作站」（Eason 2026-10-27）：只藏格子小標與各站人數（stShow），鎖定判斷、改站別面板照用 stActive
  const hideSt = stHidden(), stShow = hideSt ? [] : stActive;
  const stTag = (c) => {
    if (hideSt || !c || !c.shift_id) return '';
    const one = (id, sid) => {
      if (isExtId(sid)) { const x = id && (extStat[sid.slice(0, sid.indexOf('.'))] || {})[id]; return x ? `<small class="sc-sn sc-xsn${x.active ? '' : ' off'}" data-xstation="${esc(x.id)}"${x.color ? ` style="color:${esc(x.color)}"` : ''}>${esc(x.name)}</small>` : ''; }      // 支援別家門市的班：站別是那家店的
      const x = id && stMap[id]; return x ? `<small class="sc-sn${x.active ? '' : ' off'}${x.name === '收班' ? ' sc-sn-close' : ''}" data-station="${esc(x.id)}"${x.color ? ` style="color:${esc(x.color)}"` : ''}>${esc(x.name)}</small>` : '';
    };
    // 一天兩班各選各的站（2026-11-07）：兩個站都列；沒選站＝空白（2026-10-31 Eason：只顯示有指定的工作站；2026-11-01 起也不列入提醒）
    return one(c.station_id, c.shift_id) + (c.shift2_id && (c.station2_id !== c.station_id || isExtId(c.shift_id) !== isExtId(c.shift2_id)) ? one(c.station2_id, c.shift2_id) : '');
  };
  const narrow = window.matchMedia && window.matchMedia('(max-width: 860px)').matches;
  const view = S.view || (narrow ? 'day' : 'grid');
  if (!S.day || !D.dates.includes(S.day)) S.day = D.dates.includes(D.today) ? D.today : D.dates[0];
  const pub = D.meta.publication;
  const bday = (st, d) => st.birthday && st.birthday.slice(5) === d.slice(5);
  // 六日、同仁生日各有底色（Eason 2026-10-12）
  // 假日淡紅底（Eason 2026-10-12）：照人事行政總處辦公日曆——六日（補行上班的週六除外）、國定假日、補假
  const gov = D.holidays.gov || { off: {}, work: [] };
  const govOff = (d) => (gov.off || {})[d] || '';
  const isWe = (d) => { const w = weekday(d); return ((w === 0 || w === 6) && !(gov.work || []).includes(d)) || !!D.holidays.days[d] || !!govOff(d); };
  // 本期休假天數＝例假＋休息日（沒出勤）＋請假；請假另外分列（Eason 2026-10-12）
  const offOf = (st) => {
    let n = 0; const lv = {};
    for (const d of D.dates) {
      if ((st.hire_date && st.hire_date > d) || (st.leave_date && d > st.leave_date)) continue;
      const c = (D.days[st.emp_id] || {})[d];
      if (!c || c.shift_id) continue;
      if (c.day_type === 'R' || c.day_type === 'H') n++;
      else if (c.day_type === 'L') { n++; const k = LEAVE_LABEL[c.leave] || '假'; lv[k] = (lv[k] || 0) + 1; }
    }
    return { n, lv };
  };
  // 本期排班時數（2026-10-31 Eason：休假天數右邊加一欄；小時用小數，149:30 → 149.5）：在職日有排班的格子，照班別扣掉休息後的工時加總（含休息日加班）
  const hoursOf = (st) => D.dates.reduce((a, d) => { const c = (D.days[st.emp_id] || {})[d], s = cellShift(allSh, c); return a + (s && inJobOn(st, d) ? shiftMinutes(s) : 0); }, 0);      // 個人工時含支援別家門市的班
  // 名字下方一行「正職・特休 14.9」（排班改版 2026-12-16）：身分（正職／計時）・剩餘特休（薪資系統的餘額）；特休拿不到（計時）就只有身分
  // 剩餘特休是薪資系統的數字，要等那天過了、考勤核定才扣；班表上今天起已排的特休另外標出來（2026-10-31 Eason：排了 1 天怎麼還是 7 天）→ 數字後面標「（排 N）」
  loadAnnual(ctx.rerender);
  const annualPlanned = (st) => D.dates.filter((d) => d >= todayTaipei() && inJobOn(st, d) && ((D.days[st.emp_id] || {})[d] || {}).day_type === 'L' && D.days[st.emp_id][d].leave === '特').length;
  const kindOf = (st) => { const d0 = D.dates.find((d) => inJobOn(st, d)); const t = d0 ? termAt(D.terms, st.emp_id, d0) : null; return t && t.kind === 'ft' ? '正職' : t && t.kind === 'pt' ? '計時' : ''; };
  const subTxt = (st) => {
    const a = S.annual && S.annual[st.emp_id], n = a == null ? 0 : annualPlanned(st), last = D.dates[D.dates.length - 1];
    const parts = [kindOf(st)];
    if (a != null) parts.push(`特休 ${a}${n ? `（排 ${n}）` : ''}`);
    if (st.leave_date && st.leave_date <= last) parts.push(`${md(st.leave_date)} 離職`); else if (st.hire_date && st.hire_date > D.dates[0]) parts.push(`${md(st.hire_date)} 到職`);
    const t = parts.filter(Boolean).join('・');
    return t ? `<small class="sc-al" title="${esc(a == null ? t : `特休剩 ${a} 天${n ? `（本期已排 ${n} 天，考勤核定後才會扣）` : ''}`)}">${esc(t)}</small>` : '';
  };

  // 支援來源標籤：總部同仁「總部支援」；別家門市排來的「門市支援・新竹光復店」，原店那一期還沒鎖定再加「原店還沒鎖定」（班表先算進人數，原店改了會跟著變）
  const supTag = (x, tag) => (x.kind === 'store'
    ? `<${tag} class="sc-suptag sc-storesup" data-from="${esc(x.from_store)}">門市支援・${esc(x.from_name)}</${tag}>${x.origin_locked ? '' : `<${tag} class="sc-suptag sc-unlocked">原店還沒鎖定</${tag}>`}`
    : `<${tag} class="sc-suptag">總部支援</${tag}>`);
  const supTitle = (x) => (x.kind === 'store' ? `${x.from_name}排的，這家店不能改${x.origin_locked ? '' : '（原店還沒鎖定）'}` : '總部同仁排的，門市不能改');
  const ratioCls = (r) => (r == null || !target ? '' : r < target ? ' low' : ' good');
  // 當天總人數（Eason 2026-10-11：不分班別，只看當天幾個人上班）；需要人數＝各班最少人數加總
  const inJobOn = (st, d) => (!st.hire_date || st.hire_date <= d) && (!st.leave_date || d <= st.leave_date);
  const cellsOn = (d) => staff.filter((st) => inJobOn(st, d)).map((st) => localCell((D.days[st.emp_id] || {})[d])).concat(sup.map((x) => x.days[d])).filter(Boolean);      // 當天每個人的格子（含總部／門市支援進來的；這家店的人支援別家門市的班不算）
  const dayTotal = (d) => cellsOn(d).filter((c) => c.shift_id).length;
  // 當天排定總工時（2026-11-01 Eason：當天人數下方一列）：在職、有排班的人照班別扣掉休息後的工時加總，跟右邊「排班時數」同一套算法
  const dayMin = (d) => cellsOn(d).reduce((a, c) => { const s = cellShift(shifts, c); return a + (s ? shiftMinutes(s) : 0); }, 0);
  const hrTxt = (min) => +(min / 60).toFixed(2);
  const stCount = (d, id) => cellsOn(d).reduce((a, c) => (!c.shift_id ? a : a + (c.station_id === id ? 1 : 0) + (c.shift2_id && c.station2_id === id ? 1 : 0)), 0);      // 兩班各算一人次
  const stNeed = (d, id) => ((D.stationNeed || {})[d] || {})[id] || 0;
  // 統計列只列有設最少人數的站（這期任一天有設）；沒設的站（例：收班）只在格子上顯示站名，不另列一排人數（2026-10-31 Eason）
  const stCntShow = stShow.filter((x) => D.dates.some((d) => stNeed(d, x.id) > 0));
  const dayNeed = (d) => Object.values(D.demand[d] || {}).reduce((a, x) => a + (x.min || 0), 0);
  // 當天人數只顯示早／晚（2026-10-31 Eason）：照上班時間分、不看班名——早＝15:00 以前開始，晚＝18:00 以後才結束（含跨夜）；二段班、整天班兩邊都算
  const dayEL = (d) => { let e = 0, l = 0; for (const c of cellsOn(d)) { const s = cellShift(shifts, c); if (!s) continue; if (isEarly(s)) e++; if (isLate(s)) l++; } return { e, l }; };
  // 每天的午餐／晚餐備註（全店共用，Eason 2026-10-26）：放在日期下方、同仁上方；鎖定後也能改，存了自動重送 LINE
  const NOTE_KINDS = [['lunch', '午餐備註'], ['dinner', '晚餐備註']];
  const noteOf = (d, k) => ((D.notes || {})[d] || {})[k] || '';
  const noteColor = (d, k) => { const c = noteOf(d, k + '_color'); return NOTE_COLORS[c] ? c : ''; };
  const noteStyle = (c) => (c ? ` style="color:${NOTE_COLORS[c][1]}"` : '');
  // 字體顏色選擇：預設＋固定色票（Eason 2026-11-01）
  const colorPick = (k, cur) => `<div class="sc-ncol" role="group" aria-label="字體顏色" data-k="${k}" data-c="${cur}">${[['', ['預設', '']]].concat(Object.entries(NOTE_COLORS)).map(([c, [name, hex]]) =>
    `<button type="button" class="sc-ncsw${c === cur ? ' on' : ''}" data-c="${c}" aria-pressed="${c === cur}" title="${name}"${hex ? ` style="color:${hex}"` : ''}>${name}</button>`).join('')}</div>`;
  // 預估營業額以月為單位：本期碰到的每個月一格。排班改版（2026-12-16）：平常顯示數字，點了才變輸入框（存檔邏輯照舊：改完離開欄位就存）；每工時營業額、整月排班時數、目標都留著
  const monthsHtml = (D.months || []).map((m) => {
    const ml = +m.ym.slice(5);
    const val = canLock && S.revEdit === m.ym
      ? `<input type="number" inputmode="numeric" min="0" id="scRev-${m.ym}" class="sc-mrev" data-ym="${m.ym}" value="${m.revenue == null ? '' : m.revenue}" aria-label="${ml} 月預估營業額（元）">`
      : `<button type="button" class="sc-rv${m.revenue == null ? ' none' : ''}" data-ym="${m.ym}" aria-label="${ml} 月預估營業額：${m.revenue == null ? '未填' : fmtN(m.revenue) + ' 元'}${canLock ? '，點一下修改' : ''}"${canLock ? ' title="點一下修改"' : ''}>${m.revenue == null ? '未填' : fmtN(m.revenue)}</button>`;
    return `<div class="sc-sc sc-month"><span class="sc-sl">${ml} 月預估營業額</span><div class="sc-sv">${val}<span class="sc-sr">每工時 <b class="${ratioCls(m.ratio)}">${m.ratio == null ? '—' : fmtN(m.ratio)}</b> 元</span></div>
      <span class="sc-sm">整月排班 ${hm(m.minutes)} 小時${target ? `・目標 ${fmtN(target)} 元` : ''}</span>${gapNote(m) ? `<span class="sc-gap">${gapNote(m)}</span>` : ''}</div>`;
  }).join('');
  // 匯出 PDF 時印在標題下方（2026-11-01 Eason：畫面上的營業額區塊列印時藏起來，數字改印在這一行；整月工時是日曆月，不是這一期）
  const printRev = (D.months || []).length ? `<div class="sc-printrev">${D.months.map((m) => `<span>${+m.ym.slice(5)} 月預估營業額 ${m.revenue == null ? '未填' : m.revenue.toLocaleString() + ' 元'}｜每工時營業額 ${m.ratio == null ? '—' : m.ratio.toLocaleString() + ' 元'}｜整月排班 ${hm(m.minutes)} 小時${target ? `｜目標 ${target.toLocaleString()} 元` : ''}${gapNote(m) ? `｜${gapNote(m)}` : ''}</span>`).join('')}</div>` : '';

  // 排班前檢查清單（Eason 2026-10-27）：只給能排班的人、未鎖定的期；班別、同仁身分沒設好擋自動排班；全部設好收成一行
  const ck = setupChecklist(D);
  const ckMark = (i) => (!i.ok ? { must: '✕', rec: '!', opt: '○' }[i.level] : i.key === 'pins' ? '○' : '✓');
  const ckCls = (i) => (i.key === 'pins' || (i.level === 'opt' && !i.ok) ? 'opt' : i.ok ? 'ok' : i.level === 'must' ? 'bad' : 'warn');
  const guideA = '<a id="scGuide" class="sc-ckguide" href="schedule-guide.html" target="_blank" rel="noopener">📖 看完整圖解</a>';
  let checkHtml = '';
  if (!locked && canLock) {
    if (ck.allDone && !S.ckOpen) checkHtml = `<div id="scCheck" class="sc-check done"><span class="sc-ckdone">✓ 排班前設定都完成了</span><button type="button" class="btn ghost sm" id="scCkMore">展開</button>${guideA}</div>`;
    else checkHtml = `<div id="scCheck" class="sc-check"><b class="sc-cktitle">開始排班前，先把這幾項設好</b>
      ${ck.items.map((i) => `<div class="sc-ck ${ckCls(i)}" data-key="${i.key}"><span class="sc-ckmark" aria-hidden="true">${ckMark(i)}</span><span class="sc-cktext">${esc(i.text)}</span>${!i.ok && i.tab ? `<a class="sc-ckgo" href="#/schedule/${i.tab}">去設定 ›</a>` : !i.ok && i.field ? `<button type="button" class="sc-ckgo sc-ckfield" data-field="${i.field}">去填寫 ›</button>` : ''}</div>`).join('')}
      <div class="sc-ckfoot">${guideA}${ck.allDone ? '<button type="button" class="btn ghost sm" id="scCkMore">收起</button>' : ''}</div></div>`;
  }

  // 班表在別家的同仁（支援帳號）：白話說明為什麼這裡不能排他
  const awayList = D.staff.filter((st) => st.ext === 'away' && D.dates.some((d) => (!st.hire_date || st.hire_date <= d) && (!st.leave_date || d <= st.leave_date)));
  const awayNote = awayList.length ? `<div class="note mt sc-awaynote" id="scAwayNote">${awayList.map((st) => `<div>${esc(st.name)} 的班表在〈${esc((st.away && st.away.name) || '主要單位')}〉，請到那邊排；要來這家上班請在那邊選這家的班別。</div>`).join('')}</div>` : '';
  // 自動排班只排明天起（主管 2026-12-03 定案丙；今天先整格不動）：這一期碰到今天或已過去的日子時，在按鈕旁說明
  const autoFrom = D.editFrom || addDays(todayTaipei(), 1);      // 伺服器給的（自動排班、清空共用同一個 editFrom）；舊伺服器沒給就自己算明天
  const autoFromHint = autoFrom <= D.dates[0] ? '' : `<span class="hint sc-autofrom" id="scAutoFrom">${autoFrom > D.dates[D.dates.length - 1] ? '這一期的日子都已經到了，自動排班不會更動今天和之前的格子' : `自動排班只排 ${md(autoFrom)} 起，今天和之前的格子不會被更動`}</span>`;
  // ---- 工具列（排班改版 2026-12-16，主管原型）：門市選單（最左）｜‹ 期別 日期 ›｜狀態合成一個標籤｜整期／單日、匯出 PDF、更多 ⋯ ----
  // 嵌入管理系統（?only=schedule）：頁頂原本的「姓名・門市　換店」併進來，同 12/15 考勤管理（modules/duty/dq-head.js）：多家店＝門市選單、只有一家＝店名；shell 那一行只留給讀屏（schedule.css body.sc-merged）
  const storeList = (() => { const l = ((ses && ses.stores) || []).filter((x) => x.schedule !== false); return ses && l.length && !l.some((x) => x.code === ses.code) ? [{ code: ses.code, name: ses.name }].concat(l) : l; })();
  const storeEl = !(EMBED && ONLY === 'schedule' && ses && ses.person) ? ''
    : storeList.length > 1 ? `<select id="scStoreSel" class="sc-storesel" aria-label="門市">${sortUnits(storeList, (x) => x.code).map((x) => `<option value="${esc(x.code)}"${x.code === ses.code ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
    : `<span class="sc-store1" id="scStoreName">${esc((ses && ses.name) || '')}</span>`;
  const pubTxt = !pub ? '' : pub.kind === 'unpublish' && pub.status === 'sent' ? 'LINE 已撤下' : (PUB_TEXT[pub.status] || '');
  const stateTag = `<span class="tag sc-stag ${locked ? 'on' : ''}${pub && pub.status === 'failed' ? ' bad' : ''}" id="scLockTag" title="${esc((pub && pub.last_error) || '')}"><span id="scLockTxt">${locked ? '已鎖定' : '排班中'}</span>${pubTxt ? `<span id="scPubTag" class="sc-pub">${pubTxt}</span>` : ''}</span>`;
  const flags = (D.period === 'T00' ? '<span class="tag">試排期，不送 LINE</span>' : '') + (D.meta.clockAlias === null && D.period !== 'T00' ? '<span class="tag">這家店沒有 LINE 打卡，鎖定不送 LINE</span>' : '');
  const lockTitle = locked ? '解除後同仁在 LINE 會暫時看不到這一期班表，改好要再確定一次' : '確定後同仁在 LINE 看得到這一期班表；要再改得先解除鎖定';
  const lockBtn = (cls) => `<button type="button" class="${cls}" id="scLock" title="${lockTitle}"${waitAttr('lock')}>${locked ? '解除鎖定' : S.waitAct === 'lock' ? WAIT_TXT : '確定班表並傳給同仁'}</button>`;
  // 「更多 ⋯」：次要或危險的操作（匯入、範本、隱藏工作站、清空、解除鎖定）。沒鎖定時「確定班表並傳給同仁」照樣放外面當主要按鈕
  const moreItems = canLock ? importButtons(locked, canLock).replace(/class="btn ghost"/g, 'class="sc-mi"')
    + (stList.length ? stToggleHtml('scStToggle').replace('class="btn ghost"', 'class="sc-mi"') : '')
    + (locked ? '' : `<button type="button" class="sc-mi danger" id="scClear"${waitAttr('clear')}>${S.waitAct === 'clear' ? WAIT_TXT : '清空這一期'}</button>`)
    + (locked ? lockBtn('sc-mi danger') : '') : '';
  const moreEl = canLock ? `<div class="sc-more"><button type="button" class="sc-tb" id="scMore" aria-haspopup="true" aria-expanded="false" aria-controls="scMenu">更多 ⋯</button><div class="sc-menu" id="scMenu" role="group" aria-label="更多操作" hidden>${moreItems}</div></div>` : '';
  const head = `<div class="sc-head">
    <div class="sc-printtitle">${esc((ctx.session && ctx.session.name) || '')} 班表　${esc(D.period)}　${md(D.dates[0])}–${md(periodEnd(D.period))}</div>${printRev}
    <div class="sc-bar">
      ${storeEl ? `<div class="sc-barstore">${storeEl}</div>` : ''}
      <div class="sc-period"><button type="button" class="sc-nav" id="scPrev" aria-label="上一期">‹</button>
        <div class="sc-pt"><b>${esc(D.period)}</b><span class="sc-range">${md(D.dates[0])}（日）– ${md(periodEnd(D.period))}（六）</span></div>
        <button type="button" class="sc-nav" id="scNext" aria-label="下一期">›</button></div>
      <div class="sc-state">${stateTag}${canLock && pub && (pub.status === 'failed' || pub.status === 'pending') ? '<button type="button" class="sc-tb sm" id="scResend">立即重送</button>' : ''}</div>
      <span class="grow"></span>
      <div class="sc-seg" role="group" aria-label="檢視方式"><button type="button" id="scViewGrid" class="${view === 'grid' ? 'on' : ''}">整期</button><button type="button" id="scViewDay" class="${view === 'day' ? 'on' : ''}">單日</button></div>
      <button type="button" class="sc-tb" id="scPdf"${waitAttr('pdf')}>${S.waitAct === 'pdf' ? WAIT_TXT : '匯出 PDF'}</button>
      ${moreEl}
    </div>
    ${locked || !canLock ? '' : `<div class="sc-acts2"><button type="button" class="btn" id="scAuto"${ck.blockers.length ? ' disabled' : waitAttr('auto')}>${ck.blockers.length ? `自動排班（先完成：${esc(ck.blockers.join('、'))}）` : S.waitAct === 'auto' ? WAIT_TXT : '自動排班'}</button><label class="sc-chk"><input type="checkbox" id="scAll"> 連手動改過的也重排</label>${autoFromHint}<span class="grow"></span>${lockBtn('btn')}</div>`}
    ${flags ? `<div class="sc-flags">${flags}</div>` : ''}
    ${checkHtml}
    ${awayNote}
    ${D.meta.needs_recheck ? '<div class="note warn mt" role="alert">這一期已鎖定，但之後的變動（上一期改班、同仁到職或離職日、別家門市排了同一個人）讓它出現不合規定的地方，請看提醒清單的紅字。請解除鎖定、修正後再鎖定。</div>' : ''}
    ${rosterNotesHtml(D.rosterNotes, esc)}
    <div id="scMsg" class="${S.err ? 'err' : msgNotes ? 'note sc-msgwarn' : 'okmsg'}" role="status">${esc(S.err || S.msg || '')}${msgNotes ? msgNotes.map((n) => `<div>${esc(n)}</div>`).join('') : ''}${S.err && (S.goTabs || []).length ? goLinks(S.goTabs) : ''}</div>
  </div>`;

  // ---- 摘要列：一張白卡。兩個月預估營業額＋每工時營業額、這期排班總時數；右邊提醒件數標籤＋「看清單 ›」（展開原本的提醒清單）----
  const totalMin = D.dates.reduce((a, d) => a + dayMin(d), 0);
  const chips = D.results.length ? `<span class="lv-tags">${counts.block ? `<span class="lv block">${counts.block} 個要修正</span>` : '<span class="lv ok">沒有違反規定</span>'}${counts.warn ? `<span class="lv warn">${counts.warn} 個警告</span>` : ''}${counts.info ? `<span class="lv info">${counts.info} 個提醒</span>` : ''}</span><button type="button" class="sc-sumgo" id="scSumGo" aria-expanded="${!!S.sumOpen}" aria-controls="scSumList">看清單 ›</button>` : '';
  // 手機（≤860）摘要卡預設收成一行「11 月預估營業額 1,300,000 ・ 20 個警告 ›」，點了展開（CSS 只在手機生效；桌機照舊整張攤開）：單日內容不被推到下面
  const m0 = (D.months || [])[0];
  const oneN = counts.block ? `${counts.block} 個要修正` : counts.warn ? `${counts.warn} 個警告` : counts.info ? `${counts.info} 個提醒` : D.results.length ? '沒有違反規定' : '';
  const sumOne = `<button type="button" class="sc-sumone" id="scSumOne" aria-expanded="${!!S.sumCard}" aria-controls="scSumm"><span class="so-t">${m0 ? `${+m0.ym.slice(5)} 月預估營業額 ${m0.revenue == null ? '未填' : fmtN(m0.revenue)}` : '預估營業額與提醒'}</span>${oneN ? `<span class="so-n${counts.block ? ' block' : counts.warn ? ' warn' : ''}">${oneN}</span>` : ''}<i class="so-c" aria-hidden="true">›</i></button>`;
  const sum = `<div class="sc-summ${S.sumCard ? '' : ' sc-collapsed'}" id="scSumm">${sumOne}${monthsHtml}<div class="sc-sc sc-tot"><span class="sc-sl">這期排班總時數</span><div class="sc-sv"><b id="scTotalHrs">${hrTxt(totalMin)}</b><span class="sc-sr">小時</span></div></div>${chips ? `<div class="sc-sw">${chips}</div>` : ''}</div>`
    + (D.results.length ? `<div class="card sc-sum" id="scSumList"${S.sumOpen ? '' : ' hidden'}><ul class="sc-list">${results.slice().sort((a, b) => LV_RANK[a.level] - LV_RANK[b.level]).slice(0, 80).map((r) => `<li class="lv-${toneOf(r)}">${esc(r.msg)}</li>`).join('')}${D.results.length > 80 ? `<li class="lv-info" id="scSumMore">另有 ${D.results.length - 80} 筆未列</li>` : ''}</ul></div>` : '');

  // 日期欄標題：只寫日、月初寫 12/1；下方星期（國定假日寫「國定」、行政院補假寫「補假」，滑過看名稱）
  const dayLab = (d) => (+d.slice(8, 10) === 1 ? md(d) : String(+d.slice(8, 10)));
  const w0 = (i) => (i % 7 === 0 ? ' w0' : '');      // 每週第一天左邊加分隔線
  let body;
  if (view === 'grid') {
    const nW = Math.ceil(D.dates.length / 7);
    const wkRow = `<tr class="sc-wk"><th class="sc-name" rowspan="2">同仁</th>${Array.from({ length: nW }, (_, i) => { const n = Math.min(7, D.dates.length - i * 7); return `<th class="sc-wkh w0" colspan="${n}" scope="colgroup">第 ${i + 1} 週<span>${md(D.dates[i * 7])}–${md(D.dates[i * 7 + n - 1])}</span></th>`; }).join('')}<th class="sc-offh" rowspan="2">休假<small>天</small></th><th class="sc-hrh" rowspan="2">時數</th></tr>`;
    const th = D.dates.map((d, i) => { const w = weekday(d), hol = D.holidays.days[d], g = !hol && govOff(d); return `<th class="sc-dh${isWe(d) ? ' we' : ''}${hol ? ' hol' : ''}${w0(i)}" title="${esc(withPtNote(hol || (g ? g + '（行政院人事行政總處辦公日曆，非勞基法國定假日）' : movedNote(D.holidays, d)), ptNote(D.holidays, D.holidaysPt, d)))}">${dayLab(d)}<small>${hol ? '國定' : g ? '補假' : WD[w]}</small></th>`; }).join('');
    const rows = staff.map((st) => {
      const tds = D.dates.map((d, i) => {
        const c = cellsOf(st)[d];
        const inJob = (!st.hire_date || st.hire_date <= d) && (!st.leave_date || d <= st.leave_date);
        if (!inJob) return `<td class="sc-c na${w0(i)}"></td>`;
        const x = cellText(c, allSh), iss = byCell[st.emp_id + '|' + d] || [];
        const lv = iss.length ? topTone(iss) : '';
        const pin = (D.pins[st.emp_id] || {})[d];
        const sel = S.sel && S.sel.emp === st.emp_id && S.sel.date === d;
        const pinCls = !pin ? '' : pin.kind === 'off' ? ' pin-off' : ' pin';   // 指定休假：黃底；指定上班／班別：右上小黑點
        return `<td class="sc-c ${x.cls}${x.color ? ' shc' : ''}${isWe(d) ? ' we' : ''}${bday(st, d) ? ' bd' : ''}${lv ? ' i-' + lv : ''}${sel ? ' sel' : ''}${pinCls}${c && c.pending ? ' pend' : ''}${w0(i)}"${x.color ? ` style="--shc:${x.color}"` : ''} data-emp="${esc(st.emp_id)}" data-date="${d}" title="${esc((c && c.pending ? [PEND_TITLE] : []).concat(iss.map((r) => r.msg), pin && pin.kind === 'off' ? ['指定休假'] : [], x.ot ? ['休息日加班'] : [], bday(st, d) ? ['生日'] : []).join('\n'))}">${esc(x.t)}${otTag(x)}${stTag(c)}${bday(st, d) ? '<i class="sc-bd" title="生日">生日</i>' : ''}</td>`;
      }).join('');
      const o = offOf(st), lvs = Object.entries(o.lv).map(([k, v]) => k + ' ' + v).join('・');
      return `<tr><th class="sc-name" scope="row"><span class="sc-nm">${esc(st.name)}</span>${subTxt(st)}${extTag(st, 'small')}</th>${tds}<td class="sc-off"${lvs ? ` title="${esc(lvs)}"` : ''}><b>${o.n}</b>${lvs ? `<small>${esc(lvs)}</small>` : ''}</td><td class="sc-hr"><b>${+(hoursOf(st) / 60).toFixed(2)}</b></td></tr>`;
    }).join('');
    const supHr = (x) => D.dates.reduce((a, d) => { const s = cellShift(shifts, x.days[d]); return a + (s ? shiftMinutes(s) : 0); }, 0);
    const supRows = sup.map((x) => `<tr class="sc-suprow${x.kind === 'store' ? ' sc-suprow-store' : ''}" data-sup="${esc(x.key)}"><th class="sc-name" scope="row"><span class="sc-nm">${esc(x.name)}</span>${supTag(x, 'small')}</th>${D.dates.map((d, i) => {
      const c = x.days[d], t = cellText(c, shifts);
      return `<td class="sc-c sup ${c ? t.cls : 'empty'}${isWe(d) ? ' we' : ''}${w0(i)}" title="${esc(supTitle(x))}">${c ? esc(t.t) + stTag(c) : ''}</td>`;
    }).join('')}<td class="sc-off"></td><td class="sc-hr"><b>${+(supHr(x) / 60).toFixed(2)}</b></td></tr>`).join('');
    // 底部統計：早班人數、晚班人數（早晚判斷沿用 isEarly／isLate；缺人＝當天人數少於各班最少人數加總，照舊標紅）、當天工時
    const cnt = [['e', '早班人數'], ['l', '晚班人數']].map(([k, label]) => `<tr class="sc-cnt sc-cnt-${k}"><th scope="row">${label}</th>${D.dates.map((d, i) => {
      const n = dayTotal(d), need = dayNeed(d), el = dayEL(d);
      return `<td class="${need && n < need ? 'short' : ''}${isWe(d) ? ' we' : ''}${w0(i)}" title="共 ${n} 人上班${need ? `，至少要 ${need} 人` : ''}">${el[k]}</td>`;
    }).join('')}<td class="sc-off"></td><td class="sc-hr"></td></tr>`).join('')
      + `<tr class="sc-dhr"><th scope="row">當天工時</th>${D.dates.map((d, i) => `<td class="${isWe(d) ? 'we' : ''}${w0(i)}" title="當天排定總工時（扣掉休息）">${hrTxt(dayMin(d))}</td>`).join('')}`
      + `<td class="sc-off"></td><td class="sc-hr" title="這期全店排定總工時"><b>${hrTxt(D.dates.reduce((a, d) => a + dayMin(d), 0))}</b></td></tr>`;
    // 午餐／晚餐備註：兩列照舊（字小、太長省略、滑過 title 看全文）
    const noteRows = NOTE_KINDS.map(([k, label]) => `<tr class="sc-noterow"><th scope="row">${label}</th>${D.dates.map((d, i) => {
      const t = noteOf(d, k);
      return `<td class="sc-nt${isWe(d) ? ' we' : ''}${t ? ' has' : ''}${S.noteSel === d ? ' sel' : ''}${w0(i)}" data-note="${d}" data-kind="${k}" title="${esc(t || (canLock ? '點一下寫' + label : ''))}">${t ? `<div class="sc-ntx"${noteStyle(noteColor(d, k))}>${esc(t)}</div>` : canLock ? '<span class="sc-ntadd" aria-hidden="true">＋</span>' : ''}</td>`;
    }).join('')}<td class="sc-off"></td><td class="sc-hr"></td></tr>`).join('');
    // 各站人數：每個使用中的站一列，不足最少人數的紅字「1/2」
    const stRows = stCntShow.map((x) => `<tr class="sc-stcnt" data-station="${esc(x.id)}"><th scope="row">${esc(x.name)}</th>${D.dates.map((d, i) => {
      const n = stCount(d, x.id), need = stNeed(d, x.id);
      return `<td class="${need && n < need ? 'short' : ''}${isWe(d) ? ' we' : ''}${w0(i)}" title="${esc(x.name)}${need ? `至少要 ${need} 人` : '沒有設人數'}">${n}${need ? '/' + need : ''}</td>`;
    }).join('')}<td class="sc-off"></td><td class="sc-hr"></td></tr>`).join('');
    // 表格下方：一排顏色說明＋班別時間（整齊多欄；2026-10-31 Eason 列班別與時間，2026-12-16 改多欄）
    const usedSh = new Set(); for (const st of staff) for (const d of D.dates) for (const id of cellShiftIds((D.days[st.emp_id] || {})[d])) usedSh.add(id);
    const legendSh = D.shifts.filter((s) => s.active || usedSh.has(s.id));
    const legendExt = (D.extShifts || []).filter((s) => usedSh.has(s.id));      // 這期用到的支援別家門市的班
    const keys = `<div class="sc-keys" id="scKeys"><span><i class="sw we"></i>週末、國定假日</span><span><b class="k-off">例</b><b class="k-off">休</b>沒排班</span><span><b class="k-lv">國定</b><b class="k-lv">特休</b>請假</span><span><i class="sw pin"></i>店長指定休假</span><span><i class="sw bd"></i>生日</span><span><i class="sw ln"></i>收班</span><span><i class="sw dot"></i>指定班別</span><span><i class="sw na"></i>不在職</span></div>`;
    const legend = legendSh.length || legendExt.length ? `<div class="sc-legend" id="scLegend">${legendSh.map((s) => `<span class="${segsOf(s).length > 1 ? 'two' : ''}"><b>${esc(shiftCode(s.name))}</b><em>${esc(timeText(s))}</em></span>`).join('')}${legendExt.map((s) => `<span class="sc-legx two"><b>${esc(extCode(s))}</b><em>${esc(s.name)} ${esc(timeText(s))}</em></span>`).join('')}</div>` : '';
    body = `<div class="card sc-gridcard sc-gc2"><div class="scroll"><table class="sc-grid sc-g2" style="--nd:${D.dates.length}">
      <colgroup><col class="c-nm">${D.dates.map(() => '<col class="c-d">').join('')}<col class="c-off"><col class="c-hr"></colgroup>
      <thead>${wkRow}<tr class="sc-hd">${th}</tr></thead>
      <tbody>${noteRows}${rows}${supRows}${cnt}${stRows}</tbody></table></div>${keys}${legend}<p class="hint">例假：一週一天，不能排班。休息日：可以排加班（算休息日加班）。排休：店裡排的休假。</p></div>`;
  } else {
    const d = S.day, hol = D.holidays.days[d];
    const chipsHtml = D.dates.map((x) => `<button type="button" class="sc-daychip${x === d ? ' on' : ''}${isWe(x) ? ' we' : ''}${(byDay[x] || []).length ? ' warn' : ''}" data-day="${x}" aria-label="${md(x)}（${WD[weekday(x)]}）">${dayLab(x)}<small>${WD[weekday(x)]}</small></button>`).join('');
    // 單日：分組白卡「早班 N 人／需要 N 人」「晚班 N 人／需要 N 人」＋「沒排班 N 人」＋「當天」。名單與需要人數用同一個分邊判斷（hours.js daySide）；
    //  每人只列一次：只符合 isEarly 列早班、只符合 isLate 列晚班、兩個都符合（14:00–23:00、二段班）取整班中點 15:00 前後分早晚；都不是（例：只上 15:00–18:00、或整班都排在別家門市）列「其他班別」，不漏人。
    //  ⚠ 這裡的「早班 N 人」是這張卡片列出來的人數；班表底部「早班人數／晚班人數」與「當天」卡的「早 N 人｜晚 N 人」照舊算法（二段班、整天班兩邊都算），兩邊可能差幾個人
    const GRP = { e: [], l: [], o: [] }, OFF = [];
    const timesOf = (s) => (s ? segsOf(s).map((g) => `<span>${esc(g.start)}–${esc(g.end)}</span>`).join('') : '');
    const grpOf = (c) => { const sl = cellShift(shifts, localCell(c)); return [sl ? daySide(sl) : 'o']; };
    for (const st of staff.filter((st) => (!st.hire_date || st.hire_date <= d) && (!st.leave_date || d <= st.leave_date))) {
      const c = cellsOf(st)[d], x = cellText(c, allSh), iss = byCell[st.emp_id + '|' + d] || [];
      const s = cellShift(allSh, c), pin = (D.pins[st.emp_id] || {})[d];
      const base = `data-emp="${esc(st.emp_id)}" data-date="${d}"${c && c.pending ? ` title="${PEND_TITLE}"` : ''}`;
      const msg = iss.length ? `<span class="sc-dmsg">${esc(iss.map((i) => i.msg).join('；'))}</span>` : '';
      const cls = `${bday(st, d) ? ' bd' : ''}${pin && pin.kind === 'off' ? ' pin-off' : ''}${iss.length ? ' i-' + topTone(iss) : ''}${c && c.pending ? ' pend' : ''}`;
      const name = `${esc(st.name)}${st.ext ? ' ' + extTag(st, 'i') : ''}${bday(st, d) ? ' <i class="sc-bd">生日</i>' : ''}${subTxt(st)}`;
      if (c && c.shift_id) {
        const row = `<button type="button" class="sc-drow ${x.cls}${cls}" ${base}><span class="sc-dn">${name}</span><span class="sc-dv">${timesOf(s)}</span><span class="sc-dsub">${esc(banTxt(x.t))}${otTag(x)}${stTag(c)}</span>${msg}</button>`;
        for (const g of grpOf(c)) GRP[g].push(row);
      } else {
        const tag = c && c.day_type === 'L' ? (LEAVE_LABEL[c.leave] || '假') : c && (c.day_type === 'R' || c.day_type === 'H') ? DAY_LABEL[c.day_type] : '未排';
        OFF.push(`<button type="button" class="sc-drow sc-nrow ${x.cls}${cls}" ${base}><span class="sc-dn"><b class="sc-ntag">${esc(tag)}</b>${name}${pin && pin.kind === 'off' ? '<small>（店長指定）</small>' : ''}</span>${msg}</button>`);
      }
    }
    for (const x of sup.filter((x) => x.days[d])) {      // 總部／別家門市排來的支援（唯讀）
      const c = x.days[d], t = cellText(c, shifts), sh = cellShift(shifts, c);
      const row = `<div class="sc-drow sup ${t.cls}" data-sup="${esc(x.key)}" title="${esc(supTitle(x))}"><span class="sc-dn">${esc(x.name)} ${supTag(x, 'i')}</span><span class="sc-dv">${timesOf(sh)}</span><span class="sc-dsub">${esc(banTxt(t.t))}${stTag(c)}</span></div>`;
      if (c && c.shift_id) for (const g of grpOf(c)) GRP[g].push(row); else OFF.push(row);
    }
    const needs = needBySide(D.demand[d], shifts);
    const card = (key, title) => {
      const list = GRP[key], need = needs[key];
      return list.length || need ? `<section class="sc-grp sc-grp-${key}" data-grp="${key}"><h3>${title} <b>${list.length}</b> 人${need ? `<span class="sc-need${list.length < need ? ' bad' : ''}">需要 ${need} 人</span>` : ''}</h3>${list.join('') || '<p class="sc-none">沒有人</p>'}</section>` : '';
    };
    const n = dayTotal(d), nd = dayNeed(d), el = dayEL(d);
    const dayTags = `<span class="tag ${nd && n < nd ? 'bad' : ''}" id="scDayCount" title="照班表底部的早班人數、晚班人數：二段班、整天班兩邊都算">早 ${el.e} 人｜晚 ${el.l} 人</span>`
      + stCntShow.map((x) => { const k = stCount(d, x.id), nn = stNeed(d, x.id); return `<span class="tag sc-dst ${nn && k < nn ? 'bad' : ''}" data-station="${esc(x.id)}">${esc(x.name)} ${k}${nn ? '/' + nn : ''}</span>`; }).join('');
    const warns = (byDay[d] || []).map((x) => `<div class="note warn">${esc(x.msg)}</div>`).join('');
    const rowIss = staff.some((st) => (byCell[st.emp_id + '|' + d] || []).length);
    body = `<div class="sc-dayview"><div class="sc-days">${chipsHtml}</div>
      <div class="sc-dgrid">${card('e', '早班')}${card('l', '晚班')}${card('o', '其他班別')}
      <section class="sc-grp sc-grp-off" data-grp="off"><h3>沒排班 <b>${OFF.length}</b> 人</h3>${OFF.join('') || '<p class="sc-none">沒有人</p>'}</section>
      <section class="sc-grp sc-grp-sum"><h3>當天 <small>${md(d)}（${WD[weekday(d)]}）</small>${hol ? `<span class="tag">${esc(hol)}</span>` : movedNote(D.holidays, d) ? `<span class="tag">${esc(movedNote(D.holidays, d))}</span>` : ''}${ptNote(D.holidays, D.holidaysPt, d) ? `<span class="tag">${esc(ptNote(D.holidays, D.holidaysPt, d))}</span>` : ''}<span class="sc-need" id="scDayHours">總工時 ${hrTxt(dayMin(d))} 小時</span></h3>
        <div class="sc-dtags">${dayTags}</div>
        <div class="sc-dnotes" id="scDayNotes">${NOTE_KINDS.map(([k, label]) => `<div class="sc-dnote${noteOf(d, k) ? ' has' : ''}"><b>${label}</b><span id="scDayNote-${k}"${noteStyle(noteColor(d, k))}>${noteOf(d, k) ? esc(noteOf(d, k)) : '（沒有）'}</span></div>`).join('')}
          ${canLock ? `<button type="button" class="btn ghost sm" id="scDayNoteEdit" data-note="${d}">寫備註</button>` : ''}</div>
        <div class="sc-dwarn">${warns || (rowIss ? '<p class="sc-none">警告：看上面各人的紅字</p>' : '<p class="sc-none">警告：無</p>')}</div></section></div></div>`;
  }

  // 編輯列：選了一格才出現。
  // 工作站別（station-spec §7）：站別與班別分開存——「套用」只存班別（saveDays，不收站別）、「儲存站別」只存站別（setStation）；
  // 站別下拉只在這一格目前（已存）就是上班格時出現，兩邊不會打架。期別鎖定中：其他欄位維持唯讀，只剩站別可改（不問核定密碼、不解鎖）。
  // 門市互相支援排班（2026-11-09）：班別選單多「支援其他門市的班」（每家店一組，存成「門市代號.班別」）；支援那班的站別是那家店的站，
  //  選班別時就在旁邊選（#scXSt／#scXSt2，跟著「套用」一起存）；已存的格子在未鎖定時不重複出現在下面的站別列，鎖定後只能改站別時才出現。
  let editor = '';
  if (S.sel) {
    const st = D.staff.find((x) => x.emp_id === S.sel.emp);
    const c = (D.days[S.sel.emp] || {})[S.sel.date] || {};
    const iss = byCell[S.sel.emp + '|' + S.sel.date] || [];
    const head2 = `<b>${esc(st ? st.name : '')}　${md(S.sel.date)}（${WD[weekday(S.sel.date)]}）</b>`;
    const slotName = (id) => (isExtId(id) ? (allSh[id] ? extCode(allSh[id]) : id) : shiftCode((shifts[id] || {}).name || ''));
    // 一天兩班（2026-11-07）：每個班各選一個站；第二班的站下拉只在這一格已存成兩班時出現
    const stOpts = (curId, sid) => {
      const list = isExtId(sid) ? extStationsOf(sid) : stList;
      return `<option value="">不選</option>${list.filter((x) => x.active || x.id === curId).map((x) => `<option value="${esc(x.id)}"${x.id === curId ? ' selected' : ''}>${esc(x.name)}${x.active ? '' : '（已停用）'}</option>`).join('')}`;
    };
    const nm1 = c.shift2_id ? `${esc(slotName(c.shift_id))} 班的` : '';
    // 站別列要列哪幾個班：沒鎖定時支援別家門市的班不在這裡改（選班別時一起選）；鎖定後只剩站別能改，兩班都列
    const slots = [[c.shift_id, c.station_id, 'scStationSel', nm1], [c.shift2_id, c.station2_id, 'scStationSel2', `${esc(slotName(c.shift2_id))} 班的`]].filter(([sid]) => sid && (locked || !isExtId(sid)));
    const showSt = slots.some(([sid, cur]) => isExtId(sid) || stActive.length || cur);
    const stRow = c.shift_id && showSt ? `<div class="row mt">${slots.map(([sid, cur, id, nm], i) => `<label for="${id}">${i === 0 && id === 'scStationSel' ? nm : nm || '第二班的'}工作站</label><select id="${id}" aria-label="${id === 'scStationSel' ? '這一格的工作站' : '第二班的工作站'}">${stOpts(cur, sid)}</select>`).join('')}
      <button type="button" class="btn" id="scStationOk">儲存站別</button>${locked ? '<button type="button" class="btn ghost" id="scCellX">取消</button>' : ''}</div>` : '';
    if (st && st.ext === 'away') {
      const ca = cellsOf(st)[S.sel.date];
      editor = `<div class="card sc-editor" id="scEditor">${head2}<p class="hint">${esc(st.name)} 的班表在〈${esc((st.away && st.away.name) || '主要單位')}〉，這裡不能排他；這格是之前留下的，${locked ? '要先解除鎖定才能清空' : '請按「清空」收掉'}。要來這家上班，請在〈${esc((st.away && st.away.name) || '主要單位')}〉選這家的班別。</p>
        <div class="row mt">${ca && !locked ? '<button type="button" class="btn" id="scAwayClear">清空</button>' : ''}<button type="button" class="btn ghost" id="scCellX">取消</button></div></div>`;
    } else if (locked) {
      const sh = cellShift(allSh, c);
      editor = `<div class="card sc-editor" id="scEditor">${head2}<span class="hint">　${esc(sh ? `${cellText(c, allSh).t} ${timeText(sh)}` : '')}　已鎖定，只能改工作站（改完會自動重送 LINE）</span>${stRow || '<div class="row mt"><button type="button" class="btn ghost" id="scCellX">取消</button></div>'}</div>`;
    } else {
      const cur = c.shift_id ? 'S:' + c.shift_id + (c.day_type === 'H' ? ':H' : '') : c.day_type === 'L' ? 'L:' + c.leave : c.day_type || '';
      // 國定假日假：國定假日當天都可選；正職在有國定假日的期別可移到別天（Eason 2026-10-12）
      // 計時同仁從 T02 起也可移到同期別天（Eason 2026-11-28；T01 以前計時只能排在國定假日當天）
      const kindNow = (termAt(D.terms, S.sel.emp, S.sel.date) || {}).kind;
      const moveOk = kindNow === 'ft' || (kindNow === 'pt' && ptHolMove(D.dates[0]));
      // 平日國定假日／補假日（伺服器開關開著，load 回 meta.holNoRH；Eason 2026-11-23）：不列例假、休息日、休息日出勤，國定假日假一律可選（伺服器存檔照樣擋；原本就是例休的格子照列原值）
      // 依這一列的人判斷（2026-12-25 主管第 5 題甲）：正職＝平日節日＋平日補假日；計時＝只有平日的節日當天（補假日可以排例休）。前端拿不到門市另設節日表（ptHol），那個只有伺服器判斷
      const noRH = !!D.meta.holNoRH && noRHFor({ period: D.period, staff: D.staff, terms: D.terms, holidays: D.holidays, holNoRH: true, ...(D.holidaysPt ? { holidaysPt: D.holidaysPt } : {}) }, S.sel.emp, S.sel.date);
      const keepRH = (v) => !noRH || v === cur;
      const holMe = (kindNow === 'pt' && D.holidaysPt) || D.holidays;      // 計時照節日當天（SUB 開時伺服器另帶 holidaysPt）
      const guoOk = !!holMe.days[S.sel.date] || (moveOk && D.dates.some((d) => holMe.days[d])) || noRH;
      const otOpts = activeShifts.filter((s) => keepRH(`S:${s.id}:H`)).map((s) => `<option value="S:${esc(s.id)}:H">${esc(shiftCode(s.name))}（休息日出勤）</option>`).join('');
      // 支援其他門市的班：每家店一組（只列使用中的班；原本排的那班已停用照列，才選得到原值）
      const xList = (x) => x.shifts.filter((s) => s.active || s.id === c.shift_id || s.id === c.shift2_id);
      const xW = extStores.map((x) => `<optgroup label="支援 ${esc(x.name)}">${xList(x).map((s) => `<option value="S:${esc(s.id)}">${esc(x.name)} ${esc(shiftCode(extLocalName(s)))} ${esc(timeText(s))}</option>`).join('')}</optgroup>`).join('');
      const xH = noRH && !/^S:.+:H$/.test(cur) ? '' : extStores.map((x) => `<optgroup label="支援 ${esc(x.name)}（休息日出勤）">${xList(x).map((s) => `<option value="S:${esc(s.id)}:H">${esc(x.name)} ${esc(shiftCode(extLocalName(s)))}（休息日出勤）</option>`).join('')}</optgroup>`).join('');
      // 休息日加班只能改回休息日或換一個休息日出勤的班（伺服器同樣擋，Eason 2026-10-11）
      const opts = c.day_type === 'H' && c.shift_id ? otOpts + xH + '<option value="H">休息日</option>'
        : activeShifts.map((s) => `<option value="S:${esc(s.id)}">${esc(shiftCode(s.name))} ${esc(timeText(s))}</option>`).join('') + xW + otOpts + xH
        + (keepRH('R') ? '<option value="R">例假（一週一天，不能排班）</option>' : '') + (keepRH('H') ? '<option value="H">休息日（可以加班）</option>' : '') + LEAVES.map(([k, l]) => `<option value="L:${k}">${l}</option>`).join('')
        + (guoOk ? '<option value="L:國">國定假日假</option>' : '') + '<option value="CLEAR">清空</option>';
      const hx = cur.endsWith(':H');      // 休息日出勤的格子：選單只有休息日出勤的班
      const firstExt = !(cur && opts.includes(`value="${cur}"`)) && !(hx ? otOpts : activeShifts.length) && (D.extStores || []).flatMap(xList)[0];      // 本店沒有可選的班時，空格、選項裡已沒有的值，預設照原本是伺服器給的第一個支援班（選項排序後不跟著換）
      // 第二班（2026-11-07 Eason：同一天可再選一個既有班別；只能手動加，自動排班不會排）：第一格選了班別才能選
      const firstIsShift = cur.startsWith('S:');
      const x2 = extStores.map((x) => `<optgroup label="支援 ${esc(x.name)}">${xList(x).map((s) => `<option value="${esc(s.id)}"${s.id === c.shift2_id ? ' selected' : ''}>${esc(x.name)} ${esc(shiftCode(extLocalName(s)))} ${esc(timeText(s))}</option>`).join('')}</optgroup>`).join('');
      const two = `<label class="sc-two" for="scCellSel2">＋第二班</label><select id="scCellSel2" aria-label="第二個班別"${firstIsShift ? '' : ' disabled'}><option value="">不加</option>${
        D.shifts.filter((s) => s.active || s.id === c.shift2_id).map((s) => `<option value="${esc(s.id)}"${s.id === c.shift2_id ? ' selected' : ''}>${esc(shiftCode(s.name))} ${esc(timeText(s))}</option>`).join('')}${x2}</select>`;
      const hasX = extStores.length > 0 || isExtId(c.shift_id) || isExtId(c.shift2_id);
      const guoHere = !!(D.meta.ptGuo && ((D.ptGuoDays || {})[S.sel.emp] || []).includes(S.sel.date));      // 這格是計時國定日（開關開的門市才有 ptGuoDays）
      editor = `<div class="card sc-editor" id="scEditor">${head2}
      <div class="row mt"><select id="scCellSel" aria-label="這一格要排什麼">${opts.replace(`value="${firstExt ? 'S:' + esc(firstExt.id) + (hx ? ':H' : '') : cur}"`, '$& selected')}</select>${hasX ? '<select id="scXSt" aria-label="支援門市的工作站" hidden></select>' : ''}${two}${hasX ? '<select id="scXSt2" aria-label="第二班支援門市的工作站" hidden></select>' : ''}
      <button type="button" class="btn" id="scCellOk">套用</button><button type="button" class="btn ghost" id="scCellX">取消</button></div>${stRow}
      ${guoHere ? `<p class="hint mt" id="scGuoHint">${GUO_HINT}</p>` : ''}
      ${iss.length ? `<ul class="sc-list">${iss.map((r) => `<li class="lv-${toneOf(r)}">${esc(r.msg)}</li>`).join('')}</ul>` : ''}</div>`;
    }
  }

  // 備註編輯：點了某天的備註格才出現（鎖定中也可以改）
  let noteEditor = '';
  if (S.noteSel && D.dates.includes(S.noteSel) && canLock) {
    const d = S.noteSel;
    noteEditor = `<div class="card sc-editor" id="scNoteEditor"><b>${md(d)}（${WD[weekday(d)]}）備註</b>
      ${NOTE_KINDS.map(([k, label]) => `<label class="sc-nlabel" for="scNote-${k}">${label}</label><input type="text" id="scNote-${k}" maxlength="60" placeholder="例：${k === 'lunch' ? '12:00 有 30 人團體訂位' : '提早 30 分鐘盤點'}" value="${esc(noteOf(d, k))}"${noteStyle(noteColor(d, k))}>${colorPick(k, noteColor(d, k))}`).join('')}
      ${locked && D.meta.clockAlias !== null && D.period !== 'T00' ? '<div class="hint mt">這一期已鎖定，存了會自動重送到 LINE，同仁看得到新的備註。</div>' : ''}
      <div class="row mt"><button type="button" class="btn" id="scNoteOk">儲存</button><button type="button" class="btn ghost" id="scNoteX">取消</button></div></div>`;
  }

  el.innerHTML = head + sum + body + editor + noteEditor;
  document.body.classList.toggle('sc-merged', !!storeEl);      // 排班管理（嵌入）：門市選單已在工具列最左，外框那行「姓名・門市　換店」不再重複顯示（其他分頁沒有這條，index.js 一進分頁先拿掉）
  markFails(el, NOTICE, (k) => { const [e, d] = k.split('|'); return `[data-emp="${e}"][data-date="${d}"]`; });      // 沒存成的格子標紅框
  const q = (s) => el.querySelector(s);
  const rerender = () => ctx.rerender();
  const openRev = (ym) => { S.revEdit = ym; S.revFocus = ym; S.sumCard = true; rerender(); };      // 營業額平常是數字，點了才變輸入框；重畫是非同步的：畫好之後由下面「S.revFocus」那行把游標放進去
  // notes＝要注意的事（自動排班回的），一件一行接在訊息下面；沒出錯又有 notes＝黃色警示框，不用綠色成功字（2026-12-30）
  const say = (m, isErr, goTabs, notes) => { S.msg = isErr ? '' : m; S.err = isErr ? m : ''; S.goTabs = goTabs || null; S.msgNotes = notes && notes.length ? { head: m, list: notes } : null; };
  // 鎖定、自動排班、清空這一期之前（第 1 輪補修，2026-12-03 大腦驗收擋項）：不變式「畫面上有格子還在存檔中、或最近的存檔失敗主管還沒看過時，不做；做的時候畫面＝伺服器」。
  //  1. 還有寫入在排隊／送出中 → 按鈕顯示「等存檔完成…」，等全部回來（期間重畫的按鈕也維持停用）；
  //  2. 這一輪有格子沒存成、主管還沒在這裡看過 → 不做，把「沒存成」的原因留在畫面（不被後面的訊息蓋掉），再按一次才做（那幾格已退回伺服器上的原值）；
  //  3. 回傳 true 才繼續；呼叫端一律改用 S.data（等完之後的伺服器版本）判斷，不用按下去當時畫面上的數字
  const settle = async (btn, act, label) => {
    if (savesPending()) { S.waitAct = act; if (btn) btn.textContent = WAIT_TXT; try { await writesIdle(); await new Promise((r) => setTimeout(r, 0)); } finally { S.waitAct = null; } }      // 多等一輪：讓存格那邊的失敗紀錄（NOTICE.fail）先記進來
    if (NOTICE.has() && !NOTICE.acked()) { NOTICE.ack(); say(NOTICE.text() + `。那${NOTICE.keys().length > 1 ? '幾' : ''}格還是原本的值；確認沒問題請再按一次「${label}」`, true); rerender(); return false; }
    return true;
  };

  const onChip = el.querySelector('.sc-daychip.on'); if (onChip && onChip.scrollIntoView) onChip.scrollIntoView({ block: 'nearest', inline: 'center' });
  q('#scPrev').onclick = () => { movePeriod(-1); say(''); rerender(); };
  bindImport(el, ses, say, rerender);      // 匯入 Excel／下載範本（importui.js）
  q('#scNext').onclick = () => { movePeriod(1); say(''); rerender(); };
  if (q('#scStToggle')) q('#scStToggle').onclick = () => { setStHidden(!stHidden()); rerender(); };
  q('#scViewGrid').onclick = () => { S.view = 'grid'; rerender(); };
  if (q('#scCkMore')) q('#scCkMore').onclick = () => { S.ckOpen = !S.ckOpen; rerender(); };
  el.querySelectorAll('.sc-ckfield').forEach((b) => { b.onclick = () => { if (/^scRev-/.test(b.dataset.field)) { const sm = q('#scSumm'); if (sm) sm.scrollIntoView({ block: 'center' }); return openRev(b.dataset.field.slice(6)); } const f = document.getElementById(b.dataset.field); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); } }; });
  q('#scViewDay').onclick = () => { S.view = 'day'; rerender(); };
  el.querySelectorAll('.sc-daychip').forEach((b) => { b.onclick = () => { S.day = b.dataset.day; rerender(); }; });
  el.querySelectorAll('.sc-c[data-emp], .sc-drow:not(.sup)').forEach((td) => {
    td.onclick = () => {
      if (!canLock) { say('你只能查看班表，排班請找本店店長', true); return rerender(); }
      const c = (D.days[td.dataset.emp] || {})[td.dataset.date];
      // 已鎖定：只有「上班格而且店裡有站別」能點開（只改站別）；其他照舊提示要先解鎖
      if (locked && !(c && c.shift_id && (stActive.length || c.station_id || cellShiftIds(c).some(isExtId)))) { say('這一期已鎖定，要先解除鎖定才能修改', true); return rerender(); }
      S.sel = { emp: td.dataset.emp, date: td.dataset.date }; S.noteSel = null; rerender();
    };
  });
  // 營業額：平常是數字按鈕，點了才變輸入框；存檔邏輯不變（改完離開欄位＝onchange 就存）。沒改就離開＝就地換回數字（不整頁重畫，免得吃掉剛按下去的那一下）
  if (S.revFocus) { const f = q('#scRev-' + S.revFocus); S.revFocus = null; if (f) { f.focus(); f.select(); } }
  el.querySelectorAll('.sc-rv').forEach((b) => { b.onclick = () => { if (canLock) openRev(b.dataset.ym); }; });
  el.querySelectorAll('.sc-mrev').forEach((inp) => {
    inp.onchange = async () => {
      S.revEdit = null;
      try { await call('saveRevenue', { values: { [inp.dataset.ym]: inp.value === '' ? null : Number(inp.value) } }); await load(); say('已存營業額'); }
      catch (e) { say(e.message, true); }
      rerender();
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); else if (e.key === 'Escape') { inp.value = inp.defaultValue; inp.blur(); } };
    inp.onblur = () => {
      if (!inp.isConnected || S.revEdit !== inp.dataset.ym) return;
      S.revEdit = null;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sc-rv' + (inp.value === '' ? ' none' : ''); b.dataset.ym = inp.dataset.ym;
      b.textContent = inp.value === '' ? '未填' : fmtN(inp.value); b.title = '點一下修改'; b.onclick = () => openRev(inp.dataset.ym);
      inp.replaceWith(b);
    };
  });
  if (q('#scSumOne')) q('#scSumOne').onclick = () => { S.sumCard = !S.sumCard; if (!S.sumCard) S.sumOpen = false; rerender(); };      // 手機摘要卡一行 ↔ 展開
  if (q('#scSumGo')) q('#scSumGo').onclick = () => { S.sumOpen = !S.sumOpen; rerender(); };      // 「看清單 ›」：展開／收起提醒清單
  // 門市選單（嵌入管理系統、有多家店）：換店走原本「換店」同一條路（換新登入、整頁重載回排班）
  if (q('#scStoreSel')) q('#scStoreSel').onchange = async () => {
    const sel = q('#scStoreSel'); sel.disabled = true;
    try { await writesIdle(); const d = await ssoSwitch(sel.value); setSession(toSession(d)); location.hash = '#/schedule/'; location.reload(); }
    catch (e) { say(e.message, true); rerender(); }
  };
  // 「更多 ⋯」選單：點外面、按 Esc、選了裡面的項目都收起來
  const mMore = q('#scMore'), mMenu = q('#scMenu');
  if (mMore && mMenu) {
    const closeMenu = () => { mMenu.hidden = true; mMore.setAttribute('aria-expanded', 'false'); };
    mMore.onclick = () => { const open = mMenu.hidden; mMenu.hidden = !open; mMore.setAttribute('aria-expanded', String(open)); };
    mMenu.addEventListener('click', (e) => { if (e.target.closest('button')) setTimeout(closeMenu, 0); });
    if (!moreBound) {
      moreBound = true;
      document.addEventListener('keydown', (e) => { const m = document.getElementById('scMenu'); if (e.key === 'Escape' && m && !m.hidden) { m.hidden = true; const b = document.getElementById('scMore'); if (b) { b.setAttribute('aria-expanded', 'false'); b.focus(); } } });      // Safari 點按鈕不會把焦點給它，Esc 要掛在整頁
      document.addEventListener('click', (e) => { const m = document.getElementById('scMenu'); if (m && !m.hidden && !(e.target.closest && e.target.closest('.sc-more'))) { m.hidden = true; const b = document.getElementById('scMore'); if (b) b.setAttribute('aria-expanded', 'false'); } });
    }
  }
  // 匯出 PDF：切到整期格子、用瀏覽器列印（選「儲存為 PDF」）；列印樣式只留班表本身（schedule.css 的 @media print）
  q('#scPdf').onclick = () => busy(q('#scPdf'), async () => {
    if (!(await settle(q('#scPdf'), 'pdf', '匯出 PDF'))) return;      // 印出來的要跟伺服器上的一樣：有格子在存檔中先等、沒存成先看過（第 1 輪補修）
    const go = () => { try { window.print(); } catch (e) { say('這個瀏覽器不能列印，請改用電腦的 Chrome 或 Safari', true); rerender(); } };
    if ((S.view || view) !== 'grid') { S.view = 'grid'; rerender(); setTimeout(go, 400); } else go();
  });
  const openNote = (d) => { if (!canLock) { say('你只能查看班表，備註請找本店店長', true); return rerender(); } S.noteSel = d; S.sel = null; rerender(); const f = q('#scNote-lunch'); if (f) f.focus(); };
  el.querySelectorAll('.sc-nt[data-note], #scDayNoteEdit').forEach((b) => { b.onclick = () => openNote(b.dataset.note); });
  if (q('#scNoteX')) q('#scNoteX').onclick = () => { S.noteSel = null; rerender(); };
  el.querySelectorAll('.sc-ncol .sc-ncsw').forEach((b) => { b.onclick = () => {   // 選色只改畫面，按儲存才存
    const g = b.closest('.sc-ncol'), c = b.dataset.c;
    g.dataset.c = c;
    g.querySelectorAll('.sc-ncsw').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
    const inp = q('#scNote-' + g.dataset.k); if (inp) inp.style.color = c ? NOTE_COLORS[c][1] : '';
  }; });
  if (q('#scNoteOk')) q('#scNoteOk').onclick = () => busy(q('#scNoteOk'), async () => {
    const d = S.noteSel;
    try {
      const col = (k) => q(`.sc-ncol[data-k="${k}"]`).dataset.c;
      const r = await call('saveNotes', { period: S.period, notes: { [d]: { lunch: q('#scNote-lunch').value, dinner: q('#scNote-dinner').value, lunch_color: col('lunch'), dinner_color: col('dinner') } } });
      await load(); S.noteSel = null; say(r.resend ? '已存備註，正在重送到 LINE' : '已存備註');
    } catch (e) { say(e.message, true); }
    rerender();
  });
  if (q('#scCellX')) q('#scCellX').onclick = () => { S.sel = null; rerender(); };
  if (q('#scAwayClear')) q('#scAwayClear').onclick = () => busy(q('#scAwayClear'), async () => {
    try { await mutate('saveDays', { cells: [{ emp_id: S.sel.emp, date: S.sel.date, clear: true }] }); S.sel = null; say('已清空'); } catch (e) { say(e.message, true); }
    rerender();
  });
  if (q('#scStationOk')) q('#scStationOk').onclick = () => busy(q('#scStationOk'), async () => {
    try {
      const cells = [];      // 沒鎖定時支援別家門市的那班不在這一列（選班別時一起選），所以兩個下拉不一定都有
      if (q('#scStationSel')) cells.push({ emp_id: S.sel.emp, date: S.sel.date, station_id: q('#scStationSel').value || null });
      if (q('#scStationSel2')) cells.push({ emp_id: S.sel.emp, date: S.sel.date, slot: 2, station_id: q('#scStationSel2').value || null });
      const r = await mutate('setStation', { cells });
      S.sel = null; say(r.publication ? '已存站別，LINE 班表正在重新送出' : '已存站別');
    } catch (e) { say(e.message, true); }
    rerender();
  });
  // 存這一格（「套用」鈕與下拉選了就存共用）。計時：save:store＝按下去到伺服器回來、畫面換成伺服器版本；draw:store＝按下去到格子先畫好（使用者實際等的，timing.js）
  // 排班批次 2・B1（2026-12-02）樂觀更新：兩條路都一樣——編輯框先收起、格子先畫成新的值（標「存檔中」）、馬上可以點下一格；
  //  寫入在 state.js 排隊依序送，回來換成伺服器版本與規則結果；沒存成那格退回原值、標紅框、顯示原因
  const saveCell = async () => {
    const stop = startTiming('save:store', { opt: 1 }), draw = startTiming('draw:store');
    const v = q('#scCellSel').value, cell = { emp_id: S.sel.emp, date: S.sel.date };
    if (v === 'CLEAR') cell.clear = true;
    else if (v.startsWith('S:')) {
      const [, id, h] = v.split(':'); Object.assign(cell, { day_type: h ? 'H' : 'W', shift_id: id });
      if (isExtId(id)) cell.xst = (q('#scXSt') && q('#scXSt').value) || null;      // 支援別家門市的班：站別是那家店的站，跟著這次一起存
      const v2 = q('#scCellSel2') && q('#scCellSel2').value;
      if (v2) { cell.shift2_id = v2; if (isExtId(v2)) cell.xst2 = (q('#scXSt2') && q('#scXSt2').value) || null; }
    }
    else if (v.startsWith('L:')) Object.assign(cell, { day_type: 'L', leave: v.slice(2) });
    else Object.assign(cell, { day_type: v });
    NOTICE.begin();
    S.sel = null; say('存檔中…');
    const pr = saveCellOpt(cell);      // 本機先改格子（state.js），寫入排隊在背景送
    rerender(); draw();
    let ok = true;
    const nm = ((D.staff.find((x) => x.emp_id === cell.emp_id) || {}).name || cell.emp_id) + ' ' + md(cell.date);
    try { const r = await pr; say(NOTICE.has() ? NOTICE.text() : (r && Array.isArray(r.guo) && r.guo.length ? GUO_SAVED : '已存'), NOTICE.has()); } catch (e) { ok = false; NOTICE.fail(cell.emp_id + '|' + cell.date, nm, e.message); say(NOTICE.text(), true); }      // 存的時候使用者已經點開別格不動那格的編輯框；前面有失敗的就一直顯示失敗（那格已退回原值、標紅框）
    NOTICE.end();
    rerender(); stop(ok);
  };
  if (q('#scCellOk')) q('#scCellOk').onclick = () => busy(q('#scCellOk'), () => saveCell());
  // 支援別家門市的班：旁邊的工作站下拉列出那家店的站（沒有選支援別店的班就藏起來）
  const syncX = () => {
    if (!q('#scCellSel') || !q('#scXSt')) return;
    const c0 = (D.days[S.sel.emp] || {})[S.sel.date] || {};
    const fill = (sel, sid, curSt) => {
      if (!isExtId(sid)) { sel.hidden = true; sel.innerHTML = ''; return; }
      const keep = sel.dataset.sid === sid ? sel.value : (c0.shift_id === sid ? c0.station_id : c0.shift2_id === sid ? c0.station2_id : curSt) || '';
      sel.dataset.sid = sid;
      sel.innerHTML = '<option value="">不選工作站</option>' + extStationsOf(sid).filter((x) => x.active || x.id === keep).map((x) => `<option value="${esc(x.id)}"${x.id === keep ? ' selected' : ''}>${esc(x.name)}${x.active ? '' : '（已停用）'}</option>`).join('');
      sel.hidden = false;
    };
    const v1 = q('#scCellSel').value, v2 = q('#scCellSel2') ? q('#scCellSel2').value : '';
    fill(q('#scXSt'), v1.startsWith('S:') ? v1.split(':')[1] : '', '');
    fill(q('#scXSt2'), v2, '');
  };
  // 第一格不是班別（休、例、請假、清空）就不能加第二班
  if (q('#scCellSel') && q('#scCellSel2')) q('#scCellSel').onchange = () => { const isShift = q('#scCellSel').value.startsWith('S:'); q('#scCellSel2').disabled = !isShift; if (!isShift) q('#scCellSel2').value = ''; syncX(); };
  if (q('#scCellSel2')) q('#scCellSel2').onchange = syncX;
  syncX();
  // 排班批次 1・S13（2026-12-02）：下拉選好就存，不用再按「套用」。有第二班（選單有選、或這格本來就有）或支援別店的班要另外選工作站時，保留套用鈕（那些要選完才能存）
  if (q('#scCellSel') && q('#scCellOk')) onPick(q('#scCellSel'), () => {
    const two = q('#scCellSel2'), x1 = q('#scXSt'), x2 = q('#scXSt2');
    if ((two && two.value) || (x1 && !x1.hidden) || (x2 && !x2.hidden)) return;
    busy(q('#scCellOk'), () => saveCell());
  });
  if (q('#scAuto')) q('#scAuto').onclick = () => busy(q('#scAuto'), async () => {
    const all = q('#scAll').checked;
    if (!(await settle(q('#scAuto'), 'auto', '自動排班'))) return;      // 排班批次 1・S15（2026-12-02）：拿掉「手動改過的格子也會被重新排，確定嗎？」二次確認——要先勾「連手動改過的也重排」才會走到（近 30 天使用 0 次）
    const stop = startTiming('auto:store');
    let ok = true;
    try {
      const r = await mutate('auto', { keepManual: !all });
      const notes = r.problems && r.problems.length ? r.problems : null;
      // 排班批次 2・B11（2026-12-02）：排完還有「擋」也照存（草稿），紅字照列在提醒清單、鎖定時才擋；只有輸入問題（沒設身分、指定不合理）才排不出來，附「去設定」連結
      const fromTxt = r.ok && r.from ? `（只排 ${md(r.from)} 起，今天和之前的格子沒有動）` : '';      // 主管 12/03 定案丙
      const guoN = new Set(((S.data && S.data.results) || []).filter((x) => x.code === 'C10' && x.emp_id).map((x) => x.emp_id)).size;      // 存完重讀的檢查結果：有幾位計時那週還要再排休
      if (r.ok && r.blocks) say(`排好了${fromTxt}，還有 ${r.blocks} 個地方不合規定（看提醒清單的紅字），修正後才能鎖定` + (guoN ? guoAutoTail(guoN) : '') + (notes ? '；另外要注意：' : ''), true, null, notes);
      else if (r.ok) say(notes ? '排好了' + fromTxt + '，有幾個地方要注意：' : '排好了' + fromTxt, false, null, notes);
      else if (r.past) say(r.problems[0], true);
      else say('排不出來：' + r.problems.slice(0, 5).join('；'), true, inputGoTabs(r.problems));
    } catch (e) { ok = false; say(e.message, true); }
    rerender(); stop(ok);
  });

  // 清空這一期（2026-11-04 Eason：門市排班跟總部一樣要能整期清空）：每一格清成空白（請假也清）；指定休假（pins）保留，下次自動排班照用。
  // 休息日加班伺服器不准直接清空，先改回休息日再清（只留著「休」的話是手動格，自動排班會當成指定休、排不到他；2026-11-05 Fable 審查）
  if (q('#scClear')) q('#scClear').onclick = () => busy(q('#scClear'), async () => {
    if (!(await settle(q('#scClear'), 'clear', '清空這一期'))) return;
    const D = S.data;      // 等完存檔之後的伺服器版本
    // 只清明天起（主管 2026-12-03 定案甲，比照自動排班）：今天和之前的格子不動。伺服器另外照同一個日子過濾（前端送什麼都一樣），這裡只是讓訊息講清楚
    const from = D.editFrom || addDays(todayTaipei(), 1), part = from > D.dates[0];
    if (from > D.dates[D.dates.length - 1]) { say(CLEAR_PAST_MSG, true); return rerender(); }
    const cells = [], ot = [];
    for (const st of D.staff) for (const d of D.dates) {
      const c = (D.days[st.emp_id] || {})[d];
      if (!c || d < from) continue;
      if (c.day_type === 'H' && c.shift_id) ot.push({ emp_id: st.emp_id, date: d });
      cells.push({ emp_id: st.emp_id, date: d });
    }
    if (!cells.length) { say(part ? `這一期 ${md(from)} 起已經是空白的（今天和之前的格子不會清）` : '這一期已經是空白的'); return rerender(); }
    if (!(await confirmBox(`把 ${S.period} 這一期${part ? ` ${md(from)} 起的格子清空？今天和之前的格子不會動。` : '全部清空？'}請假（包含在「指定休假和人力需求」頁點的特休、事假）和休息日加班也會一起清掉，指定休假會保留；清完再按「自動排班」或自己排。`, part ? `清空 ${md(from)} 起` : '全部清空'))) return;
    try {
      if (ot.length) await mutate('saveDays', { cells: ot.map((c) => Object.assign({ day_type: 'H' }, c)), reason: 'clearPeriod' });      // 休息日加班先改回休息日（同樣只動明天起）
      const r = await mutate('saveDays', { cells: cells.map((c) => Object.assign({ clear: true }, c)), reason: 'clearPeriod' });
      if (r && r.past) say(r.message, true);
      else say(r && r.from ? `已清空 ${md(r.from)} 起的格子（今天和之前的沒有動）` : '已清空這一期');
    } catch (e) { say(e.message, true); }
    rerender();
  });

  // 鎖定／解鎖：只有管理系統個人帳號（scheduleAdmin）能做，不需要出勤核定密碼；門市帳號（共用店號）不能排班（hr-move-spec §10.1-2），畫面走不到這裡
  const doLock = async (locked, review) => {
    try {
      if (locked) {
        const r = await mutate('unlock');
        const done = pub && pub.kind === 'publish' ? '已解除鎖定，LINE 上的這一期班表會撤下' : '已解除鎖定', cleared = clearedText(r && r.cleared) + restoredText(r && r.restored) + unlockNameSkippedText(r && r.name_skipped);      // 解鎖時補清了離職同仁的班、放回了恢復在職同仁的班、換了人沒放回：講清楚
        say(cleared ? `${done}。${cleared}` : done);
      }
      else {
        const r = await mutate('lock', review.length ? { review_ack: true } : {});
        say(r.publish ? '已鎖定，正在送到 LINE' : '已鎖定');
      }
    } catch (e) { say(e.message, true); }
    rerender();
  };
  if (q('#scLock')) q('#scLock').onclick = () => busy(q('#scLock'), async () => {
    if (!locked && !(await settle(q('#scLock'), 'lock', '確定班表並傳給同仁'))) return;
    const D = S.data, locked2 = D.meta.locked, nBlock = D.results.filter((x) => x.level === 'block').length;      // 等完存檔之後的伺服器版本（不是按下去當時畫面上的數字）
    const review = D.results.filter((x) => x.code === 'F9');   // 1-12：正職連上 7～12 天
    if (locked2 !== locked) return rerender();      // 等的時候狀態變了（例：別的分頁已鎖）：重畫讓主管再看一次
    if (!locked && nBlock) { say(`還有 ${nBlock} 個地方不合規定，修正後才能鎖定`, true); return rerender(); }
    if (locked && !(await confirmBox('解除鎖定後，同仁在 LINE 上會暫時看不到這一期的班表，改好要再鎖定。確定嗎？', '解除鎖定'))) return;
    if (!locked && review.length && !(await confirmBox(`這些同仁連續上班 7 天以上，要有部門主管同意：${review.map((x) => x.msg.split(' 到 ')[0]).join('、')}。確定已取得同意？會記進鎖定紀錄。`, '已取得同意，鎖定'))) return rerender();
    await doLock(locked, review);
  });
  if (q('#scResend')) q('#scResend').onclick = () => busy(q('#scResend'), async () => {
    try { const r = await call('resend', { period: S.period }); await load(); say(r.publication && r.publication.status === 'sent' ? '已送到 LINE' : '還是送不出去，系統會每 5 分鐘自動再試'); }
    catch (e) { say(e.message, true); }
    rerender();
  });
}
