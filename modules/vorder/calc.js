// 廠商叫貨（2026-12-23）的純函式：金額、日期、草稿、數量限制。畫面、叫貨單圖片、PDF、複製文字都呼叫這一支，數字才會一致。
// 不碰 DOM、不讀時鐘（現在時間由呼叫端傳進來），node 測試直接匯入（test/server/vorder-web.test.js）。

export const QTY_MAX = 999;
export const DRAFT_TTL_MS = 12 * 3600e3;
export const STALE_MS = 5 * 60e3;

// ---------- 十進位四捨五入 ----------
// 回傳整數「百分之幾」：照 JS 印出的最短十進位字串（79.04499966863278、1.005）逐位算，不做浮點乘法，也不先進到更多位再進一次。
// 單價、數量都是 0 以上的正常大小；只有極小（小於百萬分之一）才會印成科學記號，那就是 0
export function hundredths(n) {
  const s = String(n);
  if (s.includes('e')) return Math.round(n * 100);
  const [i, f = ''] = s.split('.');
  return Number(i) * 100 + Number((f + '00').slice(0, 2)) + (f.length > 2 && f[2] >= '5' ? 1 : 0);
}

// ---------- 數量 ----------
export function clampQty(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(QTY_MAX, hundredths(n) / 100);
}
// 輸入框只留數字、第一個小數點、小數 2 位
export function cleanQtyInput(s) {
  const t = String(s).replace(/[^\d.]/g, ''), i = t.indexOf('.');
  return i < 0 ? t : t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, '').slice(0, 2);
}

// 打的字被改掉時要講一聲（改法照舊是上面兩支與 QTY_MAX，這裡只回提示字；沒被改＝空字串）
export function qtyNotice(raw) {
  const typed = String(raw), s = cleanQtyInput(typed);
  if (Number(s) > QTY_MAX) return `一次最多 ${QTY_MAX}，已改成 ${QTY_MAX}`;
  if (s === typed) return '';
  return s === '' ? '數量只能填 0 以上的數字' : `數量已改成 ${s}`;
}

// ---------- 金額 ----------
// 單價可能是很長的小數（未稅換算來的）：顯示和計算都用同一個「四捨五入到 2 位」的數，店員用計算機才按得出來
export const round2 = p => hundredths(p) / 100;
// 每列小計＝單價（2 位）×數量，先四捨五入到元。用整數算（分 × 百分之一數量），10.5×1 這種剛好一半的才不會被浮點數吃掉
export function rowAmount(price, qty) {
  if (price == null) return null;
  return Math.floor((hundredths(price) * hundredths(qty) + 5000) / 10000);
}
export const money = n => '$' + Math.round(n).toLocaleString('en-US');
export const priceText = p => '$' + round2(Number(p)).toLocaleString('en-US');
export const missText = n => (n > 0 ? `其中 ${n} 項沒有單價` : '');
const usablePrice = p => (typeof p === 'number' && Number.isFinite(p) && p >= 0 ? round2(p) : null);

// 自己加的品項：key＝<廠商key>~<品名>（沒有單價）
export const extraKey = (vk, name) => vk + '~' + name;
// units＝填數量時記下的單位：伺服器抓不到單價時，品項表沒寫單位的品項這次不知道單位（回空白），就沿用填寫時看到的那個
export function vendorItems(vendor, extras, priceOk, units) {
  return vendor.items.map(t => ({ key: t.key, name: t.name, unit: t.unit || (priceOk === false && units && units[t.key]) || '', price: priceOk === false ? null : usablePrice(t.price), extra: false }))
    .concat((extras || []).map(t => ({ key: extraKey(vendor.key, t.name), name: t.name, unit: t.unit || '', price: null, extra: true })));
}
// 一家廠商目前要叫的東西與總額
export function orderModel({ vendor, qty, extras, priceOk, units }) {
  const rows = vendorItems(vendor, extras, priceOk, units).filter(t => qty[t.key] > 0).map(t => ({ ...t, qty: qty[t.key], amount: rowAmount(t.price, qty[t.key]) }));
  const sub = rows.reduce((a, t) => a + (t.amount || 0), 0);
  const tax = vendor.taxAdded ? Math.floor((sub * 5 + 50) / 100) : 0;
  return { rows, n: rows.length, sub, tax, total: sub + tax, miss: rows.filter(t => t.price == null).length, taxAdded: !!vendor.taxAdded };
}

// ---------- 日期（台北時間） ----------
export const taipeiToday = now => new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
export const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const isYmd = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export function dayLabel(ymd) {
  if (!isYmd(ymd)) return '未指定';
  const d = new Date(ymd + 'T00:00:00Z');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} (${'日一二三四五六'[d.getUTCDay()]})`;
}

// ---------- 叫貨單（圖片、PDF、複製文字的唯一資料來源） ----------
// showMoney 關著時：回傳的資料裡完全沒有單價與金額（不是畫的時候才藏），避免把進價傳給廠商
export function paperModel({ store, vendor, model, orderDate, dueDate, who, memo, showMoney }) {
  return {
    title: String(store.title || ''), address: String(store.address || ''), vendor: String(vendor.name || ''),
    orderDay: dayLabel(orderDate), dueDay: dayLabel(dueDate), count: model.n,
    rows: model.rows.map(t => Object.assign({ name: t.name, unit: t.unit, qty: t.qty },
      showMoney ? { priceText: t.price == null ? '沒有單價' : priceText(t.price), amountText: t.amount == null ? '—' : money(t.amount) } : null)),
    money: showMoney ? { subText: model.taxAdded ? `小計 ${money(model.sub)}　稅 ${money(model.tax)}` : '', totalText: money(model.total), missText: missText(model.miss) } : null,
    memo: String(memo || '').trim(), who: String(who || '').trim(),
  };
}
export function orderText(p) {
  const lines = p.rows.map(t => `${t.name}　${t.qty}${t.unit}` + (p.money ? `　${t.amountText === '—' ? '沒有單價' : t.amountText}` : ''));
  const sum = p.money ? '\n\n' + [p.money.subText, '合計 ' + p.money.totalText, p.money.missText].filter(Boolean).join('\n') : '';
  return `【${p.title} 叫貨】\n${p.vendor}\n希望到貨：${p.dueDay}\n\n` + lines.join('\n') + sum + (p.memo ? `\n\n備註：${p.memo}` : '') + (p.who ? `\n叫貨人：${p.who}` : '');
}
export const fileName = (store, vendorName, ymd, ext) => `叫貨單_${String(`${store.short || ''}_${vendorName}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')}_${ymd.replace(/-/g, '')}.${ext}`;

// ---------- 帶入上次進貨量 ----------
export function lastQtys(vendor) {
  const d = vendor.items.reduce((a, t) => (t.lastDate && t.lastDate > a ? t.lastDate : a), '');
  const out = {};
  if (d) for (const t of vendor.items) if (t.lastDate === d && clampQty(t.lastQty)) out[t.key] = clampQty(t.lastQty);
  return out;
}

// ---------- 單位變了 ----------
// 比對用（跟伺服器 vendor-order.js norm 一樣）：全半形統一、去掉所有空白。畫面與叫貨單顯示仍用原文
const normUnit = s => String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, '');
// 草稿的數量是照「填寫時看到的單位」填的。這次回來的單位不一樣（含原本空白、後來有單位）就清掉數量、記下品名請同仁重填，不可直接換單位計價。
// 這次讀不到的品項不動（畫面另有提示）；抓不到單價而且單位空白＝不知道，不算變。直接改傳進來的草稿，回傳這次新清掉的品名
export function checkUnits(d, vendors, priceOk) {
  const out = [];
  for (const v of vendors) {
    for (const t of vendorItems(v, d.x[v.key], priceOk)) {
      if (!(d.q[t.key] > 0) || (d.u[t.key] !== undefined && normUnit(d.u[t.key]) === normUnit(t.unit)) || (priceOk === false && !normUnit(t.unit))) continue;
      delete d.q[t.key]; delete d.u[t.key]; d.c[t.key] = t.name; out.push(t.name);
    }
  }
  return out;
}

// 「復原」：把清空／帶入之前的數量放回去，再照現在的單位檢查一次（復原的空檔裡單位可能已經變了）
export function restoreQty(d, snap, vendors, priceOk) {
  Object.assign(d, { q: { ...snap.q }, u: { ...snap.u }, c: { ...snap.c } });
  return checkUnits(d, vendors, priceOk);
}

// ---------- 草稿裡有、這次沒回傳的品項 ----------
const vendorOfKey = (vendors, key) => vendors.find(v => key.startsWith(v.key + '-') || key.startsWith(v.key + '~'));
export function unreadable(qty, vendors, extras, vk) {
  const v = vendors.find(x => x.key === vk);
  if (!v) return 0;
  const have = new Set(vendorItems(v, extras[vk], true).map(t => t.key));
  return Object.keys(qty).filter(k => qty[k] > 0 && vendorOfKey(vendors, k) === v && !have.has(k)).length;
}
export const unreadableVendorless = (qty, vendors) => Object.keys(qty).filter(k => qty[k] > 0 && !vendorOfKey(vendors, k)).length;

// ---------- 草稿（localStorage；鍵含門市與登入者；不存單價、不存「單子顯示金額」） ----------
export const draftKey = (code, sub) => `dzystore_vorder:${code}|${sub || ''}`;
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
// q＝數量、u＝填寫時的單位、c＝單位變了待重填的品名、x＝自己加的品項、memo＝各廠商備註
export const emptyDraft = now => ({ q: {}, u: {}, c: {}, x: {}, memo: {}, who: '', due: addDays(taipeiToday(now), 1), at: now });
// 超過 12 小時沒改 → 清掉數量與備註（避免隔天重複叫貨）；到貨日已過 → 明天。直接改傳進來的物件，回傳有沒有清掉東西
export function expireDraft(d, now) {
  let cleared = false;
  if (now - d.at > DRAFT_TTL_MS && [d.q, d.memo, d.c].some(o => Object.keys(o).length)) { d.q = {}; d.u = {}; d.c = {}; d.memo = {}; cleared = true; }
  if (d.due && d.due < taipeiToday(now)) d.due = addDays(taipeiToday(now), 1);
  return cleared;
}
export function loadDraft(raw, now) {
  let o = null;
  try { o = JSON.parse(raw); } catch (e) { /* 壞資料當沒有 */ }
  o = obj(o);
  const d = emptyDraft(now);
  for (const [k, v] of Object.entries(obj(o.q))) if (clampQty(v)) d.q[k] = clampQty(v);
  for (const [k, v] of Object.entries(obj(o.u))) if (typeof v === 'string') d.u[k] = v;
  for (const [k, v] of Object.entries(obj(o.c))) if (typeof v === 'string') d.c[k] = v;
  for (const [vk, list] of Object.entries(obj(o.x))) {
    const ok = (Array.isArray(list) ? list : []).filter(t => t && typeof t.name === 'string' && t.name).map(t => ({ name: t.name, unit: typeof t.unit === 'string' ? t.unit : '' }));
    if (ok.length) d.x[vk] = ok;
  }
  for (const [vk, v] of Object.entries(obj(o.memo))) if (typeof v === 'string' && v) d.memo[vk] = v;
  if (typeof o.who === 'string') d.who = o.who;
  if (isYmd(o.due)) d.due = o.due;
  d.at = Number.isFinite(o.at) ? o.at : 0;      // 沒有時間記號的舊資料一律當過期
  expireDraft(d, now);
  return d;
}
