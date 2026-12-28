// 跨午夜晚班、上班卡 23:46–23:59（2026-12-29 主管定案：預填 23:59 起，那天多算 1 分鐘）。純函式，不碰畫面；test/server/duty-midnight.test.js。
// 起因：上班卡往後取整到 15 分＝隔天 00:00，但核定時段只寫時鐘時間、「隔天」寫不出來 → 打卡端當成當天 00:00：
//   同一天另有凌晨的卡＝兩段重疊（bad_periods）；沒有＝那段沒打卡（少了 2 張打卡）。改寫成 23:59 起＝跨午夜的一段，打卡端本來就收。
// 只改「開始時間」那一格；結束、其他段、遲到早退、加班單照舊。沒有另外的補償（多 1 分鐘照實進核定時數）。
const DAY = 1440, FROM = 23 * 60 + 46, TO = 23 * 60 + 59;
export const NIGHT_START = '23:59';
/** 打卡端「少打卡要有忘打卡單」的起算日（Requests.gs REQ_BIND_FROM_DEFAULT_）：更早的日子那種時段本來就核得過，不改 */
export const NIGHT_BIND_FROM = '2026-11-01';
const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s == null ? '' : s).trim()); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const hm = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
/** 時鐘時間的一段 → [開始, 結束] 分鐘（結束不晚於開始＝到隔天，同打卡端）；缺一邊、起訖相同＝null */
const span = (a, b) => { const x = toMin(a), y = toMin(b); return x == null || y == null || x === y ? null : [x, y < x ? y + DAY : y]; };
const over = (p, q) => Math.min(p[1], q[1]) > Math.max(p[0], q[0]);
const ok = (r) => !!r && r.pending !== true && (r.status == null || r.status === '' || r.status === 'approved') && !r.voided_at;

/** 本店自己的真的上班卡在 23:46–23:59 的那一段（沒有＝null）。更早的上班卡、忘打卡單補的卡都不算 */
export function nightCard(segs) {
  return (Array.isArray(segs) ? segs : []).filter((s) => { const a = s && toMin(s.in); return a != null && a >= FROM && a <= TO && !(s.out && !s.cross && toMin(s.out) >= a); }).pop() || null;
}
/** 23:59 那一分鐘已經算在別處：已核准的出差／假單、別家店的打卡或核定、別家店的單 → 不改（改了會跟別家、跟假單重疊 1 分鐘） */
function taken(emp, reqs) {
  const list = (reqs || []).filter((r) => ok(r) && (r.kind === 'trip' || r.kind === 'leave')).map((r) => span(r.start, r.end));
  for (const x of emp && Array.isArray(emp.elsewhere) ? emp.elsewhere : []) {
    for (const g of x && Array.isArray(x.segs) ? x.segs : []) if (g) list.push(span(g.in, g.out));
    for (const p of x && x.approved && Array.isArray(x.approved.periods) ? x.approved.periods : []) if (p) list.push(span(p.start, p.end));
  }
  for (const d of emp && Array.isArray(emp.xdocs) ? emp.xdocs : []) if (d) list.push(span(d.start, d.end));
  return list.some((p) => p && over(p, [TO, DAY]));
}
/** 系統改成 23:59 的那一段（時段物件）→ 上班卡時間。不寫在時段物件上：時段會原樣送去打卡端 */
const NIGHT = new WeakMap();
export const nightOf = (p) => (p && typeof p === 'object' && NIGHT.get(p)) || '';
export const nightText = (card) => (card ? '上班卡在 ' + card + '，系統從 ' + NIGHT_START + ' 起算，跨到隔天' : '');
/**
 * 打卡端「上午整段沒到改算遲到」（Code.gs lateLeadOf_，店有設不打卡休息帶才會套）：第一張卡之前的時段整批當前導段、不查少打卡。
 * 隔天那段寫成 00:00 時會被當成當天凌晨，跟著上午那段一起被拿掉 → 選個原因就核得過（例：班表 09–18、休息 12–13、打卡 13:03–16:07＋23:59–00:30）。
 * 這裡比打卡端寬（寧可少改）：有設休息帶，而且第一張卡之前還有別的時段、或那段晚於休息帶開始，就算。
 */
function leadLoose(ps, at, segs, brk) {
  const bs = toMin(brk && brk.start), be = toMin(brk && brk.end);
  if (bs == null || be == null || be <= bs) return false;
  const first = Math.min(...segs.filter((s) => s && (s.in || s.out)).map((s) => (toMin(s.in) != null ? toMin(s.in) : (toMin(s.out) || 0) + (s.cross ? DAY : 0))));
  return ps[at][1] >= bs || ps.some((p, i) => p && i !== at && p[1] <= first);
}
/**
 * periods＝預填的核定時段 [{start,end}]（依時間先後）→ 要改就回新的陣列，不改回同一個陣列（呼叫端用 === 判斷）。
 * o＝{ segs：這家的打卡段, reqs：這天的申請, emp：mgr_day 那一列, date, brk：這家的不打卡休息帶（沒有＝null） }
 * 改的條件（全部成立）：
 *   1. 本店自己的上班卡在 23:46–23:59（nightCard），23:59 那一分鐘沒有算在別處（taken）。
 *   2. 有一段是隔天 00:00 開始：最後一段「00:00 起」的前面還有別段（時段依時間先後，前面有別段就不會是當天 00:00），或這家這天只剩這一段、或沒有別的打卡。
 *   3. 照原本的寫法打卡端一定不收：時段自己重疊；或那段對不到任何打卡、忘打卡單又不滿 2 張（當天有出差單、或上午整段沒到（leadLoose）時打卡端不查那段少打卡，不算「一定不收」）。
 *      → 現在核得過的日子（含選了原因就過的）一天都不會變。
 */
export function midnightStart(periods, o) {
  const { segs, reqs, emp, date, brk } = o || {};
  const card = nightCard(segs);
  if (!card || !Array.isArray(periods) || taken(emp, reqs)) return periods;
  let at = -1;
  periods.forEach((p, i) => { if (p && p.start === '00:00') at = i; });
  if (at < 0) return periods;
  const others = segs.filter((s) => s && s !== card && (s.in || s.out));
  if (at === 0 && periods.length > 1 && others.length) return periods;
  const ps = periods.map((p) => span(p.start, p.end)), me = ps[at];
  if (!me) return periods;
  const clash = ps.some((p, i) => p && ps.some((q, j) => j < i && q && over(p, q)));
  if (!clash) {
    const okReqs = (reqs || []).filter(ok), miss = okReqs.reduce((n, r) => n + (r.kind !== 'miss' ? 0 : r.miss_type === 'both' || r.miss_type === 'break' ? 2 : 1), 0);
    const near = (s) => {      // 當天有別的打卡碰到這段，或只有一張的卡在這段前後 4 小時內（打卡端會把它算成這段的卡，Requests.gs REQ_BIND_NEAR_MS）
      const a = toMin(s.in), b = toMin(s.out);
      if (a != null && b != null) return over(me, [a, s.cross || b < a ? b + DAY : b]);
      return a != null ? Math.abs(a - me[0]) <= 240 : !s.cross && Math.abs(b - me[1]) <= 240;
    };
    if (!(String(date || '') >= NIGHT_BIND_FROM) || okReqs.some((r) => r.kind === 'trip') || miss >= 2 || others.some(near) || leadLoose(ps, at, segs, brk)) return periods;
  }
  const hit = Object.assign({}, periods[at], { start: NIGHT_START });
  NIGHT.set(hit, String(card.in));
  return periods.map((p, i) => (i === at ? hit : p));
}

/**
 * 整段跨午夜打卡都沒被核定（主管刪掉那一列、或寫成當天凌晨）→ { card, start, end }＝要加的那一列；都有核定到＝null。
 * rows＝畫面上的時段 [{start,end}]。照取整規則不到 15 分的不提。
 */
export function uncoveredNight(segs, rows) {
  const ps = (rows || []).map((r) => r && span(r.start, r.end)).filter(Boolean);
  for (const s of Array.isArray(segs) ? segs : []) {
    const a = s && toMin(s.in), b = s && toMin(s.out);
    if (a == null || b == null || !(s.cross || b < a)) continue;
    const seg = [a, b + DAY], st = Math.ceil(a / 15) * 15, en = Math.floor(seg[1] / 15) * 15;
    if (en - st < 15 || ps.some((p) => over(p, seg))) continue;
    return { card: s.in + '–隔天 ' + s.out, start: st === DAY ? NIGHT_START : hm(st), end: hm(en) };
  }
  return null;
}
export const uncoveredText = (u) => (u ? '跨午夜的打卡 ' + u.card + ' 沒有核定到。要算這段：請加一列 ' + u.start + '–' + u.end + '。' : '');
