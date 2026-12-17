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
  passed: ['ok', '檢查通過'], ready: ['blue', '等檢查'], doing: ['warn', '進行中'], todo: ['', '還沒開始'],
  missed: ['bad', '未完成'], unchecked: ['wait', '未檢查'], closed: ['', '不營業']
};
// 手機一欄時的排序：等檢查 → 進行中 → 還沒開始 → 檢查通過 → 其他（電腦兩欄不看這個，照設定順序）
const RANK = { ready: 0, doing: 1, todo: 2, passed: 3 };
export const rankOf = a => (a.status in RANK ? RANK[a.status] : 4);
const SETTINGS_HASH = '#/checklist/settings';

// 一個區域的卡片。opt：{ readonly, role, shift, saving, tog（歷史：卡頭可收合）, open, fold（今日：檢查通過的區域收成一行）, expanded（fold 時使用者按了展開） }
export function areaHtml(a, opt) {
  const [cls, label] = STATUS_CHIP[a.status] || ['', ''];
  const role = opt.role;
  const ro = opt.readonly || !role || !role.tick;
  const pctDone = a.total ? Math.round(a.done / a.total * 100) : 0;
  const canPass = !ro && a.status === 'ready' && (a.iCheck || role.manager);
  const passLabel = a.iCheck ? '檢查通過' : `代檢查通過${a.checker ? `（檢查人 ${a.checker.name}）` : ''}`;
  const unset = `檢查：<span class="ck-flag">未指定</span>${role && role.settings && !opt.readonly ? '<a class="ck-link" href="' + SETTINGS_HASH + '" data-act="tosettings">到設定指定 ›</a>' : ''}`;
  const chk = a.checker ? `檢查：${esc(a.checker.name)}` : unset;
  const waitTxt = `全部做完，等 ${a.checker ? esc(a.checker.name) : '檢查人'} 檢查`;
  const foot = a.status === 'closed' ? '<span class="hint" style="margin:0">這個時段標成不營業</span>' : a.pass
    ? `<span class="ck-passed">✓ ${esc(a.pass.name)} ${esc(hhmm(a.pass.at))} 檢查通過${a.pass.proxy ? '（代檢查）' : ''}</span>`
    : a.status === 'ready' ? `<span class="ck-wait">${waitTxt}</span>${canPass ? `<span class="ck-fa"><button type="button" class="btn ck-pass" data-act="pass" data-area="${a.id}">${esc(passLabel)}</button><button type="button" class="btn ghost" data-act="rejarea" data-area="${a.id}">退回</button></span>` : ''}`
    : a.status === 'unchecked' ? '<span class="ck-flag">沒有人按檢查通過</span>'
    : a.status === 'missed' ? `<span class="ck-flag">還有 ${a.total - a.done} 項沒做</span>`
    : `<span class="ck-chk">${chk}</span>`;
  // 檢查通過的區域（今日）：沒有異常項才收成一行「N 項都完成（誰、幾點到幾點）」＋展開；有異常照樣全列，不藏起來
  const fold = !!(opt.fold && a.pass && !a.items.some(i => i.state === 'abn'));
  let rows;
  if (fold) {
    const by = [...new Set(a.items.filter(i => i.by).map(i => i.by.name))];
    const ats = a.items.filter(i => i.at).map(i => i.at).sort();
    const who = by.length > 3 ? `${by.slice(0, 2).join('、')} 等 ${by.length} 人` : by.join('、');
    const span = ats.length ? (hhmm(ats[0]) === hhmm(ats[ats.length - 1]) ? hhmm(ats[0]) : `${hhmm(ats[0])}–${hhmm(ats[ats.length - 1])}`) : '';
    const detail = [who, span].filter(Boolean).join(' ');
    const sum = `<li class="ck-item ck-sum done"><span class="ck-box" aria-hidden="true">✓</span><span class="ck-txt">${a.total} 項都完成${detail ? `<span class="by">${esc(detail)}</span>` : ''}</span>`
      + `<button type="button" class="ck-link" data-act="expand" data-area="${a.id}" aria-expanded="${opt.expanded ? 'true' : 'false'}">${opt.expanded ? '收合' : '展開'}</button></li>`;
    rows = sum + (opt.expanded ? a.items.map(i => itemHtml(a, i, opt)).join('') : '');
  } else rows = a.items.map(i => itemHtml(a, i, opt)).join('');
  const head = `<span class="main"><span class="nm">${esc(a.name)}</span><span class="ck-chip ${cls}">${esc(label)}</span>${a.iCheck ? '<span class="ck-mine">我檢查</span>' : ''}</span><span class="cnt">${a.done} / ${a.total}</span>${opt.tog ? '<span class="chev" aria-hidden="true">›</span>' : ''}`;
  return `<section class="ck-area st-${a.status}${opt.open ? ' open' : ''}${opt.tog ? ' tog' : ''}" data-area="${a.id}" data-shift="${opt.shift}" style="--o:${rankOf(a)}">
    ${opt.tog ? `<button type="button" class="ck-area-h" data-act="tog" aria-expanded="${opt.open ? 'true' : 'false'}">${head}</button>` : `<div class="ck-area-h">${head}</div>`}
    <div class="ck-pb" aria-hidden="true"><i style="width:${pctDone}%"></i></div>
    <ul class="ck-items">${rows}</ul><div class="ck-foot">${foot}</div></section>`;
}
function itemHtml(a, i, opt) {
  const st = i.state === 'done' ? 'done' : i.state === 'abn' ? 'abn' : '';
  const rejected = !!(i.rej && !st);
  const mark = st === 'done' ? '✓' : st === 'abn' ? '!' : '';
  const by = i.by ? `<span class="by">${esc(hhmm(i.at))} ${esc(i.by.name)}</span>` : '';
  const abn = st === 'abn' ? `<span class="abn">異常：${esc(i.note)}</span>` : '';
  const rej = rejected ? `<span class="rej">退回：${esc(i.rej.reason)}</span><span class="by">${esc(hhmm(i.rej.at))} ${esc(i.rej.name)} 退回</span>` : '';
  const ro = opt.readonly || !opt.role || !opt.role.tick;
  // 沒勾的項目（含被退回的）右邊直接放「異常」；已勾項目的次要動作在點下去的選單裡（取消勾選、改寫異常說明、改回完成、退回這一項）
  const abnBtn = !ro && !st && !a.pass ? `<button type="button" class="ck-abn" data-act="abn" data-item="${i.id}" aria-label="${esc(i.text)} 標異常">異常</button>` : '';
  return `<li class="ck-item ${st}${rejected ? ' rej' : ''}${opt.saving && opt.saving.has(opt.shift + '|' + i.id) ? ' saving' : ''}" data-item="${i.id}">
    <button type="button" class="ck-tap" data-act="tap" data-item="${i.id}"${ro ? ' disabled' : ''} aria-label="${esc(i.text)}${st === 'done' ? '（已完成）' : st === 'abn' ? '（異常）' : rejected ? '（被退回）' : ''}"><span class="ck-box" aria-hidden="true">${mark}</span>
      <span class="ck-txt">${esc(i.text)}${abn}${rej}${by}</span></button>${abnBtn}</li>`;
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
