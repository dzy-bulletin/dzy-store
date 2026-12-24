// 廠商叫貨：店長匯入 Excel、下載範本、修改品項（2026-12-24）。讀檔與預覽框用共用的 ../shared/xlsx-import.js；規則與寫入在 server/vendor-order-own.js。
// 只有店長、系統管理者會看到按鈕（伺服器 vorder-access.js voCanEdit 說了算），伺服器再擋一次。每個呼叫都帶 store＝畫面上的店，跟登入的店不同會被伺服器擋下。
import { esc } from '../../js/ui.js';
import { pickFile, readTable, pickSheet, mapTable, openPreview, openDialog, saveTemplate, headKey } from '../shared/xlsx-import.js';

const FIELDS = [
  { key: 'vendor', label: '廠商名稱', required: true, alias: ['廠商', '供應商名稱', '供應商'], width: 18, hint: '每一列都要填。同一家廠商的字要一樣，才會算同一家。' },
  { key: 'item', label: '品項名稱', required: true, alias: ['品項', '品名', '商品名稱', '貨品名稱'], width: 30, hint: '叫貨單上要給廠商看的名稱。同一家廠商不能重複；同一個東西有兩種單位時，名稱要寫不一樣（例：青菜（箱）、青菜（斤））。' },
  { key: 'unit', label: '單位', required: true, alias: ['叫貨單位'], width: 8, hint: '例：斤、包、箱。要跟進貨單上的單位一樣，才帶得出單價。' },
  { key: 'kind', label: '廠商分類', width: 14, hint: '顯示在廠商名稱下面的小字，例：菜商、包材。' },
  { key: 'slipVendor', label: '貨單上的廠商名稱', width: 20, hint: '進貨單上的廠商名稱跟「廠商名稱」不同時才填，用來帶出單價。' },
  { key: 'slipItem', label: '貨單上的品名', width: 30, hint: '進貨單上的品名跟「品項名稱」不同時才填，用來帶出單價。' },
  { key: 'tax', label: '另加5%稅', width: 12, hint: '這家廠商的單價是未稅、合計要另外加 5% 稅，填「是」；不用就空白。' },
];
const NOTES = ['「可不填」的欄留空白＝不改原本的內容。', '匯入只會新增和更新，不會刪掉系統裡原有的品項。', '改品項名稱請在系統按「修改品項」；在 Excel 改名稱會變成新的一項。', '單價由貨單系統帶入，不用填。'];
const LOOK = { add: ['新增', 'new'], update: ['更新', 'chg'], error: ['錯誤', 'bad'], same: ['略過', 'skip'], dup: ['重複', 'skip'], off: ['停用中', 'skip'] };
const ORDER = ['error', 'dup', 'off', 'update', 'add', 'same'];
const TIMEOUT = 30000, MAX_ROWS = 3000;      // 跟 server/vendor-order-own.js LIMITS.rows 一樣（＝單店品項上限，自己下載的範本一定匯得回去）

// h：{ api, store（畫面上這家店的代號）, toast(文字), reload() 重抓叫貨頁 }
const call = (h, action, body, opts) => h.api('POST', '/m/vorder/' + action, { store: h.store, ...body }, null, { timeoutMs: TIMEOUT, ...opts });

let OPEN = null;      // 目前開著的對話框：離開叫貨頁時由 index.js 關掉
export function closeDialogs() { if (OPEN) OPEN.close(); OPEN = null; }

export async function template(h) {
  const d = await call(h, 'catalog', {}, { read: true });
  const rows = d.vendors.filter(v => !v.off).flatMap(v => v.items.filter(t => !t.off).map(t => ({ vendor: v.name, item: t.name, unit: t.unit, kind: v.kind,
    slipVendor: v.slipVendor === v.name ? '' : v.slipVendor, slipItem: t.slipName, tax: v.taxAdded ? '是' : '' })));
  await saveTemplate({ fileName: `廠商叫貨範本${d.short ? '_' + d.short : ''}.xlsx`, sheet: '廠商品項', fields: FIELDS, rows, notes: NOTES });
  h.toast(rows.length ? `已開始下載，裡面是目前的 ${rows.length} 項` : '已開始下載');
}

export async function importExcel(h) {
  const file = await pickFile();
  if (!file) return;
  const title = '匯入廠商品項';
  let table;
  try { table = await readTable(file); } catch (e) { closeDialogs(); OPEN = openPreview({ title, fileName: file.name }); OPEN.fail(e.message); return; }
  let at = pickSheet(table.sheets, FIELDS), plan = null, rows = [], turn = 0;
  const preview = async () => {
    const mine = ++turn, m = mapTable(table.sheets[at], FIELDS, { maxRows: MAX_ROWS });
    plan = null;
    if (!m.ok) return box.fail(m.err);
    rows = m.rows;
    box.loading('檢查中…');
    let r;
    try { r = await call(h, 'importPreview', { rows }, { read: true }); } catch (e) { if (mine === turn) box.fail(e.message); return undefined; }
    if (mine !== turn || !box.open) return undefined;
    // 讀檔時就壞掉的格（#REF! 之類）送出去是空白：這裡一律改成錯誤，寫真正的原因
    const list = r.rows.map(x => (m.bad.has(x.n) ? { ...x, status: 'error', why: m.bad.get(x.n) } : x)), n = (...s) => list.filter(x => s.includes(x.status)).length;
    const c = { add: n('add'), update: n('update'), skip: n('same', 'dup', 'off'), error: n('error') };
    const price = m.unused.filter(t => headKey(t).includes('價')), rest = m.unused.filter(t => !price.includes(t));
    const notes = [];
    if (r.stop) notes.push({ tone: 'bad', text: r.stop });
    if (c.error) notes.push({ tone: 'bad', text: `有 ${c.error} 列要改。請在 Excel 改好、存檔，再重新匯入；現在什麼都還沒寫進去。` });
    else if (!c.add && !c.update) notes.push({ text: '跟現在的內容一樣，沒有要匯入的。' });
    if (m.blank.length) notes.push({ text: `有 ${m.blank.length} 列的廠商、品項、單位都空白，沒有讀：第 ${m.blank.slice(0, 10).join('、')} 列${m.blank.length > 10 ? '…' : ''}` });
    if (price.length) notes.push({ text: `「${price.join('、')}」不會匯入，單價由貨單系統帶入。` });
    if (rest.length) notes.push({ text: `這幾欄用不到，不會匯入：${rest.slice(0, 10).join('、')}${rest.length > 10 ? '…' : ''}` });
    const can = !c.error && !r.stop && c.add + c.update > 0;
    if (can) plan = r;
    box.show({ counts: [{ label: '新增', n: c.add, tone: 'new' }, { label: '更新', n: c.update, tone: 'chg' }, { label: '略過', n: c.skip, tone: 'skip' }, { label: '錯誤', n: c.error, tone: 'bad' }], notes, canConfirm: can,
      rows: list.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.n - b.n).map(x => ({ n: x.n, label: LOOK[x.status][0], tone: LOOK[x.status][1], main: x.item || '（沒有品項）', sub: [x.unit && '／' + x.unit, x.vendor].filter(Boolean).join('　'), why: x.why })) });
    return undefined;
  };
  const save = async () => {
    if (!plan) return;
    let r;
    try { r = await call(h, 'importSave', { rows, ver: plan.ver, file: file.name }); } catch (e) {
      if (e.code === 'AUTH') { closeDialogs(); return; }
      if (e.code === 'TIMEOUT' || e.code === 'NETWORK') throw new Error('沒有收到回應，不確定有沒有寫進去。再按一次沒關係，不會重複新增。');
      if (e.code !== 'CONFLICT') throw e;
      // 預覽之後品項被改過（或換了店）：用最新內容重新預覽；還有東西可匯就請他看過再按，沒有或不能匯，畫面會寫原因、按鈕鎖住
      await preview();
      if (plan) throw new Error('這家店的品項剛剛被改過，上面已經重新檢查。請再看一次，沒問題再按「確認匯入」。');
      return;
    }
    box.close();
    h.toast(r.counts.add || r.counts.update ? `已匯入：新增 ${r.counts.add} 項、更新 ${r.counts.update} 項` : '已經匯入過了，內容一樣');
    h.reload();
  };
  closeDialogs();
  const box = OPEN = openPreview({ title, fileName: file.name, sheets: table.sheets.map(s => s.name), sheetIndex: at, onSheet: i => { at = i; preview(); }, onConfirm: save });
  await preview();
}

// ---------- 修改品項 ----------
export async function editItems(h) {
  let d = await call(h, 'catalog', {}, { read: true }), vk = '', ek = '', busy = false, touched = false;
  closeDialogs();
  const box = OPEN = openDialog({ title: '修改品項', sub: '停用的品項不會出現在叫貨頁，資料還在，可以恢復', locked: () => busy, onClose: () => { if (touched) h.reload(); } });
  const vendor = () => d.vendors.find(v => v.key === vk) || d.vendors[0];
  const draw = msg => {
    const v = vendor();
    vk = v.key;
    box.body.innerHTML = `<div class="xi-edv"><label>廠商 <select data-ed="vendor">${d.vendors.map(x => `<option value="${esc(x.key)}"${x === v ? ' selected' : ''}>${esc(x.name)}${x.off ? '（停用中）' : ''}</option>`).join('')}</select></label>
      <button type="button" class="xi-btn" data-ed="voff">${v.off ? '恢復這家廠商' : '停用這家廠商'}</button></div>
      <p class="xi-err" role="alert"${msg ? '' : ' hidden'}>${esc(msg || '')}</p>
      ${v.off ? '<p class="xi-note">這家廠商停用中，叫貨頁看不到它。</p>' : ''}
      <ul class="xi-eds xi-main">${v.items.map(t => (t.key === ek ? `<li data-k="${esc(t.key)}"><form class="xi-edf" autocomplete="off"><label>品項名稱<input name="name" maxlength="60" value="${esc(t.name)}"></label><label>單位<input name="unit" maxlength="10" value="${esc(t.unit)}"></label><label>貨單上的品名（不同才填）<input name="slip" maxlength="80" value="${esc(t.slipName)}"></label><p data-ed="slipnote" role="status" hidden></p><p>單位要跟進貨單上的一樣，才帶得出單價。</p><div><button type="button" class="xi-btn" data-ed="cancel">取消</button><button type="submit" class="xi-btn xi-go">儲存</button></div></form></li>`
        : `<li data-k="${esc(t.key)}"${t.off ? ' class="xi-edoff"' : ''}><span><b>${esc(t.name)}</b> ／${esc(t.unit)}${t.off ? '　停用中' : ''}${t.slipName ? `<small>貨單上的品名：${esc(t.slipName)}</small>` : ''}</span><button type="button" class="xi-btn" data-ed="edit" aria-label="修改 ${esc(t.name)}">修改</button><button type="button" class="xi-btn" data-ed="off" aria-label="${t.off ? '恢復' : '停用'} ${esc(t.name)}">${t.off ? '恢復' : '停用'}</button></li>`)).join('') || '<li>這家廠商沒有品項</li>'}</ul>`;
  };
  // 靠品名對單價的品項改名：「貨單上的品名」本來空白就當場帶入舊品名給他看；他自己動過那一欄（data-own）就不再幫他填。伺服器同一條規則
  const slipNote = form => {
    const t = vendor().items.find(x => x.key === ek), { name, slip } = form.elements, note = form.querySelector('[data-ed=slipnote]');
    if (!t || !t.byName || t.slipName) return;
    const renamed = !!name.value.trim() && name.value.trim() !== t.name;
    if (!form.dataset.own) slip.value = renamed ? t.name : '';
    note.hidden = !renamed || !!(form.dataset.own && slip.value.trim());
    note.textContent = form.dataset.own ? `「貨單上的品名」空白＝用新名稱對進貨單。進貨單還是寫「${t.name}」的話，單價會不見。` : `已帶入舊品名「${t.name}」，單價才對得到。進貨單也改成新名稱了，就把那一欄清空。`;
  };
  // 存完、或剛被別人改過（CONFLICT）都重讀一次；重畫時保留捲動位置
  const send = async (action, body) => {
    if (busy) return;
    busy = true;
    box.body.querySelectorAll('button,select,input').forEach(x => { x.disabled = true; });
    let msg = '';
    try { await call(h, action, { ...body, ver: d.ver }); touched = true; ek = ''; } catch (e) {
      if (e.code === 'AUTH') { busy = false; touched = false; box.close(); return; }
      msg = e.message;
      if (e.code === 'CONFLICT') touched = true;
    }
    const form = msg && box.body.querySelector('.xi-edf'), typed = form && ['name', 'unit', 'slip'].map(k => form.elements[k].value), own = form && form.dataset.own;
    if (!msg || touched) { try { d = await call(h, 'catalog', {}, { read: true }); } catch (e) { msg = msg || e.message; } }
    busy = false;
    if (!box.open) return;
    const top = box.body.querySelector('.xi-eds').scrollTop;
    draw(msg);
    box.body.querySelector('.xi-eds').scrollTop = top;
    const again = typed && box.body.querySelector('.xi-edf');
    if (!again) return;
    // 沒存成功：打的字留著。「貨單上的品名」他沒動過就用剛讀回來的，不能拿舊的空白去蓋掉別人剛填的
    again.elements.name.value = typed[0]; again.elements.unit.value = typed[1];
    if (own) { again.elements.slip.value = typed[2]; again.dataset.own = own; }
    slipNote(again);
  };
  box.body.onchange = e => { if (e.target.dataset.ed === 'vendor') { vk = e.target.value; ek = ''; draw(); } };
  box.body.onclick = e => {
    const b = e.target.closest('button[data-ed]'), li = e.target.closest('[data-k]'), k = li && li.dataset.k;
    if (!b || busy) return;
    if (b.dataset.ed === 'voff') send('setOff', { vendor: vk, off: !vendor().off });
    if (b.dataset.ed === 'off') send('setOff', { key: k, off: !vendor().items.find(t => t.key === k).off });
    if (b.dataset.ed === 'cancel') { ek = ''; draw(); }
    if (b.dataset.ed === 'edit') { ek = k; draw(); box.body.querySelector('.xi-edf input').focus(); }
  };
  box.body.oninput = e => { const form = e.target.closest('.xi-edf'); if (!form) return; if (e.target.name === 'slip') form.dataset.own = '1'; slipNote(form); };
  box.body.onsubmit = e => {
    e.preventDefault();
    const f = e.target.elements, own = !!e.target.dataset.own;
    send('itemSave', { key: ek, name: f.name.value, unit: f.unit.value, slipName: f.slip.value, slipBlank: own && !f.slip.value.trim() });
  };
  draw();
}
