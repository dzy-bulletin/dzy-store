// 分析報表（店長、督導、總監）：完成率、全部做完天數、異常、未檢查、各區域、最常沒做、每位同仁；督導／總監多「各單位比較」。可匯出 Excel。
// 數字全由伺服器算（server/checklist.js computeReport），這裡只畫與匯出。
import { esc } from '../../js/ui.js';
import { api } from '../../js/api.js';
import { SHIFT_LABEL, mdw, addDays, pct } from './common.js';
import { setHistoryDay } from './history.js';
import { startNewArea } from './settings.js';

const R = { from: '', to: '', shift: 'all', data: null };
const SHIFT_OPT = { all: '開班＋收尾', open: '只看開班', close: '只看收尾' };

let xlsxP = null;
function loadXlsx() {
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

export async function renderReport(ctx) {
  const el = ctx.el;
  const bday = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const yday = addDays(bday, -1);
  if (!R.to) { R.to = yday; R.from = yday.slice(0, 8) + '01'; }
  el.innerHTML = `<div class="ck"><div class="ck-bar">
      <label>從<input type="date" id="ckRFrom" value="${esc(R.from)}" max="${esc(yday)}"></label>
      <label>到<input type="date" id="ckRTo" value="${esc(R.to)}" max="${esc(yday)}"></label>
      <label>時段<select id="ckRShift">${Object.keys(SHIFT_OPT).map(k => `<option value="${k}"${R.shift === k ? ' selected' : ''}>${SHIFT_OPT[k]}</option>`).join('')}</select></label>
      <button type="button" class="btn" id="ckRGo">查詢</button><button type="button" class="btn ghost" id="ckRXlsx" disabled>匯出 Excel</button></div>
    <div class="err" id="ckRErr" role="alert"></div><div id="ckRBody"><div class="card"><p class="hint" style="margin:0">讀取中…</p></div></div></div>`;
  const q = () => { R.from = el.querySelector('#ckRFrom').value; R.to = el.querySelector('#ckRTo').value; R.shift = el.querySelector('#ckRShift').value; return run(ctx); };
  el.querySelector('#ckRGo').onclick = q;
  el.querySelector('#ckRShift').onchange = q;
  el.querySelector('#ckRXlsx').onclick = () => exportXlsx().catch(e => { el.querySelector('#ckRErr').textContent = e.message; });
  return run(ctx);
}

async function run(ctx) {
  const el = ctx.el, box = el.querySelector('#ckRBody'), err = el.querySelector('#ckRErr');
  err.textContent = '';
  try { R.data = await api('POST', '/m/checklist/report', { from: R.from, to: R.to, shift: R.shift }, null, { read: true }); }
  catch (e) { R.data = null; if (box.isConnected) { box.innerHTML = ''; err.textContent = e.message; } return; }
  if (!box.isConnected) return;
  el.querySelector('#ckRXlsx').disabled = false;
  const d = R.data, k = d.kpi;
  const cmpHtml = d.compare ? `<div class="card"><h2>各單位完成率比較</h2><div class="scroll"><table id="ckRCmp"><thead><tr><th>單位</th><th>完成率</th><th>全部做完</th><th>異常</th><th>未檢查</th><th>不營業</th></tr></thead><tbody>${d.compare.map(c => `<tr><td>${esc(c.name)}</td><td>${pct(c.rate)}</td><td>${c.fullDays}／${c.days}</td><td>${c.abn}</td><td>${c.unchecked}</td><td>${c.closedDays}</td></tr>`).join('')}</tbody></table></div></div>` : '';
  if (d.blank && !k.days) {            // 墨竹亭還沒建任何項目、這段期間也沒有紀錄：不畫 0／0 與「每一項都有做完」
    const s = ctx.session, can = s && (s.ckKind === 'manager' || s.ckAdmin);
    el.querySelector('#ckRXlsx').disabled = true;
    box.innerHTML = `<div class="ck-empty card" id="ckBlank"><p><b>還沒有建立內容</b></p><p>${can ? '到「設定」新增區域與項目後，這裡才會有報表。' : '請店長建立。'}</p>${can ? '<button type="button" class="btn" id="ckBlankAdd">＋ 到設定新增</button>' : ''}</div>${cmpHtml}`;
    const add = box.querySelector('#ckBlankAdd');
    if (add) add.onclick = () => { startNewArea(); location.hash = '#/checklist/settings'; };
    return;
  }
  const tile = (v, l, id, k) => `<button type="button" class="ck-kpi" id="${id}" data-act="kpi" data-k="${k}" aria-expanded="false"><div class="v">${v}</div><div class="l">${l}　<span aria-hidden="true">›</span></div></button>`;
  const dayBtn = ymd => `<button type="button" class="ck-linkbtn" data-act="day" data-day="${ymd}">${esc(mdw(ymd))}</button>`;
  const daysTxt = list => (list && list.length ? `<div class="ck-days">${list.map(x => esc(mdw(x))).join('、')}</div>` : '');
  const capped = d.toAsked > d.to ? `<p class="hint">今天（${esc(mdw(d.today))}）還沒到清晨 5 點換日，不算進報表。</p>` : '';
  box.innerHTML = `<p class="hint">${esc(d.store.name)}・${esc(mdw(d.from))}～${esc(mdw(d.to))}・${esc(SHIFT_OPT[d.shift])}</p>${capped}
    ${k.days ? '' : '<div class="card ck-empty" id="ckREmpty">這段期間沒有巡檢紀錄。</div>'}
    <div class="ck-kpis">${tile(pct(k.rate), `項目完成率（${k.done}／${k.total}）`, 'ckKRate', 'missed')}${tile(`${k.fullDays}／${k.days}`, '全部做完的天數', 'ckKFull', 'full')}${tile(k.abn, '異常筆數', 'ckKAbn', 'abn')}${tile(k.unchecked, '未檢查的區域次數', 'ckKUnchk', 'unchecked')}${tile(k.closedDays, '不營業天數', 'ckKClosed', 'closed')}</div>
    <div id="ckRDetail" class="card" hidden></div>
    ${d.closed && d.closed.length ? `<p class="hint" id="ckRClosed">不營業 ${k.closedDays} 天（不算進上面的數字）：${d.closed.map(c => esc(mdw(c.bday)) + (c.whole ? '' : `（${c.shifts.map(s => SHIFT_LABEL[s]).join('、')}）`)).join('、')}</p>` : ''}
    ${cmpHtml}
    <div class="card"><h2>各區域完成率</h2>${d.areas.length ? d.areas.map(a => `<div class="ck-rate"><span class="nm">${esc(a.name)}</span><span class="bar"><i style="width:${a.rate || 0}%"></i></span><span class="pc">${pct(a.rate)}</span></div>${a.missDays.length ? `<div class="ck-days">沒做完：${a.missDays.map(x => esc(mdw(x))).join('、')}</div>` : ''}`).join('') : '<p class="hint">沒有資料</p>'}</div>
    <div class="card"><h2>最常沒做的項目</h2>${d.topMissed.length ? `<div class="scroll"><table id="ckRTop"><thead><tr><th>項目</th><th>沒做</th><th>異常</th></tr></thead><tbody>${d.topMissed.map(i => `<tr><td>${esc(i.text)}<div class="ck-days">${esc(i.area)}・${SHIFT_LABEL[i.shift]}</div>${daysTxt(i.missedDays.concat(i.abnDays))}</td><td>${i.missed}／${i.days}</td><td>${i.abn}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">每一項都有做完</p>'}</div>
    <div class="card"><h2>每位同仁</h2>${d.people.length ? `<div class="scroll"><table id="ckRPpl"><thead><tr><th>同仁</th><th>完成</th><th>異常</th><th>被退回</th></tr></thead><tbody>${d.people.map(p => `<tr><td>${esc(p.name)}</td><td>${p.done}</td><td>${p.abn}</td><td>${p.rejected}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">沒有資料</p>'}</div>
    <div class="card"><h2>每日明細</h2><p class="hint">點日期看當天整張表。</p>${d.days.length ? `<div class="scroll"><table id="ckRDays"><thead><tr><th>日期</th><th>完成率</th><th>異常</th><th>沒做完的區域</th></tr></thead><tbody>${d.days.map(x => `<tr><td>${dayBtn(x.bday)}</td><td>${pct(x.rate)}${x.allDone ? ' ✓' : ''}</td><td>${x.abn}</td><td>${esc(x.missedAreas.join('、')) || '—'}${x.unchecked ? `<div class="ck-days">未檢查 ${x.unchecked} 區</div>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">沒有資料</p>'}</div>`;
  const goDay = () => box.querySelectorAll('[data-act=day]').forEach(b => { b.onclick = () => { setHistoryDay(b.dataset.day); location.hash = '#/checklist/history'; }; });
  goDay();
  // 數字卡點進去：在下方列出是哪幾天／哪幾筆（伺服器 detail，筆數跟數字一致），日期可點進歷史紀錄
  box.querySelectorAll('[data-act=kpi]').forEach(b => { b.onclick = () => {
    const panel = box.querySelector('#ckRDetail'), on = b.classList.contains('on');
    box.querySelectorAll('[data-act=kpi]').forEach(x => { x.classList.remove('on'); x.setAttribute('aria-expanded', 'false'); });
    if (on) { panel.hidden = true; return; }
    b.classList.add('on'); b.setAttribute('aria-expanded', 'true');
    panel.innerHTML = detailHtml(b.dataset.k, d, dayBtn); panel.hidden = false; panel.dataset.k = b.dataset.k;
    goDay();
  }; });
}

async function exportXlsx() {
  const d = R.data;
  if (!d) return;
  const X = await loadXlsx();
  const wb = X.utils.book_new();
  const add = (name, aoa) => X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(aoa), name);
  const k = d.kpi;
  add('摘要', [['單位', d.store.name], ['期間', `${d.from} ~ ${d.to}`], ['時段', SHIFT_OPT[d.shift]], ['項目完成率(%)', k.rate], ['完成項數', k.done], ['應做項數', k.total], ['全部做完天數', k.fullDays], ['有紀錄天數', k.days], ['異常筆數', k.abn], ['未檢查的區域次數', k.unchecked], ['不營業天數', k.closedDays]]);
  add('每日', [['日期', '完成率(%)', '完成', '應做', '全部做完', '異常', '未檢查區域', '沒做完的區域']].concat(d.days.map(x => [x.bday, x.rate, x.done, x.total, x.allDone ? '是' : '否', x.abn, x.unchecked, x.missedAreas.join('、')])));
  add('各區域', [['區域', '完成率(%)', '完成', '應做', '沒做完的日期']].concat(d.areas.map(a => [a.name, a.rate, a.done, a.total, a.missDays.join('、')])));
  add('最常沒做', [['項目', '區域', '時段', '沒做次數', '天數', '異常次數', '沒做日期', '異常日期']].concat(d.topMissed.map(i => [i.text, i.area, SHIFT_LABEL[i.shift], i.missed, i.days, i.abn, i.missedDays.join('、'), i.abnDays.join('、')])));
  add('每位同仁', [['同仁', '完成項數', '標異常', '被退回']].concat(d.people.map(p => [p.name, p.done, p.abn, p.rejected])));
  if (d.compare) add('各單位比較', [['單位', '完成率(%)', '全部做完天數', '有紀錄天數', '異常', '未檢查', '不營業天數']].concat(d.compare.map(c => [c.name, c.rate, c.fullDays, c.days, c.abn, c.unchecked, c.closedDays])));
  X.writeFile(wb, `開收班巡檢_${d.store.name}_${d.from}_${d.to}.xlsx`);
}

const DET_TITLE = { missed: '沒做的項目', full: '全部做完的日子', abn: '異常', unchecked: '未檢查的區域', closed: '不營業的日子' };
function detailHtml(k, d, dayBtn) {
  const x = (d.detail && d.detail[k]) || [];
  const sh = s => SHIFT_LABEL[s] || '';
  const head = `<h2>${DET_TITLE[k]}（${x.length} ${k === 'full' ? '天' : '筆'}）</h2>`;
  if (!x.length) return head + '<p class="hint">沒有</p>';
  const table = (ths, rows) => `<div class="scroll"><table id="ckRDetTable"><thead><tr>${ths.map(t => '<th>' + t + '</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  if (k === 'full') return head + `<div class="row">${x.map(b => dayBtn(b)).join('')}</div>`;
  if (k === 'missed') return head + table(['日期', '項目', '檢查人'], x.map(r => `<tr><td>${dayBtn(r.bday)}</td><td>${esc(r.text)}<div class="ck-days">${esc(r.area)}・${sh(r.shift)}</div></td><td>${esc(r.who || '未指定')}</td></tr>`));
  if (k === 'abn') return head + table(['日期', '項目', '誰'], x.map(r => `<tr><td>${dayBtn(r.bday)}</td><td>${esc(r.text)}<div class="ck-days">${esc(r.area)}・${sh(r.shift)}・異常：${esc(r.note)}</div></td><td>${esc(r.who || '—')}</td></tr>`));
  if (k === 'unchecked') return head + table(['日期', '區域', '檢查人'], x.map(r => `<tr><td>${dayBtn(r.bday)}</td><td>${esc(r.area)}<div class="ck-days">${sh(r.shift)}</div></td><td>${esc(r.who || '—')}</td></tr>`));
  return head + table(['日期', '時段', '誰標的'], x.map(r => `<tr><td>${dayBtn(r.bday)}</td><td>${sh(r.shift)}</td><td>${esc(r.who || '—')}</td></tr>`));
}
