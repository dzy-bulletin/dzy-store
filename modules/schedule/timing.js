// 排班前端計時（排班批次 1，2026-12-02）：量「使用者實際等多久」——存一格、切期別、自動排班，從按下去到畫面更新完。
// 只存在這台瀏覽器的 localStorage（最近 MAX 筆）＋ window.schTiming（看法：schTiming.summary() 每種動作筆數、中位數、90 百分位；schTiming.dump() 逐筆；schTiming.clear()）。
// 不送到任何伺服器、不新增任何對外服務。用途：批次 1 上線前後各量一輪對照（kind 一覽：save:store／save:hq／save:fixed／period:store／period:hq／period:fixed／auto:store；hit＝快取命中；
//  批次 2・B1 起門市存格多一種 draw:store＝按下去到格子先畫好（使用者實際等的），save:store 帶 opt:1＝樂觀更新後的伺服器來回）。
const KEY = 'dzystore_schtiming';
export const MAX = 300;
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
let mem = [];
function read() { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return mem; } }
function write(a) { mem = a; try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) { /* 無痕模式、滿了：只留記憶體裡這一輪 */ } }
export function record(kind, ms, extra) {
  const a = read(); a.push(Object.assign({ at: new Date().toISOString(), k: kind, ms: Math.round(ms) }, extra || {}));
  write(a.length > MAX ? a.slice(a.length - MAX) : a);
}
/** 開始計時；回傳「停止」函式：stop(ok, extra) 記一筆。重複呼叫只記第一次 */
export function startTiming(kind, extra) {
  const t0 = now(); let done = false;
  return (ok, more) => { if (done) return; done = true; try { record(kind, now() - t0, Object.assign({ ok: ok !== false }, extra || {}, more || {})); } catch (e) { /* 計時不能影響排班 */ } };
}
export function summary() {
  const by = {};
  for (const r of read()) (by[r.k + (r.hit === true ? '(hit)' : '')] = by[r.k + (r.hit === true ? '(hit)' : '')] || []).push(r.ms);
  const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
  return Object.fromEntries(Object.entries(by).map(([k, v]) => { v.sort((x, y) => x - y); return [k, { n: v.length, median: pct(v, 0.5), p90: pct(v, 0.9), max: v[v.length - 1] }]; }));
}
if (typeof window !== 'undefined') window.schTiming = { dump: read, summary, clear: () => write([]) };
