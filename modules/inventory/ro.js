// 品牌辦公室只能看的庫存盤點：攤車／現場／商品價格三頁改成純文字表（沒有輸入框、沒有存檔）。金額與偏低規則用 calc.js 同一套。
// 列印與匯出、歷史兩頁本來就是讀取，照用原檔（print.js 的「完成盤點」在 ctx.readonly 時不畫）。
import { esc } from '../../js/ui.js';
import { roBlankHtml, roTable } from '../../js/ro.js';
import { S, zoneItems, zoneCats } from './state.js';
import { findProduct, itemValue, fmt, fmtpg, getThresh, pgForProduct } from './calc.js';

const LABEL = { cart: '攤車庫存', stock: '現場庫存' };
export const isBlank = () => !Object.values(S.data.products || {}).some(l => l.length);
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? String(+n.toFixed(2)) : '—'; };

export function renderZoneRo(ctx, zone) {
  if (isBlank()) { ctx.el.innerHTML = roBlankHtml(); return; }
  const map = zoneItems(zone), sumOf = c => (map[c] || []).reduce((s, i) => s + itemValue(S.data, i), 0);
  const cats = zoneCats(zone);
  const row = i => {
    const p = findProduct(S.data, i.pid), t = getThresh(S.data, i.pid), v = itemValue(S.data, i), u = p ? p.unit : '';
    const low = !!t && t.low !== null && t.low !== undefined && v < t.low;
    return `<tr><td>${esc(i.name)}${low ? ' <span class="tag bad">偏低</span>' : ''}</td><td class="num">${esc(num(i.spec))} ${esc(u)}</td><td class="num">${esc(num(i.qty))}</td><td class="num">${fmt(v)}</td></tr>`;
  };
  const last = S.lastFinish ? new Date(S.lastFinish) : null;
  ctx.el.innerHTML = `<div class="card" id="invRoSum"><h2>${LABEL[zone]}</h2><p style="margin:0">合計 <b>${fmt(cats.reduce((s, c) => s + sumOf(c), 0))}</b></p>
      <p class="hint" style="margin:4px 0 0">${last && !isNaN(last) ? '上次完成盤點：' + esc(last.toLocaleString('zh-TW', { hour12: false })) : '還沒有完成過盤點'}</p></div>`
    + (cats.map(c => `<section class="card" data-cat="${esc(c)}"><h2>${esc(c)}　<span class="hint">${(map[c] || []).length} 項・${fmt(sumOf(c))}</span></h2>
      ${(map[c] || []).length ? roTable([['品名'], ['規格', 1], ['數量', 1], ['金額', 1]], map[c].map(row).join('')) : '<p class="hint" style="margin:0">沒有品項</p>'}</section>`).join('')
      || '<div class="card"><p class="hint" style="margin:0">這裡還沒有盤點品項</p></div>');
}

export function renderPriceRo(ctx) {
  if (isBlank()) { ctx.el.innerHTML = roBlankHtml(); return; }
  const P = S.data.products, th = v => (v === null || v === undefined || v === '' ? '—' : esc(num(v)));
  ctx.el.innerHTML = Object.keys(P).filter(c => P[c].length).map(c => `<section class="card" data-cat="${esc(c)}"><h2>${esc(c)}</h2>
    ${roTable([['品名'], ['價格', 1], ['規格', 1], ['單位成本', 1], ['低於', 1], ['高於', 1]], P[c].map(p => { const t = getThresh(S.data, p.id) || {};
    return `<tr data-pid="${esc(p.id)}"><td>${esc(p.name)}</td><td class="num">${esc(num(p.price))}</td><td class="num">${esc(num(p.spec))} ${esc(p.unit)}</td><td class="num">${esc(fmtpg(pgForProduct(p)))}</td><td class="num">${th(t.low)}</td><td class="num">${th(t.high)}</td></tr>`; }).join(''))}</section>`).join('');
}
