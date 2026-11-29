// 示範後端（?mode=mock）：總部同仁出差單的兩個動作（對照 server/proxy/duty.js hqAction、server/hq-trip.js；2026-11-27）。
// 只有 e2e 在 localStorage 放了 dzystore_mock_hq 才開（等於伺服器 HQ_TRIP_ON=1）；沒放＝mock.js 完全不走這裡（測完刪掉就回到原樣，不影響之後的模組）。
//   設定：{ hq:[{store, emp_id, no, name, unmapped}]（總部同仁的帳號）, src:{roster, xmap}, see:{ 個人編號: ['門市|工號', …] }（沒列＝看得到全部 hq 帳號） }
// 勾選存在 mock 的資料庫（localStorage）db.hqMarks／db.hqVer：同一個瀏覽器兩個分頁（兩個登入者）共用，拿來驗輪詢。
const DENY = '這張單現在不能勾，請重新整理後再試';
const CONFLICT = '別人剛改過這筆備註，已換成最新的；你打的字還在框裡，要用請再存一次';

const KEY = 'dzystore_mock_hq';
export const hqCfg = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && typeof v === 'object' ? v : null; } catch (e) { return null; } };
const saveCfg = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* 示範用 */ } };

const seeOf = (C, sub) => { const s = C.see && C.see[sub]; return Array.isArray(s) ? new Set(s) : null; };
const clip = s => Array.from(String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).slice(0, 200).join('').trim();

/** H：{ ok, fail, itemsOf(門市代號, ym) → 那家店那個月的申請單, nameOf(sub) } */
export function hqAct(db, C, action, me, s, b, H) {
  const ym = String(b.ym || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return H.fail('BAD_INPUT', '月份格式不對，或超過下個月');
  const see = seeOf(C, s.sub), hqList = (C.hq || []).filter(x => !see || see.has(x.store + '|' + x.emp_id));
  const isHq = (store, emp) => hqList.find(x => x.store === store && x.emp_id === emp) || null;
  db.hqMarks = db.hqMarks || {}; db.hqVer = db.hqVer || 0;
  (db.hqCalls = db.hqCalls || []).push({ action, sub: s.sub, body: Object.fromEntries(Object.entries(b).filter(([k]) => !/^__/.test(k))) });
  if (action === 'req_mark_list') {
    const since = Number.isSafeInteger(b.since) ? b.since : 0;
    const mine = Object.values(db.hqMarks).filter(m => m.ym === ym && isHq(m.store, m.emp_id));      // 版本號只由看得到的單算（同伺服器）
    const marks = mine.filter(m => m.ver > since).map(m => ({ store: m.store, req_id: m.req_id, emp_id: m.emp_id, checked: m.checked, note: m.note, by_name: m.by_name, at: m.at, ver: m.ver }));
    return H.ok({ ym, ver: mine.reduce((v, m) => Math.max(v, m.ver), 0), marks, hq: hqList.map(x => ({ store: x.store, emp_id: x.emp_id, no: x.no || '', name: x.name || '', unmapped: !!x.unmapped })), src: C.src || { roster: 'ok', xmap: 'ok' } });
  }
  // req_mark_set
  const store = String(b.store || '').toUpperCase(), id = String(b.req_id || '');
  if (!store || !id) return H.fail('BAD_INPUT', '缺少要勾的那張單');
  if (b.checked === undefined && b.note === undefined) return H.fail('BAD_INPUT', '缺少要存的勾選或備註');
  if ((C.failSet || 0) > 0) { C.failSet--; saveCfg(C); return H.fail('UPSTREAM', '打卡系統暫時沒有回應，請稍後再試'); }
  const same = H.itemsOf(store, ym).filter(x => String(x.id) === id);
  const it = same.length === 1 && same[0].kind === 'trip' ? same[0] : null;
  if (!it || !isHq(store, String(it.emp_id))) return H.fail('FORBIDDEN', DENY);
  const key = store + '|' + id, cur = db.hqMarks[key];
  const curNote = cur ? cur.note : '';
  if (b.note !== undefined && String(b.base_note == null ? '' : b.base_note) !== curNote) return H.fail('CONFLICT', CONFLICT);
  const next = { checked: b.checked !== undefined ? (b.checked ? 1 : 0) : cur ? cur.checked : 0, note: b.note !== undefined ? clip(b.note) : curNote };
  if (cur && cur.checked === next.checked && cur.note === next.note) return H.ok({ mark: cur });
  db.hqVer++;
  const chg = !cur ? next.checked === 1 : cur.checked !== next.checked;      // 確認人與確認時間只在勾選狀態改變時換（同伺服器）
  db.hqMarks[key] = { store, req_id: id, emp_id: String(it.emp_id), ym, checked: next.checked, note: next.note, by_name: chg ? H.nameOf(s.sub) : cur ? cur.by_name : '', at: chg ? Date.now() : cur ? cur.at : 0,
    note_by: next.note !== curNote ? H.nameOf(s.sub) : cur ? cur.note_by || '' : '', ver: db.hqVer };
  return H.ok({ mark: db.hqMarks[key] });
}
