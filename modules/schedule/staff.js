// 自動排班「同仁」分頁：身分（正職／計時，依日期生效）、目標工時、只能上的班、報到日、離職日、生日、手機、特休；不同班配對；帶入實際出勤。
// 姓名與在職從打卡名冊來（有打卡的店）。新同仁一律在這裡「新增同仁」（2026-10-11 合併出勤核定的新進同仁報到）：
// 有打卡的店由伺服器代建打卡帳號（addHire），沒有打卡的店用 local- 編號。不放任何薪資。
// 2026-12-15 改版（主管定案的原型）：列表一人一行，點一行右邊開編輯側板（四段：基本資料／身分／可上的班／排班偏好）；「＋ 新增同仁」在側板開；
// 帶入實際出勤、備案、舊版打卡連結收進「更多 ⋯」。只改畫面：欄位（class／id）、saveStaff／saveTerm 送出的資料與順序、錯誤訊息都沿用。
import { esc, busy, confirmBox } from '../../js/ui.js';
import { DZY_ORIGIN } from '../../js/config.js';
import { clockLink } from '../duty/calc.js';
import { S, call, load, canEdit } from './state.js';
import { getSession } from '../../js/auth.js';
import { termAt } from './rules.js';
import { leaveOf } from './calc.js';
import { shiftCode } from './hours.js';
import { termFromWarn, termLateInfo, termMd } from './termguard.js';
import { keptText, restoredBody, nameSkippedText } from './cleared.js';

export function renderStaff(ctx) {
  const el = ctx.el, D = S.data;
  const shifts = D.shifts.filter((s) => s.active);
  const stations = D.stations || [];                            // 預設站別（工作站別）：店裡沒有任何站別就不顯示這一欄
  const asOf = D.dates[0];
  const noClock = D.meta.clockAlias === null;
  const noDuty = !noClock && D.meta.dutyOn === false;          // 有打卡但沒開出勤核定：不同步名冊、不能帶入實際出勤、不能新增（要先開出勤核定）
  const viewOnly = !canEdit(ctx.session || getSession());      // 唯讀：側板是畫完之後才開的，index.js lockDown 管不到，這裡自己關掉
  // 班別在「班別與設定」停用後，同仁身分裡勾過的仍然有效（限班照算）：照樣列出、灰字標「已停用」，才看得到也取消得掉（2026-10-31 Eason）
  const pick = (ids) => D.shifts.filter((s) => s.active || ids.includes(s.id));
  // 班別代號按鈕：底下仍是原本的勾選框（class f-al／f-alh、值＝班別 id），只換外觀；選取＝勾選
  const chk = (cls, s, ids) => `<label class="sc-chip${s.active ? '' : ' sc-off'}" title="${esc(s.name)}${s.active ? '' : '（已停用）'}"><input type="checkbox" class="${cls}" value="${esc(s.id)}" ${ids.includes(s.id) ? 'checked' : ''}><span class="sc-cv">${esc(shiftCode(s.name))}${s.active ? '' : '<small>（已停用）</small>'}</span></label>`;
  const deadNote = (ids) => (ids.length && !ids.some((id) => (D.shifts.find((s) => s.id === id) || {}).active)
    ? '<p class="err sc-deadal">勾的班都已停用，自動排班排不到他：請改勾使用中的班，或全部取消勾選</p>' : '');
  const pairs = D.pairs;
  // 離職同仁（離職日＝最後上班日已過；名冊 active=false 同步時也是寫成昨天）收到最下方、預設收合；離職日還沒到的仍算在職留在上面
  const isLeft = (st) => !!st.leave_date && st.leave_date < D.today;
  const onJob = D.staff.filter((st) => !isLeft(st)), gone = D.staff.filter(isLeft);
  const nameOf = (e) => (D.staff.find((s) => s.emp_id === e) || {}).name || e;
  const person = (emp) => D.staff.find((s) => s.emp_id === emp);
  // 期中才報到的人，身分通常從報到日起算：要用報到日去找，不然期首那天找不到、卡片誤標「還沒設正職或計時」（2026-10-27 沈小明：10/12 報到、身分 10/12 起，看 T00＝10/4 起時被誤標）
  const effOf = (st) => termAt(D.terms, st.emp_id, st.hire_date && st.hire_date > asOf ? st.hire_date : asOf) || {};
  const slash = (d) => String(d).replace(/-/g, '/');
  const hoursOf = (t) => (t.target_min != null ? Math.round(t.target_min / 60) : t.kind === 'ft' ? 160 : null);     // 正職沒填＝預設 160（同欄位提示、rules.js）
  const kindOf = (t) => (t.kind === 'ft' ? '正職・四週變形' : t.kind === 'pt' ? `計時${t.week_min != null ? '・每週 ' + Math.round(t.week_min / 60) : ''}` : '—');
  const stationName = (id) => { const x = stations.find((y) => y.id === id); return x ? x.name : ''; };
  const awayTag = (st) => (st.ext === 'away' ? `<span class="tag sc-away" title="班表只在主要單位：這裡不能排他，要來這家上班請在那邊選這家的班別">支援・班表在${esc((st.away && st.away.name) || '主要單位')}</span>` : '');

  // ---- 列表：一人一行（電腦：同仁／身分／目標工時／可上的班／順位／預設站／標籤；手機：姓名、身分、目標工時、可上幾個班）----
  const row = (st) => {
    const t = effOf(st);
    const al = (t.allowed_shifts || []).length, alh = (t.allowed_shifts_hol || []).length;
    const hrs0 = hoursOf(t);
    const late = termLateInfo(st, D.terms, D.dates);
    const tags = `${awayTag(st)}${st.leave_date ? `<span class="tag">${esc(st.leave_date)} 離職</span>` : ''}${!t.kind ? `<span class="tag sc-tw">${late ? esc(late.tag) : '還沒設身分'}</span>` : ''}${!st.hire_date && !st.leave_date ? '<span class="tag sc-tw">還沒填報到日期</span>' : ''}${t.kind === 'pt' && t.backup ? '<span class="tag sc-ti">備援</span>' : ''}`;
    return `<div class="sc-srow${isLeft(st) ? ' gone' : ''}" role="button" tabindex="0" data-emp="${esc(st.emp_id)}" aria-expanded="false">
      <div class="c-nm"><b class="sc-sname">${esc(st.name)}</b><small>${esc(st.emp_id)}${st.hire_date ? '・報到 ' + esc(slash(st.hire_date)) : ''}</small></div>
      <div class="c-kd">${esc(kindOf(t))}</div>
      <div class="c-tg">${hrs0 == null ? '—' : `<b>${hrs0}</b><span class="u"> 小時</span>`}</div>
      <div class="c-sh" title="平日${al ? ' ' + al + ' 個班' : '全部'}；假日${alh ? ' ' + alh + ' 個班' : '同平日'}">${al ? al + ' 個班' : '全部'}${alh ? `<small>・假日 ${alh}</small>` : ''}</div>
      <div class="c-pr">${st.prio != null ? esc(st.prio) : '—'}</div>
      <div class="c-st">${esc(stationName(st.default_station) || '—')}</div>
      <div class="c-tags">${tags}</div></div>`;
  };

  // ---- 右邊編輯欄：點一行開，四段 ----
  const termLabel = (x) => `${x.from_date <= '2026-10-04' ? '一開始' : x.from_date + ' 起'}：${x.kind === 'ft' ? '正職' : '兼職（計時）'}${x.kind === 'pt' && x.backup ? '・備援（排不開才排）' : ''}${(x.allowed_shifts || []).length ? '・平日只上指定班別' : ''}${(x.allowed_shifts_hol || []).length ? '・假日只上指定班別' : ''}`;
  const chipLabel = (x) => {
    const d = x.from_date <= '2026-10-04' ? '一開始' : `${x.from_date.slice(0, 4) !== String(asOf).slice(0, 4) ? x.from_date.slice(0, 4) + '/' : ''}${+x.from_date.slice(5, 7)}/${+x.from_date.slice(8, 10)} 起`;
    return `${d} ${x.kind === 'ft' ? '正職' : '計時'}${x.kind === 'pt' && x.backup ? '・備援' : ''}`;
  };
  const editHtml = (st) => {
    const eff = effOf(st);
    const late = termLateInfo(st, D.terms, D.dates);       // 最早那筆身分開始日晚於報到日：紅字講清楚怎麼修
    // 同一人可以有好幾筆身分設定（依日期生效）：按鈕選哪一筆就編哪一筆；預設是這期生效的那筆（2026-10-28 Eason）
    const list = D.terms[st.emp_id] || [];
    let sel = (S.termSel || {})[st.emp_id] || eff.from_date || '';
    if (list.length && sel !== '__new' && !list.some((x) => x.from_date === sel)) sel = eff.from_date || list[0].from_date;
    const isNew = sel === '__new';
    // 標題的標籤（還沒設身分、備援）一律看「這期生效」那筆，不跟著選到的那筆跑（2026-10-28 Eason）
    const t = isNew ? Object.assign({}, eff, { from_date: null }) : (list.find((x) => x.from_date === sel) || eff);
    const lv = st.hire_date ? leaveOf(t, st.hire_date, D.today) : null;
    const lvTxt = !lv ? '填報到日期後顯示' : lv.days == null ? `${lv.hours} 小時（照工時比例）` : `${lv.days} 天`;
    const allowed = t.allowed_shifts || [], allowedHol = t.allowed_shifts_hol || [];
    const hist = list.length ? `<div class="sc-chips sc-terms" role="group" aria-label="身分設定（依日期生效，選一筆來看或修改）">${list.map((x) => `<button type="button" class="sc-chip sc-cv sc-tchip${x.from_date === sel ? ' on' : ''}${x === eff ? ' eff' : ''}" data-from="${esc(x.from_date)}" aria-pressed="${x.from_date === sel}" title="${esc(termLabel(x))}${x === eff ? '（這期生效）' : ''}">${esc(chipLabel(x))}</button>`).join('')}<button type="button" class="sc-chip sc-cv sc-tchip sc-tnew${isNew ? ' on' : ''}" data-from="__new" aria-pressed="${isNew}">＋ 新增一筆</button></div>${isNew ? '<p class="hint">新增一筆：請在「身分從哪天開始」填日期，那天起改用下面的設定，之前照舊。</p>' : ''}` : '';
    const showDel = list.length > 1 && !isNew && sel !== list[0].from_date;
    const stOpts = stations.filter((x) => x.active || x.id === st.default_station).map((x) => `<option value="${esc(x.id)}" ${x.id === st.default_station ? 'selected' : ''}>${esc(x.name)}${x.active ? '' : '（已停用）'}</option>`).join('');
    return `<div class="sc-staff" data-emp="${esc(st.emp_id)}" data-sel="${esc(sel)}">
      <div class="sc-ph"><h3>${esc(st.name)}</h3><span class="hint">${esc(st.emp_id)}</span>${awayTag(st)}${st.leave_date ? `<span class="tag">${esc(st.leave_date)} 離職</span>` : ''}${!eff.kind ? `<span class="tag bad">${late ? esc(late.tag) : '還沒設正職或計時'}</span>` : ''}${!st.hire_date && !st.leave_date ? '<span class="tag bad">還沒填報到日期</span>' : ''}${eff.kind === 'pt' && eff.backup ? '<span class="tag sc-ti">備援</span>' : ''}<span class="sc-x" role="button" tabindex="0" aria-label="關閉">✕</span></div>
      <div class="sc-pb">
        <section class="sc-sec"><h4>基本資料</h4><div class="sc-f2">
          <label class="sc-fl"><span>報到日期</span><input type="date" class="f-hire" value="${esc(st.hire_date || '')}"></label>
          <label class="sc-fl"><span>離職日期</span><input type="date" class="f-leave" value="${esc(st.leave_date || '')}"></label>
          <label class="sc-fl"><span>生日</span><input type="date" class="f-bday" value="${esc(st.birthday || '')}"></label>
          <label class="sc-fl"><span>手機</span><input type="tel" class="f-phone" value="${esc(st.phone || '')}" maxlength="20"></label></div></section>
        <section class="sc-sec"><h4>身分（依日期生效）</h4>
          ${late ? `<p class="err sc-late" role="alert">${esc(late.text)}</p>` : ''}
          ${hist}
          <div class="sc-f2">
            <label class="sc-fl"><span>身分</span><select class="f-kind"><option value="">請選擇</option><option value="ft" ${t.kind === 'ft' ? 'selected' : ''}>正職（四週變形）</option><option value="pt" ${t.kind === 'pt' ? 'selected' : ''}>計時（每週一例一休）</option></select></label>
            <label class="sc-fl"><span>每期目標工時（小時）</span><input type="number" min="0" max="300" class="f-target" value="${t.target_min != null ? Math.round(t.target_min / 60) : ''}" placeholder="正職預設 160"></label>
            <label class="sc-fl"><span>計時：契約每週工時（小時）</span><input type="number" min="0" max="60" class="f-week" value="${t.week_min != null ? Math.round(t.week_min / 60) : ''}"></label>
            <label class="sc-fl"><span>身分從哪天開始</span><input type="date" class="f-from" value="${esc(t.from_date && t.from_date > '2026-10-04' ? t.from_date : '')}"${list.length && !isNew ? ' readonly title="要換日期：按「＋ 新增一筆」新增一筆，再刪掉這筆"' : ''} placeholder="空白＝一直都是"></label></div>
          <label class="sc-chk"><input type="checkbox" class="f-same" ${t.same_days ? 'checked' : ''}> 計時但每週上班天數跟正職一樣（特休給完整天數）</label>
          <label class="sc-chk f-bkbox"${t.kind === 'pt' ? '' : ' hidden'}><input type="checkbox" class="f-bk" ${t.kind === 'pt' && t.backup ? 'checked' : ''}> 備援：其他同仁都排不開才排他（只限計時；自動排班先不排他，哪天缺人才叫他補）</label>
          <p class="hint sc-lv">特休：${lvTxt}</p>
          ${showDel ? '<div class="row"><button type="button" class="btn sm ghost f-tdel">刪除這筆</button></div>' : ''}</section>
        <section class="sc-sec"><h4>可上的班<small>都不選＝全部</small></h4>
          <p class="sc-sub">平日</p><div class="sc-chips">${pick(allowed).map((s) => chk('f-al', s, allowed)).join('')}</div>${deadNote(allowed)}
          <p class="sc-sub">假日<small>六日、國定假日、補假；都不選＝跟平日一樣</small></p><div class="sc-chips">${pick(allowedHol).map((s) => chk('f-alh', s, allowedHol)).join('')}</div>${deadNote(allowedHol)}</section>
        <section class="sc-sec"><h4>排班偏好</h4><div class="sc-f2">
          <label class="sc-fl"><span>排班順位（1 最優先，空白＝不設）</span><input type="number" min="1" max="99" step="1" class="f-prio" value="${st.prio != null ? esc(st.prio) : ''}"></label>
          <label class="sc-fl"><span>優先班別（順位前面的人先拿到）</span><select class="f-pref"><option value="">不設</option>${D.shifts.filter((x) => x.active || x.id === st.pref_shift).map((x) => `<option value="${esc(x.id)}" ${x.id === st.pref_shift ? 'selected' : ''}>${esc(x.name)}${x.active ? '' : '（已停用）'}</option>`).join('')}</select></label>
          ${stations.length ? `<label class="sc-fl"><span>預設站別（新排的上班日自動帶入，班表上可以再改）</span><select class="f-dst"><option value="">不設</option>${stOpts}</select></label>` : ''}</div></section>
      </div>
      <div class="sc-pf"><div class="row"><button type="button" class="btn f-save">儲存</button><button type="button" class="btn ghost f-cancel">取消</button></div><span class="f-msg okmsg" role="status"></span></div></div>`;
  };

  // ---- 右邊編輯欄：新增同仁（表單照原本欄位）----
  const addHtml = () => `<div id="hiCard">
      <div class="sc-ph"><h3>新增同仁</h3><span class="sc-x" role="button" tabindex="0" aria-label="關閉">✕</span></div>
      <div class="sc-pb">
        <div class="row"><a class="btn" id="hiDzy" href="${DZY_ORIGIN}/#/staff" target="_blank" rel="noopener">到管理系統新增（建議）</a></div>
        <p class="hint">新同仁請在管理系統新增，會同時建好打卡帳號與管理系統帳號，本人當天就能認領。</p>
        <details class="fb-box" id="hiFallback"${S.hiOpen ? ' open' : ''}><summary>管理系統連不上時才用（備案）</summary>
        <div class="note warn mt" id="hiWarn">這裡新增只會建打卡帳號；新人要等總部在管理系統建檔後才能認領帳號，請事後通知總部。</div>
        <p class="hint">${noClock ? '填好按「新增同仁」就會出現在下面的清單。' : '填好按「新增同仁」，系統會<b>同時在打卡系統建立他的帳號</b>，不用再到「出勤核定 › 員工名冊」做一次。'}報到日之前不會排到他。</p>
        <div class="sc-f2">
          <label class="sc-fl"><span>姓名（全名）</span><input type="text" id="hiName" maxlength="20" autocomplete="off"></label>
          <label class="sc-fl"><span>報到日期（必填）</span><input type="date" id="hiHire"></label>
          <label class="sc-fl"><span>身分</span><select id="hiKind"><option value="">請選擇</option><option value="ft">正職（四週變形）</option><option value="pt">計時（每週一例一休）</option></select></label>
          <label class="sc-fl"><span>每期目標工時（小時）</span><input type="number" min="0" max="300" id="hiTarget" placeholder="正職預設 160"></label>
          <label class="sc-fl"><span>計時：契約每週工時（小時）</span><input type="number" min="0" max="60" id="hiWeek"></label>
          <label class="sc-fl"><span>生日</span><input type="date" id="hiBday"></label>
          <label class="sc-fl"><span>手機</span><input type="tel" id="hiPhone" maxlength="20"></label></div>
        <label class="sc-chk"><input type="checkbox" id="hiSame"> 計時但每週上班天數跟正職一樣（特休給完整天數）</label>
        <label class="sc-chk" id="hiBkBox" hidden><input type="checkbox" id="hiBk"> 備援：其他同仁都排不開才排他（只限計時）</label>
        <p class="sc-sub">平日只能上的班<small>都不選＝每班都能上</small></p><div class="sc-chips">${shifts.map((s) => `<label class="sc-chip"><input type="checkbox" class="hi-al" value="${esc(s.id)}"><span class="sc-cv">${esc(shiftCode(s.name))}</span></label>`).join('')}</div>
        <p class="sc-sub">假日只能上的班<small>六日、國定假日、補假；都不選＝跟平日一樣</small></p><div class="sc-chips">${shifts.map((s) => `<label class="sc-chip"><input type="checkbox" class="hi-alh" value="${esc(s.id)}"><span class="sc-cv">${esc(shiftCode(s.name))}</span></label>`).join('')}</div>
        <div class="row mt"><button type="button" class="btn" id="hiAdd">新增同仁</button><button type="button" class="btn ghost" id="hiCancel">取消</button></div>
        <div id="hiMsg" class="okmsg" role="status"></div></details>
      </div></div>`;

  const staffMsg = S.staffMsg; S.staffMsg = '';
  // 新增後有沒有對上管理系統的同仁名單（伺服器回 staff_link）：沒對上的人主管在考勤核定看不到，要講清楚下一步
  const hireLinkNote = (x) => {
    const go = `<a href="${DZY_ORIGIN}/#/staff" target="_blank" rel="noopener">管理系統「同仁名單」</a>`;
    if (x.staffLink === 'linked') return '<br><span id="hiLinkNote" data-link="linked">也對上管理系統的同仁名單了，主管可以在考勤核定看到他。</span>';
    if (x.staffLink === 'not_found') return `<div class="note warn mt" id="hiLinkNote" data-link="not_found"><b>還差一步：同仁名單沒有「${esc(x.name)}」。</b>請到${go}新增他（姓名打一樣、單位選這家店），系統會自動接上剛建好的打卡帳號。沒做之前，主管在考勤核定看不到他、不能核定時數。</div>`;
    if (x.staffLink === 'review') return `<div class="note warn mt" id="hiLinkNote" data-link="review"><b>還差一步：請通知總部確認打卡對照。</b>同仁名單有同名的「${esc(x.name)}」，但系統不能確定是同一個人（例如單位不同、同名兩位以上、或他是主管職）。總部在管理系統「打卡對照」確認之前，主管在考勤核定看不到他、不能核定時數。</div>`;
    if (x.staffLink === 'unknown') return `<div class="note warn mt" id="hiLinkNote" data-link="unknown"><b>還差一步：管理系統沒有回應，還不知道有沒有對上同仁名單。</b>請晚點到${go}看有沒有「${esc(x.name)}」：沒有就新增他；已經有的話請通知總部確認打卡對照。沒對上之前，主管在考勤核定看不到他、不能核定時數。</div>`;
    return '<br>這是備案新增：請通知總部到管理系統把他建檔，他才能認領管理系統帳號。';
  };
  const hired = S.hireResult; S.hireResult = null;
  const hiredHtml = !hired ? '' : `<div class="card sc-hidone"><div class="okmsg" id="hiDone" role="status">✓ 已新增 <b>${esc(hired.name)}</b>（編號 ${esc(hired.emp_id)}）${hired.clock ? '，打卡帳號也建好了。請他打開 LINE「鼎兆元打卡」，第一次打卡時<b>人在店裡</b>、輸入全名綁定。' : '。'}
      ${hireLinkNote(hired)}
      <br>接著：這一期還沒鎖定就到「班表」按自動排班；已經鎖定要先解除鎖定（LINE 上那一期會暫時撤下）→ 自動排班 → 沒有紅字再鎖定。${hired.link ? '<br>舊版專屬打卡連結（沒用 LINE 打卡的人才需要）在右上角「更多 ⋯」裡。' : ''}</div></div>`;
  const linkItem = hired && hired.link ? `<details class="sc-mi-d" id="hiLinkBox"><summary>舊版專屬打卡連結（沒用 LINE 打卡的人才需要）</summary><p class="hint">用 Safari 開 → 加入主畫面，以後都從主畫面進。</p><span class="du-link" id="hiLink">${esc(hired.link)}</span> <button type="button" class="btn sm ghost" id="hiCopy">複製連結</button></details>` : '';
  const hintTxt = noClock ? '這家店沒有打卡系統，同仁只存在排班裡。' : noDuty ? '這家店還沒開通「出勤核定」，同仁名單不會跟打卡系統同步，也不能新增同仁；需要的話請管理者開通。' : '姓名與在職跟打卡系統的名冊同步（以打卡的員工編號對人）。';
  const nostCls = stations.length ? '' : ' nost';

  el.innerHTML = `<div class="sc-stf">
  <div class="tab-tb" id="stTb"><span class="hint sc-tb-n">在職 ${onJob.length} 人</span>
    <div class="sc-tb-r">
      <div class="st-more"><button type="button" class="btn ghost" id="stMore" aria-haspopup="true" aria-expanded="false">更多 ⋯${linkItem ? '<i class="sc-dot" aria-hidden="true"></i>' : ''}</button>
        <div class="st-menu" id="stMenu" hidden>
          ${noClock || noDuty ? '' : `<div class="st-mi"><button type="button" id="stActuals">帶入 10/19–10/31 實際出勤</button><span class="hint">11 月第一期要接著算連續上班天數與換班間隔，排之前按一次。</span></div>`}
          <div class="st-mi"><button type="button" id="stBackup">管理系統連不上時才用（備案）</button></div>
          ${linkItem ? `<div class="st-mi">${linkItem}</div>` : ''}</div></div>
      <button type="button" class="btn" id="stAdd">＋ 新增同仁</button></div></div>
  <div id="stMsg" class="okmsg" role="status">${esc(staffMsg || '')}</div>
  ${hiredHtml}
  <div class="st-sw" id="stWrap">
    <div class="card sc-slist${nostCls}">
      <div class="sc-sh" aria-hidden="true"><span class="c-nm">同仁</span><span class="c-kd">身分</span><span class="c-tg">目標工時</span><span class="c-sh">可上的班</span><span class="c-pr">順位</span><span class="c-st">預設站</span><span class="c-tags"></span></div>
      ${onJob.length ? onJob.map(row).join('') : '<p class="hint sc-empty">目前沒有在職同仁。</p>'}
      ${gone.length ? `<details class="sc-left" id="stLeft"${S.leftOpen ? ' open' : ''}><summary>離職同仁 ${gone.length} 人</summary>${gone.map(row).join('')}</details>` : ''}
      <p class="hint sc-sthint">${hintTxt}每個人都要設定正職或計時、填報到日期才能排班。</p></div>
    <aside class="card sc-pane" id="stPane" tabindex="-1" aria-label="同仁編輯欄" hidden></aside></div>
  <div class="sc-scrim" id="stScrim" hidden></div>
  <div class="card"><h2>不要排在同一班的兩個人</h2>
    <div class="row"><select id="prA" aria-label="第一個人">${D.staff.map((s) => `<option value="${esc(s.emp_id)}">${esc(s.name)}</option>`).join('')}</select>
    <select id="prB" aria-label="第二個人">${D.staff.map((s, i) => `<option value="${esc(s.emp_id)}" ${i === 1 ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
    <button type="button" class="btn" id="prAdd">加入</button></div>
    <div class="mt">${pairs.length ? pairs.map((p, i) => `<div class="du-item"><span class="du-item-body">${esc(nameOf(p[0]))} ／ ${esc(nameOf(p[1]))}</span><button type="button" class="btn sm ghost pr-del" data-i="${i}">移除</button></div>`).join('') : '<p class="hint">目前沒有設定。</p>'}</div>
    <div id="prMsg" class="okmsg" role="status"></div></div></div>`;

  const q = (s) => el.querySelector(s);
  const say = (box, t, bad) => { box.className = (box.classList.contains('f-msg') ? 'f-msg ' : '') + (bad ? 'err' : 'okmsg'); box.textContent = t; };
  const hrs = (v) => (v === '' ? null : Math.round(Number(v) * 60));

  // ---- 側板：開、關、重畫（在原地畫，不整頁重載；存檔後才整頁重畫）----
  const pane = q('#stPane'), wrap = q('#stWrap'), scrim = q('#stScrim');
  const lockPane = () => pane.querySelectorAll('input, select, textarea, button').forEach((x) => { x.disabled = true; if (x.tagName === 'BUTTON' && x.classList.contains('btn')) x.hidden = true; });
  function paintPane() {
    if (S.stOpen && !person(S.stOpen)) S.stOpen = null;
    const open = !!(S.stAdd || S.stOpen);
    wrap.classList.toggle('has-pane', open); pane.hidden = !open; scrim.hidden = !open;
    el.querySelectorAll('.sc-srow').forEach((r) => { const on = !S.stAdd && r.dataset.emp === S.stOpen; r.classList.toggle('on', on); r.setAttribute('aria-expanded', String(on)); });
    if (!open) { pane.innerHTML = ''; return; }
    if (S.stAdd) { pane.innerHTML = addHtml(); bindAdd(); } else { pane.innerHTML = editHtml(person(S.stOpen)); bindEdit(pane.querySelector('.sc-staff'), person(S.stOpen)); }
    pane.querySelector('.sc-x').onclick = closePane;
    pane.querySelector('.sc-x').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); closePane(); } };
    if (viewOnly) lockPane();
  }
  function closePane() {
    const emp = S.stOpen;
    S.stOpen = null; S.stAdd = false; paintPane();
    const r = emp && [...el.querySelectorAll('.sc-srow')].find((x) => x.dataset.emp === emp);
    if (r && r.offsetParent) r.focus({ preventScroll: true });
  }
  function openEmp(emp) { S.stOpen = emp; S.stAdd = false; paintPane(); pane.focus({ preventScroll: true }); }
  function openAdd(fallbackOpen) {
    S.stOpen = null; S.stAdd = true; if (fallbackOpen) S.hiOpen = true; paintPane();
    pane.focus({ preventScroll: true });
    if (fallbackOpen && pane.querySelector('#hiName')) pane.querySelector('#hiName').focus();
  }
  el.querySelectorAll('.sc-srow').forEach((r) => {
    r.onclick = () => openEmp(r.dataset.emp);
    r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEmp(r.dataset.emp); } };
  });
  scrim.onclick = closePane;

  // ---- 工具列：更多 ⋯ 選單、＋ 新增同仁 ----
  const menu = q('#stMenu'), more = q('#stMore');
  const setMenu = (on) => { menu.hidden = !on; more.setAttribute('aria-expanded', String(on)); };
  more.onclick = () => setMenu(menu.hidden);
  q('#stAdd').onclick = () => { setMenu(false); openAdd(false); };
  q('#stBackup').onclick = () => { setMenu(false); openAdd(true); };
  if (S.stOff) S.stOff();       // 上一次畫面留下的全頁監聽先拿掉
  const onDoc = (e) => { if (!el.isConnected) return off(); if (!menu.hidden && !e.target.closest('.st-more')) setMenu(false); };
  const onKey = (e) => {
    if (!el.isConnected) return off();
    if (e.key !== 'Escape' || document.querySelector('.modal-bg')) return;
    if (!menu.hidden) { setMenu(false); more.focus(); } else if (S.stOpen || S.stAdd) closePane();
  };
  const onHash = () => { S.stOpen = null; S.stAdd = false; off(); };     // 離開這個分頁：下次回來側板是關的
  const off = () => { document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onKey); window.removeEventListener('hashchange', onHash); S.stOff = null; };
  document.addEventListener('click', onDoc); document.addEventListener('keydown', onKey); window.addEventListener('hashchange', onHash); S.stOff = off;

  // ---- 編輯欄：一個人 ----
  function bindEdit(c, st) {
    const emp = st.emp_id, list = D.terms[emp] || [], sel = c.dataset.sel;
    const f = (s) => c.querySelector(s);
    f('.f-kind').onchange = () => { f('.f-bkbox').hidden = f('.f-kind').value !== 'pt'; };   // 備援只限計時
    c.querySelectorAll('.sc-tchip').forEach((b) => { b.onclick = () => { S.termSel = S.termSel || {}; S.termSel[emp] = b.dataset.from; paintPane(); }; });
    f('.f-cancel').onclick = closePane;
    if (f('.f-tdel')) f('.f-tdel').onclick = () => busy(f('.f-tdel'), async () => {
      const from = sel, x = list.find((y) => y.from_date === from), eff = effOf(st);
      if (!(await confirmBox(`刪除「${termLabel(x)}${x === eff ? '（這期生效）' : ''}」這筆身分設定？\n刪掉後那段日子改用前一筆的設定。`, '刪除'))) return;
      try { await call('deleteTerm', { emp_id: emp, from_date: from }); S.termSel = S.termSel || {}; delete S.termSel[emp]; await load(); ctx.rerender(); }
      catch (e) { say(f('.f-msg'), e.message, true); }
    });
    f('.f-save').onclick = () => busy(f('.f-save'), async () => {
      try {
        const newTerm = list.length > 0 && sel === '__new';
        if (newTerm && !f('.f-from').value) { say(f('.f-msg'), '新增一筆身分設定：請填「身分從哪天開始」', true); f('.f-from').focus(); return; }
        // 防呆（2026-12-21）：這筆會是最早那筆身分、開始日又晚於報到日 → 報到日到開始日前一天沒有身分；先講清楚再存。
        // 既有最早那筆重存（開始日唯讀）只在這次改了報到日才提醒，不然每次存都跳；沒選身分（kind 空）不存身分，不提醒
        if (f('.f-kind').value && (list.length === 0 || newTerm || f('.f-hire').value !== (st.hire_date || ''))) {
          const w = termFromWarn({ hire: f('.f-hire').value || null, from: list.length > 0 && !newTerm ? sel : (f('.f-from').value || null), terms: list, editing: list.length > 0 && !newTerm ? sel : null });
          if (w && !(await confirmBox(w.text, `確定從 ${termMd(w.from)} 開始`))) { f('.f-from').focus(); return; }
        }
        const savedR = await call('saveStaff', { staff: { emp_id: emp, hire_date: f('.f-hire').value || null, leave_date: f('.f-leave').value || null, birthday: f('.f-bday').value || null, phone: f('.f-phone').value || null, ...(f('.f-dst') ? { default_station: f('.f-dst').value || null } : {}),
          prio: f('.f-prio').value === '' ? null : Number(f('.f-prio').value), pref_shift: f('.f-pref').value || null } });
        const kind = f('.f-kind').value;
        // 既有那筆：開始日不能在這裡改（改了等於新增一筆、舊的還在，Codex 審查），一律存回選到的那筆
        const fromDate = list.length > 0 && !newTerm ? sel : (f('.f-from').value || null);
        try {
          if (kind) await call('saveTerm', { term: { emp_id: emp, from_date: fromDate, kind, target_min: hrs(f('.f-target').value), week_min: hrs(f('.f-week').value), same_days: f('.f-same').checked, allowed_shifts: [...c.querySelectorAll('.f-al:checked')].map((x) => x.value),
          allowed_shifts_hol: [...c.querySelectorAll('.f-alh:checked')].map((x) => x.value), backup: kind === 'pt' && f('.f-bk').checked } });
        } catch (e) { throw new Error(`排班順位、報到日等已存；身分設定沒存：${e.message}`); }   // 兩段存檔不是一次完成，講清楚哪些已存（Codex 審查）
        // 沒選身分：其他欄位照存，但要講清楚身分還沒存（2026-10-27 沈小明：紅標還在、又沒提示，看起來像存失敗）
        if (kind) { S.termSel = S.termSel || {}; S.termSel[emp] = fromDate || undefined; }
        const filledTxt = savedR && savedR.station_filled ? `，${savedR.station_filled} 個還沒選站的上班日已帶入預設站別` : '';   // 換預設站別時伺服器一起帶入（2026-10-31）
        const clearedTxt = savedR && savedR.cleared ? `，不在職日子還沒發布的班已清掉 ${savedR.cleared} 格` : '';   // 改了報到日／離職日，伺服器一起清（2026-11-27）
        const keptTxt = savedR && savedR.kept_today ? `，${keptText(savedR.kept_today)}` : '';   // 今天已打卡：今天那格沒清，C6 還會提醒
        const backTxt = (savedR && savedR.restored ? `，${restoredBody(savedR.restored)}` : '')   // 又變成在職的日子：先前清掉的班放回去（2026-12-27）
          + (savedR && savedR.name_skipped ? `，${nameSkippedText(savedR.name_skipped)}` : '');   // 換了人所以沒放回：不要只顯示「已儲存」（2026-12-28）
        S.staffSaved = { emp, bad: !kind, text: kind ? '✓ 已儲存' + filledTxt + clearedTxt + keptTxt + backTxt : `報到日、生日等資料已存${backTxt}。身分還沒設定：請在「身分」選正職或計時再按一次儲存，才排得進班表（開始日期可空白＝一直都是）。` };
        await load(); ctx.rerender();
      } catch (e) { say(f('.f-msg'), e.message, true); }
    });
  }
  // 存檔後整頁重畫：側板開在同一個人、顯示存檔結果；沒選身分就把游標帶到「身分」
  paintPane();
  const saved = S.staffSaved; S.staffSaved = null;
  const sc = saved && pane.querySelector('.sc-staff[data-emp="' + saved.emp + '"]');
  if (sc) {
    say(sc.querySelector('.f-msg'), saved.text, saved.bad);
    if (saved.bad) { sc.querySelector('.f-kind').focus(); sc.querySelector('.f-kind').scrollIntoView({ block: 'center' }); }
  }

  // ---- 新增同仁（備案表單）----
  function bindAdd() {
    const p = pane;
    p.querySelector('#hiFallback').ontoggle = () => { S.hiOpen = p.querySelector('#hiFallback').open; };
    p.querySelector('#hiCancel').onclick = closePane;
    p.querySelector('#hiKind').onchange = () => { p.querySelector('#hiBkBox').hidden = p.querySelector('#hiKind').value !== 'pt'; };   // 備援只限計時
    p.querySelector('#hiAdd').onclick = () => busy(p.querySelector('#hiAdd'), async () => {
      const g = (s) => p.querySelector(s);
      const box = g('#hiMsg');
      const name = g('#hiName').value.trim();
      if (!name) { say(box, '請先輸入姓名', true); return g('#hiName').focus(); }
      if (!g('#hiHire').value) { say(box, '請填報到日期（報到日前不會排班）', true); return g('#hiHire').focus(); }
      if (!g('#hiKind').value) { say(box, '請選正職或計時', true); return g('#hiKind').focus(); }
      const dup = D.staff.find((x) => x.name === name && (!x.leave_date || x.leave_date >= D.today));
      if (dup) { say(box, `同仁清單已經有在職的「${name}」（編號 ${dup.emp_id}）。真的是不同人請改用可區分的名字（例如加姓氏或括號）。`, true); return g('#hiName').focus(); }
      if (!noClock && !(await confirmBox(`要新增「${name}」嗎？\n會同時在打卡系統建立他的帳號，他就能開始打卡。`, '新增'))) return;
      try {
        const r = await call('addHire', { hire: { name, hire_date: g('#hiHire').value, kind: g('#hiKind').value, target_min: hrs(g('#hiTarget').value), week_min: hrs(g('#hiWeek').value),
          same_days: g('#hiSame').checked, birthday: g('#hiBday').value || null, phone: g('#hiPhone').value || null, allowed_shifts: [...p.querySelectorAll('.hi-al:checked')].map((x) => x.value),
          allowed_shifts_hol: [...p.querySelectorAll('.hi-alh:checked')].map((x) => x.value), backup: g('#hiKind').value === 'pt' && g('#hiBk').checked } });
        S.hireResult = { name: r.name, emp_id: r.emp_id, clock: r.clock, staffLink: r.staff_link || '', link: r.clock && r.key ? clockLink(r.clockStore, r.key) : '' };
        S.stAdd = false; S.hiOpen = false;
        await load(); ctx.rerender();
      } catch (e) { say(box, e.code === 'NOT_FOUND' ? '伺服器還沒更新到這個功能，請先到「出勤核定 › 員工名冊」建打卡帳號，再回來補報到日與身分。' : e.message, true); }
    });
  }
  if (q('#hiCopy')) q('#hiCopy').onclick = () => {
    const cp = q('#hiCopy'), link = q('#hiLink').textContent;
    const done = () => { cp.textContent = '✓ 已複製'; setTimeout(() => { cp.textContent = '複製連結'; }, 2000); };
    const fallback = () => { const r = document.createRange(); r.selectNodeContents(q('#hiLink')); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); cp.textContent = '已選取，請長按複製'; };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, fallback); else fallback();
  };
  if (q('#stActuals')) q('#stActuals').onclick = () => { setMenu(false); return busy(q('#stActuals'), async () => {
    try { const r = await call('importActuals', {}); await load(); S.staffMsg = `已帶入 ${r.from}～${r.to} 的實際出勤，共 ${r.rows} 筆`; ctx.rerender(); }
    catch (e) { say(q('#stMsg'), e.message, true); }
  }); };
  if (q('#stLeft')) q('#stLeft').ontoggle = () => { S.leftOpen = q('#stLeft').open; };   // 在收合區裡按儲存重畫後維持展開
  const savePairs = async (list) => { await call('savePairs', { pairs: list }); await load(); ctx.rerender(); };
  q('#prAdd').onclick = () => busy(q('#prAdd'), async () => {
    const a = q('#prA').value, b = q('#prB').value;
    try { await savePairs(pairs.concat([[a, b]])); } catch (e) { say(q('#prMsg'), e.message, true); }
  });
  el.querySelectorAll('.pr-del').forEach((b) => {
    b.onclick = () => busy(b, async () => {
      if (!(await confirmBox('移除這一組設定？', '移除'))) return;
      try { await savePairs(pairs.filter((_, i) => i !== Number(b.dataset.i))); } catch (e) { say(q('#prMsg'), e.message, true); }
    });
  });
}
