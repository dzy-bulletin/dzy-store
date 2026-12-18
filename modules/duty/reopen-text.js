// 補單核准後打回待核定（2026-11-26 主管照推薦 1A～9A；確認頁 ~/加盟名單平台/_brain_out/reapprove-after-slip/kickoff.html〈新文字逐句表〉）：
// 畫面上的新字都從這裡出（申請審核、一頁核定、核定工時卡片、上方那一框共用），純函式、不碰 DOM，node 測試直接載入（test/server/duty-reopen-text.test.js）。
// 字一律照逐句表，不增減；{日期} 用 M/D、{時段} 用「10:00–13:00」（多段用頓號），核定沒有時段（整天出差、全天請假）時填那天的狀態字。
// 打卡端開關（REQ_REOPEN_ON）沒開的店不會回 reopened／day_ok／day_approved／reopen，這些函式都用不到＝畫面跟今天一樣。
const KIND = { leave: '請假', ot: '加班', trip: '出差', miss: '忘打卡' };      // 同 calc.js REQ_KIND_LABEL（這支不 import calc.js，node 測試才載得進來）

/** 'YYYY-MM-DD' → 'M/D'；不是日期回 '' */
export function md(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ''));
  return m ? (+m[2]) + '/' + (+m[3]) : '';
}
/** ISO 時間（可能是 UTC 的 toISOString，也可能是 +08:00）→ 台北的 M/D；讀不懂回 '' */
export function mdTaipei(iso) {
  const t = Date.parse(String(iso || ''));
  if (!Number.isFinite(t)) return '';
  return md(new Date(t + 8 * 3600e3).toISOString());
}
const num = (v) => (typeof v === 'number' && isFinite(v) ? String(Math.round(v * 100) / 100) : null);
/** 原核定的時段：'10:00-13:00,14:00-18:00' → '10:00–13:00、14:00–18:00'；沒有時段＝狀態字（例：出差、全天請假）；都沒有＝'' */
export function periodsText(b) {
  const p = String((b && b.periods) || '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/\s*-\s*/, '–'));
  if (p.length) return p.join('、');
  return String((b && b.status_text) || '').trim();
}
/** 單別：出差單、請假單、加班單 */
export function kindWord(kind) { return KIND[kind] ? KIND[kind] + '單' : '申請'; }
/** 內容：申請摘要去掉開頭的日期（M/D）與重複的單別字（出差、加班）；請假保留假別 */
export function slipContent(kind, summary) {
  let s = String(summary || '').trim().replace(/^\d{1,2}\/\d{1,2}\s+/, '');
  if (kind === 'trip') s = s.replace(/^出差\s*/, '');
  if (kind === 'ot') s = s.replace(/^加班\s*/, '');
  return s;
}

// 逐句表第 1 句（打卡端 message 已是這句；這裡給沒有 message 時用）
export const shortText = (date) => md(date) + ' 原本已核定，已打回待核定，請重新核定這天';
// 第 4 句：核准前的標記
export const PRE_TEXT = '⚠ 這天已核定過，核准後會打回待核定';
// 第 2 句的按鈕
export const GO_TEXT = '去核定這天';
// 第 5 句：核定工時頁上方那一框
export const panelTitle = (n) => '補單後打回 ' + n + ' 筆，請重新核定';
export const PANEL_SUB = '點名字跳到那天；原本的核定已經拿掉，重新送出核定就結案';

/** 打卡端回應的打回日期（date → warn_dates[0] → 備用） */
export function dateOf(r, fallback) {
  if (r && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))) return r.date;
  if (r && Array.isArray(r.warn_dates) && /^\d{4}-\d{2}-\d{2}$/.test(String(r.warn_dates[0]))) return r.warn_dates[0];
  return fallback || '';
}

/**
 * 第 2 句（營運系統核准成功後的完整版）：「✓ 已核准：{工號} {單據}。{日期} 原本已核定 {N} 小時（{時段}），已打回待核定，請到「核定工時」重新核定這天。」
 * who＝畫面上的姓名（正式畫面顯示姓名，確認頁示意用工號）；r＝打卡端回應（或批次 warn_items 那一筆）。
 * 原核定摘要（revoked.before）讀不到 → 退回「✓ 已核准：{姓名} {單據}」＋換行＋第 1 句（打卡端 message）
 */
export function doneText(who, summary, r, fallbackDate) {
  const d = dateOf(r, fallbackDate);
  const b = r && r.revoked && r.revoked.before;
  const n = b ? num(b.approved_hours) : null, pt = b ? periodsText(b) : '';
  const head = '✓ 已核准：' + who + ' ' + summary;
  if (n === null || !pt) return head + '\n' + ((r && typeof r.message === 'string' && r.message) || shortText(d));
  return head + '。' + md(d) + ' 原本已核定 ' + n + ' 小時（' + pt + '），已打回待核定，請到「核定工時」重新核定這天。';
}
/** 第 3 句（核定已包含）：打卡端 message 就是這句；畫面寫在「✓ 已核准：…」下一行 */
export function dayOkText(who, summary, r, fallbackDate) {
  return '✓ 已核准：' + who + ' ' + summary + '\n' + ((r && typeof r.message === 'string' && r.message) || (md(dateOf(r, fallbackDate)) + ' 的核定已經包含這張單，不用重新核定'));
}

/**
 * 第 6 句（被打回那天的卡片）：「這天原本已核定 {N} 小時（{時段}，{核定人} {日期} 核定）。{日期} 核准了{單別}（{內容}）後打回待核定，請照實際重新核定。」
 * ro＝營運系統 mgr_day 帶的 reopen（server/duty-reopen.js out）。原核定摘要讀不到 → 只留後半句；讀不到核定人（before.manager_name 空）→ 「（{時段}，{日期} 核定）」不留空位
 */
export function cardText(ro) {
  if (!ro || typeof ro !== 'object') return '';
  const b = ro.before, n = b ? num(b.approved_hours) : null, pt = b ? periodsText(b) : '', at = b ? mdTaipei(b.entered_at) : '';
  const tail = mdTaipei(ro.created_at) + ' 核准了' + kindWord(ro.kind) + '（' + slipContent(ro.kind, ro.summary) + '）後打回待核定，請照實際重新核定。';
  if (n === null || !pt || !at) return tail;
  const who = String(b.manager_name == null ? '' : b.manager_name).trim();
  return '這天原本已核定 ' + n + ' 小時（' + pt + '，' + (who ? who + ' ' : '') + at + ' 核定）。' + tail;
}
/** 上方那一框每一列的小字：「{單別}核准後打回」（確認頁示意「出差單核准後打回」） */
export const rowText = (ro) => kindWord(ro && ro.kind) + '核准後打回';
