// 歷史紀錄：選一天看當天整張表（誰、幾點、異常說明、誰檢查、取消與退回紀錄），等於原本的紙本存檔。只讀。
import { esc } from '../../js/ui.js';
import { api } from '../../js/api.js';
import { SHIFTS, SHIFT_LABEL, hhmm, mdw, addDays, areaHtml, toast, writeApi, writeFailMsg } from './common.js';

const H = { day: '', key: '' };
export function setHistoryDay(d) { H.day = d; }
const KIND = { done: '完成', abn: '標異常', undo: '取消', reject: '退回', pass: '檢查通過', proxy_pass: '代檢查通過', unpass: '檢查通過作廢', closed: '標不營業', reopen: '取消不營業' };

export async function renderHistory(ctx) {
  const el = ctx.el;
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);      // 台北減 5 小時＝營業日（只當預設值，伺服器會再擋）
  if (!H.day) H.day = addDays(today, -1);
  el.innerHTML = `<div class="ck"><div class="ck-bar"><label>日期<input type="date" id="ckHDay" value="${esc(H.day)}" max="${esc(today)}"></label>
    <button type="button" class="btn ghost" id="ckHPrev" aria-label="前一天">‹ 前一天</button><button type="button" class="btn ghost" id="ckHNext" aria-label="後一天">後一天 ›</button></div><div id="ckHBody"><div class="card"><p class="hint" style="margin:0">讀取中…</p></div></div></div>`;
  const go = d => { H.day = d; renderHistory(ctx); };
  el.querySelector('#ckHDay').onchange = e => { if (e.target.value) go(e.target.value); };
  el.querySelector('#ckHPrev').onclick = () => go(addDays(H.day, -1));
  el.querySelector('#ckHNext').onclick = () => { if (H.day < today) go(addDays(H.day, 1)); };
  const box = el.querySelector('#ckHBody');
  let d;
  try { d = await api('POST', '/m/checklist/day', { bday: H.day }, null, { read: true }); }
  catch (e) { if (box.isConnected) box.innerHTML = `<div class="card"><div class="err" id="ckHErr" role="alert">${esc(e.message)}</div></div>`; return; }
  if (!box.isConnected) return;
  // 不營業（店長、系統管理者）：某天的開班、收尾或整天；已經有人勾過的時段伺服器會擋
  const cl = d.closed || {};
  const closedBar = (d.canClose || cl.open || cl.close) ? `<div class="card" id="ckHClosed"><h2>不營業</h2><p class="hint">公休或沒開店的時段標成不營業：不算未完成、不進完成率、不提醒、群組整理不列。</p>
    ${SHIFTS.map(sh => `<div class="ck-closed-bar" data-shift="${sh}"><span>${SHIFT_LABEL[sh]}：${cl[sh] ? `<b>不營業</b>（${esc(cl[sh].name)} ${esc(hhmm(cl[sh].at))} 標）` : '照常營業'}</span>${d.canClose ? `<button type="button" class="btn ghost" data-act="close" data-shift="${sh}" data-on="${cl[sh] ? '0' : '1'}">${cl[sh] ? '取消不營業' : '標不營業'}</button>` : ''}</div>`).join('')}
    ${d.canClose && !cl.open && !cl.close ? '<button type="button" class="btn ghost" data-act="close" data-shift="all" data-on="1" id="ckHCloseAll">整天標不營業</button>' : ''}<div class="err" id="ckHCErr" role="alert"></div></div>` : '';
  const evs = d.events.length ? `<details class="card mt" id="ckHEv"><summary>當天的操作紀錄（${d.events.length} 筆）</summary><ul class="ck-ev">${d.events.map(e =>
    `<li>${esc(hhmm(e.at))}　${esc(e.by)} ${esc(KIND[e.kind] || e.kind)}${e.shift ? `（${SHIFT_LABEL[e.shift] || ''}）` : ''}：${esc(e.text)}${e.note ? `　「${esc(e.note)}」` : ''}${e.kind === 'reject' && e.prev ? `　原本是 ${esc(e.prev)} 做的` : ''}${e.kind === 'proxy_pass' && e.prev ? `　檢查人 ${esc(e.prev)}` : ''}</li>`).join('')}</ul></details>` : '';
  // 沒有巡檢紀錄的日子（起算日以前、或根本沒資料）：統計規則不變，只顯示這句；但當天若有操作紀錄（標過不營業、取消不營業…）照樣列在下面
  if (d.empty) { box.innerHTML = `${closedBar}<div class="card ck-empty" id="ckHEmpty">${esc(mdw(d.bday))}沒有巡檢紀錄（那天功能還沒開始用）。</div>${evs}`; bindClosed(ctx, box, d); return; }
  const sec = sh => { const x = d.summary[sh]; return `<h3 class="mt">${SHIFT_LABEL[sh]}　${cl[sh] ? '不營業' : `${x.done}／${x.total} 項`}${d.settled ? '' : '（今天，還沒換日）'}</h3>${d.shifts[sh].length ? `<div class="ck-areas">${d.shifts[sh].map(a => areaHtml(a, { open: true, tog: true, readonly: true, shift: sh })).join('')}</div>` : '<p class="hint">沒有項目</p>'}`; };
  box.innerHTML = `<div class="ck-head"><b>${esc(mdw(d.bday))}</b>${d.settled ? '<span class="hint">已結算</span>' : ''}</div>${closedBar}${SHIFTS.map(sec).join('')}${evs}`;
  bindClosed(ctx, box, d);
  box.querySelectorAll('[data-act=tog]').forEach(b => { b.onclick = () => { const s = b.closest('.ck-area'); s.classList.toggle('open'); b.setAttribute('aria-expanded', String(s.classList.contains('open'))); }; });
}

function bindClosed(ctx, box, d) {
  box.querySelectorAll('[data-act=close]').forEach(b => { b.onclick = async () => {
    b.disabled = true;
    try {
      await writeApi(api, '/m/checklist/setClosed', { bday: d.bday, shift: b.dataset.shift, closed: b.dataset.on === '1' });
      toast(b.dataset.on === '1' ? '已標成不營業' : '已取消不營業');
      renderHistory(ctx);
    } catch (e) { const er = box.querySelector('#ckHCErr'); if (er) er.textContent = writeFailMsg(e); b.disabled = false; }
  }; });
}
