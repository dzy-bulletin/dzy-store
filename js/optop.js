// 嵌入管理系統時，營運工具每個分頁共用的「頁頂一行」（2026-12-19 改版）：左邊門市（多店＝下拉選單＝換店；單店＝只顯示店名、不能點），右邊這頁的子分頁（分段按鈕）。
// 範本是開收班巡檢的頂部（modules/checklist/index.js topHtml、css/checklist.css .ck-top／.ck-seg）；樣式在 css/optop.css，只在 body.embed:not(.embed-only) 生效。
// 這支只畫 HTML 與綁事件；換店的實際動作（ssoSwitch、重載）由 shell.js 傳進來，行為跟 #/switch 那頁一樣。
import { esc } from './ui.js';
import { sortUnits } from './unit-order.js';

const MOBILE_KEEP = 2;      // 手機（≤860px）子分頁超過 3 個時只留前 2 個常用的，其餘收進「更多 ⋯」（盤點：攤車庫存、現場庫存）

function storeHtml(s, stores) {
  if (stores.length > 1) {
    const has = stores.some(x => x.code === s.code);
    const opts = sortUnits(has ? stores : [{ code: s.code, name: s.name }, ...stores], (x) => x.code).map(x => `<option value="${esc(x.code)}"${x.code === s.code ? ' selected' : ''}>${esc(x.name || x.code)}</option>`).join('');
    return `<span class="op-store-wrap"><select id="embedSwitch" class="op-store" aria-label="門市（選了就換店）">${opts}</select></span>`;
  }
  return `<b class="op-store1" id="opStore1">${esc(s.name || '')}</b>`;
}

function segHtml(base, tabs, cur) {
  const keep = tabs.length > 3 ? MOBILE_KEEP : tabs.length;
  const one = t => `<a href="#/${esc(base)}/${esc(t.id)}" data-tab="${esc(t.id)}" class="${t.id === cur ? 'on' : ''}"${t.id === cur ? ' aria-current="page"' : ''}>${esc(t.label)}</a>`;
  const rest = tabs.slice(keep);
  const curRest = rest.find(t => t.id === cur);
  // class 保留 tabs：transfer 的「再點一次目前分頁回清單」、各處 nav.tabs a[data-tab] 的掛勾照舊
  return `<nav class="tabs op-seg" id="opSeg" aria-label="分頁">${tabs.slice(0, keep).map(one).join('')}`
    + (rest.length ? `<span class="op-pop" id="opPop">${rest.map(one).join('')}</span><button type="button" class="op-more${curRest ? ' on' : ''}" id="opMore" aria-expanded="false" aria-controls="opPop" aria-haspopup="true">${esc(curRest ? curRest.label : '更多')} ⋯</button>` : '')
    + '</nav>';
}

// 頁頂一行。tabs＝null 或少於 2 個＝不畫分段按鈕；extra＝門市旁的額外 HTML（首頁放「今天 12/19（六）・N 件事要處理」）
export function opTopHtml({ s, stores, tabs, base, cur, extra }) {
  const seg = tabs && tabs.length > 1 ? segHtml(base, tabs, cur) : '';
  return `<div class="op-top" id="opTop"><div class="op-top-l">${storeHtml(s, stores)}${extra || ''}</div>${seg ? `<div class="op-top-r">${seg}</div>` : ''}<div class="err op-err" id="opErr" role="alert"></div></div>`;
}

let docBound = false;
const closeMore = () => { const sg = document.getElementById('opSeg'); if (!sg || !sg.classList.contains('open')) return; sg.classList.remove('open'); const b = document.getElementById('opMore'); if (b) b.setAttribute('aria-expanded', 'false'); };
export function bindOpTop(root, { onSwitch }) {
  if (!docBound) {
    docBound = true;
    document.addEventListener('click', e => { const t = e.target.closest ? e.target : null; if (!t || !t.closest('#opSeg') || t.closest('#opSeg a')) closeMore(); });   // 點外面、或點了選單裡的分頁（同一頁的連結不會重畫）都收起
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMore(); });
  }
  const more = root.querySelector('#opMore');
  if (more) more.onclick = () => { const sg = root.querySelector('#opSeg'); const on = !sg.classList.contains('open'); sg.classList.toggle('open', on); more.setAttribute('aria-expanded', String(on)); };
  const sel = root.querySelector('#embedSwitch');
  if (sel) { sel.dataset.cur = sel.value; sel.onchange = () => onSwitch(sel.value, sel); }
}
