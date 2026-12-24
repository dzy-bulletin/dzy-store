// 設定（店長、廠長、兼任店長；系統管理者）：區域、檢查人、開班／收尾項目（新增、刪除、改字、排順序）。
// 刪除或改字都不會動到以前的紀錄（每天的紀錄存當天的文字）。檢查人只能從本單位同仁名單選；不在名單裡（離職、調走）標紅請改派。
import { esc, confirmBox } from '../../js/ui.js';
import { api } from '../../js/api.js';
import { toast, writeApi, writeFailMsg, enableDrag } from './common.js';
import { importButtons, bindImport } from './importv.js';

const E = { data: null, edit: null };      // edit：正在編輯的區域 id（'new'＝新增）

// 今日巡檢空白畫面的「新增」按鈕：進設定頁時直接打開新增區域
export function startNewArea() { E.edit = 'new'; }

export async function renderSettings(ctx) {
  const el = ctx.el;
  el.innerHTML = '<div class="ck"><div class="card"><p class="hint" style="margin:0">讀取中…</p></div></div>';
  try { E.data = await api('POST', '/m/checklist/settings', {}, null, { read: true }); }
  catch (e) { if (el.isConnected) el.innerHTML = `<div class="ck"><div class="card"><div class="err" id="ckSErr" role="alert">${esc(e.message)}</div></div></div>`; return; }
  if (!el.isConnected) return;
  paint(ctx);
}

const flagTxt = p => (!p ? '<span class="ck-flag">未指定</span>' : p.flag === 'gone' ? `<span class="ck-flag">${esc(p.name)}（不在本單位名單，請改派）</span>` : esc(p.name));

function paint(ctx) {
  const el = ctx.el, d = E.data;
  const warn = d.needFix ? `<div class="note warn" id="ckSFix">${d.needFix} 個區域的檢查人要處理（未指定或已不在本單位）。</div>` : '';
  const rw = d.rosterOk ? '' : `<div class="note" id="ckSRoster">${esc(d.rosterWhy)}：可以改區域名稱與項目，暫時不能換檢查人。</div>`;
  const blank = d.blank && !d.areas.length ? '<div class="ck-empty card" id="ckBlank"><p><b>還沒有建立內容</b></p><p>新增區域，再加開班、收尾要檢查的項目；或匯入店裡原本的 Excel。</p>' + importButtons() + '</div>' : '';
  el.innerHTML = `<div class="ck">${warn}${rw}${blank}<p class="hint">改字、刪除項目不會動到以前的紀錄。今天還沒勾的項目會立刻換成新設定。</p>
    <div id="ckSList">${d.areas.map((a, k) => (E.edit === a.id ? editorHtml(a, d) : `<div class="ck-set-area" data-area="${a.id}"><div class="hd"><b>${esc(a.name)}</b>
      ${E.edit ? '' : `<button type="button" class="ck-drag" data-act="drag" aria-label="${esc(a.name)} 拖曳排序">⠿</button>`}<button type="button" class="ck-icon-btn" data-act="up" aria-label="${esc(a.name)} 往上"${k === 0 ? ' disabled' : ''}>↑</button><button type="button" class="ck-icon-btn" data-act="down" aria-label="${esc(a.name)} 往下"${k === d.areas.length - 1 ? ' disabled' : ''}>↓</button>
      <button type="button" class="btn ghost sm" data-act="edit">編輯</button></div>
      <div class="meta">檢查：${flagTxt(a.checker)}</div><div class="meta hint" style="margin:4px 0 0">開班 ${a.open.length} 項・收尾 ${a.close.length} 項</div></div>`)).join('')}</div>
    ${E.edit === 'new' ? editorHtml(null, d) : '<button type="button" class="btn ghost mt" id="ckSAdd">＋ 新增區域</button>'}
    ${E.edit || blank ? '' : importButtons()}</div>`;
  // 匯入完重讀設定頁（人已經離開這一頁就不動）
  bindImport(el, { api, store: ctx.session.code, toast, done: () => { E.edit = null; if (el.isConnected) renderSettings(ctx); } });
  el.querySelectorAll('.ck-set-area [data-act=edit]').forEach(b => { b.onclick = () => { E.edit = Number(b.closest('.ck-set-area').dataset.area); paint(ctx); }; });
  el.querySelectorAll('.ck-set-area [data-act=up], .ck-set-area [data-act=down]').forEach(b => { b.onclick = () => move(ctx, Number(b.closest('.ck-set-area').dataset.area), b.dataset.act === 'up' ? -1 : 1, b); });
  const add = el.querySelector('#ckSAdd'); if (add) add.onclick = () => { E.edit = 'new'; paint(ctx); };
  const ed = el.querySelector('.ck-ed'); if (ed) bindEditor(ctx, ed);
  // 區域拖曳排序（跟 ↑↓ 存的是同一個動作 orderAreas）：放開就存；沒存到＝畫面照伺服器的順序重畫
  if (!E.edit) enableDrag(el.querySelector('#ckSList'), '.ck-set-area', '[data-act=drag]', rows => saveOrder(ctx, rows.map(r => Number(r.dataset.area))));
}
async function saveOrder(ctx, ids) {
  try { await writeApi(api, '/m/checklist/orderAreas', { ids }); E.data.areas = ids.map(x => E.data.areas.find(a => a.id === x)); toast('順序已存'); }
  catch (e) { toast(writeFailMsg(e), true); }
  if (ctx.el.isConnected) paint(ctx);
}

async function move(ctx, id, dir, btn) {
  const ids = E.data.areas.map(a => a.id), k = ids.indexOf(id), j = k + dir;
  if (j < 0 || j >= ids.length) return;
  [ids[k], ids[j]] = [ids[j], ids[k]];
  btn.disabled = true;
  return saveOrder(ctx, ids);
}

const opt = (list, cur) => `<option value="">（未指定）</option>${list.map(s => `<option value="${esc(s.sub)}"${cur === s.sub ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}`;
function pickerHtml(id, label, p, d) {
  const list = d.roster.slice();
  if (p && !list.some(s => s.sub === p.sub)) list.unshift({ sub: p.sub, name: p.name + (p.flag === 'gone' ? '（不在本單位）' : '') });
  return `<label for="${id}">${label}</label><select id="${id}"${d.rosterOk ? '' : ' disabled'}>${opt(list, p ? p.sub : '')}</select>`;
}
const rowHtml = (it, k, n) => `<div class="irow" data-id="${it.id || ''}"><button type="button" class="ck-drag" data-act="idrag" aria-label="拖曳排序">⠿</button><input type="text" maxlength="60" value="${esc(it.text)}" aria-label="項目 ${k + 1}" data-act="itxt"><button type="button" data-act="iup" aria-label="往上"${k === 0 ? ' disabled' : ''}>↑</button><button type="button" data-act="idown" aria-label="往下"${k === n - 1 ? ' disabled' : ''}>↓</button><button type="button" data-act="idel" aria-label="刪除這一項">✕</button></div>`;
const listHtml = (sh, items) => `<h4>${sh === 'open' ? '開班項目' : '收尾項目'}</h4><div class="ilist" data-shift="${sh}">${items.map((it, k) => rowHtml(it, k, items.length)).join('')}</div><button type="button" class="btn ghost sm" data-act="iadd" data-shift="${sh}">＋ 新增一項</button>`;
function editorHtml(a, d) {
  return `<div class="ck-set-area ck-ed" data-area="${a ? a.id : 'new'}"><label for="ckEdName">區域名稱</label><input type="text" id="ckEdName" maxlength="20" value="${esc(a ? a.name : '')}" placeholder="例：外場">
    ${pickerHtml('ckEdChecker', '檢查人（全部做完後按「檢查通過」）', a && a.checker, d)}
    <p class="hint" style="margin:6px 0 0">當天本單位任何同仁都能勾，系統記實際勾的人。沒做完時也會提醒檢查人。</p>
    ${listHtml('open', a ? a.open : [])}${listHtml('close', a ? a.close : [])}
    <div class="err" id="ckEdErr" role="alert"></div>
    <div class="acts"><button type="button" class="btn" id="ckEdSave">儲存</button><button type="button" class="btn ghost" id="ckEdCancel">取消</button>${a ? '<button type="button" class="btn ghost" id="ckEdDel">刪除這個區域</button>' : ''}</div></div>`;
}

function bindEditor(ctx, ed) {
  const drag = list => enableDrag(list, '.irow', '[data-act=idrag]', () => reindex(list));      // 項目拖曳排序（跟 ↑↓ 一樣只改畫面，按「儲存」才存）
  const reindex = list => { const rows = [...list.querySelectorAll('.irow')]; rows.forEach((r, k) => { r.querySelector('[data-act=iup]').disabled = k === 0; r.querySelector('[data-act=idown]').disabled = k === rows.length - 1; r.querySelector('input').setAttribute('aria-label', `項目 ${k + 1}`); }); };
  ed.addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const row = b.closest('.irow'), list = b.closest('.ilist');
    if (b.dataset.act === 'iadd') {
      const l = ed.querySelector(`.ilist[data-shift="${b.dataset.shift}"]`);
      l.insertAdjacentHTML('beforeend', rowHtml({ text: '' }, 0, 1)); reindex(l); drag(l); l.lastElementChild.querySelector('input').focus();
    } else if (b.dataset.act === 'idel') { row.remove(); reindex(list); }
    else if (b.dataset.act === 'iup' && row.previousElementSibling) { row.parentNode.insertBefore(row, row.previousElementSibling); reindex(list); }
    else if (b.dataset.act === 'idown' && row.nextElementSibling) { row.parentNode.insertBefore(row.nextElementSibling, row); reindex(list); }
  });
  ed.querySelectorAll('.ilist').forEach(drag);
  ed.querySelector('#ckEdCancel').onclick = () => { E.edit = null; paint(ctx); };
  const del = ed.querySelector('#ckEdDel');
  if (del) del.onclick = async () => {
    if (!(await confirmBox('刪除這個區域？以前的紀錄會留著，今天還沒勾的項目會拿掉。', '刪除'))) return;
    try { await writeApi(api, '/m/checklist/deleteArea', { id: Number(ed.dataset.area) }); toast('已刪除'); E.edit = null; await renderSettings(ctx); }
    catch (e) { ed.querySelector('#ckEdErr').textContent = writeFailMsg(e); }
  };
  ed.querySelector('#ckEdSave').onclick = async () => {
    const btn = ed.querySelector('#ckEdSave'), err = ed.querySelector('#ckEdErr');
    err.textContent = '';
    const checkerSub = ed.querySelector('#ckEdChecker').value;
    const items = sh => [...ed.querySelectorAll(`.ilist[data-shift="${sh}"] .irow`)].map(r => ({ id: r.dataset.id ? Number(r.dataset.id) : null, text: r.querySelector('input').value.trim() })).filter(x => x.text);
    btn.disabled = true;
    try {
      const isNew = ed.dataset.area === 'new';
      // 區域＋兩個時段的項目一次存（同一個交易）：失敗＝整個沒存到，編輯中的內容留著可以再按一次
      await writeApi(api, '/m/checklist/saveAreaAll', { id: isNew ? null : Number(ed.dataset.area), name: ed.querySelector('#ckEdName').value, checkerSub, open: items('open'), close: items('close') });
      toast('已儲存'); E.edit = null; await renderSettings(ctx);
    } catch (e) { err.textContent = writeFailMsg(e); btn.disabled = false; }
  };
}
