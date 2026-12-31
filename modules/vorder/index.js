// 廠商叫貨（2026-12-23）：選廠商 → 填數量 → 叫貨單圖片／PDF，同仁自己傳到廠商 LINE 群組。系統不發訊息、不存叫貨紀錄。
// 網址 #/vorder/vendors｜items/<廠商key>｜sheet/<廠商key>。外殼每次換網址都重跑 render：資料與草稿放模組記憶體（鍵含門市與登入者），換步驟不重抓。
// 金額、日期、草稿、數量限制全在 calc.js；圖片與 PDF 在 paper.js。品名、廠商、備註、叫貨人、臨時品項都是外來文字，進 innerHTML 一律 esc()。
import { esc } from '../../js/ui.js';
import { themeOf } from '../../js/theme.js';
import * as C from './calc.js';
import { renderVorderRo } from './ro.js';
import { paperCanvas, paperPdf, canvasBlob } from './paper.js';
import { importExcel, template, editItems, closeDialogs } from './importv.js';

function ensureCss() {
  if (document.getElementById('voCss')) return;
  const l = document.createElement('link');
  l.id = 'voCss'; l.rel = 'stylesheet'; l.href = new URL('../../css/vorder.css', import.meta.url).href;
  document.head.appendChild(l);
}
// 標誌照這家店的品牌（2026-12-24）：小辛辣用橫式 logo，墨竹亭用外殼側欄同一張標誌；其他品牌沒有圖，只寫品牌名。單子會傳給廠商，不可以印別的品牌
const LOGOS = { mala: ['vorder-logo.png', '麻的小辛辣'], mzt: ['emblem-mzt.png', '墨竹亭'] };
const brandOf = () => V.ctx.session.brand;
const logoUrl = b => (Object.hasOwn(LOGOS, b) ? new URL('../../img/' + LOGOS[b][0], import.meta.url).href : '');
const brandName = b => themeOf(b).full || themeOf(b).name;
const logoP = new Map();
function logo(b) {
  if (!logoUrl(b)) return Promise.resolve(null);
  if (!logoP.has(b)) logoP.set(b, (async () => { const i = new Image(); i.src = logoUrl(b); try { await i.decode(); return i; } catch (e) { logoP.delete(b); return null; } })());
  return logoP.get(b);
}
const paperArt = async b => ({ logo: await logo(b), brand: b, brandName: brandName(b) });

const LOAD_TIMEOUT_MS = 15000;      // 查價超過這麼久就放棄（伺服器向貨單系統查價自己有 8 秒上限）
const RETRY_MS = 60e3;              // 查價失敗後至少隔這麼久，下一次換步驟／切回前景才再試
let M = null;              // 這個門市＋登入者的資料（換步驟、離開再回來都留著）
let V = null;              // 目前畫在畫面上的那一次（監聽與計時器，重畫或離開就清掉）
let PENDING_STEP = '';     // 模組自己往下一步走的網址：到了就在歷史紀錄上記「上一步在模組裡」，返回鍵用上一頁

const ICON = {
  arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  minus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>',
  add: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
};

function newState(key, s) {
  const st = { key, dkey: C.draftKey(s.code, s.person ? s.person.sub : ''), data: null, canEdit: false, at: 0, loading: null, refreshing: false, err: null, draft: null, saveFail: false, vk: '', showMoney: false, find: '', file: null, canShare: false };
  let raw = null;
  try { raw = localStorage.getItem(st.dkey); } catch (e) { st.saveFail = true; }
  st.draft = C.loadDraft(raw, Date.now());
  return st;
}
// bump＝使用者改了東西（12 小時從最後一次修改起算）；false＝只是把過期清掉的結果寫回去
function save(bump = true) {
  if (bump) M.draft.at = Date.now();
  try { localStorage.setItem(M.dkey, JSON.stringify(M.draft)); M.saveFail = false; } catch (e) { M.saveFail = true; }
  const el = $('vo-save');
  if (el) el.hidden = !M.saveFail;
}
function expire() { if (C.expireDraft(M.draft, Date.now())) save(false); }

const $ = id => (V ? V.root.querySelector('#' + id) : null);
const today = () => C.taipeiToday(Date.now());
const vendors = () => (M.data ? M.data.vendors : []);
const current = () => vendors().find(v => v.key === M.vk) || vendors()[0] || null;
const priceOk = () => !M.data || M.data.priceOk !== false;
const modelOf = v => C.orderModel({ vendor: v, qty: M.draft.q, extras: M.draft.x[v.key], priceOk: priceOk(), units: M.draft.u });
const itemsOf = v => C.vendorItems(v, M.draft.x[v.key], priceOk(), M.draft.u);
const wide = () => !!V && V.root.dataset.cols === '3';
const stepUrl = (tab, vk) => `#/vorder/${tab}${vk ? '/' + encodeURIComponent(vk) : ''}`;

function dropFile() {
  if (M && M.file) { URL.revokeObjectURL(M.file.url); M.file = null; }
  const img = $('vo-paper');
  if (img) { img.removeAttribute('src'); img.style.visibility = 'hidden'; }
}
function setVendor(vk) {
  if (vk === M.vk) return;
  M.vk = vk; M.showMoney = false; M.find = '';      // 換廠商一律關掉「單子顯示金額」，避免把進價傳給別人
  dropFile();
}

// ---------- 讀資料 ----------
// 抓不到最新單價：舊價一律拿掉（不可拿舊價叫貨），品項、單位、數量留著照樣叫
const noPrices = d => ({ ...d, priceOk: false, vendors: d.vendors.map(v => ({ ...v, items: v.items.map(t => ({ ...t, price: null })) })) });
function load() {
  const st = M;
  if (st.loading) return;
  st.err = null;
  // 重抓（手上有舊資料）：舊圖片立刻作廢，抓完之前分享／存圖／PDF／複製都按不下去
  if (st.data) { st.refreshing = true; dropFile(); updateActs(); }
  const { api, session: s } = V.ctx;
  // 能不能匯入、修改由伺服器說（vorder-access.js voCanEdit）；isManager 比較寬（含區經理），只用來決定要不要問。問不到＝不給按鈕
  const may = s.person && s.isManager ? api('POST', '/m/vorder/canEdit', {}, null, { read: true, timeoutMs: LOAD_TIMEOUT_MS }).then(r => r.canEdit === true, () => false) : false;
  st.loading = Promise.all([api('POST', '/m/vorder/load', {}, null, { read: true, timeoutMs: LOAD_TIMEOUT_MS }), may]).then(([d, mine]) => {
    st.loading = null; st.refreshing = false;
    if (M !== st) return;
    const sig = x => x && JSON.stringify([x.store, x.priceOk, x.vendors]);
    const changed = sig(d) !== sig(st.data) || mine !== st.canEdit;
    st.data = d; st.canEdit = mine; st.at = Date.now();
    const gone = C.checkUnits(st.draft, d.vendors, d.priceOk);
    if (gone.length) save();
    if (changed || gone.length) paint();
    else { updateActs(); refreshPaper(); }
  }, e => {
    st.loading = null; st.refreshing = false;
    if (M !== st) return;
    // 登入失效（含完全撤權）：畫面由外殼統一換成登入頁（api.js → auth.js onAuth → shell.js initAuth）；記憶體裡的進價也一起丟掉
    if (e.code === 'AUTH') { st.data = null; dropFile(); return; }
    if (e.code === 'FORBIDDEN') { st.data = null; st.err = e.message || '你沒有使用廠商叫貨的權限'; dropFile(); paint(); }      // 沒權限了：清掉畫面
    else if (!st.data) { st.err = e.message || '讀不到資料，請稍後再試'; paint(); }
    else {
      st.data = noPrices(st.data); st.at = Date.now() - C.STALE_MS + RETRY_MS;
      paint(); toast('抓不到最新單價，先照數量叫貨');
    }
  });
}
const loadIfStale = () => { if (!M.data || Date.now() - M.at > C.STALE_MS) load(); };

// ---------- 畫面 ----------
function skeleton(b) {
  return `<div class="vo" data-view="home" data-cols="1">
  <div class="vo-cq">
    <div class="vo-head">${logoUrl(b) ? `<img class="vo-logo${b === 'mzt' ? ' vo-mzt' : ''}" src="${esc(logoUrl(b))}" alt="${LOGOS[b][1]}">` : `<b class="vo-brand">${esc(brandName(b))}</b>`}<div><h1>叫貨清單</h1><p id="vo-store"></p></div><div class="vo-all"><span id="vo-allN"></span><b id="vo-allT"></b><small id="vo-allM"></small></div></div>
    <p class="vo-warn vo-save" id="vo-save" role="alert" hidden>這台裝置存不了草稿，重新整理會不見</p>
    <p class="vo-warn vo-save" id="vo-units" role="alert" hidden></p>
    <div class="vo-state" id="vo-state" role="status"><p id="vo-msg">讀取中…</p><button type="button" class="vo-pill" id="vo-retry" hidden>重新讀取</button><p id="vo-ask" hidden>請店長匯入</p><div class="vo-mgr" id="vo-mgr0" hidden></div></div>
    <div class="vo-app" id="vo-app" hidden>
      <div class="vo-left"><nav class="vo-nav" id="vo-nav" aria-label="廠商"></nav><p class="vo-warn" id="vo-gone" hidden></p><div class="vo-mgr" id="vo-mgr1" hidden></div></div>
      <div class="vo-main">
        <div class="vo-bar2"><button type="button" class="vo-ic" id="vo-back" aria-label="回廠商清單">${ICON.back}</button><h2 id="vo-vn"></h2><button type="button" class="vo-tx" id="vo-clr">清空</button></div>
        <div class="vo-tools"><input class="vo-f vo-find" id="vo-find" type="search" placeholder="找品項" aria-label="找品項"><button type="button" class="vo-pill" id="vo-last">帶入上次進貨量</button></div>
        <p class="vo-info" id="vo-info" hidden></p><p class="vo-warn" id="vo-miss1" hidden></p>
        <div class="vo-list" id="vo-list"></div>
        <details id="vo-more"><summary id="vo-sum-add">${ICON.add}清單沒有，自己加一項</summary><form class="vo-add" id="vo-add" autocomplete="off"><input class="vo-f" id="vo-an" placeholder="品名" aria-label="品名" maxlength="40"><input class="vo-f" id="vo-au" placeholder="單位" aria-label="單位" maxlength="6"><button type="submit" class="vo-pill" id="vo-addgo">加入</button></form></details>
      </div>
      <div class="vo-side"><div class="vo-st">
        <div class="vo-bar2"><button type="button" class="vo-ic" id="vo-close" aria-label="回去改數量">${ICON.back}</button><h2>叫貨單</h2></div>
        <div class="vo-tile vo-form">
          <label><span>希望到貨日</span><input class="vo-f vo-dd" id="vo-dd" type="date"></label>
          <label><span>叫貨人</span><input class="vo-f" id="vo-who" maxlength="12" placeholder="姓名"></label>
          <label><span>備註</span><input class="vo-f" id="vo-memo" maxlength="60" placeholder="給廠商的話"></label>
          <label><span>單子顯示金額</span><input type="checkbox" id="vo-sp" role="switch"></label>
        </div>
        <p class="vo-warn" id="vo-miss2" hidden></p>
        <div class="vo-tile vo-pw"><img class="vo-paper" id="vo-paper" alt="叫貨單預覽" style="visibility:hidden"></div>
        <p class="vo-hint">也可以長按圖片儲存</p>
        <div class="vo-sum"><span id="vo-sumL"></span><b id="vo-sumT"></b></div>
        <p class="vo-info" id="vo-busy" role="status" hidden>更新價格中</p>
        <div class="vo-acts">
          <button type="button" class="vo-wide vo-primary" id="vo-share" hidden disabled>傳到 LINE 群組</button>
          <button type="button" class="vo-wide vo-primary" id="vo-png" disabled>存成圖片</button>
          <button type="button" id="vo-pdf" disabled>存成 PDF</button><button type="button" id="vo-cimg" disabled>複製圖片</button><button type="button" id="vo-ctxt" disabled>複製文字</button>
        </div>
      </div></div>
    </div>
  </div>
  <div class="vo-bar" id="vo-bar" hidden><div><span id="vo-barL"></span><b id="vo-barT"></b></div><button type="button" id="vo-open">看叫貨單</button></div>
  <div class="vo-toast" id="vo-toast" role="status" hidden><span></span><button type="button" id="vo-undo" hidden>復原</button></div>
</div>`;
}

function paint() {
  if (!V || !V.root.isConnected) return;
  const root = V.root, data = M.data, ok = !!(data && data.vendors.length);
  $('vo-state').hidden = ok; $('vo-app').hidden = !ok; $('vo-bar').hidden = !ok;
  $('vo-save').hidden = !M.saveFail;
  paintUnits();
  $('vo-store').textContent = data ? data.store.title : '';
  root.dataset.view = ok && V.tab !== 'vendors' ? V.tab : 'home';
  if (!ok) {
    const none = !M.err && !!data;
    $('vo-msg').textContent = M.err || (none ? (data.own ? '廠商都停用了' : '還沒有建立廠商品項') : '讀取中…');
    $('vo-retry').hidden = !M.err;
    $('vo-ask').hidden = !none || M.canEdit;
    paintMgr('vo-mgr0', none);
    $('vo-allN').textContent = ''; $('vo-allT').textContent = ''; $('vo-allM').textContent = '';
    $('vo-nav').innerHTML = ''; $('vo-list').innerHTML = '';
    return;
  }
  setVendor(current().key);      // 原本那家不見了就換成第一家：跟手動換廠商一樣，金額開關回到關、舊檔作廢
  syncCols();
  paintNav(); paintList(); paintSums(); paintForm(); paintMgr('vo-mgr1', true); refreshPaper();
}
// 這家店的店長（含兼任）、系統管理者才有的按鈕，每個動作伺服器再擋一次；「修改品項」要匯入過才有
const MGR = { import: ['匯入 Excel', importExcel], template: ['下載範本', template], edit: ['修改品項', editItems] };
function paintMgr(id, show) {
  const el = $(id), html = show && M.canEdit ? Object.keys(MGR).filter(k => k !== 'edit' || M.data.own).map(k => `<button type="button" class="vo-pill" data-mgr="${k}">${MGR[k][0]}</button>`).join('') : '';
  el.hidden = !html;
  if (el.childElementCount !== (html.match(/<button/g) || []).length) el.innerHTML = html;      // 沒變就不重畫（正在按的那顆不能換掉）
}
async function runMgr(b) {
  const st = M, view = V;
  if (!st.data) return;
  // 匯入、修改完重抓：手上的算過期（人已經離開就下次進來再抓）；正在抓的那一份是改之前的，等它回來再抓一次
  const again = () => { st.at = 0; if (M === st && V) load(); };
  b.disabled = b.dataset.mgr !== 'import';      // 選檔案時按取消，舊瀏覽器不會通知，所以「匯入 Excel」不鎖
  try {
    await MGR[b.dataset.mgr][1]({ api: view.ctx.api, store: st.data.store.code, toast, reload: () => { if (st.loading) st.loading.then(again); else again(); } });
  } catch (e) { if (V === view) toast(e.message || '沒有成功，請再試一次'); }
  b.disabled = false;
}
// 單位變了、被清掉數量的品項：列到同仁重新填了為止
function paintUnits() {
  const el = $('vo-units'), names = M.data ? Object.values(M.draft.c) : [];
  if (!el) return;
  el.hidden = !names.length;
  el.textContent = names.length ? `有 ${names.length} 項單位變了，請重新填數量：${names.join('、')}` : '';
}
function syncCols() {
  const app = $('vo-app');
  if (app) V.root.dataset.cols = getComputedStyle(app).getPropertyValue('--vo-cols').trim() || '1';
}

function paintNav() {
  $('vo-nav').innerHTML = vendors().map(v => {
    const t = modelOf(v);
    return `<button type="button" class="vo-v" data-v="${esc(v.key)}" aria-current="${v.key === M.vk}"><span>${esc(v.name)}<small>${esc(v.kind || '')}</small></span>${t.n ? `<em>${t.n} 項<small>${C.money(t.total)}</small></em>` : ''}${ICON.arrow}</button>`;
  }).join('');
}

const unitLine = t => (t.price == null ? '沒有單價' : C.priceText(t.price)) + (t.unit ? ' / ' + esc(t.unit) : ' / 單位待補');
const amountText = (t, q) => (!q || t.price == null ? '' : C.money(C.rowAmount(t.price, q)));
function paintList() {
  const v = current(), all = itemsOf(v), f = M.find.trim().toLowerCase(), list = $('vo-list');
  const focus = list.contains(document.activeElement) ? { k: document.activeElement.closest('.vo-it').dataset.k, c: document.activeElement.className } : null;
  list.innerHTML = all.filter(t => t.name.toLowerCase().includes(f)).map(t => {
    const q = M.draft.q[t.key] || '';
    return `<div class="vo-it${q ? ' vo-on' : ''}" data-k="${esc(t.key)}"><div><b>${esc(t.name)}</b><p><span>${unitLine(t)}</span><span class="vo-amt">${amountText(t, q)}</span></p></div>`
      + `<div class="vo-q"><button type="button" class="vo-minus" data-s="-1" aria-label="${esc(t.name)} 減一">${ICON.minus}</button><input class="vo-n" inputmode="decimal" autocomplete="off" value="${q}" placeholder="0" aria-label="${esc(t.name)} 數量"><button type="button" class="vo-plus" data-s="1" aria-label="${esc(t.name)} 加一">${ICON.plus}</button></div></div>`;
  }).join('') || '<p class="vo-info">找不到這個品項，可以在下面自己加一項。</p>';
  if (focus) { const row = [...list.children].find(x => x.dataset.k === focus.k), el = row && row.getElementsByClassName(focus.c)[0]; if (el) el.focus(); }
  $('vo-vn').textContent = v.name;
  $('vo-last').hidden = !Object.keys(C.lastQtys(v)).length || !priceOk();
  const find = $('vo-find');
  find.hidden = v.items.length < 9;
  if (find.value !== M.find) find.value = M.find;
  const info = $('vo-info'), msg = !priceOk() ? '現在抓不到單價，先照數量叫貨' : v.taxAdded ? '單價未稅，合計另加 5% 稅' : '';
  info.hidden = !msg; info.textContent = msg;
}

function paintSums() {
  const v = current(), t = modelOf(v), all = vendors().map(modelOf), filled = all.filter(a => a.n);
  $('vo-allN').textContent = filled.length ? `已填 ${filled.length} 家` : '還沒填';
  $('vo-allT').textContent = C.money(all.reduce((a, b) => a + b.total, 0));
  $('vo-allM').textContent = C.missText(all.reduce((a, b) => a + b.miss, 0));
  const miss = t.miss ? '，' + C.missText(t.miss) : '';
  $('vo-sumL').textContent = `共 ${t.n} 項${t.tax ? '（含稅）' : ''}${miss}`;
  $('vo-sumT').textContent = C.money(t.total);
  $('vo-barL').textContent = `共 ${t.n} 項${t.tax ? '，含稅' : ''}${miss}`;
  $('vo-barT').textContent = C.money(t.total);
  $('vo-clr').hidden = !t.n;
  $('vo-open').disabled = !t.n;
  // 草稿裡有、這次沒回傳的品項：不可默默漏掉
  const n = C.unreadable(M.draft.q, vendors(), M.draft.x, v.key), gone = C.unreadableVendorless(M.draft.q, vendors());
  for (const id of ['vo-miss1', 'vo-miss2']) {
    const el = $(id);
    el.hidden = !n; el.textContent = n ? `有 ${n} 項暫時讀不到，叫貨單裡沒有這些` : '';
  }
  $('vo-gone').hidden = !gone; $('vo-gone').textContent = gone ? `有 ${gone} 項暫時讀不到` : '';
  updateActs();
}

function paintForm() {
  const set = (id, val) => { const el = $(id); if (el !== document.activeElement && el.value !== val) el.value = val; };
  set('vo-dd', M.draft.due); set('vo-who', M.draft.who); set('vo-memo', M.draft.memo[current().key] || '');
  $('vo-sp').checked = M.showMoney;
}

// ---------- 叫貨單圖片：內容一變就作廢舊檔，背景重產；新檔好了才能按 ----------
function paperNow() {
  const v = current();
  if (!v) return null;
  return C.paperModel({ store: M.data.store, vendor: v, model: modelOf(v), orderDate: today(), dueDate: M.draft.due, who: M.draft.who, memo: M.draft.memo[v.key], showMoney: M.showMoney });
}
const sigOf = p => (p ? JSON.stringify([M.vk, p]) : '');
function refreshPaper() {
  if (!V || !M.data || M.refreshing || !current()) return;
  const p = paperNow(), sig = sigOf(p);
  if (M.file && M.file.sig === sig) { showPaper(); return; }
  dropFile(); updateActs();
  clearTimeout(V.paperT);
  V.paperT = setTimeout(() => build(p, sig), 200);
}
async function build(p, sig) {
  const st = M, view = V, b = brandOf();
  const stale = () => M !== st || V !== view || !st.data || st.refreshing || sigOf(paperNow()) !== sig;
  try {
    const blob = await canvasBlob(paperCanvas(p, await paperArt(b)), 'image/png');
    if (stale()) return;
    const file = new File([blob], C.fileName(st.data.store, p.vendor, today(), 'png'), { type: 'image/png' });
    let can = false;
    try { can = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { /* 不能分享 */ }
    st.canShare = can;
    st.file = { sig, blob, file, url: URL.createObjectURL(blob) };
    showPaper(); updateActs();
  } catch (e) {
    console.warn('叫貨單圖片產生失敗：', e && e.message);
    if (!stale()) toast('圖片產生失敗，請改用「複製文字」');
  }
}
function showPaper() {
  const img = $('vo-paper');
  if (!img || !M.file) return;
  if (img.getAttribute('src') !== M.file.url) img.src = M.file.url;
  img.style.visibility = '';
}
// 同一時間只有一顆紅色主按鈕：能分享＝「傳到 LINE 群組」紅、「存成圖片」灰；不能分享＝「存成圖片」紅
function updateActs() {
  const v = current();
  if (!v || !$('vo-share')) return;
  const n = modelOf(v).n, busy = M.refreshing, ready = n > 0 && !!M.file && !busy;
  $('vo-busy').hidden = !busy;
  $('vo-share').hidden = !M.canShare;
  $('vo-png').className = M.canShare ? 'vo-wide' : 'vo-wide vo-primary';
  for (const id of ['vo-share', 'vo-png', 'vo-cimg']) $(id).disabled = !ready;
  $('vo-pdf').disabled = !n || busy || V.pdfBusy;
  $('vo-ctxt').disabled = !n || busy;
}

// ---------- 提示 ----------
function toast(msg, undo) {
  if (!V) return;
  const b = $('vo-toast'), u = $('vo-undo');
  b.firstElementChild.textContent = msg;
  u.hidden = !undo;
  u.onclick = undo ? () => { undo(); b.hidden = true; } : null;
  b.hidden = false;
  clearTimeout(V.toastT);
  V.toastT = setTimeout(() => { b.hidden = true; }, undo ? 7000 : 3500);
}

// ---------- 動作 ----------
// 寫一個數量（連同現在看到的單位）；填了新數量就把它從「單位變了」的提示拿掉
function putQty(key, q) {
  if (!q) { delete M.draft.q[key]; delete M.draft.u[key]; return; }
  const t = itemsOf(current()).find(x => x.key === key);
  M.draft.q[key] = q; M.draft.u[key] = t ? t.unit : ''; delete M.draft.c[key];
}
function setQty(key, raw, redraw) {
  const q = C.clampQty(raw);
  putQty(key, q);
  save(); paintUnits();
  const row = [...$('vo-list').children].find(x => x.dataset.k === key);
  if (row) {
    const t = itemsOf(current()).find(x => x.key === key);
    row.classList.toggle('vo-on', !!q);
    row.querySelector('.vo-amt').textContent = t ? amountText(t, q) : '';
    if (redraw) row.querySelector('input').value = q || '';
  }
  paintNav(); paintSums(); refreshPaper();
}
const snapshot = () => { const snap = { q: { ...M.draft.q }, u: { ...M.draft.u }, c: { ...M.draft.c } }; return () => { C.restoreQty(M.draft, snap, vendors(), priceOk()); save(); paint(); }; };
function goStep(hash) { PENDING_STEP = hash; location.hash = hash; }
// 頁內返回＝上一頁（不新增歷史）；直接打開子頁、上一頁不在模組裡時，才把目前這頁換成上一步
function goBack(parent) {
  if (history.state && history.state.voBack) history.back();
  else location.replace(location.pathname + location.search + parent);
}
function download(blob, name) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 9000);
  toast('已開始下載');      // 瀏覽器不會回報下載有沒有成功
}
// 圖片類的按鈕：按下當刻就用背景產好的檔（分享、剪貼簿都要在使用者那一下裡直接呼叫）。檔案跟畫面對不上（例如跨過午夜換了叫貨日）就重產
function readyFile() {
  if (M.refreshing) { toast('更新價格中'); return null; }
  if (M.file && M.file.sig === sigOf(paperNow())) return M.file;
  refreshPaper(); toast('叫貨單剛更新，請再按一次');
  return null;
}

function bind() {
  const root = V.root;
  const on = (id, ev, fn) => { $(id)[ev] = fn; };
  on('vo-retry', 'onclick', () => { load(); paint(); });
  for (const id of ['vo-mgr0', 'vo-mgr1']) on(id, 'onclick', e => { const b = e.target.closest('[data-mgr]'); if (b) runMgr(b); });
  on('vo-nav', 'onclick', e => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    const vk = b.dataset.v;
    setVendor(vk); $('vo-more').open = false;
    if (wide()) { history.replaceState(history.state, '', stepUrl('items', vk)); V.tab = 'items'; paint(); }      // 三欄：三步都在畫面上，只換網址、不加歷史
    else goStep(stepUrl('items', vk));
  });
  const list = $('vo-list');
  list.addEventListener('focusin', e => { if (e.target.select) e.target.select(); });
  list.onclick = e => {
    const b = e.target.closest('[data-s]');
    if (!b) return;
    const k = b.closest('.vo-it').dataset.k;
    setQty(k, (M.draft.q[k] || 0) + Number(b.dataset.s), true);
  };
  list.oninput = e => {
    const el = e.target, k = el.closest('.vo-it').dataset.k;
    const note = C.qtyNotice(el.value);
    let s = C.cleanQtyInput(el.value);
    if (Number(s) > C.QTY_MAX) s = String(C.QTY_MAX);      // 超過上限直接改成 999
    if (s !== el.value) el.value = s;
    setQty(k, s);
    if (note) toast(note);      // 被改掉（負號、超過上限…）要講
  };
  list.onchange = e => { const row = e.target.closest('.vo-it'); if (row) e.target.value = M.draft.q[row.dataset.k] || ''; };      // 離開輸入框只整理數字，不重畫清單
  on('vo-find', 'oninput', e => { M.find = e.target.value; paintList(); });
  on('vo-last', 'onclick', () => {
    const undo = snapshot(), q = C.lastQtys(current()), n = Object.keys(q).length;
    for (const [k, v] of Object.entries(q)) putQty(k, v);
    save(); paint(); toast(`已帶入上次進貨的 ${n} 項`, undo);
  });
  on('vo-clr', 'onclick', () => {
    const undo = snapshot(), v = current();
    for (const t of itemsOf(v)) { putQty(t.key, 0); delete M.draft.c[t.key]; }
    save(); paint(); toast('已清空 ' + v.name, undo);
  });
  on('vo-add', 'onsubmit', e => {
    e.preventDefault();
    const v = current(), name = $('vo-an').value.trim(), unit = $('vo-au').value.trim();
    if (!name) return $('vo-an').focus();
    if (itemsOf(v).some(t => t.name === name)) return toast('清單已經有這個品項');
    (M.draft.x[v.key] = M.draft.x[v.key] || []).push({ name, unit });
    putQty(C.extraKey(v.key, name), 1);
    $('vo-an').value = ''; $('vo-au').value = ''; M.find = '';
    save(); paint();
  });
  on('vo-dd', 'onchange', e => { M.draft.due = e.target.value; save(); refreshPaper(); });
  on('vo-who', 'oninput', e => { M.draft.who = e.target.value; save(); refreshPaper(); });
  on('vo-memo', 'oninput', e => { const k = current().key; if (e.target.value) M.draft.memo[k] = e.target.value; else delete M.draft.memo[k]; save(); refreshPaper(); });
  on('vo-sp', 'onchange', e => { M.showMoney = e.target.checked; refreshPaper(); });      // 不寫進草稿
  on('vo-open', 'onclick', () => goStep(stepUrl('sheet', M.vk)));
  on('vo-back', 'onclick', () => goBack(stepUrl('vendors')));
  on('vo-close', 'onclick', () => goBack(stepUrl('items', M.vk)));
  on('vo-share', 'onclick', () => {
    const f = readyFile();
    if (!f) return;
    navigator.share({ files: [f.file] }).catch(e => { if (!e || e.name !== 'AbortError') toast('不能直接分享，請用「存成圖片」'); });      // 按取消不算錯
  });
  on('vo-png', 'onclick', () => { const f = readyFile(); if (f) download(f.blob, f.file.name); });
  on('vo-cimg', 'onclick', () => {
    const f = readyFile();
    if (!f) return;
    const fail = () => toast('這個瀏覽器不能複製圖片，請用「存成圖片」');
    try { navigator.clipboard.write([new ClipboardItem({ 'image/png': f.blob })]).then(() => toast('圖片已複製，到 LINE 群組貼上'), fail); } catch (e) { fail(); }
  });
  on('vo-ctxt', 'onclick', () => {
    if (M.refreshing) return toast('更新價格中');
    const fail = () => toast('這個瀏覽器不能複製');
    try { navigator.clipboard.writeText(C.orderText(paperNow())).then(() => toast('已複製，到 LINE 群組貼上'), fail); } catch (e) { fail(); }
  });
  on('vo-pdf', 'onclick', async () => {
    if (M.refreshing) return toast('更新價格中');
    const st = M, view = V, p = paperNow(), sig = sigOf(p), name = C.fileName(st.data.store, p.vendor, today(), 'pdf');
    view.pdfBusy = true; updateActs();
    try {
      const blob = await paperPdf(p, await paperArt(brandOf()));
      // 產檔期間內容變了（金額開關、換廠商、數量、重抓價格、沒權限）就丟掉，不下載
      if (V === view && M === st && st.data && !st.refreshing && sigOf(paperNow()) === sig) download(blob, name);
      else if (V === view) toast('叫貨單剛更新，請再按一次');
    } catch (e) { if (V === view) toast('PDF 產生失敗，請再按一次'); }
    view.pdfBusy = false;
    if (V === view) updateActs();
  });
  // 切回前景：清掉過期草稿、超過 5 分鐘重抓、叫貨日可能跨日了
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !root.isConnected) return;
    expire(); loadIfStale(); paint();      // 先開始重抓（作廢舊圖、停用按鈕）再畫
  }, { signal: V.ac.signal });
}

function dispose() {
  if (!V) return;
  V.ac.abort();
  clearTimeout(V.paperT); clearTimeout(V.toastT);
  if (V.ro) V.ro.disconnect();
  if (V.mo) V.mo.disconnect();
  V = null;
  closeDialogs();
}
// 離開模組（外殼把畫面換掉）：清監聽與計時器、丟掉圖片；下次進來「單子顯示金額」一定是關的
function watchLeave() {
  const app = document.getElementById('app'), view = V;
  if (!app) return;
  view.mo = new MutationObserver(() => {
    if (V !== view || view.root.isConnected) return;
    dropFile(); dispose();
    if (M) { M.showMoney = false; M.find = ''; }
  });
  view.mo.observe(app, { childList: true });
}

export default {
  id: 'vorder',
  tabs: [{ id: 'vendors', label: '廠商' }, { id: 'items', label: '品項' }, { id: 'sheet', label: '叫貨單' }],
  ownTabs: true,
  roTabs: [{ id: 'vendors', label: '廠商' }], roShellTabs: true,      // 品牌辦公室只能看（ro.js）
  render(ctx) {
    if (ctx.readonly) { dropFile(); dispose(); return renderVorderRo(ctx); }
    ensureCss();
    const wasHere = !!V;
    dispose();
    const s = ctx.session, key = `${s.code}|${s.person ? s.person.sub : ''}`;
    if (!M || M.key !== key) { dropFile(); M = newState(key, s); }
    else if (!wasHere) M.showMoney = false;
    if (PENDING_STEP && location.hash === PENDING_STEP) history.replaceState({ voBack: true }, '');
    PENDING_STEP = '';
    let vk = location.hash.split('/')[3] || '';
    try { vk = decodeURIComponent(vk); } catch (e) { vk = ''; }
    if (vk) setVendor(vk);
    ctx.el.innerHTML = skeleton(s.brand);
    V = { ctx, tab: ctx.tab, root: ctx.el.querySelector('.vo'), ac: new AbortController(), paperT: 0, toastT: 0, pdfBusy: false, ro: null, mo: null };
    bind();
    watchLeave();
    if (typeof ResizeObserver === 'function') {
      V.ro = new ResizeObserver(syncCols);
      V.ro.observe(V.root.querySelector('.vo-cq'));
    }
    expire();
    loadIfStale();
    paint();
  },
};
