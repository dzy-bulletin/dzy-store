// 字體大小（2026-12-04，管理系統「字體」設定；約定見 docs/font-size/progress.md）。只在「嵌在管理系統裡」（body.embed）才用，門市入口與獨立網址永遠是標準。
// 段數代號 fz：1＝標準、2＝大、3＝特大。倍率（--fz＝1／1.15／1.3）寫在 css/tokens.css：body.embed[data-fz="2"|"3"]。
// 來源有兩個：開頁時網址帶 fz=<1|2|3>（跟 ui=new 同一處）；已經開著的畫面收管理系統的 postMessage {type:'dzy-fz', fz}（shell.js 的握手通道，驗來源）。
// 不是 1／2／3（含沒帶、空字串、小數、1.15、物件、陣列…）一律當 1。
export function parseFz(v) {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : '';
  return s === '2' ? 2 : s === '3' ? 3 : 1;
}
export function fzFromSearch(search) {
  const m = /(?:^|[?&])fz=([^&#]*)/.exec(search || '');
  let v = '';
  if (m) { try { v = decodeURIComponent(m[1]); } catch (e) { v = ''; } }
  return parseFz(v);
}
// 套到 body：data-fz 一律寫（1 也寫，方便看出目前是第幾段）；CSS 只認 body.embed 加 2／3
export function applyFz(body, fz) {
  const n = parseFz(fz);
  body.setAttribute('data-fz', String(n));
  return n;
}
// 把網址的 fz= 同步成目前這段（整頁重載、換人換店重載時不會跳回開頁時的舊大小）；1 就拿掉參數。其他參數與 # 後面照舊
export function syncFzToUrl(loc, hist, fz) {
  try {
    const n = parseFz(fz);
    const rest = String(loc.search || '').replace(/^\?/, '').split('&').filter(x => x && !/^fz=/.test(x));
    if (n !== 1) rest.push('fz=' + n);
    hist.replaceState(hist.state, '', loc.pathname + (rest.length ? '?' + rest.join('&') : '') + (loc.hash || ''));
  } catch (e) { /* 不能改網址就算了，下一次管理系統握手還會再送一次 */ }
}
