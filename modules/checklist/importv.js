// 開收班巡檢：匯入 Excel、下載範本。讀檔與預覽框用共用的 ../shared/xlsx-import.js；規則在 server/checklist-import.js，寫入在 server/checklist.js。
// 只有看得到「設定」的人（店長、廠長、兼任店長、系統管理者）畫面上有按鈕，伺服器再擋一次。每個呼叫都帶 store＝畫面上的店，跟登入的店不同會被擋下。
import { pickFile, readTable, pickSheet, mapTable, openPreview, saveTemplate } from '../shared/xlsx-import.js';

export const MAX_ROWS = 2000;
export const FIELDS = [
  { key: 'area', label: '區域名稱', required: true, alias: ['區域', '區域名'], width: 14, hint: '例：外場、內場。最多 20 個字。同一區的下面幾列可以空白（或合併儲存格），會沿用上一列。' },
  { key: 'shift', label: '時段', required: true, alias: ['班別', '開班/收尾', '開班收尾', '開班或收尾'], width: 10, hint: '填「開班」或「收尾」。「開店」算開班；「收班」「打烊」算收尾。' },
  { key: 'item', label: '檢查項目', required: true, alias: ['項目', '項目內容', '檢查內容'], width: 48, hint: '一列一項，最多 60 個字。順序照檔案。' },
];
export const NOTES = [
  '一個區域每個時段最多 60 項，區域最多 30 個。',
  '匯入只會新增，不會刪掉或改掉系統裡原有的項目。在 Excel 改字再匯入，會變成多一項；改字、刪除請在系統的「設定」做。',
  '檢查人不用填也不會匯入，匯入後在系統的「設定」每一區指定。',
  '只讀「檢查項目」那一張工作表。請不要把填寫範例留在那一張，會一起匯進去。',
];
const LOOK = { add: ['新增', 'new'], same: ['略過', 'skip'], dup: ['重複', 'skip'], note: ['略過', 'skip'], error: ['錯誤', 'bad'] };
const SHIFT = { open: '開班', close: '收尾' };
const TIMEOUT = 30000;

/** 讀檔結果 → 送給伺服器的列；讀檔時就壞掉的格帶上原因，伺服器照樣當錯誤 */
export const toRows = m => m.rows.map(r => ({ n: r.n, area: r.area, shift: r.shift, item: r.item, ...(m.bad.has(r.n) ? { bad: m.bad.get(r.n) } : {}) }));
/** 設定頁的區域 → 範本裡的列（目前的內容） */
export const templateRows = areas => areas.flatMap(a => ['open', 'close'].flatMap(sh => a[sh].map(t => ({ area: a.name, shift: SHIFT[sh], item: t.text }))));

export const importButtons = () => `<div class="ck-imp" id="ckImp"><div class="ck-imp-b"><button type="button" class="btn ghost" data-ck="import">匯入 Excel</button><button type="button" class="btn ghost" data-ck="template">下載範本</button></div>
  <p class="hint">把店裡原本的巡檢表整份匯進來（.xlsx 或 .csv）。只會新增，不會刪掉原有的；檢查人匯入後再指定。</p></div>`;

// h：{ api, store（畫面上這家店的代號）, toast(文字, 是否失敗), done() 匯入完成後重讀畫面 }
export function bindImport(root, h) {
  root.querySelectorAll('[data-ck=import]').forEach(b => { b.onclick = () => importExcel(h); });
  root.querySelectorAll('[data-ck=template]').forEach(b => {
    b.onclick = async () => {
      b.disabled = true;
      try { await template(h); } catch (e) { h.toast(e.message || '下載沒有成功，請再試一次', true); }
      b.disabled = false;
    };
  });
}

async function template(h) {
  const d = await h.api('POST', '/m/checklist/settings', {}, null, { read: true });
  const rows = templateRows(d.areas);
  await saveTemplate({ fileName: '開收班巡檢範本.xlsx', sheet: '檢查項目', fields: FIELDS, rows, notes: NOTES });
  h.toast(rows.length ? `已開始下載，裡面是目前的 ${rows.length} 項` : '已開始下載');
}

let OPEN = null;
export function closeDialogs() { if (OPEN) OPEN.close(); OPEN = null; }
function open(opt) {
  closeDialogs();
  window.addEventListener('hashchange', closeDialogs, { once: true });      // 按上一頁離開：對話框一起關掉
  return (OPEN = openPreview(opt));
}

async function importExcel(h) {
  const file = await pickFile();
  if (!file) return;
  const title = '匯入巡檢項目';
  let table;
  try { table = await readTable(file); } catch (e) { open({ title, fileName: file.name }).fail(e.message); return; }
  let at = pickSheet(table.sheets, FIELDS), plan = null, rows = [], turn = 0;
  const preview = async () => {
    const mine = ++turn, m = mapTable(table.sheets[at], FIELDS, { maxRows: MAX_ROWS });
    plan = null;
    if (!m.ok) return box.fail(m.err);
    rows = toRows(m);
    box.loading('檢查中…');
    let r;
    try { r = await h.api('POST', '/m/checklist/importPreview', { store: h.store, rows }, null, { read: true, timeoutMs: TIMEOUT }); } catch (e) { if (mine === turn) box.fail(e.message); return undefined; }
    if (mine !== turn || !box.open) return undefined;
    const c = r.counts, notes = [];
    if (c.error) notes.push({ tone: 'bad', text: `有 ${c.error} 列要改。請在 Excel 改好、存檔，再重新匯入；現在什麼都還沒寫進去。` });
    else if (!c.add) notes.push({ text: '這些項目系統裡都有了，沒有要匯入的。' });
    if (r.newAreas.length) notes.push({ text: `新增區域：${r.newAreas.join('、')}` });
    if (r.inherited) notes.push({ text: `有 ${r.inherited} 列的區域欄空白，沿用上一列的區域。每一列實際放在哪一區寫在下面，請確認。` });
    if (r.again) notes.push({ text: `其中 ${r.again} 項以前有過，這次會重新加入。` });
    if (!c.error && c.add) notes.push({ text: '只會新增，原有的項目、檢查人、順序都不變。檢查人不會匯入，匯入後請在「設定」指定。今天已經勾的紀錄不變；已「檢查通過」的區域加了新項目要重新檢查。' });
    if (m.blank.length) notes.push({ text: `有 ${m.blank.length} 列的區域、時段、項目都空白，沒有讀：第 ${m.blank.slice(0, 10).join('、')} 列${m.blank.length > 10 ? '…' : ''}` });
    if (m.unused.length) notes.push({ text: `這幾欄用不到，不會匯入：${m.unused.slice(0, 10).join('、')}${m.unused.length > 10 ? '…' : ''}` });
    const can = !c.error && c.add > 0;
    if (can) plan = r;
    const list = r.rows.slice().sort((a, b) => (b.status === 'error') - (a.status === 'error') || a.n - b.n);
    box.show({ canConfirm: can, notes,
      counts: [{ label: '新增區域', n: r.newAreas.length, tone: 'new' }, { label: '新增項目', n: c.add, tone: 'new' }, { label: '略過', n: c.skip, tone: 'skip' }, { label: '錯誤', n: c.error, tone: 'bad' }],
      rows: list.map(x => ({ n: x.n, label: LOOK[x.status][0], tone: LOOK[x.status][1], main: x.item || '（沒有項目）', sub: `${x.area || '沒有區域'}${x.shift ? '・' + SHIFT[x.shift] : ''}`, why: x.why })) });
    return undefined;
  };
  const save = async () => {
    if (!plan) return;
    let r;
    try { r = await h.api('POST', '/m/checklist/importSave', { store: h.store, rows, sig: plan.sig, file: file.name }, null, { timeoutMs: TIMEOUT }); } catch (e) {
      if (e.code === 'AUTH') { closeDialogs(); return; }
      if (e.code === 'TIMEOUT' || e.code === 'NETWORK') throw new Error('沒有收到回應，不確定有沒有寫進去。再按一次沒關係，不會重複新增。');
      if (e.code === 'CONFLICT') await preview();
      throw e;
    }
    box.close();
    h.toast(r.added ? `已匯入：新增 ${r.areas} 個區域、${r.added} 項。請確認各區的檢查人` : '已經匯入過了，內容一樣');
    h.done();
  };
  const box = open({ title, fileName: file.name, sheets: table.sheets.map(s => s.name), sheetIndex: at, onSheet: i => { at = i; preview(); }, onConfirm: save });
  await preview();
}
