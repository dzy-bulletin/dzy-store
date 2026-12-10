// 開收班巡檢共用：時間格式、提示、對話框、區域卡片（今日巡檢與歷史紀錄共用同一種畫法）。
import { esc } from '../../js/ui.js';

export const SHIFTS = ['open', 'close'];
export const SHIFT_LABEL = { open: '開班', close: '收尾' };
const WD = ['日', '一', '二', '三', '四', '五', '六'];
// 時間一律照台北時間顯示（伺服器存 ISO）
export const hhmm = iso => (iso ? new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(11, 16) : '');
export const mdw = ymd => { const d = new Date(ymd + 'T00:00:00Z'); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WD[d.getUTCDay()]}）`; };
export const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
export const pct = v => (v === null || v === undefined ? '—' : `${v}%`);

export function ensureCss() {
  if (document.getElementById('ckCss')) return;
  const l = document.createElement('link'); l.id = 'ckCss'; l.rel = 'stylesheet'; l.href = new URL('../../css/checklist.css', import.meta.url).href;
  document.head.appendChild(l);
}

let toastTimer = null;
export function toast(text, bad) {
  let t = document.getElementById('ckToast');
  if (!t) { t = document.createElement('div'); t.id = 'ckToast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.appendChild(t); }
  t.className = 'ck-toast' + (bad ? ' bad' : '');
  t.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), bad ? 6000 : 2600);
}

// 選單／輸入對話框：buttons＝[{id,label,cls}]；input＝{label, max}（有給才有輸入框）。回 {id, value}，按取消回 null
export function sheet({ title, text, buttons, input }) {
  return new Promise(resolve => {
    const bg = document.createElement('div');
    bg.className = 'modal-bg ck-sheet';
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title || '')}">${title ? `<h3>${esc(title)}</h3>` : ''}${text ? `<p>${esc(text)}</p>` : ''}
      ${input ? `<label class="hint" for="ckSheetIn">${esc(input.label)}</label><input type="text" id="ckSheetIn" maxlength="${input.max || 60}" autocomplete="off"><div class="err" id="ckSheetErr" role="alert"></div>` : ''}
      <div class="ck-acts">${buttons.map(b => `<button type="button" class="btn ${b.cls || ''}" data-act="sheet-${esc(b.id)}">${esc(b.label)}</button>`).join('')}<button type="button" class="btn ghost" data-act="sheet-cancel">取消</button></div></div>`;
    document.body.appendChild(bg);
    const inp = bg.querySelector('#ckSheetIn');
    if (inp) setTimeout(() => inp.focus(), 30);
    const done = v => { bg.remove(); resolve(v); };
    bg.querySelector('[data-act=sheet-cancel]').onclick = () => done(null);
    bg.addEventListener('click', e => { if (e.target === bg) done(null); });
    buttons.forEach(b => {
      bg.querySelector(`[data-act="sheet-${b.id}"]`).onclick = () => {
        const v = inp ? inp.value.replace(/\s+/g, ' ').trim() : '';
        if (inp && b.need && !v) { bg.querySelector('#ckSheetErr').textContent = '請寫一句說明'; inp.focus(); return; }
        done({ id: b.id, value: v });
      };
    });
  });
}

const STATUS_CHIP = {
  passed: ['ok', '已檢查通過'], ready: ['wait', '等檢查'], doing: ['', '進行中'], todo: ['', '還沒開始'],
  missed: ['bad', '未完成'], unchecked: ['wait', '未檢查'], closed: ['', '不營業']
};
// 一個區域的卡片。opt：{ open, readonly, role, shift }
export function areaHtml(a, opt) {
  const [cls, label] = STATUS_CHIP[a.status] || ['', ''];
  const who = [a.owner ? `負責 ${a.owner.name}` : '負責 未指定', a.checker ? `檢查 ${a.checker.name}` : '檢查 未指定'].join('・');
  const items = a.items.map(i => itemHtml(a, i, opt)).join('');
  const canPass = !opt.readonly && opt.role && opt.role.tick && a.status === 'ready' && (a.iCheck || opt.role.manager);
  const passLabel = a.iCheck ? '檢查通過' : `代檢查通過${a.checker ? `（檢查人 ${a.checker.name}）` : ''}`;
  const foot = a.status === 'closed' ? '<span class="hint" style="margin:0">這個時段標成不營業</span>' : a.pass
    ? `<span class="ck-passed">✓ ${esc(a.pass.name)} ${esc(hhmm(a.pass.at))} 檢查通過${a.pass.proxy ? '（代檢查）' : ''}</span>`
    : canPass ? `<button type="button" class="btn" data-act="pass" data-area="${a.id}">${esc(passLabel)}</button>`
    : a.status === 'ready' ? '<span class="hint" style="margin:0">全部完成，等檢查人按「檢查通過」</span>'
    : a.status === 'unchecked' ? '<span class="ck-flag">沒有人按檢查通過</span>'
    : a.status === 'missed' ? `<span class="ck-flag">還有 ${a.total - a.done} 項沒做</span>`
    : '<span class="hint" style="margin:0">全部完成後，檢查人可按「檢查通過」</span>';
  return `<section class="ck-area${opt.open ? ' open' : ''}" data-area="${a.id}" data-shift="${opt.shift}">
    <button type="button" class="ck-area-h" data-act="tog" aria-expanded="${opt.open ? 'true' : 'false'}"><span class="main"><span class="nm">${esc(a.name)}</span>${a.mine ? '<span class="ck-mine">我負責</span>' : ''}<span class="ck-chip ${cls}">${esc(label)}</span><span class="who">${esc(who)}</span></span>
      <span class="cnt">${a.done}／${a.total} 項</span><span class="chev" aria-hidden="true">›</span></button>
    <ul class="ck-items">${items}</ul><div class="ck-foot">${foot}</div></section>`;
}
function itemHtml(a, i, opt) {
  const st = i.state === 'done' ? 'done' : i.state === 'abn' ? 'abn' : '';
  const mark = st === 'done' ? '✓' : st === 'abn' ? '!' : '';
  const by = i.by ? `<span class="by">${esc(i.by.name)} ${esc(hhmm(i.at))}</span>` : '';
  const abn = st === 'abn' ? `<span class="abn">異常：${esc(i.note)}</span>` : '';
  const rej = i.rej && !st ? `<span class="rej">被退回：${esc(i.rej.reason)}（${esc(i.rej.name)} ${esc(hhmm(i.rej.at))}）</span>` : '';
  const ro = opt.readonly || !opt.role || !opt.role.tick;
  const more = ro ? '' : `<button type="button" class="ck-more" data-act="more" data-item="${i.id}" aria-label="${esc(i.text)} 的其他動作">⋯</button>`;
  return `<li class="ck-item ${st}${opt.saving && opt.saving.has(opt.shift + '|' + i.id) ? ' saving' : ''}" data-item="${i.id}">
    <button type="button" class="ck-tap" data-act="tap" data-item="${i.id}"${ro ? ' disabled' : ''} aria-label="${esc(i.text)}${st === 'done' ? '（已完成）' : st === 'abn' ? '（異常）' : ''}"><span class="ck-box" aria-hidden="true">${mark}</span>
      <span class="ck-txt">${esc(i.text)}${abn}${by}${rej}</span></button>${more}</li>`;
}

// 管理系統頁頂分頁的數字（營運工具）：改側邊欄這一項的徽章，再通知 shell 把選單送給管理系統
export function setNavBadge(n) {
  const a = document.querySelector('#nav a[data-nav="checklist"]');
  if (!a) return;
  const old = a.querySelector('.badge'); if (old) old.remove();
  if (n > 0) { const i = document.createElement('i'); i.className = 'badge'; i.textContent = String(n); i.setAttribute('aria-label', `${n} 件待處理`); a.appendChild(i); }
  window.dispatchEvent(new Event('dzystore-nav'));
}

// ---------- 寫入失敗一律明講「沒有存到」（2026-12-10 驗收追加） ----------
// 伺服器明確拒絕（別人先勾、沒有權限、格式不對…）＝「沒有存到：」＋原因；其他（斷網、伺服器 500、回應不是 JSON、逾時、管理系統連不上）＝「沒有存到，請再試一次」
const REJECT = new Set(['CONFLICT', 'FORBIDDEN', 'BAD_INPUT', 'NOT_FOUND', 'AUTH', 'LOCKED']);
export function writeFailMsg(e) {
  const code = e && e.code;
  if (REJECT.has(code) && e.message) return '沒有存到：' + e.message;
  return '沒有存到，請再試一次。' + (code === 'NETWORK' ? '（網路斷了或系統暫停中）' : code === 'TIMEOUT' ? '（等太久沒有回應）' : '');
}
// 寫入加逾時（預設 20 秒；測試可設 window.__CK_WRITE_MS）：逾時＝當沒存到，畫面不改；之後重新讀一次就知道實際有沒有存
export function writeApi(api, path, body) {
  const ms = Number(window.__CK_WRITE_MS) > 0 ? Number(window.__CK_WRITE_MS) : 20000;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { const e = new Error('逾時'); e.code = 'TIMEOUT'; reject(e); }, ms);
    api('POST', path, body).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

// ---------- 拖曳排序（滑鼠、觸控都走 Pointer Events；把手 44px，不用外部函式庫） ----------
// box＝裝這些列的容器（列是它的直接子元素）；放開後順序有變才呼叫 onDrop(新順序的列)
export function enableDrag(box, rowSel, handleSel, onDrop) {
  box.querySelectorAll(handleSel).forEach((h) => {
    if (h.dataset.dragOn) return;
    h.dataset.dragOn = '1';
    h.addEventListener('pointerdown', (e) => {
      const row = h.closest(rowSel);
      if (!row || row.parentNode !== box || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      try { h.setPointerCapture(e.pointerId); } catch (x) { /* 合成事件沒有真的指標也照樣能拖 */ }
      const before = [...box.children].filter((r) => r.matches(rowSel));
      row.classList.add('ck-dragging');
      const move = (ev) => {
        const rows = [...box.children].filter((r) => r.matches(rowSel) && r !== row);
        const target = rows.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
        if (target) { if (row.nextElementSibling !== target) box.insertBefore(row, target); }
        else if (rows.length && rows[rows.length - 1].nextElementSibling !== row) rows[rows.length - 1].after(row);
      };
      const up = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        row.classList.remove('ck-dragging');
        const after = [...box.children].filter((r) => r.matches(rowSel));
        if (after.some((r, i) => r !== before[i])) onDrop(after);
      };
      // 聽 window：搬動列時元素會暫時離開文件，指標鎖定會被瀏覽器解除，聽把手本身會收不到放開
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  });
}
