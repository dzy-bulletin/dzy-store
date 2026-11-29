// 總部同仁出差單清單（2026-11-27；設計 ~/加盟名單平台/_brain_out/hq-trip-storeops/design.md 第 2 節）：申請單總表「只看總部同仁」的純函式（不碰畫面）。
// 伺服器測試 test/server/summary-hq-calc.test.js 直接 import。畫面在 summary-hq.js、掛在 summary.js。
//
// 名詞：帳號＝(門市代號, 打卡工號)；同一位總部同仁在總部、央廚、門市各有帳號，伺服器 req_mark_list 的 hq 清單給每個帳號的管理系統工號 no（歸戶用）。
//   單一門市時列上的 store 是 ''，用目前這家店的代號補（cur）。勾選鍵＝門市代號|申請單 id；只有出差的申請單列能勾（核定紀錄自成一列的不能勾）。

// 畫面上新增的字（只放這裡）。預覽圖上有的：只看總部同仁、總部、確認、全部、未確認、已確認、列印、備註、寫備註（離開就存）、未對照、總部同仁 N 位、出差 N 張、
//   勾選與備註大家看到同一份，約 30 秒自動更新。預覽圖沒有、待大腦確認的：Y_ROSTER、Y_XMAP、ONE_STORE、SAVE_FAIL（design.md 2.3 的原句）
export const HQ_TEXT = {
  TOGGLE: '只看總部同仁', FIELD: '總部', OK_FIELD: '確認', ALL: '全部', NO: '未確認', YES: '已確認', PICK: '列印', NOTE: '備註', NOTE_PH: '寫備註（離開就存）', UNMAPPED: '未對照',
  SHARED: '勾選與備註大家看到同一份，約 30 秒自動更新',
  Y_ROSTER: '管理系統名單暫時讀不到，改用打卡對照判斷',
  Y_XMAP: '跨店對照暫時讀不到，總部同仁在其他門市打卡的單可能沒列出',
  ONE_STORE: '只列這家店的帳號；要看總部同仁在各店的單，上方門市選『全部門市』',
  SAVE_FAIL: '存不進去：',
};
export const HQ_POLL_MS = 30000;            // 勾選輪詢
export const HQ_ROWS_MS = 5 * 60000;         // 申請單本身重讀
export const NOTE_MAX = 200;

export const rowStore = (r, cur) => (r && r.store ? r.store : cur || '');
export const acctKey = (store, emp) => String(store) + '|' + String(emp);
export const markKeyOf = (r, cur) => acctKey(rowStore(r, cur), r.id);
export const canMark = r => !!r && r.src === 'req' && r.kind === 'trip' && !!r.emp_id;

/** 伺服器 hq 清單 → Map(帳號鍵 → {no, name, unmapped}) */
export function hqMapOf(list) {
  const m = new Map();
  for (const x of Array.isArray(list) ? list : []) if (x && typeof x.store === 'string' && typeof x.emp_id === 'string') m.set(acctKey(x.store, x.emp_id), { no: typeof x.no === 'string' ? x.no : '', name: typeof x.name === 'string' ? x.name : '', unmapped: x.unmapped === true });
  return m;
}
/** 勾選併進來（ver 大的贏；同一筆舊的不蓋新的）；回有變的鍵 */
export function mergeMarks(map, marks) {
  const changed = [];
  for (const k of Array.isArray(marks) ? marks : []) {
    if (!k || typeof k.store !== 'string' || typeof k.req_id !== 'string') continue;
    const key = acctKey(k.store, k.req_id), cur = map.get(key);
    if (cur && (Number(cur.ver) || 0) > (Number(k.ver) || 0)) continue;
    map.set(key, { checked: k.checked ? 1 : 0, note: typeof k.note === 'string' ? k.note : '', by_name: typeof k.by_name === 'string' ? k.by_name : '', at: Number(k.at) || 0, ver: Number(k.ver) || 0 });
    changed.push(key);
  }
  return changed;
}
export const hqOf = (r, hqMap, cur) => (r && r.emp_id ? hqMap.get(acctKey(rowStore(r, cur), r.emp_id)) || null : null);
/** 同一個人的鍵：有管理系統工號用工號（跨帳號歸戶），沒有用帳號 */
export const personKey = (r, hqMap, cur) => { const h = hqOf(r, hqMap, cur); return h && h.no ? 'no:' + h.no : 'acct:' + acctKey(rowStore(r, cur), r.emp_id); };

/** 同仁選單（只總部同仁、同一人多帳號一項）：label「姓名（工號）」，沒工號的用畫面原本的「姓名（打卡工號）」 */
export function hqEmpOptions(rows, hqMap, cur, empText) {
  const seen = new Map();
  for (const r of rows || []) {
    const h = hqOf(r, hqMap, cur);
    if (!h) continue;
    const k = personKey(r, hqMap, cur);
    if (!seen.has(k)) seen.set(k, { key: k, label: h.no ? (h.name || r.name) + '（' + h.no + '）' : empText(r), name: h.name || r.name, no: h.no });
  }
  return [...seen.values()].sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}
export function hqEmpResolve(options, text, allText) {
  const t = String(text == null ? '' : text).trim();
  if (!t || t === allText) return { person: '', q: '' };
  const hit = (options || []).find(o => o.label === t);
  return hit ? { person: hit.key, q: '' } : { person: '', q: t };
}
/** 篩選：只留總部同仁的列；person＝選定的一位（personKey）；ok＝'all'｜'no'｜'yes'（只對能勾的列有意義，不能勾的列在 no／yes 時不列） */
export function hqFilter(rows, o) {
  const m = o.marks || new Map();
  return (rows || []).filter(r => {
    if (!hqOf(r, o.hqMap, o.cur)) return false;
    if (o.person && personKey(r, o.hqMap, o.cur) !== o.person) return false;
    if (o.ok === 'all' || !o.ok) return true;
    if (!canMark(r)) return false;
    const k = m.get(markKeyOf(r, o.cur)), on = !!(k && k.checked);
    return o.ok === 'yes' ? on : !on;
  });
}
/** 上方那一行：總部同仁幾位、能勾的出差單幾張、已確認／未確認（照傳進來的列，＝套用「確認」篩選之前） */
export function hqCounts(rows, hqMap, cur, marks) {
  const people = new Set(), m = marks || new Map();
  let trips = 0, yes = 0;
  for (const r of rows || []) {
    if (!hqOf(r, hqMap, cur)) continue;
    people.add(personKey(r, hqMap, cur));
    if (!canMark(r)) continue;
    trips++;
    const k = m.get(markKeyOf(r, cur));
    if (k && k.checked) yes++;
  }
  return { people: people.size, trips, yes, no: trips - yes };
}
/** 勾選下的小字：「最後改的人 11/27 10:12」（台北時間）；沒人改過回 '' */
export function byLine(k) {
  if (!k || !k.at || !k.by_name) return '';
  const d = new Date(Number(k.at) + 8 * 3600e3).toISOString();
  return k.by_name + ' ' + Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)) + ' ' + d.slice(11, 16);
}
/** 備註在前端也先截 200 字（伺服器會再截一次） */
export const noteClip = s => Array.from(String(s == null ? '' : s)).slice(0, NOTE_MAX).join('');
