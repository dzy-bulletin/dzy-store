// 嵌入管理系統時的「營運工具首頁」排法（2026-12-19 改版，spec 第 5–11 點）。
// 只改排法：提醒內容、資料來源（GET /home）、判斷規則都不動。這支只有純函式（輸入 /home 回傳＋功能卡片清單 → 畫面資料／HTML），不碰 DOM、不打 API，方便單獨測。
// 非嵌入（獨立網址）的首頁照舊由 shell.js 的 fillGroups 畫，不走這裡。
import { esc } from './ui.js';
import { checkAlerts } from '../modules/inventory/calc.js';

const WEEK = '日一二三四五六';
export const todayLabel = (d = new Date()) => `今天 ${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`;

const RANK = { error: 0, warn: 1, todo: 2 };
const worst = (a, b) => (RANK[a] <= RANK[b] ? a : b);
const lvOf = l => (RANK[l] === undefined ? 'todo' : l);

// ---------- 開收班巡檢：同功能的多條提醒合成最多 3 行（異常／今天沒完成／昨天沒完成）----------
// 文字格式來自 server/checklist.js todoFor（不改）；對不上格式的一律原樣保留成一般一行，不會漏掉任何提醒。
const RE_TODO = /^(開班|收尾)巡檢：(.+)還有 (\d+) 項沒完成$/;
const RE_READY = /^(.+?)(開班|收尾)已全部完成，等(你|.+?)檢查$/;
const RE_ABN = /^(開班|收尾) (.+?)有 (\d+) 項異常：(.*)$/;
const RE_MISS = /^昨天(開班|收尾)：(.+)未完成$/;
const SH = ['開班', '收尾'];
const shiftsOf = list => SH.filter(s => list.some(x => x.sh === s));
// 說明小字：只有一個時段＝「外場 5 項、內場 6 項」；開班、收尾都有＝「開班 外場 5 項、內場 6 項；收尾 吧台 4 項」
const sub = (list, fmt) => {
  const shs = shiftsOf(list);
  if (shs.length < 2) return list.map(fmt).join('、');
  return shs.map(sh => `${sh} ${list.filter(x => x.sh === sh).map(fmt).join('、')}`).join('；');
};

export function checklistRows(items, link) {
  const abn = [], todo = [], ready = [], miss = [], rest = [];
  let lAbn = 'warn', lTodo = 'todo', lReady = 'todo', lMiss = 'warn';
  for (const it of items) {
    const t = String(it.text || '');
    let m;
    if ((m = RE_ABN.exec(t))) { const n = Number(m[3]); const note = n === 1 ? /（([^（）]*)）$/.exec(m[4]) : null; abn.push({ sh: m[1], area: m[2], n, note: note ? note[1] : '' }); lAbn = worst(lAbn, lvOf(it.level)); }
    else if ((m = RE_TODO.exec(t))) { todo.push({ sh: m[1], area: m[2], n: Number(m[3]) }); lTodo = worst(lTodo, lvOf(it.level)); }
    else if ((m = RE_READY.exec(t))) { ready.push({ sh: m[2], area: m[1], me: m[3] === '你' }); lReady = worst(lReady, lvOf(it.level)); }
    else if ((m = RE_MISS.exec(t))) { miss.push({ sh: m[1], area: m[2] }); lMiss = worst(lMiss, lvOf(it.level)); }
    else rest.push(it);
  }
  const out = [];
  const lk = items[0] ? items[0].link : link;
  if (abn.length) out.push({ level: lAbn, main: `${shiftsOf(abn).join('、')}有 ${abn.length} 區標了異常`, sub: sub(abn, x => `${x.area} ${x.n} 項${x.note ? `（${x.note}）` : ''}`), link: lk, kind: 'abn' });
  if (todo.length) out.push({ level: lTodo, main: `今天${shiftsOf(todo).join('、')}還有 ${todo.length} 區沒完成`, sub: sub(todo, x => `${x.area} ${x.n} 項`), link: lk, kind: 'todo' });
  if (ready.length) out.push({ level: lReady, main: `${ready.length} 區已全部完成，等${ready.every(x => x.me) ? '你' : ''}檢查`, sub: sub(ready, x => x.area), link: lk, kind: 'ready' });
  if (miss.length) out.push({ level: lMiss, main: `昨天${shiftsOf(miss).join('、')} ${miss.length} 區沒完成`, sub: sub(miss, x => x.area), link: lk, kind: 'miss' });
  for (const it of rest) out.push({ level: lvOf(it.level), main: String(it.text || ''), link: it.link, kind: 'raw' });
  return out;
}

// ---------- 庫存偏低：一行＋前 6 項標籤 ----------
const RE_LOW = /^庫存偏低 (\d+) 項$/;
export const LOW_SHOW = 6;
// 偏低品項清單：規則同 server/inventory-calc.js homeLowCount（有填數量、金額低於門檻的盤點列），用前端現有的 calc.js 算；資料是庫存模組自己的 bootstrap
export function lowList(data) {
  if (!data || !data.products || !data.thresholds) return [];
  const S = Object.assign({}, data, { cartCats: data.cartCats || [], stockCats: data.stockCats || [], cartItems: data.cartItems || {}, stockItems: data.stockItems || {} });
  const out = [];
  for (const a of checkAlerts(S)) {
    if (a.type !== 'low') continue;
    const q = parseFloat(a.item.qty) || 0;
    if (q > 0) out.push({ name: String(a.item.name || ''), qty: q });
  }
  return out.sort((a, b) => a.qty - b.qty);
}
const fmtQ = n => String(+(+n || 0).toFixed(2));
export function chipsHtml(list, total) {
  if (!list.length) return '';
  const shown = list.slice(0, LOW_SHOW);
  const more = Math.max(0, total - shown.length);
  return `<span class="oph-chips" data-low-chips>${shown.map(x => `<span>${esc(x.name)} <b>${esc(fmtQ(x.qty))}</b></span>`).join('')}${more ? `<span class="more">…還有 ${more} 項</span>` : ''}</span>`;
}

// ---------- 整頁資料：groups（有待辦的功能）、clear（沒待辦的功能名）、total（件數加總＝頁頂「N 件事」）----------
// ro＝品牌辦公室只能看的功能：寫現況（/home 的 status），不算件數、不進「沒有待辦」那行
export function homeModel(cards, d, ro) {
  const groups = [], clear = [], view = [];
  let total = 0;
  for (const c of cards) {
    const its = d ? (d.items || []).filter(i => i.module === c.id) : [];
    const failed = !d || (d.errors || []).some(e => e.module === c.id);
    if ((ro || []).includes(c.id)) {
      const st = d ? (d.status || []).find(x => x.module === c.id) : null;
      if (st || failed) groups.push({ id: c.id, label: c.label, n: 0, unit: '件', level: 'note', rows: st ? [{ level: 'note', main: String(st.text || ''), link: st.link, kind: 'status' }] : [], failed });
      else view.push(c.label);
      continue;
    }
    if (!its.length && !failed) { clear.push(c.label); continue; }
    const n = its.reduce((s, i) => s + (Number(i.count) || 0), 0);
    total += n;
    let level = 'todo';
    for (const i of its) level = worst(level, lvOf(i.level));
    let rows;
    if (c.id === 'checklist') rows = checklistRows(its, '#/checklist/today');
    else rows = its.map(i => {
      const m = c.id === 'inventory' ? RE_LOW.exec(String(i.text || '')) : null;
      return { level: lvOf(i.level), main: String(i.text || ''), link: i.link, kind: m ? 'low' : 'raw', low: m ? Number(m[1]) : 0 };
    });
    groups.push({ id: c.id, label: c.label, n, unit: c.id === 'inventory' ? '項' : '件', level, rows, failed });
  }
  return { groups, clear, view, total, ro: ro || [], ok: !!d, roAll: !!(ro && cards.length && cards.every(c => ro.includes(c.id))) };
}

// ---------- HTML ----------
const rowHtml = (id, r) => `<a class="todo-row lv-${esc(r.level)}" href="${esc(r.link)}" data-module="${esc(id)}" data-level="${esc(r.level)}"${r.kind && r.kind !== 'raw' ? ` data-kind="${esc(r.kind)}"` : ''}><span class="dot" aria-hidden="true"></span><span class="tx"><span class="m">${esc(r.main)}</span>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}${r.kind === 'low' ? '<span class="oph-chips-slot"></span>' : ''}</span><span class="go" aria-hidden="true">›</span></a>`;
const noteRow = id => `<div class="todo-row lv-note" data-module="${esc(id)}" data-level="note"><span class="tx"><span class="m">暫時讀不到</span></span></div>`;

export function groupHtml(g, iconOf) {
  return `<section class="card todo-group oph-card" data-module="${esc(g.id)}"><div class="oph-gh"><span class="oph-ic" aria-hidden="true">${iconOf(g.id)}</span><h2>${esc(g.label)}</h2>${g.n ? `<span class="oph-tag lv-${g.level}">${g.n} ${g.unit}</span>` : ''}</div><div class="todo-body">${g.rows.map(r => rowHtml(g.id, r)).join('')}${g.failed ? noteRow(g.id) : ''}</div></section>`;
}

// 「這個人看得到哪些功能」的唯一判斷（2026-12-19）：側邊欄（shell.js sidebarHtml）、首頁分組、右欄「常用」都用它，不各寫一套。
// features＝登入者的 session.features（門市帳號＝這家店開通的功能；個人登入＝伺服器 person.js personAccess 算好的：店內開的功能 ∩ 店長分給這個人的），uiCards＝介面設定的卡片（visible、order），hide(id)＝已搬到管理系統的功能。
export function visibleCards(uiCards, features, moduleIds, hide) {
  const feats = new Set(features || []);
  return [...(uiCards || [])].sort((a, b) => a.order - b.order).filter(c => c.visible && feats.has(c.id) && moduleIds.includes(c.id) && !(hide && hide(c.id)));
}

// 常用：依這家店開的功能（cards＝功能開關與介面設定篩過、同首頁分組用的清單）決定顯示哪幾個，沒開的不出現
const QUICK = [
  { id: 'cashbook', label: '記一筆收支', href: '#/cashbook/entry' },
  { id: 'purchase', label: '拍貨單', href: '#/purchase/upload' },
  { id: 'inventory', label: '開始盤點', href: '#/inventory/cart' },
  { id: 'transfer', label: '開調撥單', href: '#/transfer/new' },
];
export const quickOf = cards => QUICK.filter(q => cards.some(c => c.id === q.id));
export function quickHtml(list, iconOf) {
  if (!list.length) return '';
  return `<aside class="card oph-qa" id="opQuick" aria-label="常用"><h2>常用</h2>${list.map(q => `<a href="${q.href}" data-quick="${q.id}"><span class="oph-ic" aria-hidden="true">${iconOf(q.id)}</span><span class="m">${esc(q.label)}</span><span class="go" aria-hidden="true">›</span></a>`).join('')}</aside>`;
}

export function homeHtml(model, cards, iconOf) {
  const { groups, clear } = model;
  const main = groups.map(g => groupHtml(g, iconOf)).join('')
    + (clear.length ? `<p class="oph-clear" id="todoClear"><span aria-hidden="true">✓</span> ${esc(clear.join('、'))} ${groups.length ? '' : '都'}沒有待辦</p>` : '')
    + (model.view && model.view.length ? `<p class="oph-clear" id="roView">也可以看：${esc(model.view.join('、'))}</p>` : '');
  const q = quickHtml(quickOf(cards.filter(c => !(model.ro || []).includes(c.id))), iconOf);
  return `<div class="oph-grid${q ? ' has-qa' : ''}"><div class="oph-main">${main}</div>${q}</div>`;
}

export const todayHtml = model => `${esc(todayLabel())}${model && model.ok && !model.roAll ? `・<b>${model.total ? `${model.total} 件事要處理` : '沒有待辦'}</b>` : ''}`;
