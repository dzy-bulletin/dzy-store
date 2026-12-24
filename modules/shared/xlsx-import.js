// 匯入 Excel 的共用部分（2026-12-24）：選檔 → 讀檔 → 對標題 → 預覽框 → 下載範本。只管「檔案長怎樣」，不管內容合不合規則、也不寫資料：
// 規則與寫入由各功能的伺服器做（預覽一支、寫入一支，兩支跑同一套規則）。目前用的有廠商叫貨（web/modules/vorder/importv.js），開收班巡檢之後也用這支。
//
// 用法（一個功能大約 40 行，照 vorder/importv.js 抄）：
//   const FIELDS = [{ key:'item', label:'品項名稱', required:true, alias:['品項','品名'], hint:'填寫說明', width:26 }, …]
//   const file = await pickFile();                                  // 使用者選的檔；按取消＝null
//   const table = await readTable(file);                            // 讀不了＝丟 Error（message 是給人看的話）
//   const box = openPreview({ title, fileName: file.name, sheets, sheetIndex, onSheet, onConfirm, confirmLabel });
//   const m = mapTable(table.sheets[i], FIELDS, { maxRows: 1000 });
//   box.show({ … }) ／ box.fail('整份不能匯入的原因')
//
// ─ pickFile() → Promise<File|null>
// ─ readTable(file, { maxBytes=2MB }) → { sheets:[{ name, rows:[{ n, cells:[{ v, bad?, filled? }] }] }] }
//     收 .xlsx、.csv（UTF-8 或 Big5）。n＝Excel 上看到的列號；v 一律是文字（公式取算好的值、數字與日期照 Excel 顯示的樣子）；
//     bad＝這格不能用的原因（#REF!、公式沒有存下結果、讀不出來的字）；filled＝合併儲存格，從左上角那格帶過來的。
// ─ pickSheet(sheets, fields) → 第一張找得到必填標題的工作表的位置；都沒有＝0
// ─ mapTable(sheet, fields, { maxRows=1000 }) → { ok:true, headRow, rows:[{ n, <key>: 文字… }], bad: Map<列號, 原因>, blank:[列號], unused:[標題] } 或 { ok:false, err }
//     標題列在前 20 列裡找，不分全半形、空白、括號內的說明（「單位（必填）」＝「單位」）；alias 越前面越優先。
//     值只去掉前後空白（含全形）。blank＝這一列有別的東西、但要讀的欄全空白（例如小計列），沒有讀進來，畫面要講。
//     bad 的列照樣在 rows 裡，呼叫端要當成錯誤（整份不能寫）。
// ─ openPreview({ title, fileName, sheets:[名稱], sheetIndex, onSheet(i), confirmLabel, onConfirm() }) → box
//     box.loading(文字)、box.fail(文字)、box.close()、box.open（還開著嗎）
//     box.show({ counts:[{ label, n, tone }], notes:[{ text, tone }], rows:[{ n, tone, label, main, sub, why }], canConfirm })
//       tone：'bad' 錯誤、'new' 新增、'chg' 更新、'skip' 略過。rows 照傳進來的順序畫。文字一律跳脫，呼叫端不用自己處理。
//     onConfirm 進行中按鈕鎖住（連按沒用）；丟出來的 Error 顯示在框裡、框不關。成功後由呼叫端自己 box.close()
//       進行中可以再呼叫 box.show／fail（例如資料剛被別人改過，重新預覽）：做完後按鈕能不能按照最後一次畫的 canConfirm
// ─ saveTemplate({ fileName, sheet, fields, rows, notes }) → 下載 .xlsx：第一張是資料（標題＋rows），第二張「填寫說明」。
//     = + - @ 開頭的字前面會加一個 '（防止被當公式執行）；readTable 讀回來時會拿掉，來回不變。
// 純函式（csvRows、sheetRows、mapTable、safeText…）不碰畫面，node 可以直接測：test/server/xlsx-import.test.js
import { esc } from '../../js/ui.js';

export const MAX_BYTES = 2 * 1024 * 1024;
const HEAD_SCAN = 20, FORMULA = /^[=+\-@]/;

// ---------- 文字 ----------
export const trimText = v => String(v == null ? '' : v).replace(/^[\s\u200b\ufeff]+|[\s\u200b\ufeff]+$/g, '');
/** 標題比對：全半形統一、去空白、去掉括號裡的說明與 * 號 */
export const headKey = v => String(v == null ? '' : v).normalize('NFKC').replace(/\([^)]*\)/g, '').replace(/[\s*:\u200b\ufeff]+/g, '').toLowerCase();
/** 寫進範本的字：會被 Excel 當公式的前面加 '；讀回來用 unsafeText 拿掉 */
export const safeText = v => (FORMULA.test(String(v)) ? "'" + v : String(v));
const unsafeText = v => (v[0] === "'" && FORMULA.test(v.slice(1)) ? v.slice(1) : v);
// \ufffd＝檔案裡讀不出來的碼；\ue000–\uf8ff＝電腦自己造的字，別台看不到
const cellOf = v => { const t = unsafeText(trimText(v)); return /[\ufffd\ue000-\uf8ff]/.test(t) ? { v: t, bad: '有讀不出來的字' } : { v: t }; };

// ---------- 讀檔 ----------
/** CSV 位元組 → 文字：先照 UTF-8，不是合法的 UTF-8 就照 Big5（台灣 Windows 的 Excel 另存「CSV（逗號分隔）」就是 Big5） */
export function decodeCsv(buf) {
  const u8 = new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { return new TextDecoder('big5').decode(u8); }
}
/** CSV 文字 → 列。不用 Excel 元件讀：它會把 = 開頭的字當公式。引號內可以有逗號、換行；n＝第幾筆（Excel 打開看到的列號） */
export function csvRows(text) {
  const out = [];
  let row = [], cur = '', quoted = false, i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const cell = () => { row.push(cur); cur = ''; };
  const line = () => { cell(); out.push(row); row = []; };
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cur += c; else if (text[i + 1] === '"') { cur += '"'; i++; } else quoted = false; }
    else if (c === '"' && cur === '') quoted = true;
    else if (c === ',') cell();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; line(); }
    else cur += c;
  }
  if (quoted) throw new Error('CSV 檔的引號沒有成對，請改存成 .xlsx 再匯入');
  if (cur !== '' || row.length) line();
  return out.map((r, k) => ({ n: k + 1, cells: r.map(cellOf) })).filter(r => r.cells.some(c => c.v));
}
/** Excel 元件讀出來的工作表 → 列。只看真的有內容的格子，不看表格宣稱的範圍（有的檔會宣稱到一百萬列） */
export function sheetRows(ws) {
  const rows = new Map();
  const put = (r, c, x) => { if (!rows.has(r)) rows.set(r, []); rows.get(r)[c] = x; };
  for (const [a, x] of Object.entries(ws)) {
    const m = /^([A-Z]{1,3})(\d+)$/.exec(a);
    if (!m) continue;
    const c = [...m[1]].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1, r = Number(m[2]);
    if (x.t === 'e') put(r, c, { v: '', bad: `是 Excel 的錯誤值 ${x.w || ''}`.trim() });
    else if (x.t === 'z') { if (x.f) put(r, c, { v: '', bad: '是公式，但檔案裡沒有存下算好的結果；請用 Excel 打開、存檔後再匯入' }); }
    else { const t = cellOf(x.t === 's' ? x.v : x.w || x.v); if (t.v || t.bad) put(r, c, t); }
  }
  let last = 0, wide = 0;
  for (const [r, cells] of rows) { last = Math.max(last, r); wide = Math.max(wide, cells.length); }
  for (const { s, e } of ws['!merges'] || []) {
    const top = (rows.get(s.r + 1) || [])[s.c];
    if (!top) continue;
    for (let r = s.r + 1; r <= Math.min(e.r + 1, last); r++) for (let c = s.c; c <= Math.min(e.c, wide - 1); c++) if (rows.has(r) && !rows.get(r)[c]) put(r, c, { ...top, filled: true });
  }
  return [...rows].sort((a, b) => a[0] - b[0]).map(([n, cells]) => ({ n, cells: Array.from(cells, x => x || { v: '' }) }));
}

let xlsxP = null;
function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  xlsxP = xlsxP || new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('../../vendor/xlsx.mini.min.js', import.meta.url).href;
    s.onload = () => (window.XLSX ? res(window.XLSX) : rej(new Error('Excel 元件載入失敗')));
    s.onerror = () => rej(new Error('Excel 元件載入失敗，請檢查網路後再試'));
    document.head.append(s);
  }).catch(e => { xlsxP = null; throw e; });
  return xlsxP;
}

export async function readTable(file, { maxBytes = MAX_BYTES } = {}) {
  const ext = (/\.([a-z0-9]+)$/i.exec(file.name || '') || [])[1];
  const kind = String(ext || '').toLowerCase();
  if (kind === 'xls') throw new Error('這是舊版 .xls 檔，請在 Excel 用「另存新檔」存成 .xlsx 再匯入');
  if (kind !== 'xlsx' && kind !== 'csv') throw new Error('只能匯入 .xlsx 或 .csv 檔，其他格式請在 Excel 用「另存新檔」存成 .xlsx 再匯入');
  if (!file.size) throw new Error('這個檔案是空的');
  if (file.size > maxBytes) throw new Error(`檔案太大（最多 ${Math.floor(maxBytes / 1048576)}MB），請拿掉圖片或分成幾份`);
  const buf = await file.arrayBuffer();
  if (kind === 'csv') return { sheets: [{ name: 'CSV', rows: csvRows(decodeCsv(buf)) }] };
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('這個檔案有設密碼、或其實是舊版 .xls，請在 Excel 拿掉密碼並另存成 .xlsx');
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('這個檔案不是真的 .xlsx，請在 Excel 打開後另存成 .xlsx');
  const X = await loadXlsx();
  let wb;
  try { wb = X.read(new Uint8Array(buf), { type: 'array', sheetStubs: true }); } catch (e) { throw new Error('讀不了這個檔案，請在 Excel 打開後另存成新的 .xlsx 再試'); }
  return { sheets: wb.SheetNames.map(name => ({ name, rows: sheetRows(wb.Sheets[name] || {}) })) };
}

// ---------- 對標題 ----------
const namesOf = f => [f.label, ...(f.alias || [])].map(headKey);
/** 一列當標題列時，每個欄位在第幾欄；twice＝有兩欄標題一樣的欄位 */
function headCols(row, fields) {
  const keys = row.cells.map(c => headKey(c.v)), cols = {}, twice = [];
  for (const f of fields) {
    const name = namesOf(f).find(k => keys.includes(k));
    if (name === undefined) continue;
    cols[f.key] = keys.indexOf(name);
    if (keys.indexOf(name, cols[f.key] + 1) !== -1) twice.push(row.cells[cols[f.key]].v);
  }
  return { row, cols, twice, hit: fields.filter(f => f.required && f.key in cols).length };
}
function findHead(sheet, fields) {
  const need = fields.filter(f => f.required).length;
  const all = sheet.rows.filter(r => r.n <= HEAD_SCAN).map(r => headCols(r, fields));
  const best = all.reduce((a, b) => (b.hit > (a ? a.hit : 0) ? b : a), null);
  return { best, full: !!best && best.hit === need };
}
export const pickSheet = (sheets, fields) => Math.max(0, sheets.findIndex(s => findHead(s, fields).full));

export function mapTable(sheet, fields, { maxRows = 1000 } = {}) {
  const fail = err => ({ ok: false, err });
  if (!sheet.rows.length) return fail('這張工作表是空的');
  const { best, full } = findHead(sheet, fields), must = fields.filter(f => f.required);
  if (!full) {
    const miss = must.filter(f => !best || !(f.key in best.cols)).map(f => `「${f.label}」`).join('、');
    return fail(`找不到標題${miss}。請確認前 ${HEAD_SCAN} 列裡有一列是標題，或下載範本來填`);
  }
  if (best.twice.length) return fail(`有兩欄的標題都是「${best.twice[0]}」，請刪掉一欄或改標題`);
  const used = new Set(Object.values(best.cols)), rows = [], bad = new Map(), blank = [];
  for (const r of sheet.rows) {
    if (r.n <= best.row.n) continue;
    const cells = fields.filter(f => f.key in best.cols).map(f => [f, r.cells[best.cols[f.key]] || { v: '' }]);
    if (cells.every(([, c]) => c.filled || (!c.v && !c.bad))) {      // 只有合併儲存格帶下來的字，也算空白
      if (r.cells.some((c, i) => !used.has(i) && (c.v || c.bad) && !c.filled)) blank.push(r.n);
      continue;
    }
    const wrong = cells.filter(([, c]) => c.bad).map(([f, c]) => `「${f.label}」${c.bad}`);
    if (wrong.length) bad.set(r.n, wrong.join('；'));
    rows.push(Object.assign({ n: r.n }, Object.fromEntries(fields.map(f => [f.key, ''])), Object.fromEntries(cells.map(([f, c]) => [f.key, c.v]))));
  }
  if (!rows.length) return fail('標題下面沒有資料');
  if (rows.length > maxRows) return fail(`一次最多匯入 ${maxRows} 列，這份有 ${rows.length} 列，請分成幾份`);
  return { ok: true, headRow: best.row.n, rows, bad, blank, unused: best.row.cells.filter((c, i) => c.v && !c.filled && !used.has(i)).map(c => c.v) };
}

// ---------- 畫面 ----------
function ensureCss() {
  if (document.getElementById('xiCss')) return;
  const l = document.createElement('link');
  l.id = 'xiCss'; l.rel = 'stylesheet'; l.href = new URL('../../css/xlsx-import.css', import.meta.url).href;
  document.head.appendChild(l);
}
export function pickFile() {
  return new Promise(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.className = 'xi-file'; i.hidden = true;
    i.accept = '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
    const done = f => { i.remove(); res(f || null); };
    i.onchange = () => done(i.files[0]);
    i.oncancel = () => done(null);
    document.querySelectorAll('.xi-file').forEach(x => x.remove());      // 舊瀏覽器按取消不會通知，下一次再清
    document.body.append(i);
    i.click();
  });
}
/** 空的對話框（預覽框、修改品項都用它）：Esc、右上角關閉；locked() 回 true 時不給關。回 { el, body, close, open } */
export function openDialog({ title, sub = '', locked = () => false, onClose = () => {} }) {
  ensureCss();
  const back = document.activeElement, bg = document.createElement('div');
  bg.className = 'xi-bg';
  bg.innerHTML = `<div class="xi" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1"><div class="xi-head"><div><h2>${esc(title)}</h2><p class="xi-name">${esc(sub)}</p></div><button type="button" class="xi-x" aria-label="關閉">×</button></div><div class="xi-body"></div></div>`;
  const d = { el: bg.firstElementChild, body: bg.querySelector('.xi-body'), open: true };
  const key = e => {
    if (e.key === 'Escape' && !locked()) { e.stopPropagation(); d.close(); }
    if (e.key !== 'Tab') return;      // 焦點留在框裡
    const f = [...d.el.querySelectorAll('button,input,select')].filter(x => !x.disabled && x.offsetParent), i = f.indexOf(document.activeElement);
    if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  };
  d.close = () => { if (!d.open) return; d.open = false; document.removeEventListener('keydown', key, true); bg.remove(); if (back && back.isConnected) back.focus(); onClose(); };
  bg.querySelector('.xi-x').onclick = () => { if (!locked()) d.close(); };
  document.addEventListener('keydown', key, true);
  document.body.append(bg);
  d.el.focus();
  return d;
}
export function openPreview({ title, fileName, sheets = [], sheetIndex = 0, onSheet, confirmLabel = '確認匯入', onConfirm }) {
  let busy = false, can = false;
  const d = openDialog({ title, sub: fileName, locked: () => busy });
  d.body.innerHTML = `${sheets.length > 1 ? `<label class="xi-sheet">這份檔案有 ${sheets.length} 張工作表，只匯入 <select>${sheets.map((s, i) => `<option value="${i}"${i === sheetIndex ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select></label>` : ''}
    <div class="xi-main" aria-live="polite"></div><p class="xi-err" role="alert" hidden></p>
    <div class="xi-acts"><button type="button" class="xi-btn" data-xi="no">取消</button><button type="button" class="xi-btn xi-go" data-xi="ok" disabled>${esc(confirmLabel)}</button></div>`;
  const q = s => d.body.querySelector(s), main = q('.xi-main'), ok = q('[data-xi=ok]'), no = q('[data-xi=no]'), sel = q('.xi-sheet select');
  const err = t => { q('.xi-err').hidden = !t; q('.xi-err').textContent = t || ''; };
  const put = (html, yes) => { can = !!yes; main.innerHTML = html; main.scrollTop = 0; ok.disabled = busy || !can; err(''); };
  no.onclick = () => d.close();
  if (sel) sel.onchange = () => onSheet(Number(sel.value));
  ok.onclick = async () => {
    if (busy) return;
    busy = true; ok.disabled = no.disabled = true; if (sel) sel.disabled = true;
    ok.textContent = '匯入中'; err('');
    let failed = null;
    try { await onConfirm(); } catch (e) { failed = e; }
    busy = false; ok.disabled = !can; no.disabled = false; if (sel) sel.disabled = false;
    ok.textContent = confirmLabel;
    if (failed) err(failed.message || '匯入沒有成功，請再試一次');
  };
  return {
    get open() { return d.open; },
    close: d.close,
    loading: t => put(`<p class="xi-note">${esc(t)}</p>`, false),
    fail: t => put(`<p class="xi-note xi-t-bad">${esc(t)}</p>`, false),
    show({ counts, notes = [], rows, canConfirm }) {
      put(`<div class="xi-counts">${counts.map(c => `<span class="xi-t-${c.n ? c.tone : 'none'}"><b>${c.n}</b> ${esc(c.label)}</span>`).join('')}</div>
        ${notes.map(t => `<p class="xi-note xi-t-${t.tone || 'none'}">${esc(t.text)}</p>`).join('')}
        <ul class="xi-rows">${rows.map(r => `<li><span class="xi-n">第 ${r.n} 列</span><span class="xi-tag xi-t-${r.tone}">${esc(r.label)}</span><span class="xi-what"><b>${esc(r.main)}</b> ${esc(r.sub || '')}</span>${r.why ? `<span class="xi-why${r.tone === 'bad' ? ' xi-t-bad' : ''}">${esc(r.why)}</span>` : ''}</li>`).join('')}</ul>`, canConfirm);
    },
  };
}

// ---------- 下載範本 ----------
export async function saveTemplate({ fileName, sheet, fields, rows = [], notes = [] }) {
  const X = await loadXlsx(), wb = X.utils.book_new();
  const ws = X.utils.aoa_to_sheet([fields.map(f => f.label + (f.required ? '（必填）' : '（可不填）')), ...rows.map(r => fields.map(f => safeText(r[f.key] || '')))]);
  ws['!cols'] = fields.map(f => ({ wch: f.width || 16 }));
  X.utils.book_append_sheet(wb, ws, sheet);
  const help = X.utils.aoa_to_sheet([...fields.map(f => [f.label, f.required ? '必填' : '可不填', f.hint || '']), [], ...notes.map(t => ['說明', '', t])]);
  help['!cols'] = [{ wch: 20 }, { wch: 8 }, { wch: 80 }];
  X.utils.book_append_sheet(wb, help, '填寫說明');
  const url = URL.createObjectURL(new Blob([X.write(wb, { bookType: 'xlsx', type: 'array', compression: true })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url; a.download = fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ''); a.hidden = true;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
