// 攤車庫存／現場庫存（同一份邏輯，照正本 684–927 行）：每個分類一張卡，裡面是盤點列（品名、規格、數量、金額），
// 底下用下拉選商品加一列；可改分類名稱、刪分類、一鍵清除數量。輸入只改記憶體＋標記待存，3 秒後自動存（見 state.js）。
import { esc, confirmBox } from '../../js/ui.js';
import { S, isBlank, zoneItems, zoneCats, addLine, delLine, clearQty, touch, flushNow, track, paintStatus } from './state.js';
import { api } from '../../js/api.js';
import { findProduct, itemValue, fmt, grandTotal, getThresh } from './calc.js';
import { EMBED } from '../../js/config.js';
import { finishInventory } from './finish.js';

const LABEL = { cart: '攤車庫存', stock: '現場庫存' };
const PINPAN = ['蔬菜', '火鍋料', '常溫食材'];

// 735–750 makeProductSelect：分類名稱跟商品類別同名就只列該類；「拼盤燙炸」合併三類；其他（自訂分類）列全部
function productsFor(cat) {
  const P = S.data.products;
  if (cat === '拼盤燙炸') return PINPAN.flatMap(c => P[c] || []);
  if (P[cat] !== undefined) return P[cat] || [];
  return Object.values(P).flat();
}
const catTotal = (zone, cat) => (zoneItems(zone)[cat] || []).reduce((s, i) => s + itemValue(S.data, i), 0);

// ---------- 嵌在管理系統時的新版型（2026-12-19 改版）：只換畫面，資料、計算、存檔、事件流程與舊版相同；獨立網址（非嵌入）仍畫舊版 ----------
const isLow = item => { const t = getThresh(S.data, item.pid); return !!t && t.low !== null && t.low !== undefined && itemValue(S.data, item) < t.low; };   // 與 calc.js checkAlerts 同一條規則（逐列比對門檻）
const lowCount = (zone, cat) => (zoneItems(zone)[cat] || []).filter(isLow).length;
const catLine = (zone, cat) => { const n = (zoneItems(zone)[cat] || []).length, l = lowCount(zone, cat); return n + ' 項' + (l ? '・' + l + ' 項偏低' : ''); };
const titleVal = cat => (EMBED ? cat : '【' + cat + '】');
const lastText = () => {
  if (S.lock) return '🔒 已鎖定';
  if (!S.canLock) return '完成盤點只有店長可以按';
  const d = S.lastFinish ? new Date(S.lastFinish) : null;
  return d && !isNaN(d) ? `上次完成盤點：${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '還沒完成過盤點';
};
const filledOf = zone => { let n = 0, t = 0; Object.values(zoneItems(zone)).forEach(a => (a || []).forEach(i => { t++; if (parseFloat(i.qty) > 0) n++; })); return [n, t]; };
const menuBtn = (act, label) => `<div class="inv2-mw"><button class="inv2-more" type="button" data-act="${act}" aria-haspopup="true" aria-expanded="false" aria-label="${label}">⋯</button>`;

function rowHtml2(zone, item) {
  const p = findProduct(S.data, item.pid);
  const v = itemValue(S.data, item);
  return `<div class="inv-row inv2-row" data-id="${esc(item.id)}">
    <div class="inv-rl"><input class="inv-name" type="text" value="${esc(item.name)}" data-f="name" aria-label="品名" title="點一下可改品名">
      <div class="inv-sub"><span>規格</span><input class="inv-spec" type="number" inputmode="decimal" value="${esc(item.spec || 1)}" style="width:calc(${String(item.spec || 1).length}ch + 14px)" data-f="spec" aria-label="規格" title="點一下可改規格"><span class="inv-unit">${esc(p ? p.unit : '—')}</span><span class="inv2-low" ${isLow(item) ? '' : 'hidden'}>偏低</span></div></div>
    <div class="inv2-stp"><button class="inv2-sb" type="button" data-act="dec" aria-label="減少">−</button><input class="inv-qty" type="number" inputmode="decimal" min="0" step="1" value="${item.qty ? esc(item.qty) : ''}" placeholder="0" data-f="qty" aria-label="數量"><button class="inv2-sb" type="button" data-act="inc" aria-label="增加">＋</button></div>
    <div class="inv-val${v === 0 ? ' zero' : ''}">${fmt(v)}</div>
    ${menuBtn('rowmore', '這一列的更多動作')}<div class="inv2-menu" hidden><button class="inv-del" type="button" data-act="delrow" aria-label="刪除品項">刪除這一列</button></div></div></div>`;
}
function secHtml2(zone, cat) {
  const items = zoneItems(zone)[cat] || [];
  const folded = S.collapsed.has(zone + '|' + cat);
  const opts = productsFor(cat).map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.unit)})</option>`).join('');
  return `<section class="card inv-sec inv2-sec${folded ? ' folded' : ''}" data-cat="${esc(cat)}">
    <div class="inv-sec-hdr"><button class="inv-tog" type="button" data-act="tog" aria-expanded="${folded ? 'false' : 'true'}" aria-label="收合或展開">▼</button>
      <input class="inv-title" value="${esc(cat)}" style="width:${Math.min(14, [...cat].length + 1.5)}em" data-act="rename" aria-label="分類名稱"><span class="inv2-cn">${catLine(zone, cat)}</span><div class="inv-sec-total">${fmt(catTotal(zone, cat))}</div>
      ${menuBtn('catmore', '這個分類的更多動作')}<div class="inv2-menu" hidden><button class="inv-secdel" type="button" data-act="delcat" aria-label="刪除分類">刪除分類</button></div></div></div>
    <div class="inv-sec-body">${items.map(i => rowHtml2(zone, i)).join('')}
      <div class="inv-add"><select class="inv-sel" aria-label="選擇商品"><option value="">＋ 加商品到${esc(cat)}…</option>${opts}</select><button class="btn sm" type="button" data-act="add">加入</button></div></div></section>`;
}

function rowHtml(zone, item) {
  if (EMBED) return rowHtml2(zone, item);
  const p = findProduct(S.data, item.pid);
  const v = itemValue(S.data, item);
  return `<div class="inv-row" data-id="${esc(item.id)}">
    <div class="inv-rl"><input class="inv-name" type="text" value="${esc(item.name)}" data-f="name" aria-label="品名">
      <div class="inv-sub"><span>規格</span><input class="inv-spec" type="number" inputmode="decimal" value="${esc(item.spec || 1)}" data-f="spec" aria-label="規格"><span class="inv-unit">${esc(p ? p.unit : '—')}</span></div></div>
    <div class="inv-rr"><input class="inv-qty" type="number" inputmode="decimal" min="0" step="1" value="${item.qty ? esc(item.qty) : ''}" placeholder="0" data-f="qty" aria-label="數量"><div class="inv-qlbl">數量</div>
      <div class="inv-val${v === 0 ? ' zero' : ''}">${v > 0 ? fmt(v) : '—'}</div></div>
    <button class="inv-del" type="button" data-act="delrow" aria-label="刪除品項">🗑</button></div>`;
}
function secHtml(zone, cat) {
  if (EMBED) return secHtml2(zone, cat);
  const items = zoneItems(zone)[cat] || [];
  const folded = S.collapsed.has(zone + '|' + cat);
  const opts = productsFor(cat).map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.unit)})</option>`).join('');
  return `<section class="card inv-sec${folded ? ' folded' : ''}" data-cat="${esc(cat)}">
    <div class="inv-sec-hdr"><button class="inv-tog" type="button" data-act="tog" aria-expanded="${folded ? 'false' : 'true'}" aria-label="收合或展開">▼</button>
      <input class="inv-title" value="【${esc(cat)}】" data-act="rename" aria-label="分類名稱"><div class="inv-sec-total">${fmt(catTotal(zone, cat))}</div>
      <button class="inv-secdel" type="button" data-act="delcat" aria-label="刪除分類">✕</button></div>
    <div class="inv-sec-body">${items.map(i => rowHtml(zone, i)).join('')}
      <div class="inv-add"><select class="inv-sel" aria-label="選擇商品"><option value="">選擇商品...</option>${opts}</select><button class="btn sm" type="button" data-act="add">＋</button></div></div></section>`;
}

function sumHtml(zone) {
  const [n, t] = filledOf(zone);
  return `<div class="card inv2-sum">
    <div class="inv2-k"><span>本次合計</span><b class="inv-total" id="invGrand">${fmt(grandTotal(S.data))}</b></div>
    <div class="inv2-k"><span>已填</span><b><span id="invFilled">${n}</span><small> / <span id="invTotalN">${t}</span> 項</small></b></div>
    <button class="inv2-moreb inv2-keep" type="button" data-act="summore" aria-expanded="false">更多 ⋯</button>
    <div class="inv2-extra"><span class="inv2-last" id="invLast">${esc(lastText())}</span>
      <button class="btn ghost inv2-clear" type="button" data-act="clear">清除數量</button></div>
    <input class="inv2-find inv2-keep" id="invFind" type="search" placeholder="🔍 找品項" aria-label="找品項" autocomplete="off">
    <button class="btn inv2-fin" type="button" id="invFinishTop"${S.lock || !S.canLock ? ' disabled' : ''}>${S.lock ? '🔒 已鎖定' : '完成盤點'}</button></div>
    <div class="hint inv2-finmsg" id="invFinishTopMsg" role="status" hidden></div>`;
}
const catNavHtml = zone => zoneCats(zone).map(c => `<button class="inv2-cat inv2-keep" type="button" data-act="jump" data-cat="${esc(c)}"><span>${esc(c)}</span><small>${(zoneItems(zone)[c] || []).length}</small></button>`).join('');

// 空白狀態（墨竹亭還沒建任何商品）：商品要先在「商品價格」建，這裡給直接過去的按鈕
const blankHtml = () => `<div class="card inv-blank" id="invBlank"><h2>還沒有建立內容</h2><p class="hint">先到「商品價格」新增商品類別和商品，再回到這裡新增分類、把商品加進來。</p>
    <button class="btn inv2-keep" type="button" id="invBlankAdd">＋ 新增商品</button></div>`;

export function renderZone(ctx, zone) {
  const el = ctx.el;
  const cats = zoneCats(zone);
  const blank = isBlank();
  const noCat = blank ? '' : `<div class="card"><p class="hint" style="margin:0">${S.blankStart ? '這裡還沒有建立內容。請在下面新增分類，再把商品加進來。' : '還沒有分類，請在下面新增。'}</p></div>`;
  const zoneHtml = `<div class="inv-zone" data-zone="${zone}">${cats.map(c => secHtml(zone, c)).join('') || noCat}</div>
    <div class="inv-addcat card"><input id="invNewCat" type="text" placeholder="新分類名稱" maxlength="30"><button class="btn sm" type="button" data-act="addcat">＋ 新增分類</button><div class="err" id="invCatErr" role="alert"></div></div>`;
  const noNav = S.blankStart && !cats.length;                               // 墨竹亭還沒建分類：不畫左側分類清單（空的清單會佔掉一欄）
  el.innerHTML = EMBED
    ? `${blank ? blankHtml() : sumHtml(zone)}${noNav ? zoneHtml : `<div class="inv2-wrap"><nav class="card inv2-cats" id="invCats" aria-label="分類">${catNavHtml(zone)}</nav><div class="inv2-main">${zoneHtml}<p class="hint inv2-nofind" id="invNoFind" hidden>找不到符合的品項</p></div></div>`}`
    : `${blank ? blankHtml() : `<div class="inv-bar"><button class="btn ghost sm" type="button" data-act="clear">🧹 一鍵清除數量</button><span class="inv-total" id="invGrand">${fmt(grandTotal(S.data))}</span></div>`}
    ${zoneHtml}`;
  if (blank) el.querySelector('#invBlankAdd').onclick = () => { location.hash = '#/inventory/price'; };
  const zoneEl = el.querySelector('.inv-zone');
  const secOf = node => node.closest('.inv-sec');
  const catOf = node => secOf(node).dataset.cat;
  const syncSum = () => {                                                   // 嵌入版摘要卡、分類清單的數字（只更新文字，不重畫）
    if (blank) return;
    el.querySelector('#invGrand').textContent = fmt(grandTotal(S.data));
    if (!EMBED) return;
    const [n, t] = filledOf(zone);
    el.querySelector('#invFilled').textContent = n; el.querySelector('#invTotalN').textContent = t;
    el.querySelectorAll('.inv2-cat').forEach(btn => { btn.querySelector('small').textContent = (zoneItems(zone)[btn.dataset.cat] || []).length; });
  };
  const refresh = (sec, rowEl) => {            // 只更新數字，不重畫（輸入中不能搶掉游標）
    const cat = sec.dataset.cat;
    if (rowEl) {
      const item = zoneItems(zone)[cat].find(i => i.id === rowEl.dataset.id);
      const v = itemValue(S.data, item), vEl = rowEl.querySelector('.inv-val');
      if (EMBED) { vEl.textContent = fmt(v); vEl.className = 'inv-val' + (v > 0 ? '' : ' zero'); rowEl.querySelector('.inv2-low').hidden = !isLow(item); }
      else { vEl.textContent = v > 0 ? fmt(v) : '—'; vEl.className = 'inv-val' + (v > 0 ? '' : ' zero'); }
    }
    sec.querySelector('.inv-sec-total').textContent = fmt(catTotal(zone, cat));
    if (EMBED) sec.querySelector('.inv2-cn').textContent = catLine(zone, cat);
    syncSum();
  };
  const redrawSec = sec => { const cat = sec.dataset.cat; const t = document.createElement('div'); t.innerHTML = secHtml(zone, cat); sec.replaceWith(t.firstElementChild); syncSum(); if (EMBED) applyFind(); };

  // ---------- 嵌入版專用：找品項（純前端篩選）、分類跳轉、「⋯」選單 ----------
  function applyFind() {
    const q = ((el.querySelector('#invFind') || {}).value || '').trim().toLowerCase();
    let shown = 0;
    zoneEl.classList.toggle('finding', !!q);
    zoneEl.querySelectorAll('.inv-sec').forEach(sec => {
      let any = 0;
      sec.querySelectorAll('.inv-row').forEach(r => { const hit = !q || r.querySelector('.inv-name').value.toLowerCase().includes(q); r.hidden = !hit; if (hit) any++; });
      sec.hidden = !!q && !any; shown += any;
    });
    const nf = el.querySelector('#invNoFind'); if (nf) nf.hidden = !(q && !shown);
  }
  const closeMenus = except => el.querySelectorAll('.inv2-menu:not([hidden])').forEach(m => { if (m !== except) { m.hidden = true; const t = m.parentNode.querySelector('.inv2-more'); if (t) t.setAttribute('aria-expanded', 'false'); } });
  const stickyOff = () => { const t = document.querySelector('nav.tabs'); return t && getComputedStyle(t).position === 'sticky' ? Math.round(t.getBoundingClientRect().height) : 0; };   // 上面有黏住的分頁列時，跳轉與左側清單都要讓開它
  function jumpTo(cat) {                                                    // 不用 scrollIntoView（會連外層一起捲、也吃不到固定列的高度）：自己算位置再 scrollTo
    const sec = [...zoneEl.querySelectorAll('.inv-sec')].find(x => x.dataset.cat === cat); if (!sec) return;
    if (sec.hidden) { const f = el.querySelector('#invFind'); if (f) f.value = ''; applyFind(); }
    window.scrollTo({ top: Math.max(0, sec.getBoundingClientRect().top + window.pageYOffset - stickyOff() - 12), behavior: 'smooth' });
  }
  if (EMBED) {
    const find = el.querySelector('#invFind');
    el.style.setProperty('--inv2-off', stickyOff() + 'px');
    if (find) find.addEventListener('input', applyFind);
    if (!noNav) el.querySelector('#invCats').addEventListener('click', e => { const b = e.target.closest('[data-act=jump]'); if (b) jumpTo(b.dataset.cat); });
    if (!blank) el.querySelector('[data-act=summore]').onclick = e => { const x = el.querySelector('.inv2-extra'); const on = x.classList.toggle('open'); e.currentTarget.setAttribute('aria-expanded', String(on)); };
    if (!blank) el.querySelector('#invFinishTop').onclick = async e => {                // 與「列印與匯出」那顆是同一個動作（finish.js）
      const b = e.currentTarget, msg = el.querySelector('#invFinishTopMsg');
      b.disabled = true;
      const err = await finishInventory(ctx);
      if (!err) return;
      msg.textContent = err; msg.className = 'hint warn'; msg.hidden = false; b.disabled = false;
    };
    const onDoc = e => {                                                    // 點選單以外的地方、或按 Esc 收起「⋯」
      if (!el.isConnected) { document.removeEventListener('click', onDoc, true); document.removeEventListener('keydown', onKey, true); return; }
      if (!e.target.closest || !e.target.closest('.inv2-mw')) closeMenus();
    };
    const onKey = e => { if (e.key === 'Escape') closeMenus(); };
    document.addEventListener('click', onDoc, true); document.addEventListener('keydown', onKey, true);
    let tick = false;                                                       // 左側分類清單跟著捲動標示目前所在分類
    const spy = () => {
      if (!el.isConnected) { window.removeEventListener('scroll', spy); return; }
      if (tick) return; tick = true;
      requestAnimationFrame(() => {
        tick = false; let cur = '';
        const lim = stickyOff() + 40;
        zoneEl.querySelectorAll('.inv-sec').forEach(sec => { if (!sec.hidden && sec.getBoundingClientRect().top <= lim) cur = sec.dataset.cat; });
        el.querySelectorAll('.inv2-cat').forEach(btn => btn.classList.toggle('on', btn.dataset.cat === (cur || (zoneCats(zone)[0] || ''))));
      });
    };
    window.addEventListener('scroll', spy, { passive: true }); spy();
  }

  zoneEl.addEventListener('input', e => {
    const inp = e.target, rowEl = inp.closest('.inv-row'); if (!rowEl) return;
    const sec = secOf(inp), item = zoneItems(zone)[catOf(inp)].find(i => i.id === rowEl.dataset.id); if (!item) return;
    const f = inp.dataset.f;
    const v = parseFloat(inp.value);
    if (EMBED && f === 'spec') inp.style.width = `calc(${Math.max(1, inp.value.length)}ch + 14px)`;       // 規格欄寬跟著字數
    // 數量不收負數、規格要大於 0：伺服器會整批退回，一格錯整區都存不進去（2026-10-11 審查）
    if (f === 'qty') { if (v < 0) inp.value = '0'; item.qty = v > 0 ? v : 0; }             // 810 updateInvQty
    else if (f === 'spec') { if (!(v > 0)) return; item.spec = v; }                         // 823 updateInvMeta；打到一半（0、0.）先不改，離開欄位時還原
    else return;
    touch(zone, item.id); refresh(sec, rowEl);
  });
  zoneEl.addEventListener('change', e => {
    const inp = e.target;
    if (inp.dataset.f === 'spec') {
      const rowEl = inp.closest('.inv-row'), item = rowEl && zoneItems(zone)[catOf(inp)].find(i => i.id === rowEl.dataset.id);
      if (item && !(parseFloat(inp.value) > 0)) inp.value = item.spec;
      return;
    }
    if (inp.dataset.f === 'name') {
      const rowEl = inp.closest('.inv-row'), item = zoneItems(zone)[catOf(inp)].find(i => i.id === rowEl.dataset.id);
      if (item) { item.name = inp.value; touch(zone, item.id); }
    } else if (inp.dataset.act === 'rename') renameCat(secOf(inp), inp);
  });
  zoneEl.addEventListener('focusin', e => { if (e.target.dataset.act === 'rename') e.target.select(); });
  zoneEl.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return;
    const sec = secOf(b), act = b.dataset.act;
    if (act === 'inc' || act === 'dec') {                                     // 加減器：只改輸入框的值，再送出一個 input 事件，後面完全走原本輸入數量的流程（存檔、金額、狀態燈都一樣）
      const q = b.closest('.inv-row').querySelector('.inv-qty'), cur = parseFloat(q.value) || 0;
      const next = Math.max(0, +(cur + (act === 'inc' ? 1 : -1)).toFixed(4));   // 步進 1、保留小數部分（斤數 2.5 → 3.5）；不收負數
      q.value = next > 0 ? String(next) : '';
      q.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (act === 'rowmore' || act === 'catmore') {
      const menu = b.parentNode.querySelector('.inv2-menu'), open = menu.hidden;
      closeMenus(menu); menu.hidden = !open; b.setAttribute('aria-expanded', String(open));
    } else if (act === 'tog') {
      const k = zone + '|' + sec.dataset.cat;
      if (S.collapsed.has(k)) S.collapsed.delete(k); else S.collapsed.add(k);
      sec.classList.toggle('folded', S.collapsed.has(k)); b.setAttribute('aria-expanded', String(!S.collapsed.has(k)));
    } else if (act === 'add') {
      const sel = sec.querySelector('.inv-sel');
      if (!sel.value) { snack('請選擇商品'); return; }
      const line = addLine(zone, sec.dataset.cat, sel.value);
      redrawSec(sec); if (line) snack('已新增：' + line.name);
    } else if (act === 'delrow') {
      delLine(zone, sec.dataset.cat, b.closest('.inv-row').dataset.id); redrawSec(sec); snack('已刪除品項');
    } else if (act === 'delcat') {
      const cat = sec.dataset.cat;
      if (!(await confirmBox(`確定刪除「${cat}」分類？\n分類內所有品項將一併刪除，此動作無法復原。`, '刪除'))) return;   // 不用原生 confirm()：LINE 內嵌瀏覽器不可靠（2026-10-11 審查）
      await saveCats(zoneCats(zone).filter(c => c !== cat), []);
    }
  });
  async function saveCats(list, renames) {
    try {
      await flushNow();
      await track('cats:' + zone, async () => { await api('POST', '/m/inventory/saveCats', { zone, cats: list, renames }); });
    } catch (er) { el.querySelector('#invCatErr').textContent = er.message; return false; }
    const items = zoneItems(zone), next = {};
    for (const c of list) { const old = (renames.find(r => r.to === c) || {}).from || c; next[c] = items[old] || items[c] || []; }
    if (zone === 'cart') { S.data.cartCats = list; S.data.cartItems = next; } else { S.data.stockCats = list; S.data.stockItems = next; }
    renderZone(ctx, zone);
    return true;
  }
  async function renameCat(sec, inp) {                                       // 895–907
    const old = sec.dataset.cat, nn = inp.value.replace(/[【】]/g, '').trim();
    if (!nn || nn === old) { inp.value = titleVal(old); return; }
    if (zoneCats(zone).includes(nn)) { inp.value = titleVal(old); snack('分類已存在'); return; }
    if (await saveCats(zoneCats(zone).map(c => (c === old ? nn : c)), [{ from: old, to: nn }])) snack('已重新命名：' + nn);
  }
  if (!blank) el.querySelector('[data-act=clear]').onclick = async () => {
    const n = Object.values(zoneItems(zone)).reduce((c, arr) => c + (arr || []).filter(i => parseFloat(i.qty) > 0).length, 0);
    if (!n) { snack(LABEL[zone] + '目前沒有數量可清除'); return; }
    if (!(await confirmBox(`確定清除「${LABEL[zone]}」全部 ${n} 筆數量？\n（品項與規格會保留，只把數量歸零）`, '清除'))) return;
    clearQty(zone); renderZone(ctx, zone); snack('已清除' + LABEL[zone] + '數量');
  };
  el.querySelector('[data-act=addcat]').onclick = async () => {
    const inp = el.querySelector('#invNewCat'), name = inp.value.trim();
    el.querySelector('#invCatErr').textContent = '';
    if (!name) { snack('請輸入分類名稱'); return; }
    if (zoneCats(zone).includes(name)) { snack('分類已存在'); return; }
    if (await saveCats([...zoneCats(zone), name], [])) snack('已新增分類：' + name);
  };
  paintStatus();
}

let snackT;
export function snack(msg) {
  let el = document.getElementById('invSnack');
  if (!el) { el = document.createElement('div'); el.id = 'invSnack'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show'); clearTimeout(snackT); snackT = setTimeout(() => el.classList.remove('show'), 2200);
}
