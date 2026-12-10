// 跨店出差重疊三項補強（2026-12-10；design xstore-overlap §1、§4 完工預覽）：卡片上「同一天在別家的單」「要重核」的字與判斷。
// 純函式（沒有 DOM、不碰網路；node 測試直接 import）。資料來源全在伺服器（mgr_day 每人的 xdocs、redo；mgr_req_pending 每張的 xover），
// 伺服器開關關著就沒有這些欄位，這裡每支都回空（畫面一個字都不多）。真正擋不擋在伺服器 crossOverlapGuard，這裡只提早標出來、不讓它進一鍵核定。
const DAY = 1440;
const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t == null ? '' : t).trim()); return m && +m[1] <= 23 && +m[2] <= 59 ? +m[1] * 60 + +m[2] : null; };
const hm = (x) => { const m = ((x % DAY) + DAY) % DAY; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
/** 一段起訖（結束不晚於開始＝跨到隔天）；缺一邊、起訖相同＝null */
export function spanOf(a, b) {
  const x = toMin(a), y = toMin(b);
  if (x == null || y == null || x === y) return null;
  return [x, y <= x ? y + DAY : y];
}
const spans = (periods) => (Array.isArray(periods) ? periods : []).map((p) => p && spanOf(p.start, p.end)).filter(Boolean);
const ovl = ([a, b], [c, d]) => Math.max(0, Math.min(b, d) - Math.max(a, c));
const kindName = (d) => (d.kind === 'trip' ? '出差' : String(d.leave_type || '').trim() || '請假');
const txt = (list) => list.map(([a, b]) => hm(a) + '–' + hm(b)).join('、');
/** list 扣掉 cuts（建議時段；剛好相接的不動） */
export function minus(list, cuts) {
  let out = list.map((s) => s.slice());
  for (const [c, d] of cuts) {
    const next = [];
    for (const [a, b] of out) {
      if (d <= a || c >= b) { next.push([a, b]); continue; }
      if (a < c) next.push([a, c]);
      if (d < b) next.push([d, b]);
    }
    out = next;
  }
  return out;
}
const docsOf = (emp) => (emp && Array.isArray(emp.xdocs) ? emp.xdocs.filter((d) => d && typeof d === 'object') : []);
/**
 * 伺服器送出核定時真的會比的單（Codex 第 1 輪擋項 3）：伺服器標 block===true＝跨店對照（xmap）認出來的、而且擋開著（DUTY_XDOC_BLOCK）。
 * 同名備援（via 'name'）、擋關著＝block 不是 true：只寫灰字，不標「送出會被擋」、不擋一鍵核定、不給建議時段。
 */
const blocks = (d) => d.block === true;
/** 會擋的單：別家已核准、有時段的出差／請假（kind trip／leave），而且伺服器真的會擋 */
const hardDocs = (emp) => docsOf(emp).filter((d) => blocks(d) && (d.kind === 'trip' || d.kind === 'leave') && d.status === 'approved' && spanOf(d.start, d.end));
/** 反方向（這家已核准出差×別家已核定上班）：這天不管核什麼都會被擋，要請別家先扣掉（同樣只限伺服器真的會擋的） */
const workDocs = (emp) => docsOf(emp).filter((d) => blocks(d) && d.kind === 'work' && spanOf(d.start, d.end) && Number(d.overlap_min) > 0);
/** 'YYYY-MM-DD' 加 n 天 → 'M/D'；日期不對＝'' */
const mdPlus = (date, n) => (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
  ? (() => { const d = new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString(); return +d.slice(5, 7) + '/' + +d.slice(8, 10); })() : '');
/** 分鐘（從那天 00:00 起，可超過 24 小時）→ 'M/D HH:MM'（完整日期；沒日期＝HH:MM＋（隔天）） */
const at = (date, m) => { const n = Math.floor(m / DAY), d = mdPlus(date, n); return d ? d + ' ' + hm(m) : hm(m) + (n > 0 ? '（隔天）' : ''); };
/**
 * 跨夜（Codex 第 1 輪）：建議時段裡有一段跨過午夜（或整段在隔天凌晨），照抄回這天會被打卡端當成這天凌晨 → 不給可照抄的建議時段，
 * 改寫要扣掉的那幾段、帶完整日期：「這段跨夜，請手動扣掉 12/2 23:30–12/3 00:30」。
 */
function crossCutText(mine, cuts, date) {
  const parts = [];
  for (const [a, b] of mine) for (const [c, d] of cuts) { const x = Math.max(a, c), y = Math.min(b, d); if (y > x) parts.push(at(date, x) + '–' + at(date, y)); }
  return '這段跨夜，請手動扣掉 ' + parts.join('、');
}

/**
 * 要送的時段（periods [{start,end}]）跟別家單據的衝突：回 { min（重疊總分鐘）, docs:[{d, min}], work:[d], suggest:[{start,end}], cross（跨夜那句，沒有＝''） }；沒有衝突＝null。
 * suggest＝送的時段扣掉別家已核准有時段的單（剛好相接不算重疊）；work 不能靠這家改時段解決（要請別家先扣掉）。
 * 扣完有一段跨過午夜＝suggest 空、cross 寫要手動扣掉哪幾段（date＝這張卡那天 'YYYY-MM-DD'，拿來寫完整日期）。
 * 只看伺服器真的會擋的單（block===true）；同名備援、擋關著＝null（照原本流程，一鍵核定照常）。
 */
export function sendClash(emp, periods, date) {
  const mine = spans(periods);
  const hits = hardDocs(emp).map((d) => { const sp = spanOf(d.start, d.end); return { d, sp, min: mine.reduce((t, m) => t + ovl(m, sp), 0) }; }).filter((x) => x.min > 0);
  const work = workDocs(emp);
  if (!hits.length && !work.length) return null;
  const sug = minus(mine, hits.map((x) => x.sp));
  const cross = sug.some(([, b]) => b > DAY) ? crossCutText(mine, hits.map((x) => x.sp), date) : '';
  return { min: hits.reduce((t, x) => t + x.min, 0), docs: hits.map((x) => ({ d: x.d, min: x.min })), work, suggest: cross ? [] : sug.map(([a, b]) => ({ start: hm(a), end: hm(b) })), cross };
}

/**
 * 卡片上的字（design §4）：[{ red:boolean, text }]。base＝這天核定時段（已核定）或要送的時段；date＝那天（跨夜寫完整日期用）；沒有 xdocs＝[]。
 * 紅字（送出會被擋）只給伺服器真的會擋的單（block===true）；同名備援、擋關著的重疊寫灰字、不給建議時段。
 */
export function docLines(emp, base, date) {
  const out = [];
  const mine = spans(base);
  const verb = emp && emp.approved ? '這天核定' : '這天要送的時段';
  for (const d of docsOf(emp)) {
    const sp = spanOf(d.start, d.end), lb = String(d.label || '別家');
    if (d.kind === 'work') {
      if (!sp || !(Number(d.overlap_min) > 0)) continue;
      if (!blocks(d)) { out.push({ red: false, text: `同一天在${lb}：已核定 ${d.start}–${d.end}，跟這家已核准的出差重疊 ${d.overlap_min} 分鐘` }); continue; }
      out.push({ red: true, text: `同一天在${lb}：已核定 ${d.start}–${d.end}，跟這家已核准的出差重疊 ${d.overlap_min} 分鐘，送出會被擋。請先請${lb}扣掉這段重新核定` });
      continue;
    }
    if (!sp) { out.push({ red: false, text: `同一天在${lb}：${kindName(d)}${Number(d.hours) > 0 ? ' ' + Number(d.hours) + ' 小時' : ''}（整天，沒有時段）` }); continue; }
    if (d.status !== 'approved') { out.push({ red: false, text: `同一天在${lb}：${kindName(d)} ${d.start}–${d.end}（審核中，核准後要扣掉這段）` }); continue; }
    const min = mine.reduce((t, m) => t + ovl(m, sp), 0);
    if (!min) { out.push({ red: false, text: `同一天在${lb}：${kindName(d)} ${d.start}–${d.end}（已核准）` }); continue; }
    if (!blocks(d)) { out.push({ red: false, text: `同一天在${lb}：${kindName(d)} ${d.start}–${d.end}（已核准，跟${verb.slice(2)}重疊 ${min} 分鐘）` }); continue; }
    const cuts = hardDocs(emp).map((x) => spanOf(x.start, x.end));
    const sug = minus(mine, cuts);
    const tail = sug.some(([, b]) => b > DAY) ? crossCutText(mine, cuts, date) : `建議時段：${sug.length ? txt(sug) : '（沒有剩下的時段）'}`;
    out.push({ red: true, text: `${verb} ${txt(mine)} 跟${lb}${kindName(d)} ${d.start}–${d.end} 重疊 ${min} 分鐘，送出會被擋。${tail}` });
  }
  return out;
}

/** 要重核（伺服器 emp.redo）：卡片紅框那一句；已鎖月換成鎖月那句；沒有＝'' */
export const LOCKED_TEXT = '薪資已鎖定，這天不能重核；請人資在下個月薪資補差';
export function redoText(emp) {
  const r = emp && emp.redo;
  if (!r || typeof r !== 'object') return '';
  return r.locked ? LOCKED_TEXT : String(r.why || '');
}
export const REDO_TAG = '要重核';
/** 已核定又要重核、而且沒鎖月：卡片要列回待處理 */
export const redoOpen = (emp) => !!(emp && emp.approved && emp.redo && typeof emp.redo === 'object' && !emp.redo.locked);

/** 申請審核卡（xover）：這段時間在別家的打卡／核定，跟這張單重疊幾分鐘 */
export function xoverLines(it) {
  const kn = it && it.kind === 'trip' ? '出差' : '假單';
  return (it && Array.isArray(it.xover) ? it.xover : []).filter((x) => x && Number(x.overlap_min) > 0).map((x) => {
    const parts = [x.punch ? '打卡 ' + x.punch : '', x.approved ? '已核定 ' + x.approved : ''].filter(Boolean).join('、');
    return `這段時間在${x.label || '別家'}：${parts}，跟這張${kn}重疊 ${x.overlap_min} 分鐘`;
  });
}
/** 核准成功後多的那一句（別家已核定才有：別家那天已標成要重核，這家這天的核定會被擋） */
export function xoverAfterText(it, ownLabel) {
  const md = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? +d.slice(5, 7) + '/' + +d.slice(8, 10) : '');
  const kn = it && it.kind === 'trip' ? '出差' : '假單';
  return (it && Array.isArray(it.xover) ? it.xover : []).filter((x) => x && x.approved && Number(x.overlap_min) > 0).map((x) =>
    `⚠ ${x.label} ${md(it.date)} 已核定 ${x.approved}，跟這張${kn}重疊 ${x.overlap_min} 分鐘；${x.label}那天已標成要重核，${x.label}扣掉之前，${ownLabel || '這家'}這天的核定會被擋。`).join('\n');
}
