// 品牌辦公室只能看的廠商叫貨：列這家店的廠商、品項、單位、單價、上次進貨。沒有填數量、叫貨單、分享（那些是門市叫貨用的，草稿也只存在門市的裝置）。
import { esc } from '../../js/ui.js';
import { roBlankHtml, roTable } from '../../js/ro.js';

const price = v => (v === null || v === undefined ? '—' : '$' + Number(v).toLocaleString('zh-TW', { maximumFractionDigits: 2 }));

export function renderVorderRo(ctx) {
  const el = ctx.el;
  el.innerHTML = '<div class="card"><p class="hint" style="margin:0">讀取中…</p></div>';
  return ctx.api('POST', '/m/vorder/load', {}, null, { read: true }).then(d => {
    if (!el.isConnected) return;
    if (!d.vendors.length) { el.innerHTML = roBlankHtml(); return; }
    el.innerHTML = (d.priceOk ? '' : '<div class="note warn">現在讀不到貨單系統的單價，先列品項。</div>') + d.vendors.map(v => `<section class="card" data-vendor="${esc(v.key)}"><h2>${esc(v.name)}　<span class="hint">${v.items.length} 項${v.lastDate ? '・上次進貨 ' + esc(v.lastDate) : ''}</span></h2>
      ${v.items.length ? roTable([['品項'], ['單位'], ['單價' + (v.taxAdded ? '（未稅）' : ''), 1], ['上次數量', 1], ['上次日期']], v.items.map(i =>
    `<tr><td>${esc(i.name)}</td><td>${esc(i.unit || '—')}</td><td class="num">${esc(price(i.price))}</td><td class="num">${esc(i.lastQty == null ? '—' : i.lastQty)}</td><td>${esc(i.lastDate || '—')}</td></tr>`).join('')) : '<p class="hint" style="margin:0">沒有品項</p>'}</section>`).join('');
  }, e => {
    if (!el.isConnected) return;
    el.innerHTML = `<div class="card"><div class="err" id="voRoErr" role="alert">${esc(e.message || '讀不到資料，請稍後再試')}</div><button class="btn mt" id="voRoRetry" type="button">重新讀取</button></div>`;
    el.querySelector('#voRoRetry').onclick = () => ctx.rerender();
  });
}
