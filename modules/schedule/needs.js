// 自動排班「指定與需求」分頁：每天各班要幾個人（平日／週六／週日範本＋個別日期）、每站最少人數（同一套做法）、同仁指定休假／上班／某班。
import { esc, busy } from '../../js/ui.js';
import { S, mutate, call, load, WD, md } from './state.js';
import { weekday } from './period.js';
import { LEAVES } from './rules.js';
import { shiftCode, segsOf } from './hours.js';
// 指定日期格：月份放在 span，窄螢幕（≤360）除了第一格與每月 1 號都只顯示日（12/27 → 27），不然 7 欄塞不下（2026-10-26 手機巡檢）
const pinDate = (d) => { const t = md(d), k = t.indexOf('/'); return k < 0 ? t : `<span class="m">${t.slice(0, k + 1)}</span>${t.slice(k + 1)}`; };

const KINDS = [['wd', '平日'], ['sat', '週六'], ['sun', '週日']];
const KSHORT = { wd: '平', sat: '六', sun: '日' };      // 手機版每班兩行：「平 0–1」、「六 1–1・日 1–1」

export function renderNeeds(ctx) {
  const el = ctx.el, D = S.data, locked = D.meta.locked;
  const shifts = D.shifts.filter((s) => s.active);
  const stations = (D.stations || []).filter((x) => x.active);          // 店裡沒有使用中的站別就不畫「各站最少人數」（現有畫面零變化）
  const stTplV = (k, id) => { const v = (D.stationNeedTpl[k] || {})[id]; return v != null ? v : ''; };
  const tplV = (k, sid, f) => { const x = (D.demandTpl[k] || {})[sid]; return x && x[f] != null ? x[f] : ''; };
  if (!S.needDay || !D.dates.includes(S.needDay)) S.needDay = D.dates[0];
  if (!S.pinEmp || !D.staff.some((s) => s.emp_id === S.pinEmp)) S.pinEmp = (D.staff[0] || {}).emp_id || '';
  const ov = D.demandOverrides[S.needDay];
  if (!S.stDay || !D.dates.includes(S.stDay)) S.stDay = D.dates[0];
  const stOv = (D.stationNeedDay || {})[S.stDay];
  const stDayV = (id) => { const v = (stOv || (D.stationNeed || {})[S.stDay] || {})[id]; return v != null ? v : ''; };
  const dayV = (sid, f) => { const x = (ov || D.demand[S.needDay] || {})[sid]; return x && x[f] != null ? x[f] : ''; };
  const pins = (D.pins[S.pinEmp] || {});
  const pinLabel = (p) => (!p ? '' : p.kind === 'off' ? '休' : p.kind === 'work' ? '上' : ((D.shifts.find((s) => s.id === p.shift_id) || {}).name || p.shift_id));
  // 指定請假（2026-10-31 Eason：先選假別再點日期）：直接寫成班表的請假格（sch_days L＋假別），自動排班本來就保留請假、不佔例休
  const leaveOf = (d) => { const c = (D.days[S.pinEmp] || {})[d]; return c && c.day_type === 'L' && c.leave !== '國' ? c.leave : null; };
  const keyOf = (d) => { const p = pins[d]; if (p) return p.kind === 'shift' ? 'S:' + p.shift_id : p.kind; const l = leaveOf(d); return l ? 'L:' + l : null; };
  const CHOICES = [['off', '休假（例假／休息日，由系統排）'], ...LEAVES.map(([k, l]) => ['L:' + k, l]), ['work', '指定上班'], ...shifts.map((s) => ['S:' + s.id, '指定上 ' + s.name])];
  if (!CHOICES.some(([k]) => k === S.pinChoice)) S.pinChoice = 'off';
  const cellCls = (d) => (pins[d] ? ' on k-' + pins[d].kind : leaveOf(d) ? ' on k-leave' : '');

  const snMsg = S.snMsg || ''; S.snMsg = '';
  const tplMsg = S.ndMsg || ''; S.ndMsg = '';            // 重畫之後才顯示的訊息（重畫是非同步的，直接寫進舊畫面會被蓋掉）

  // ---- 改版（2026-12-15）：左欄＝各班人數／個別日期清單／工作站；右欄＝指定休假。送出的資料與原本完全相同 ----
  // 展開／收合用 role=button 的 span（不是 <button>）：唯讀帳號的 lockDown 會把 button 全部停用，但收合起來的內容唯讀帳號也要看得到
  const tg = (id, open, txt, cls) => `<span role="button" tabindex="0" id="${id}" class="nd-tg ${cls || ''}" aria-expanded="${open ? 'true' : 'false'}">${txt}</span>`;
  const isSet = (s) => KINDS.some(([k]) => tplV(k, s.id, 'min') !== '' || tplV(k, s.id, 'max') !== '');
  const setSh = shifts.filter(isSet), unsetSh = shifts.filter((s) => !isSet(s));
  const timeOf = (s) => segsOf(s).map((x) => `${esc(x.start)}–${esc(x.end)}`).join('<br>');
  const rowT = (s, x) => `<div class="nd-sr${x ? ' nd-x' : ''}"><div class="nd-sh"><b class="nd-code">${esc(shiftCode(s.name))}</b><span class="nd-tm">${timeOf(s)}</span></div><div class="nd-ks">${KINDS.map(([k, l]) => `<div class="nd-k nd-k-${k}"><span class="nd-kl">${KSHORT[k]}</span><span class="nd-rng"><input type="number" min="0" max="99" class="sc-n" data-k="${k}" data-s="${esc(s.id)}" data-f="min" value="${tplV(k, s.id, 'min')}" placeholder=" " aria-label="${esc(s.name)} ${l}最少"><i>–</i><input type="number" min="0" max="99" class="sc-n" data-k="${k}" data-s="${esc(s.id)}" data-f="max" value="${tplV(k, s.id, 'max')}" placeholder=" " aria-label="${esc(s.name)} ${l}最多"></span></div>`).join('')}</div></div>`;
  const NMAX = 6;                                         // 手機先列幾個班別，其餘按「看全部」
  const tplCard = shifts.length ? `<div class="nd-body"><div class="nd-sr nd-hd"><div class="nd-sh"><b>班別</b><span class="nd-tm">時間</span></div><div class="nd-ks">${KINDS.map(([k, l]) => `<div class="nd-k nd-k-${k}">${l}</div>`).join('')}</div></div>
    <div id="ndRows" class="nd-rows${S.ndAll ? ' nd-all' : ''}">${setSh.map((s, i) => rowT(s, i >= NMAX)).join('')}</div>
    ${setSh.length > NMAX ? `<div class="nd-more nd-m-only">${tg('ndAllTg', S.ndAll, S.ndAll ? '收合 ‹' : `看全部 ${setSh.length} 個 ›`)}</div>` : ''}
    ${unsetSh.length ? `<div class="nd-more">${tg('ndRestTg', S.ndRest, S.ndRest ? '－ 收合沒設人數的班別' : `＋ 其他 ${unsetSh.length} 個班別沒設人數`)}</div>
    <div class="nd-rows nd-rest" id="ndRest" ${S.ndRest ? '' : 'hidden'}>${unsetSh.map((s) => rowT(s, false)).join('')}</div>` : ''}</div>` : '<p class="hint nd-pad">請先到「班別和工作站設定」新增班別。</p>';

  // 個別日期另外設人數：一天一行；按「＋ 加一天」或「修改」才開單日編輯
  const ovDays = D.dates.filter((d) => D.demandOverrides[d]);
  const ovSum = (d) => shifts.filter((s) => D.demandOverrides[d][s.id]).map((s) => { const x = D.demandOverrides[d][s.id]; return `${esc(shiftCode(s.name))} ${x.min != null ? x.min : 0}–${x.max != null ? x.max : '不限'}`; }).join('、');
  const dayOpt = (d) => `<option value="${d}" ${d === S.needDay ? 'selected' : ''}>${md(d)}（${WD[weekday(d)]}）${D.demandOverrides[d] ? '・已另設' : ''}${D.holidays.days[d] ? '・' + esc(D.holidays.days[d]) : ''}</option>`;
  const dayList = ovDays.length ? ovDays.map((d) => `<div class="nd-dr" data-d="${d}"><b class="nd-dd">${md(d)}（${WD[weekday(d)]}）</b>${D.holidays.days[d] ? `<span class="nd-tag">${esc(D.holidays.days[d])}</span>` : ''}<span class="nd-ds">${ovSum(d) || '—'}</span><span role="button" tabindex="0" class="nd-ed" data-d="${d}">修改</span></div>`).join('')
    : '<p class="hint nd-pad">還沒有另外設定的日子。</p>';
  const dayEditor = S.ndEdit ? `<div class="nd-edit" id="ndEdit">
    <div class="row"><select id="ndDay" aria-label="日期">${D.dates.map(dayOpt).join('')}</select><span class="hint nd-gray">只影響 ${esc(D.period)} 這一期</span></div>
    ${shifts.map((s) => `<div class="row mt"><span class="sc-lbl">${esc(shiftCode(s.name))}</span><input type="number" min="0" max="99" class="sc-dn" data-s="${esc(s.id)}" data-f="min" value="${dayV(s.id, 'min')}" aria-label="${esc(s.name)} 最少"> 到 <input type="number" min="0" max="99" class="sc-dn" data-s="${esc(s.id)}" data-f="max" value="${dayV(s.id, 'max')}" aria-label="${esc(s.name)} 最多"> 人</div>`).join('')}
    <div class="row mt"><button type="button" class="btn" id="ndDaySave" ${locked ? 'disabled' : ''}>儲存這一天</button><button type="button" class="btn ghost" id="ndDayClear" ${locked || !ov ? 'disabled' : ''}>改回範本</button><button type="button" class="btn ghost" id="ndDayClose">關閉</button></div>
    <div id="ndDayMsg" class="okmsg" role="status"></div></div>` : '';

  // 工作站最少人數：收成一行，點了展開原本的兩塊（範本表＋個別日期各站人數）
  const stNames = stations.map((x) => x.name);
  const stTitle = `工作站最少人數（${esc(stNames.slice(0, 3).join('、'))}${stNames.length > 3 ? '…' : ''}）`;
  const stCard = stations.length ? `<div class="card nd-card nd-stc"><div class="nd-sth">${tg('snTg', S.stOpen, `<span>${stTitle}</span><i class="nd-chev" aria-hidden="true">›</i>`, 'nd-stbtn')}</div>
    <div class="nd-stbody" id="snBody" ${S.stOpen ? '' : 'hidden'}>
    <h3>每站最少人數</h3>
    <p class="hint">每個工作站、每天至少要幾個人。班表底部會顯示各站人數，不足標紅、提醒清單列「缺人」（只提醒，不擋鎖定）。空白＝不設。</p>
    <div class="scroll"><table class="sc-tbl"><thead><tr><th>工作站</th>${KINDS.map(([, l]) => `<th>${l}最少</th>`).join('')}</tr></thead><tbody>
    ${stations.map((x) => `<tr><th scope="row">${esc(x.name)}</th>${KINDS.map(([k]) => `<td><input type="number" min="0" max="99" class="sn-n" data-k="${k}" data-st="${esc(x.id)}" value="${stTplV(k, x.id)}" aria-label="${esc(x.name)} ${KINDS.find((y) => y[0] === k)[1]}最少"></td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <div class="row mt"><button type="button" class="btn" id="snTplSave">儲存各站人數</button></div>
    <div id="snTplMsg" class="okmsg" role="status">${esc(snMsg)}</div>
    <h3 class="nd-h3b">個別日期另外設各站人數</h3>
    <p class="hint">國定假日、活動日要多排或少排人時用；這一天有另外設就整天取代上面的範本。只影響 ${esc(D.period)} 這一期；班表已鎖定也能改。</p>
    <div class="row"><select id="snDay" aria-label="日期">${D.dates.map((d) => `<option value="${d}" ${d === S.stDay ? 'selected' : ''}>${md(d)}（${WD[weekday(d)]}）${(D.stationNeedDay || {})[d] ? '・已另設' : ''}${D.holidays.days[d] ? '・' + esc(D.holidays.days[d]) : ''}</option>`).join('')}</select></div>
    ${stations.map((x) => `<div class="row mt"><span class="sc-lbl">${esc(x.name)}</span><input type="number" min="0" max="99" class="sn-dn" data-st="${esc(x.id)}" value="${stDayV(x.id)}" aria-label="${esc(x.name)} 最少"> 人</div>`).join('')}
    <div class="row mt"><button type="button" class="btn" id="snDaySave">儲存這一天</button><button type="button" class="btn ghost" id="snDayClear" ${stOv ? '' : 'disabled'}>改回範本</button></div>
    <div id="snDayMsg" class="okmsg" role="status"></div></div></div>` : '';

  // 指定休假：一排選項按鈕（休假／特休／事假／病假／指定上班／指定班別），其餘假別與班別多時收進下拉；選項值＝原本 CHOICES 的鍵
  const chip = (v, txt) => `<button type="button" class="nd-opt${v === S.pinChoice ? ' on' : ''}" data-v="${esc(v)}" aria-pressed="${v === S.pinChoice}">${v === 'off' ? '<i class="nd-dot nd-d-off"></i>' : v.startsWith('L:') ? '<i class="nd-dot nd-d-lv"></i>' : '<i class="nd-dot nd-d-wk"></i>'}${esc(txt)}</button>`;
  const selOpt = (id, ph, list) => `<select id="${id}" class="nd-opt nd-optsel${list.some(([k]) => k === S.pinChoice) ? ' on' : ''}" aria-label="${esc(ph)}"><option value="">${esc(ph)}</option>${list.map(([k, l]) => `<option value="${esc(k)}" ${k === S.pinChoice ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const leaveL = LEAVES.map(([k, l]) => ['L:' + k, l]), shiftL = shifts.map((s) => ['S:' + s.id, '指定上 ' + s.name]);
  const SHIFT_CHIPS = 3;                                  // 班別不多時直接一顆一個，多了才收進下拉
  const optBar = `<div class="nd-opts" id="pnKind" role="group" aria-label="要指定什麼">${chip('off', '休假')}${leaveL.slice(0, 3).map(([k, l]) => chip(k, l)).join('')}${leaveL.length > 3 ? selOpt('pnLeave', '其他假別', leaveL.slice(3)) : ''}${chip('work', '指定上班')}${shifts.length && shifts.length <= SHIFT_CHIPS ? shiftL.map(([k, l]) => chip(k, '上 ' + shiftCode(shifts.find((s) => 'S:' + s.id === k).name))).join('') : shifts.length ? selOpt('pnShift', '指定班別', shiftL) : ''}</div>`;
  const lvName = Object.fromEntries(LEAVES.map(([k, l]) => [k, l]));
  const pinSummary = () => {
    const cnt = {}, add = (k) => { cnt[k] = (cnt[k] || 0) + 1; };
    D.dates.forEach((d) => { const k = keyOf(d); if (k) add(k); });
    const order = ['off', ...LEAVES.map(([k]) => 'L:' + k), 'work', ...D.shifts.map((s) => 'S:' + s.id)];
    const name = (k) => (k === 'off' ? '休' : k === 'work' ? '上班' : k.startsWith('L:') ? lvName[k.slice(2)] : '上 ' + shiftCode((D.shifts.find((s) => 'S:' + s.id === k) || {}).name || k.slice(2)));
    const parts = order.filter((k) => cnt[k]).map((k) => `${esc(name(k))} ${cnt[k]} 天`);
    return parts.length ? `這期已指定：${parts.join('、')}` : '這期還沒有指定。';
  };
  const pinLbl = (d) => { const l = leaveOf(d); const t = !pins[d] && l ? (lvName[l] && lvName[l].length <= 2 ? lvName[l] : l) : pins[d] && pins[d].kind === 'shift' ? shiftCode((D.shifts.find((s) => s.id === pins[d].shift_id) || {}).name || pins[d].shift_id) : pinLabel(pins[d]); return t; };
  const pinCard = `<div class="card nd-card nd-pc"><div class="nd-ch"><h2>指定休假、指定上班</h2><span class="nd-sub">${esc(D.period)} ${md(D.dates[0])}–${md(D.dates[D.dates.length - 1])}</span></div>
    ${D.staff.length ? `<div class="nd-pbody"><select id="pnEmp" class="nd-emp" aria-label="同仁">${D.staff.map((s) => `<option value="${esc(s.emp_id)}" ${s.emp_id === S.pinEmp ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
    ${optBar}
    <p class="hint nd-pick">先選上面一種，再點日期；同一天再點一次＝取消。請假會直接寫進班表，算這期的工時（補休除外）。</p>
    <div class="nd-wkh" aria-hidden="true">${WD.map((w) => `<b>${w}</b>`).join('')}</div>
    <div class="sc-pins">${D.dates.map((d, i) => `<button type="button" class="sc-pin${cellCls(d)}${i && d.slice(8) !== '01' ? ' no-m' : ''}${[0, 6].includes(weekday(d)) ? ' we' : ''}" data-date="${d}" aria-label="${md(d)}（${WD[weekday(d)]}）" ${locked ? 'disabled' : ''}><span class="nd-dt">${pinDate(d)}</span><b>${esc(pinLbl(d))}</b></button>`).join('')}</div>
    <p class="nd-sum" id="pnSum">${pinSummary()}</p></div>` : '<p class="hint nd-pad">還沒有同仁。</p>'}
    <div id="pnMsg" class="okmsg nd-pad" role="status"></div></div>`;

  el.innerHTML = `
  <div class="tab-tb nd-tb"><span class="hint nd-tbh">設定一次，每一期自動排班都照這裡</span>${shifts.length ? `<div class="sc-tb-r"><span id="ndTplMsg" class="okmsg" role="status">${esc(tplMsg)}</span><button type="button" class="btn" id="ndTplSave">儲存人數範本</button></div>` : ''}</div>
  <div class="nd-grid">
   <div class="nd-l">
    <div class="card nd-card"><div class="nd-ch"><h2>每天各班要幾人</h2><span class="nd-sub">最少–最多，空白＝不限。排不滿會出現「缺人」警告</span></div>${tplCard}</div>
    <div class="card nd-card"><div class="nd-ch"><h2>個別日期另外設人數</h2><span class="nd-sub nd-sub-b">國定假日、活動日。只影響 ${esc(D.period)} 這一期</span><span role="button" tabindex="0" id="ndAdd" class="nd-add">＋ 加一天</span></div>
     <div class="nd-days" id="ndDays">${dayList}</div>${dayEditor}</div>
    ${stCard}
   </div>
   <div class="nd-r">${pinCard}</div>
  </div>`;

  const q = (s) => el.querySelector(s);
  const msg = (id, t, bad) => { const m = q(id); m.className = bad ? 'err' : 'okmsg'; m.textContent = t; };
  const num = (v) => (v === '' ? null : Number(v));

  if (q('#ndTplSave')) q('#ndTplSave').onclick = () => busy(q('#ndTplSave'), async () => {
    const rows = [];
    for (const [k] of KINDS) for (const s of shifts) {
      const mn = el.querySelector(`.sc-n[data-k="${k}"][data-s="${s.id}"][data-f="min"]`).value, mx = el.querySelector(`.sc-n[data-k="${k}"][data-s="${s.id}"][data-f="max"]`).value;
      if (mn === '' && mx === '') continue;
      rows.push({ kind: k, shift_id: s.id, min: num(mn) || 0, max: num(mx) });
    }
    try { await call('saveDemandTpl', { rows }); await load(); S.ndMsg = '已儲存'; ctx.rerender(); } catch (e) { msg('#ndTplMsg', e.message, true); }
  });
  // 展開／收合（role=button 的 span）：Enter、空白鍵也能按
  el.querySelectorAll('.nd-tg, .nd-ed, .nd-add').forEach((b) => { b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); b.click(); } }; });
  const flip = (btn, box, key, on, off) => { btn.onclick = () => { S[key] = !S[key]; if (box) box.hidden = !S[key]; btn.setAttribute('aria-expanded', S[key] ? 'true' : 'false'); if (on) btn.textContent = S[key] ? on : off; }; };
  if (q('#ndRestTg')) flip(q('#ndRestTg'), q('#ndRest'), 'ndRest', '－ 收合沒設人數的班別', `＋ 其他 ${unsetSh.length} 個班別沒設人數`);
  if (q('#ndAllTg')) q('#ndAllTg').onclick = () => { S.ndAll = !S.ndAll; q('#ndRows').classList.toggle('nd-all', S.ndAll); q('#ndAllTg').setAttribute('aria-expanded', S.ndAll ? 'true' : 'false'); q('#ndAllTg').textContent = S.ndAll ? '收合 ‹' : `看全部 ${setSh.length} 個 ›`; };
  if (q('#snTg')) flip(q('#snTg'), q('#snBody'), 'stOpen');
  q('#ndAdd').onclick = () => { if (!S.ndEdit) { const free = D.dates.find((d) => !D.demandOverrides[d]); if (free) S.needDay = free; } S.ndEdit = true; ctx.rerender(); };
  el.querySelectorAll('.nd-ed').forEach((b) => { b.onclick = () => { S.needDay = b.dataset.d; S.ndEdit = true; ctx.rerender(); }; });
  if (q('#ndDay')) q('#ndDay').onchange = () => { S.needDay = q('#ndDay').value; ctx.rerender(); };
  if (q('#ndDayClose')) q('#ndDayClose').onclick = () => { S.ndEdit = false; ctx.rerender(); };
  if (q('#ndDaySave')) q('#ndDaySave').onclick = () => busy(q('#ndDaySave'), async () => {
    const rows = shifts.map((s) => ({ shift_id: s.id, min: num(el.querySelector(`.sc-dn[data-s="${s.id}"][data-f="min"]`).value) || 0, max: num(el.querySelector(`.sc-dn[data-s="${s.id}"][data-f="max"]`).value) }));
    try { await mutate('saveDemandDay', { date: S.needDay, rows }); S.ndEdit = false; ctx.rerender(); } catch (e) { msg('#ndDayMsg', e.message, true); }
  });
  if (q('#ndDayClear')) q('#ndDayClear').onclick = () => busy(q('#ndDayClear'), async () => {
    try { await mutate('saveDemandDay', { date: S.needDay, rows: null }); S.ndEdit = false; ctx.rerender(); } catch (e) { msg('#ndDayMsg', e.message, true); }
  });
  if (q('#snTplSave')) q('#snTplSave').onclick = () => busy(q('#snTplSave'), async () => {
    const rows = [];
    for (const [k] of KINDS) for (const x of stations) {
      const v = el.querySelector(`.sn-n[data-k="${k}"][data-st="${x.id}"]`).value;
      if (v !== '') rows.push({ kind: k, station_id: x.id, min: num(v) || 0 });
    }
    try { await call('saveStationNeedTpl', { rows }); await load(); S.snMsg = '已儲存'; ctx.rerender(); } catch (e) { msg('#snTplMsg', e.message, true); }
  });
  if (q('#snDay')) q('#snDay').onchange = () => { S.stDay = q('#snDay').value; ctx.rerender(); };
  if (q('#snDaySave')) q('#snDaySave').onclick = () => busy(q('#snDaySave'), async () => {
    const rows = stations.map((x) => ({ station_id: x.id, min: num(el.querySelector(`.sn-dn[data-st="${x.id}"]`).value) || 0 }));
    try { await mutate('saveStationNeedDay', { date: S.stDay, rows }); ctx.rerender(); } catch (e) { msg('#snDayMsg', e.message, true); }
  });
  if (q('#snDayClear')) q('#snDayClear').onclick = () => busy(q('#snDayClear'), async () => {
    try { await mutate('saveStationNeedDay', { date: S.stDay, rows: [] }); ctx.rerender(); } catch (e) { msg('#snDayMsg', e.message, true); }
  });
  if (q('#pnEmp')) q('#pnEmp').onchange = () => { S.pinEmp = q('#pnEmp').value; ctx.rerender(); };
  // 選項按鈕：選哪種之後再點日期；下拉（其他假別、指定班別）選了就換成那一種，兩個下拉一次只亮一個
  const syncOpts = () => {
    el.querySelectorAll('#pnKind button.nd-opt').forEach((b) => { const on = b.dataset.v === S.pinChoice; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    el.querySelectorAll('#pnKind select.nd-opt').forEach((x) => { const has = [...x.options].some((o) => o.value && o.value === S.pinChoice); x.value = has ? S.pinChoice : ''; x.classList.toggle('on', has); });
  };
  el.querySelectorAll('#pnKind button.nd-opt').forEach((b) => { b.onclick = () => { S.pinChoice = b.dataset.v; syncOpts(); }; });
  el.querySelectorAll('#pnKind select.nd-opt').forEach((x) => { x.onchange = () => { if (x.value) { S.pinChoice = x.value; syncOpts(); } else syncOpts(); }; });
  el.querySelectorAll('.sc-pin').forEach((b) => {
    b.onclick = () => busy(b, async () => {
      const d = b.dataset.date, cur = keyOf(d), want = cur === S.pinChoice ? null : S.pinChoice;   // 同一天再點同一種＝取消
      const base = { emp_id: S.pinEmp, date: d };
      try {
        // 指定（pin）與請假（班表格子）是兩份資料：換種類時先清掉舊的那份
        if (pins[d] && !(want && !want.startsWith('L:'))) await mutate('savePins', { pins: [Object.assign({}, base, { kind: null })] });
        if (leaveOf(d) && !(want && want.startsWith('L:'))) await mutate('saveDays', { cells: [Object.assign({}, base, { clear: true })] });
        if (want && want.startsWith('L:')) await mutate('saveDays', { cells: [Object.assign({}, base, { day_type: 'L', leave: want.slice(2) })] });
        else if (want) await mutate('savePins', { pins: [Object.assign({}, base, want.startsWith('S:') ? { kind: 'shift', shift_id: want.slice(2) } : { kind: want })] });
        ctx.rerender();
      } catch (e) { msg('#pnMsg', e.message, true); }
    });
  });
}
