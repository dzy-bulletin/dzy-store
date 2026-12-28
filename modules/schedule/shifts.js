// 自動排班「班別與設定」分頁：每店自己的班別（名稱、上下班、休息）、工作站別（名稱、顏色、排序、停用）、目標每工時營業額。
// 2026-12-15 改版（主管看過原型定案）：班別改成表格一行一班（顏色、代號、上下班、休息、工時、使用中開關、修改），按「修改」就在那一行展開編輯；
// 右欄放工作站清單與排班規則提醒。只改排版與操作方式：欄位、存檔送出的資料、刪除前先問 shiftUses、伺服器擋法與錯誤訊息都照舊。
import { esc, busy, confirmBox } from '../../js/ui.js';
import { S, call, load, hm } from './state.js';
import { shiftMinutes, breakOk, breakWarn, normSegs, segsOf, shiftCode, SEG_MAX } from './hours.js';
import { staleFixed } from './fixed.js';

let stNote = null;                                                   // 存站別後（畫面會重畫）要留給那一列的訊息：{ id, text }

const CN = ['一', '二', '三'];
const colorOf = (c) => (c && /^#[0-9A-Fa-f]{6}$/.test(c) ? c : null);

export function renderShifts(ctx) {
  const el = ctx.el, D = S.data;
  const note = stNote; stNote = null;
  const fixed = !!(ctx.session && ctx.session.schedMode === 'fixed');      // 央廚固定排班：只管班別時段（新增後到「固定班別」選用）；沒有營業額目標
  // 分段班（二段班、三段班）：第一段用原本的上班／下班／休息欄位，第二、三段在下面一行一段（hours.js normSegs）
  const seg1 = (s) => (s && s.segs ? s.segs[0] : s);
  const lbl = (i) => `第${CN[i]}段`;
  const segRow = (x, i) => `<div class="sh-seg" data-k="${i}"><b class="sh-segn">${lbl(i)}</b>
      <input type="time" class="g-start" value="${esc(x ? x.start : '17:00')}" aria-label="${lbl(i)}上班"><span class="sh-to" aria-hidden="true">–</span><input type="time" class="g-end" value="${esc(x ? x.end : '21:00')}" aria-label="${lbl(i)}下班">
      <label class="sh-bk">休息 <input type="number" min="0" max="600" class="g-break" value="${x ? x.break_min || 0 : 0}" aria-label="${lbl(i)}休息分鐘"> 分</label>
      <button type="button" class="g-del btn sm ghost">刪除這段</button></div>`;
  const brkOf = (s) => segsOf(s).reduce((a, x) => a + (x.break_min || 0), 0);
  const row = (s) => {
    const f1 = s ? seg1(s) : { start: '10:00', end: '19:00', break_min: 60 };
    const code = s ? shiftCode(s.name) : '';
    const brk = s ? brkOf(s) : 0;
    const colorIn = (s && colorOf(s.color)) || '#FFF4CC';
    return `<div class="sc-shift sh-row${s ? '' : ' editing sh-new'}" data-id="${esc(s ? s.id : '')}">
    <span class="sh-dot sh-v" ${s ? `style="background:${esc(colorIn)}"` : ''} aria-hidden="true"></span>
    <span class="sh-code sh-v"><b>${esc(code)}</b>${s && s.name !== code && s.name !== `${code}班` ? `<small>${esc(s.name)}</small>` : ''}</span>
    <span class="sh-time sh-v">${s ? segsOf(s).map((x) => `<span>${esc(x.start)}–${esc(x.end)}</span>`).join('') : ''}</span>
    <span class="sh-meta sh-v"><span class="sh-brk">${brk ? `${brk} 分` : '<i class="sh-d">—</i><i class="sh-m">0 分</i>'}</span><span class="sh-hrs">${s ? esc(hm(shiftMinutes(s))) : ''}</span></span>
    <input type="color" class="s-color sh-e" value="${esc(colorIn)}" aria-label="班別顏色（班表上的底色）">
    <input type="text" class="s-name sh-e" maxlength="12" value="${esc(s ? s.name : '')}" placeholder="班別名稱　例：早班" aria-label="班別名稱">
    <div class="sh-segs sh-e">
      <div class="sh-seg sh-seg1"><b class="sh-segn s-segn1" hidden>第一段</b>
        <input type="time" class="s-start" value="${esc(f1.start)}" aria-label="上班"><span class="sh-to" aria-hidden="true">–</span><input type="time" class="s-end" value="${esc(f1.end)}" aria-label="下班（早於上班＝隔天下班）">
        <label class="sh-bk">休息 <input type="number" min="0" max="600" class="s-break" value="${f1.break_min || 0}" aria-label="休息（分鐘）"> 分</label></div>
      <div class="sh-more">${s && s.segs ? s.segs.slice(1).map((x, i) => segRow(x, i + 1)).join('') : ''}</div>
      <div class="sh-foot"><button type="button" class="s-addseg btn sm ghost">＋ 加一段</button>
        <label class="sh-bk">排序 <input type="number" min="0" max="999" class="s-sort" value="${s ? s.sort : 0}" aria-label="排序"></label></div></div>
    <span class="sh-hnum sh-e s-hnum"></span>
    ${s ? `<label class="sh-swc"><span class="sh-swl">使用中</span><input type="checkbox" class="s-active sh-sw" role="switch" aria-label="${esc(code)} 使用中" ${s.active ? 'checked' : ''}></label>` : '<span class="sh-swc sh-nosw"></span>'}
    <span class="sh-act sh-v"><button type="button" class="sh-edit btn sm ghost" aria-expanded="false" aria-label="修改${esc(s ? s.name : '')}">修改</button></span>
    <span class="sh-act sh-e"><button type="button" class="s-save btn sm">${s ? '儲存' : '新增班別'}</button>${s ? '<button type="button" class="s-del btn sm ghost">刪除</button>' : ''}<button type="button" class="sh-cancel btn sm ghost">取消</button></span>
    <p class="sh-hint sh-e s-hours"></p>${s ? '' : '<p class="sh-hint sh-e sh-newhint">中間會離開的班：例 10:00–14:00 下班、17:00–21:00 再上，就填兩段。</p>'}
    <span class="s-msg okmsg sh-msg" role="status"></span></div>`;
  };

  // 工作站別（station-spec §7）：只停用不刪除；停用的灰字標「已停用」，選單不出現、已排的格子照樣顯示
  const stations = D.stations || [];
  const stRow = (x, i) => `<div class="sc-station sh-st${x && !x.active ? ' off' : ''}${x ? '' : ' editing sh-stnew'}" data-id="${esc(x ? x.id : '')}">
      <span class="sh-dot" style="background:${esc(colorOf(x && x.color) || '#5B6B7A')}" aria-hidden="true"></span>
      <span class="sh-stn">${x ? esc(x.name) : '新站別'}${x && !x.active ? ' <span class="tag">已停用</span>' : ''}</span>
      ${x ? `<span class="sh-stmv"><button type="button" class="st-up btn sm ghost" ${i === 0 ? 'disabled' : ''} aria-label="上移">↑</button><button type="button" class="st-down btn sm ghost" ${i === stations.length - 1 ? 'disabled' : ''} aria-label="下移">↓</button></span>
      <button type="button" class="st-edit btn sm ghost" aria-label="改名${esc(x.name)}">改名</button>
      <label class="sh-swc"><input type="checkbox" class="st-active sh-sw" role="switch" aria-label="${esc(x.name)} 使用中" ${x.active ? 'checked' : ''}></label>` : ''}
      <span class="sh-ste"><input type="text" class="st-name" maxlength="10" value="${esc(x ? x.name : '')}" placeholder="例：炒鍋" aria-label="站別名稱"><input type="color" class="st-color" value="${esc(colorOf(x && x.color) || '#5B6B7A')}" aria-label="顏色">
        <button type="button" class="st-save btn sm">${x ? '儲存' : '新增站別'}</button><button type="button" class="sh-cancel btn sm ghost">取消</button></span>
      <span class="st-msg okmsg sh-msg" role="status">${x && note && note.id === x.id ? esc(note.text) : ''}</span></div>`;

  // 排班規則提醒（原本兩大段說明文字改寫成這塊，意思不變）
  const restRule = '一個班沒排休息最多 6 小時，超過要有至少 30 分鐘休息；4～6 小時沒排休息會提醒（勞基法 §35：連續工作 4 小時要休息 30 分鐘，餐飲可依但書在工作時間內讓同仁輪流休息）。';
  const segRule = '二段班、三段班每一段各自算，中間離開的時間不算工時。';
  const tail = fixed ? '新增的班別會出現在「固定班別」與「央廚班表」的選單裡。已經用在今天以前班表的班別不能改時間，要換時間請新增一個班別，再到「固定班別」改選——改選後系統會自動重產他從明天起的平日班並送到 LINE。' : '班別只要用在已鎖定的班表（包含別家門市來支援），或被總部、央廚排在今天以前，就不能改上下班時間和休息分鐘；要換時間請新增一個班別。其他情況可以改，還沒鎖定的班表會跟著變。';
  const delNote = '還沒排進任何班表、也沒被設定用到的班別可以刪除；已經用過的班別不能刪（舊班表、LINE 班表與出勤核定要對照），不用的請取消「使用中」。';
  const nAct = D.shifts.filter((s) => s.active).length;

  el.innerHTML = `<div class="tab-tb"><span class="hint sh-sum" id="shSum">${D.shifts.length} 個班別・${nAct} 個使用中</span>
      <span class="sc-tb-r"><button type="button" class="btn" id="shAdd">＋ 新增班別</button></span></div>
    <div class="sh-wrap">
      <div class="card sh-tcard"><div class="sh-head" aria-hidden="true"><span>顏色</span><span>代號</span><span>上下班</span><span class="c">休息</span><span class="c">工時</span><span class="c">使用中</span><span></span></div>
        <div class="sh-rows" id="shRows">${D.shifts.length ? D.shifts.map(row).join('') : '<p class="hint sh-none" id="shNone">還沒有班別，按右上角「＋ 新增班別」建立。</p>'}</div></div>
      <div class="sh-side">
        <div class="card sh-stcard"><div class="sh-stbar"><h2>工作站</h2><button type="button" class="btn sm ghost" id="stAdd">＋ 新增</button></div>
          <div class="sh-stlist" id="stRows">${stations.map(stRow).join('')}</div>
          <p class="hint sh-sthint">每位同仁每個上班日站哪個工作站（例：炒鍋、外場、收銀、備料）。站別不能刪除，不用的請取消「使用中」：停用後選單不會出現、不再自動帶入，已排的班表照樣顯示。改站名或停用後，已鎖定的班表會自動重送 LINE。</p></div>
        <div class="card sh-rules"><h2>排班規則提醒</h2>
          <ul class="sh-rl" id="scShiftHint"><li><b>休息規定</b>　${restRule}</li><li><b>分段班</b>　${segRule}</li><li><b>改班別時間</b>　${tail}</li></ul>
          <ul class="sh-rl" id="scShiftDelHint"><li><b>被排過的班別不能刪</b>　${delNote}</li></ul></div>
        ${fixed ? '' : `<div class="card sh-ratio"><h2>每工時營業額目標</h2><p class="hint">班表上低於這個數字會標橘色。空白＝不比較。</p>
          <div class="row"><input type="number" min="0" id="cfgRatio" value="${D.cfg && D.cfg.ratio_target != null ? D.cfg.ratio_target : ''}" aria-label="每工時營業額目標"> 元
          <button type="button" class="btn" id="cfgSave">儲存</button><span id="cfgMsg" class="okmsg" role="status"></span></div></div>`}
      </div></div>`;

  // ---------- 班別：一行一班 ----------
  const wireShift = (c) => {
    const f = (s) => c.querySelector(s);
    const cur = D.shifts.find((x) => x.id === c.dataset.id) || null;
    const first = () => ({ start: f('.s-start').value, end: f('.s-end').value, break_min: Number(f('.s-break').value) || 0 });
    const segsIn = () => [...c.querySelectorAll('.sh-seg[data-k]')].map((r) => ({ start: r.querySelector('.g-start').value, end: r.querySelector('.g-end').value, break_min: Number(r.querySelector('.g-break').value) || 0 }));
    const paint = () => {
      const extra = segsIn(), multi = extra.length > 0;
      f('.s-start').setAttribute('aria-label', multi ? '第一段上班' : '上班');
      f('.s-end').setAttribute('aria-label', multi ? '第一段下班' : '下班（早於上班＝隔天下班）');
      f('.s-break').setAttribute('aria-label', multi ? '第一段休息（分鐘）' : '休息（分鐘）');
      f('.s-segn1').hidden = !multi;
      f('.s-addseg').hidden = extra.length >= SEG_MAX - 1;
      c.querySelectorAll('.sh-seg[data-k]').forEach((r, i) => { r.querySelector('.sh-segn').textContent = lbl(i + 1); });
      try {
        const sh = multi ? normSegs([first(), ...extra]) : first();
        f('.s-hours').textContent = `工時 ${hm(shiftMinutes(sh))} 小時` + (!breakOk(sh) ? (multi ? '（有一段超過 6 小時，那一段要休息 30 分鐘）' : '（超過 6 小時要休息 30 分鐘）') : breakWarn(sh) ? '（超過 4 小時沒排休息：請在上班時間內讓同仁輪流休息 30 分鐘）' : '');
        f('.s-hnum').textContent = hm(shiftMinutes(sh));
      } catch (e) { f('.s-hours').textContent = multi ? e.message.replace(/^時間格式要是 HH:MM：.*$/, '') : ''; f('.s-hnum').textContent = '—'; }
    };
    const wire = () => {
      c.querySelectorAll('input[type=time], input[type=number]').forEach((x) => { x.oninput = paint; });
      c.querySelectorAll('.g-del').forEach((b) => { b.onclick = () => { b.closest('.sh-seg').remove(); paint(); }; });
    };
    f('.s-addseg').onclick = () => {
      const n = c.querySelectorAll('.sh-seg[data-k]').length;
      if (n >= SEG_MAX - 1) return;
      f('.sh-more').insertAdjacentHTML('beforeend', segRow(null, n + 1));
      wire(); paint();
    };
    wire();
    paint();                                                         // 一打開就顯示工時與提醒
    const open = (on) => {
      c.classList.toggle('editing', on);
      f('.sh-edit').setAttribute('aria-expanded', String(on));
      if (on) { const n = f('.s-name'); if (n) n.focus({ preventScroll: true }); }
    };
    f('.sh-edit').onclick = () => open(true);
    // 取消：這一行換回剛讀進來的樣子（不動其他行正在編輯的內容）；新增列直接拿掉
    f('.sh-cancel').onclick = () => {
      if (!cur) { c.remove(); return; }
      const t = document.createElement('div'); t.innerHTML = row(cur);
      const n = t.firstElementChild; c.replaceWith(n); wireShift(n);
    };
    // 存檔：送出的資料跟原本一樣（欄位、順序、判斷）；回傳 true＝存好（畫面已重畫）
    const save = async () => {
      const extra = segsIn();
      const shift = { id: c.dataset.id || null, name: f('.s-name').value, start: f('.s-start').value, end: f('.s-end').value, break_min: Number(f('.s-break').value) || 0,
        ...(extra.length ? { segs: [first(), ...extra] } : {}),
        color: f('.s-color').value,   // 班別顏色：2026-11-03 Eason 改回三個班表都依班別上色（取代 10/12「不分顏色」、10/31「設定頁不顯示顏色」）
        sort: Number(f('.s-sort').value) || 0, active: f('.s-active') ? f('.s-active').checked : true };
      try {
        const r = await call('saveShift', { shift });
        staleFixed(); await load(); ctx.rerender();
        if (r && r.republished && r.republished.length) { const m = el.querySelector(`.sc-shift[data-id="${CSS.escape(r.id)}"] .s-msg`); if (m) m.textContent = `已重送 ${r.republished.join('、')} 到 LINE`; }
        return true;
      }
      catch (e) { const m = f('.s-msg'); m.className = 's-msg sh-msg err'; m.textContent = e.message; return false; }
    };
    f('.s-save').onclick = () => busy(f('.s-save'), save);
    // 使用中開關：直接存（等於原本勾選後按儲存）；存不進去就把開關推回去、訊息顯示在那一行
    if (f('.s-active')) f('.s-active').onchange = async (ev) => {
      const sw = ev.target, want = sw.checked; sw.disabled = true;
      const ok = await save();
      if (!ok && sw.isConnected) { sw.disabled = false; sw.checked = !want; }
    };
    // 刪除：先問伺服器用在哪裡；用過就直接說明（建議停用），沒用過才跳確認視窗
    if (f('.s-del')) f('.s-del').onclick = () => busy(f('.s-del'), async () => {
      const m = f('.s-msg');
      const err = (t) => { m.className = 's-msg sh-msg err'; m.textContent = t; };
      try {
        const r = await call('shiftUses', { id: c.dataset.id });
        if (r.uses && r.uses.length) return err(`不能刪除：這個班別已經用在 ${r.uses.join('；')}。不用的話請取消「使用中」再按儲存——停用後選單不會再出現，舊班表照樣顯示。`);
        if (!(await confirmBox(`刪除班別「${cur.name}」（${cur.start}–${cur.end}）？\n這個班別還沒排進任何班表，刪除後會從清單消失、不能復原；之後要用請重新新增。`, '刪除'))) return;
        await call('deleteShift', { id: c.dataset.id }); staleFixed(); await load(); ctx.rerender();
      } catch (e) { err(e.message); }
    });
  };
  el.querySelectorAll('.sc-shift').forEach(wireShift);
  // 「＋ 新增班別」：最上面開一行空白編輯列（已經開著就回到那一行）
  el.querySelector('#shAdd').onclick = () => {
    const open = el.querySelector('.sc-shift.sh-new');
    if (open) { open.querySelector('.s-name').focus(); return; }
    const none = el.querySelector('#shNone'); if (none) none.remove();
    const rows = el.querySelector('#shRows');
    rows.insertAdjacentHTML('afterbegin', row(null));
    const n = rows.firstElementChild; wireShift(n); n.querySelector('.s-name').focus();
  };

  // ---------- 工作站別 ----------
  const saveSt = async (x) => call('saveStation', { station: x });
  const wireStation = (c) => {
    const f = (s) => c.querySelector(s);
    const cur = stations.find((x) => x.id === c.dataset.id);
    const fail = (e) => { const m = f('.st-msg'); m.className = 'st-msg sh-msg err'; m.textContent = e.message; };
    const save = async () => {
      try {
        const r = await saveSt({ id: c.dataset.id || null, name: f('.st-name').value, color: f('.st-color').value, sort: cur ? cur.sort : stations.length + 1, active: f('.st-active') ? f('.st-active').checked : true });
        if (r && r.republished && r.republished.length) stNote = { id: r.id, text: `已重送 ${r.republished.join('、')} 到 LINE` };
        staleFixed(); await load(); ctx.rerender();
        return true;
      }
      catch (e) { fail(e); return false; }
    };
    f('.st-save').onclick = () => busy(f('.st-save'), save);
    if (f('.st-edit')) f('.st-edit').onclick = () => { c.classList.add('editing'); f('.st-name').focus({ preventScroll: true }); };
    f('.sh-cancel').onclick = () => {
      if (!cur) { c.remove(); return; }
      const t = document.createElement('div'); t.innerHTML = stRow(cur, stations.indexOf(cur));
      const n = t.firstElementChild; c.replaceWith(n); wireStation(n);
    };
    // 使用中開關：直接存（等於原本勾選後按儲存）
    if (f('.st-active')) f('.st-active').onchange = async (ev) => {
      const sw = ev.target, want = sw.checked; sw.disabled = true;
      const ok = await save();
      if (!ok && sw.isConnected) { sw.disabled = false; sw.checked = !want; }
    };
    // 上下移：把整張清單重新編號（1、2、3…）再交換這兩個，存有變的
    const move = (dir) => busy(f(dir > 0 ? '.st-down' : '.st-up'), async () => {
      const i = stations.indexOf(cur), j = i + dir;
      if (j < 0 || j >= stations.length) return;
      const order = stations.slice(); [order[i], order[j]] = [order[j], order[i]];
      try { for (const [k, x] of order.entries()) if (x.sort !== k + 1) await saveSt({ id: x.id, name: x.name, color: x.color, sort: k + 1, active: !!x.active }); staleFixed(); await load(); ctx.rerender(); }
      catch (e) { fail(e); }
    });
    if (f('.st-up')) { f('.st-up').onclick = () => move(-1); f('.st-down').onclick = () => move(1); }
  };
  el.querySelectorAll('.sc-station').forEach(wireStation);
  el.querySelector('#stAdd').onclick = () => {
    const open = el.querySelector('.sc-station[data-id=""]');
    if (open) { open.querySelector('.st-name').focus(); return; }
    const list = el.querySelector('#stRows');
    list.insertAdjacentHTML('afterbegin', stRow(null, -1));
    const n = list.firstElementChild; wireStation(n); n.querySelector('.st-name').focus();
  };

  if (fixed) return;
  el.querySelector('#cfgSave').onclick = () => busy(el.querySelector('#cfgSave'), async () => {
    const m = el.querySelector('#cfgMsg');
    try { const v = el.querySelector('#cfgRatio').value; await call('saveCfg', { ratio_target: v === '' ? null : Number(v) }); await load(); m.className = 'okmsg'; m.textContent = '已儲存'; }
    catch (e) { m.className = 'err'; m.textContent = e.message; }
  });
}
