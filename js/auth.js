import { KEYS, ONLY } from './config.js';
import { api, setHooks } from './api.js';

export function getSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEYS.session) || 'null');
    if (!s || !s.token) return null;
    if (s.expiresAt && Date.parse(s.expiresAt) <= Date.now()) { clearSession(); return null; }
    return s;
  } catch (e) { return null; }
}
export function setSession(s) { try { sessionStorage.setItem(KEYS.session, JSON.stringify(s)); } catch (e) {} }
// 登出／換人／登入失效：連調撥草稿（鍵名 dzystore_xfer_form: 開頭，含上線前帶 token 的舊格式）一起丟——門市平板多人共用，主動登出就不留上一個人填到一半的單。
// 同一人沒登出、token 自動換新（adoptResult keepSame 那條）不會走到這裡，草稿才留得住。
export const XFER_DRAFT_PREFIX = 'dzystore_xfer_form:';
export function clearSession() {
  try { sessionStorage.removeItem(KEYS.session); sessionStorage.removeItem('dzystore_dutyok'); sessionStorage.removeItem('dzystore_dutyone'); } catch (e) {}
  try { Object.keys(sessionStorage).filter(k => k.startsWith(XFER_DRAFT_PREFIX)).forEach(k => sessionStorage.removeItem(k)); } catch (e) {}
}
export function rememberedCode() { try { return localStorage.getItem(KEYS.code) || ''; } catch (e) { return ''; } }

export function initAuth(onLost, onMust) {
  setHooks({ onMust: () => { const s = getSession(); if (s) { s.mustChangePassword = true; setSession(s); } onMust(); }, getToken: () => (getSession() || {}).token || null, onAuth: () => { clearSession(); onLost(); } });
}

// 總部自填／央廚固定排班的店才有的欄位（docs/schedule-hq/spec.md §5）：沒有就是 undefined（存進 sessionStorage 時自然掉）
export const schedPart = d => ({ schedMode: d.schedMode || undefined, schedSelfOn: d.schedMode ? !!d.schedSelfOn : undefined, schedApproveOn: d.schedMode ? !!d.schedApproveOn : undefined,
  schedStores: Array.isArray(d.schedStores) && d.schedStores.length ? d.schedStores : undefined, schedView: d.schedView ? true : undefined, shiftAdmin: d.shiftAdmin ? true : undefined });      // shiftAdmin：總部總監能新增、修改總部班別（2026-10-30）
// 伺服器回的登入結果 → 存進 sessionStorage 的 session。個人登入（管理系統帳號）多帶姓名、各項權限、可進的店
export function toSession(d) {
  const s = { token: d.token, expiresAt: d.expiresAt, code: d.code, name: d.name, role: d.role, brand: d.brand || 'hq',
    mustChangePassword: !!d.mustChangePassword, features: d.features || [] };
  if (d.person) Object.assign(s, { person: d.person, canVoid: !!d.canVoid, isManager: !!d.isManager, scheduleAdmin: !!d.scheduleAdmin, dutyUnlocked: !!d.dutyUnlocked, dutyManager: d.dutyManager !== false, dutyHours: d.dutyHours !== false, stores: d.stores || [], attStores: d.attStores || [], dutyView: d.dutyView || null });
  if (d.person) Object.assign(s, schedPart(d));
  if (d.person && d.dutyDirector === true) s.dutyDirector = true;      // 這家店的總監層級（2026-12-01 總監代開不受 4 天限制）；其他人不多這欄
  if (d.person && d.dutyUx4 && typeof d.dutyUx4 === 'object') s.dutyUx4 = d.dutyUx4;
  if (d.person && typeof d.ckKind === 'string') s.ckKind = d.ckKind;      // 開收班巡檢（2026-12-10）：manager／staff／viewer；這家店沒開功能＝不多這欄
  if (d.person && Array.isArray(d.roFeatures) && d.roFeatures.length) s.roFeatures = d.roFeatures;      // 品牌辦公室只能看的功能（2026-12-24，js/ro.js）
  if (d.person && d.opsView === true) s.opsView = true;      // 營運工具「只看」（2026-12-24，品牌辦公室、總部總監以上）
  if (d.person && d.ckAdmin === true) s.ckAdmin = true;      // 考勤第 4 批前端開關（2026-12-02，modules/duty/ux4.js）；沒有＝不多這欄
  return s;
}
export async function login(code, password) {
  const d = await api('POST', '/login', { code, password });
  try { localStorage.setItem(KEYS.code, d.code); } catch (e) {}   // 只記代號，密碼永不儲存
  setSession(toSession(d));
  return d;
}
// 個人登入：兌換入場券（回 {select_token, stores} 表示多店要選；否則直接是登入結果）、選店、換店
export const ssoRedeem = (ticket, opt) => api('POST', '/sso', Object.assign({ ticket }, opt || {}));   // opt：{only, prefer}（伺服器能直接選店就少一趟 /sso/select）
export const ssoSelect = (selectToken, store) => api('POST', '/sso/select', { select_token: selectToken, store });
export const ssoSwitch = store => api('POST', '/sso/switch', Object.assign({ store }, ONLY ? { only: ONLY } : {}));   // 考勤、排班頁帶 only：獨立網址沿用營運工具的登入時，換店仍照那個功能的店單
export const isPerson = s => !!(s && s.person);
// 排班管理跨入口：找一家某種排班方式（store｜self｜fixed）的店。store 優先回上次所在的門市（sessionStorage），沒有就第一家有排班權的門市；沒有回 null
const LAST_STORE = 'dzystore_laststore';
export function rememberSchedStore(code) { try { sessionStorage.setItem(LAST_STORE, code); } catch (e) {} }
export function pickSchedStore(s, mode) {
  const list = ((s && s.schedStores) || []).filter(x => x.mode === mode && (mode !== 'store' || x.admin) && x.code !== (s && s.code));
  if (!list.length) return null;
  if (mode === 'store') { let last = ''; try { last = sessionStorage.getItem(LAST_STORE) || ''; } catch (e) {} return list.find(x => x.code === last) || list[0]; }
  return list[0];
}
// 一個 session 去掉 token／expiresAt 之後的「身分＋權限＋店別」指紋（鍵排序、undefined 不算）：同一個人同一家店重新握手時，
// 指紋一樣＝只是換了新 token，畫面與模組暫存都不用動；指紋不同（features、role、stores、attStores、dutyView…變了）＝權限或店別有變，要照常重畫（2026-11-18）。
const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => (v[k] === undefined ? o : (o[k] = canon(v[k]), o)), {}) : v;
export function sessionFingerprint(s) {
  if (!s) return '';
  const o = { ...s }; delete o.token; delete o.expiresAt;
  return JSON.stringify(canon(o));
}
// 各模組的「重設鍵」（鍵一變，模組就把畫面狀態、快取、草稿全部清掉重來）。個人登入：人＋店＋權限指紋——重新握手／續期只換 token、
// 同一人同一店同權限就不變，填到一半的東西不會不見；換人、換店、權限變了照樣重來。門市帳號（共用店帳號，沒有 person）：照舊用 token。
// 只拿來比對「還是不是同一個登入」；打 API 用的 token 一律由 api.js 讀 sessionStorage 裡最新的，不要拿這個鍵去打 API。
// 個人登入的鍵不含 token；門市帳號的鍵就是 token——不可存進草稿／快取內容，要當儲存鍵名時先用 keyDigest 轉短碼。（2026-11-20 從核定工時 duty 抽出，七個模組統一）
export function moduleResetKey(se) {
  if (!se) return '';
  return se.person ? 'p|' + se.person.sub + '|' + se.code + '|' + sessionFingerprint(se) : (se.token || se.code);
}
// 重設鍵 → 短碼（兩組 32 位元雜湊，輸出 16 字元）：當 sessionStorage 鍵名用，不把 token 原文或一長串指紋寫進鍵名
export function keyDigest(key) {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  const s = String(key);
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = Math.imul(b + c + i, 0x85ebca6b) >>> 0; b = (b ^ (b >>> 13)) >>> 0; }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}
// 採用新的登入結果。目前已有別的登入（別的人、或門市帳號）→ 先把舊 session 在伺服器端登出再換；
// 嵌入模式每次握手都會收到新券：伺服器回的 sub 跟目前相同（而且是同一家店）→ 採用新 token、把舊 token 登出（新 token 帶最新權限；
// 使用者可能已換過店或在做事，所以不重載畫面，kept=true 代表「同一個人同一家店，不用重載」；changed＝新舊 session 去掉 token 後有差，要重畫）。
export async function adoptResult(d, keepSame) {
  const old = getSession();
  const same = !!(old && old.person && d.person && old.person.sub === d.person.sub);
  if (keepSame && same && old.code === d.code) {
    const fresh = toSession(d);
    const changed = sessionFingerprint(old) !== sessionFingerprint(fresh);      // 權限或店別有變：呼叫端要照常重畫
    setSession(fresh);
    if (old.token && old.token !== d.token) api('POST', '/logout', {}, old.token).catch(() => {});   // 不等它：舊 token 登出不影響畫面（2026-11-02 少等一趟）
    return { session: getSession(), kept: true, changed };
  }
  if (old && old.token && old.token !== d.token) {
    try { await api('POST', '/logout', {}, old.token); } catch (e) {}
  }
  clearSession();
  const s = toSession(d); setSession(s);
  return { session: s, kept: false };
}
export async function logout() {
  try { await api('POST', '/logout', {}); } catch (e) {}
  clearSession();
}
export async function changePassword(oldPassword, newPassword) {
  await api('POST', '/password', { oldPassword, newPassword });
  const s = getSession(); if (s) { s.mustChangePassword = false; setSession(s); }
}
