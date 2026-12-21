// 排班前檢查清單（docs/autoschedule/checklist-requirements.md，Eason 2026-10-27）：
// 班別、同仁身分是必要（沒設好擋自動排班），每天每班人數是建議（黃字），工作站／指定／營業額選填。
// D＝load 回傳；純函式，畫面（board.js）與測試共用。
import { termAt, employed, isRedDay } from './rules.js';
import { termLateInfo } from './termguard.js';

const NAME_MAX = 5;
// ids：只算這些班別／站別（停用的不算）
const anyMin = (tpl, ids) => Object.values(tpl || {}).some((byId) => Object.entries(byId || {}).some(([id, x]) => ids.has(id) && (typeof x === 'number' ? x : (x && x.min) || 0) > 0));

export function setupChecklist(D) {
  const dates = D.dates || [];
  const items = [];
  const nShift = (D.shifts || []).filter((s) => s.active).length;
  items.push({ key: 'shifts', label: '班別', level: 'must', ok: nShift > 0, text: nShift ? `班別：${nShift} 個` : '班別：還沒建', tab: 'shifts' });

  const inPeriod = (D.staff || []).filter((st) => !st.ext && dates.some((d) => employed(st, d)));      // 總部支援的人（ext）不用設身分
  const missing = inPeriod.filter((st) => dates.some((d) => employed(st, d) && !termAt(D.terms || {}, st.emp_id, d)));
  // 身分是有設、但開始日晚於報到日才缺的人，名字後面補一句（2026-12-21：店長以為存檔失敗）；完全沒設的照舊
  const names = missing.slice(0, NAME_MAX).map((st) => { const late = termLateInfo(st, D.terms || {}, dates); return late ? `${st.name}（${late.short}）` : st.name; }).join('、') + (missing.length > NAME_MAX ? ` 等 ${missing.length} 人` : '');
  items.push({ key: 'terms', label: '同仁身分', level: 'must', ok: inPeriod.length > 0 && !missing.length,
    text: !inPeriod.length ? '同仁身分：這一期還沒有在職的同仁，請先到「同仁」確認名單'
      : missing.length ? `同仁身分：${missing.length} 人還沒設正職或計時：${names}` : `同仁身分：${inPeriod.length} 人都設好`, tab: 'staff' });

  // 能上的班全部被停用（班別與設定取消「使用中」，同仁身分裡的限班還留著）：自動排班完全排不到這個人。紅字提醒、不擋自動排班（2026-10-31 Eason）
  const active = new Set((D.shifts || []).filter((s) => s.active).map((s) => s.id));
  const dead = (ids) => (ids || []).length > 0 && !ids.some((id) => active.has(id));
  const stuck = active.size ? inPeriod.filter((st) => dates.some((d) => {
    const t = employed(st, d) && termAt(D.terms || {}, st.emp_id, d);
    if (!t) return false;
    return (t.allowed_shifts_hol || []).length && isRedDay(D.holidays, d) ? dead(t.allowed_shifts_hol) : dead(t.allowed_shifts);
  })) : [];
  if (stuck.length) {
    const sn = stuck.slice(0, NAME_MAX).map((st) => st.name).join('、') + (stuck.length > NAME_MAX ? ` 等 ${stuck.length} 人` : '');
    items.push({ key: 'allowed', label: '同仁能上的班', level: 'must', noBlock: true, ok: false, text: `同仁能上的班：${stuck.length} 人勾的班都已停用，排不到他：${sn}`, tab: 'staff' });
  }

  const demandOk = anyMin(D.demandTpl, new Set((D.shifts || []).filter((s) => s.active).map((s) => s.id)));
  items.push({ key: 'demand', label: '每天每班要幾個人', level: 'rec', ok: demandOk,
    text: demandOk ? '每天每班要幾個人：已設' : '每天每班要幾個人：還沒設，排出來人力可能不對', tab: 'needs' });

  if ((D.stations || []).some((s) => s.active)) {
    const stOk = anyMin(D.stationNeedTpl, new Set(D.stations.filter((s) => s.active).map((s) => s.id)));
    items.push({ key: 'stations', label: '工作站', level: 'opt', ok: stOk, text: stOk ? '工作站：各站最少人數已設' : '工作站：各站最少人數還沒設（選填）', tab: 'needs' });   // 各站最少人數在「指定與需求」（站別本身在班別與設定建）
  }

  let nPin = 0;
  for (const e of Object.keys(D.pins || {})) for (const d of Object.keys(D.pins[e] || {})) if (dates.includes(d) && D.pins[e][d]) nPin++;
  items.push({ key: 'pins', label: '指定休假／上班', level: 'opt', ok: true, text: `指定休假／上班：${nPin} 筆（選填）`, tab: 'needs' });

  const revOk = (D.months || []).length > 0 && D.months.every((m) => m.revenue != null);
  const revMiss = (D.months || []).find((m) => m.revenue == null);
  items.push({ key: 'revenue', label: '月預估營業額', level: 'opt', ok: revOk,
    text: revOk ? '月預估營業額：已填' : '月預估營業額：還沒填（選填，只影響每工時營業額）', tab: null, field: revMiss ? 'scRev-' + revMiss.ym : null });

  return {
    items,
    blockers: items.filter((i) => i.level === 'must' && !i.ok && !i.noBlock).map((i) => i.label),
    allDone: items.every((i) => i.level === 'opt' || i.ok),
  };
}

// 自動排班「排不出來」（只剩輸入問題，auto.js inputProblems）要去哪幾頁修（排班批次 2・B11；第 1 輪補修改成依每一條的類型）：
//  沒設正職或計時 → 同仁（staff）；其餘都是指定休假／上班的問題（不在職不能指定、指定的班別不存在或不在他能上的班裡、一週指定上班超過 5 天）→ 指定休假和人力需求（needs）
export const GO_LABEL = { staff: '同仁', needs: '指定休假' };
export function inputGoTabs(problems) {
  const out = [];
  for (const p of problems || []) { const t = /還沒設定正職或計時/.test(p) ? 'staff' : 'needs'; if (!out.includes(t)) out.push(t); }
  return out;
}
