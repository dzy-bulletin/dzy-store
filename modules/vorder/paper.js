// 廠商叫貨（2026-12-23）：把 calc.js paperModel 的結果畫成叫貨單圖片與 PDF（做法沿用定案畫面 template.html）。
// 這裡只照收到的資料畫：「單子顯示金額」關著時資料裡沒有任何金額（p.money＝null），所以畫不出來。
export const PAGE_W = 1080, PAGE_H = 1527, PER_PAGE = 11;
const ROW_H = 70, HEAD_H = 520, SCALE = 1.5;
const FONT = '-apple-system,BlinkMacSystemFont,"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif';
const INK = '#171a20', MUT = '#66676c', LINE = '#dcdce0';

const extraH = p => (p.money ? (p.money.subText ? 134 : 88) : 0) + (p.memo ? 66 : 0) + 76;
export const paperHeight = (p, rows = p.rows, last = true) => HEAD_H + Math.max(1, rows.length) * ROW_H + (last ? extraH(p) : 50);

// opts：{ logo, brand, brandName, fixed: A4 分頁（PDF）, rows, page, pages }；g 的座標是 PAGE_W 寬
// 左上角：小辛辣＝橫式 logo；墨竹亭＝方形標誌；沒有圖（其他品牌、墨竹亭的圖讀不到）＝只寫品牌名。小辛辣的圖讀不到就空著，跟以前一樣
export function drawPaper(g, p, opts = {}) {
  const rows = opts.rows || p.rows, last = !opts.pages || opts.page === opts.pages, M = !!p.money;
  const H = opts.fixed ? PAGE_H : paperHeight(p, rows, last);
  const F = (s, w = 500) => { g.font = `${w} ${s}px ${FONT}`; };
  const X = 64, R = PAGE_W - 64;
  const tx = (s, x, y, a = 'left', col = INK, max) => { g.textAlign = a; g.fillStyle = col; if (max) g.fillText(s, x, y, max); else g.fillText(s, x, y); };
  const ln = (y, col = LINE, h = 1.5) => { g.fillStyle = col; g.fillRect(X, y, R - X, h); };
  const fit = (s, max, size, w) => { F(size, w); while (size > 18 && g.measureText(s).width > max) F(--size, w); };      // 太長就縮小，縮到 18 還放不下由 fillText 的寬度上限壓窄
  g.fillStyle = '#fff'; g.fillRect(0, 0, PAGE_W, H);
  if (opts.logo && opts.brand === 'mzt') g.drawImage(opts.logo, X, 48, 120, 120);      // 原圖是正方形
  else if (opts.logo) g.drawImage(opts.logo, X - 4, 48, 254, 254 * 519 / 1100);      // logo 原圖 1100×519，照比例不變形
  else if (opts.brandName && opts.brand !== 'mala') { fit(opts.brandName, 254, 52, 600); tx(opts.brandName, X, 124, 'left', INK, 254); }
  fit(p.title, R - X - 280, 30, 600); tx(p.title, R, 100, 'right', INK, R - X - 280);
  fit(p.address, R - X - 280, 24, 400); tx(p.address, R, 140, 'right', MUT, R - X - 280);
  fit(p.vendor, R - X - 200, 92, 600); tx(p.vendor, X - 4, 292, 'left', INK, R - X - 200);
  F(34, 500); tx('叫貨單', R, 290, 'right', MUT);
  // 規格列：大字在上、說明在下。叫貨日固定在左、希望到貨在右
  [[p.orderDay, '叫貨日'], [p.dueDay, '希望到貨'], [p.count + ' 項', opts.pages > 1 ? `共計，第 ${opts.page} / ${opts.pages} 頁` : '共計']].forEach(([a, b], i) => {
    const x = X + i * 338; F(46, 600); tx(a, x, 398); F(24, 400); tx(b, x, 436, 'left', MUT);
  });
  let y = HEAD_H - 32;
  ln(y, INK, 2.5);
  const qx = M ? 640 : R;
  y += 6;
  rows.forEach((t, i) => {
    if (i) ln(y);
    F(28, 400); const u = t.unit ? ' ' + t.unit : '', uw = g.measureText(u).width; tx(u, qx, y + 47, 'right', MUT);
    F(38, 600); const n = String(t.qty), nw = g.measureText(n).width; tx(n, qx - uw, y + 48, 'right');
    const room = qx - uw - nw - X - 30;
    fit(t.name, room, 34, 500); tx(t.name, X, y + 47, 'left', INK, room);
    if (M) { F(26, 400); tx(t.priceText, 826, y + 46, 'right', MUT); tx(t.amountText, R, y + 46, 'right'); }
    y += ROW_H;
  });
  if (!rows.length) { F(28, 400); tx('還沒填數量', PAGE_W / 2, y + 48, 'center', MUT); y += ROW_H; }
  if (last) {
    ln(y, INK, 2.5);
    if (p.memo) { const s = '備註　' + p.memo; fit(s, R - X, 32, 600); tx(s, X, y + 56, 'left', INK, R - X); y += 66; }
    if (M) {
      if (p.money.subText) { F(26, 400); tx(p.money.subText, R, y + 48, 'right', MUT); y += 46; }
      F(46, 600); tx(p.money.totalText, R, y + 64, 'right');
      F(28, 400); tx('合計', X, y + 62, 'left', MUT);
      if (p.money.missText) tx(p.money.missText, X + 90, y + 62, 'left', INK);
      y += 88;
    }
    if (p.who) { F(26, 400); tx('叫貨人 ' + p.who, X, y + 50, 'left', MUT); }
  }
}

export function paperCanvas(p, opts = {}) {
  const rows = opts.rows || p.rows, last = !opts.pages || opts.page === opts.pages;
  const c = document.createElement('canvas');
  c.width = PAGE_W * SCALE; c.height = (opts.fixed ? PAGE_H : paperHeight(p, rows, last)) * SCALE;
  const g = c.getContext('2d');
  g.scale(SCALE, SCALE);
  drawPaper(g, p, opts);
  return c;
}
export const canvasBlob = (c, type, quality) => new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('圖片產生失敗'))), type, quality));

// 每頁一張 JPEG 組成 A4 PDF（不用外部函式庫）
export function pdfParts(jpegs) {
  const E = new TextEncoder(), parts = [], off = [];
  let len = 0;
  const w = x => { const b = typeof x === 'string' ? E.encode(x) : x; parts.push(b); len += b.length; };
  const ob = (i, body) => { off[i] = len; w(i + ' 0 obj\n'); body(); w('\nendobj\n'); };
  const n = jpegs.length;
  w('%PDF-1.4\n');
  ob(1, () => w('<</Type/Catalog/Pages 2 0 R>>'));
  ob(2, () => w(`<</Type/Pages/Count ${n}/Kids[${jpegs.map((_, i) => 3 + i * 3 + ' 0 R').join(' ')}]>>`));
  jpegs.forEach((j, i) => {
    const a = 3 + i * 3, s = 'q 595 0 0 842 0 0 cm /I Do Q';
    ob(a, () => w(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${a + 1} 0 R>>>>/Contents ${a + 2} 0 R>>`));
    ob(a + 1, () => { w(`<</Type/XObject/Subtype/Image/Width ${PAGE_W * SCALE}/Height ${Math.floor(PAGE_H * SCALE)}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${j.length}>>stream\n`); w(j); w('\nendstream'); });
    ob(a + 2, () => w(`<</Length ${s.length}>>stream\n${s}\nendstream`));
  });
  const xref = len, m = 3 + n * 3;
  w(`xref\n0 ${m}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer<</Size ${m}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return parts;
}
// art：{ logo, brand, brandName }，同 drawPaper
export async function paperPdf(p, art) {
  const pages = Math.max(1, Math.ceil(p.rows.length / PER_PAGE)), jpegs = [];
  for (let i = 0; i < pages; i++) {
    const c = paperCanvas(p, { ...art, fixed: true, rows: p.rows.slice(i * PER_PAGE, (i + 1) * PER_PAGE), page: i + 1, pages });
    jpegs.push(new Uint8Array(await (await canvasBlob(c, 'image/jpeg', 0.93)).arrayBuffer()));
  }
  return new Blob(pdfParts(jpegs), { type: 'application/pdf' });
}
