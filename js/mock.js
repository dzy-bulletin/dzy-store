// 瀏覽器內假後端（?mode=mock）。實作 plan.md「共用契約」全部端點，資料存 localStorage（dzystore_mockdb），
// 方便重整後仍在；清掉該 key 即回到初始。
// ⚠ 以下密碼只是測試用，不是真密碼：
//   TEST1 / store-test-1234（門市 mala，出勤核定密碼 1234；duty 為空字串＝預設 0000，第一次要改）   TEST2 / store-test-1234（門市 mzt，功能全開）   ADMIN / admin-test-1234（管理者 hq）
import { whileLeaving } from './leaving.js';
import { lossMock, lossAlias } from './mock-loss.js';
import { transferMock, transferHome, TRANSFER_NODES, DEFAULT_TRANSFER_ALIAS } from './mock-transfer.js';   // 門市調撥假後端（獨立檔）
import { LEAVE_TYPES as MOCK_LEAVES, viewCanWrite } from '../modules/duty/calc.js';
import { isVoteDay } from '../modules/duty/vote-days.js';      // 投票日不檢查滿 8 小時（同打卡端 reqFt8_，2026-11-29）
import { tripCoverCards } from '../modules/duty/trip-cover.js';      // 出差單蓋住卡差（2026-12-07，同打卡端 tripCoverLeft_；e2e 設 d.tripCover 才開）
import { cardDiffs } from '../modules/duty/core-calc.js';      // 每張卡跟核定差（同打卡端 reqCardDiffs_）   // 假別名稱沿用內建清單，假後端的「薪酬假別表」預設就是這些
import { inventory as invMock, homeItems as invHome } from './mock-inventory.js';   // 庫存盤點假後端（另一支檔案）
import { vorderMock } from './mock-vorder.js';   // 廠商叫貨假後端（另一支檔案；單價全是假的）
import { hqCfg, hqAct } from './mock-hq.js';      // 總部同仁出差單（2026-11-27）
import { over8Of, over8Text, OVER8_PREFIX } from '../modules/duty/over8.js';      // 上班＋請假超過 8 小時擋核定（2026-12-19，同伺服器 proxy/duty.js；e2e 設 window.__over8On＝true 才開）
const KEY = 'dzystore_mockdb';
// e2e 注入的資料（window.__E2E_DATA，由測試每次隨機產生）；沒有就用下面內建預設，示範模式不受影響。
const E2E = () => (typeof window !== 'undefined' && window.__E2E_DATA) || {};
const clone = x => JSON.parse(JSON.stringify(x));
const DB_VERSION = 15;   // 資料結構／預設名稱改版就加 1：舊瀏覽器留的舊資料版本不符，整包重建
const MODS = ['purchase', 'cashbook', 'duty', 'transfer', 'loss', 'inventory', 'board', 'schedule'];
// 預設不開、管理者逐店打開的功能（同伺服器「預設全部關」）：示範帳號與介面卡片都沒有，e2e 要用時自己加進假資料庫
const OPT_IN = ['vorder'], ALL_MODS = [...MODS, ...OPT_IN];
const LABELS = { purchase: '貨單辨識', cashbook: '收支登記', duty: '出勤核定', transfer: '門市調撥', loss: '耗損登記', inventory: '庫存盤點', board: '叫貨看板', schedule: '自動排班' };
const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n))).map(b => b.toString(16).padStart(2, '0')).join('');
const ok = data => ({ ok: true, data: data === undefined ? {} : data });
const fail = (error, message) => ({ ok: false, error, message });

function seedSlips() {   // 測試注入的貨單：hours_ago＝幾小時前上傳；編號依當天流水號
  const seed = ((E2E().purchase || {}).slips) || [], byDay = {};
  return seed.map(x => {
    const at = new Date(Date.now() - x.hours_ago * 3600e3), day = at.toISOString().slice(0, 10).replace(/-/g, '');
    byDay[day] = (byDay[day] || 0) + 1;
    return { id: `S${day}-${String(byDay[day]).padStart(4, '0')}`, client_id: 'seed-' + hex(8), store: x.store, status: x.status, vendor_name: x.vendor_name,
      uploaded_at: at.toISOString(), photo_count: x.photo_count, return_reason: x.return_reason };
  });
}
// 叫貨看板假後端：回一頁假看板（真的由伺服器代登入 Worker 拿）。e2e 可用 __E2E_DATA.board = { unset: ['代號'] } 模擬沒設定帳密
function boardMock(action, me, b, db) {
  if (action !== 'view') return fail('NOT_FOUND', '找不到這個功能');
  if ((((E2E().board || {}).unset) || []).includes(me.code)) return fail('FORBIDDEN', '這家店的叫貨看板帳號還沒設定，請聯絡管理者');
  db.boardN = (db.boardN || 0) + 1;
  // 版型照營運系統重建後的叫貨看板（server/proxy/board.js onlyStore）：本店一區＋點數字看每日明細。數字是假的
  const esc = v => String(v).replace(/[<>&"]/g, c => `&#${c.charCodeAt(0)};`);
  const items = [['肉燥', '央廚/冷凍', 1.3, 2, '包'], ['滷豆干', '央廚/冷凍', 1.5, 4, '包'], ['鮮肉抄手', '央廚/冷凍', 7.6, 15, '包'], ['紅油', '央廚/常溫', 3.6, 8, '包'], ['麵', '自買', 10.7, 24, '包'], ['大陸妹', '自買', 9.5, 13, '斤']];
  const details = items.map(([n, , u, , unit]) => ({ name: n, unit, total: String(u), days: [{ d: '10/09', w: '五', v: +(u * 0.45).toFixed(2) }, { d: '10/10', w: '六', v: +(u * 0.55).toFixed(2) }] }));
  const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>叫貨看板</title>
    <style>*{box-sizing:border-box}body{font-family:-apple-system,"PingFang TC",sans-serif;margin:0;background:#f4f5f7;color:#0f172a}.wrap{max-width:860px;margin:0 auto;padding:16px}
    h1{font-size:19px;margin:0 0 4px}.sub{color:#64748b;font-size:12.5px;line-height:1.6;margin:0 0 12px}.store{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:14px}
    h2{font-size:17px;margin:0 0 6px}.note{font-size:12.5px;color:#475569;margin:0 0 10px}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #eef2f6;padding:9px 6px;text-align:left;font-size:14px}
    th{color:#64748b;font-size:12px}td small{display:block;color:#94a3b8;font-size:11px}.use-link{border:0;background:none;color:#0070f3;font:inherit;text-decoration:underline;cursor:pointer;padding:0}
    .num{font-weight:800}.modal[hidden]{display:none}.modal{position:fixed;inset:0;display:flex;align-items:center;justify-content:center}.modal-bg{position:absolute;inset:0;background:rgba(15,23,42,.45)}
    .modal-card{position:relative;background:#fff;border-radius:14px;padding:16px;width:min(360px,90vw)}.modal-hd{display:flex;justify-content:space-between;font-weight:800}.modal-x{border:0;background:none;font-size:20px}
    .modal-sub{color:#64748b;font-size:12px;margin:4px 0 10px}.dd-row{display:flex;gap:8px;font-size:13px;padding:4px 0}.modal-foot{text-align:right;margin-top:8px}</style></head>
    <body><div class="wrap"><header><h1 id="bdMockTitle">墨竹亭 · 叫貨看板（${esc(me.name)}）</h1><p class="sub">當期＝上次叫貨日到昨天。建議叫貨量僅供參考，實際下單請由店長判斷。<span id="bdMockN">（示範資料・第 ${db.boardN} 次讀取）</span></p></header>
    <section class="store"><h2>${esc(me.name)}</h2><p class="note">下次叫貨日：10/12（週一）。點「當期使用」的數字可看每天明細。</p>
    <table><thead><tr><th>原物料</th><th>當期使用</th><th>建議叫貨</th></tr></thead><tbody>
    ${items.map(([n, cat, u, sug, unit], i) => `<tr><td>${n}<small>${cat}</small></td><td><button type="button" class="use-link" data-idx="${i}">${u} ${unit}</button></td><td class="num">${sug} ${unit}</td></tr>`).join('')}
    </tbody></table></section></div>
    <div id="ddModal" class="modal" hidden><div class="modal-bg" data-close></div><div class="modal-card"><div class="modal-hd"><span id="ddTitle"></span><button class="modal-x" type="button" data-close aria-label="關閉">×</button></div><div class="modal-sub" id="ddSub"></div><div id="ddBody"></div><div class="modal-foot" id="ddFoot"></div></div></div>
    <script>document.body.dataset.js='ok';var DETAILS=${JSON.stringify(details).replace(/</g, '\\u003c')};
    function showDD(i){var d=DETAILS[i];if(!d)return;document.getElementById('ddTitle').textContent=d.name;document.getElementById('ddSub').textContent='當期使用 · 這一期每天用量（共 '+d.days.length+' 天）';
    var b=document.getElementById('ddBody');b.textContent='';d.days.forEach(function(x){var r=document.createElement('div');r.className='dd-row';r.textContent=x.d+'（'+x.w+'）　'+x.v+' '+d.unit;b.appendChild(r);});
    document.getElementById('ddFoot').textContent='合計　'+d.total+' '+d.unit;document.getElementById('ddModal').hidden=false;}
    document.addEventListener('click',function(e){var b=e.target.closest('.use-link');if(b){showDD(+b.dataset.idx);return;}if(e.target.closest('[data-close]'))document.getElementById('ddModal').hidden=true;});</script></body></html>`;
  return ok({ html, at: new Date().toISOString() });
}
function fresh() {
  const A = E2E().accounts || {}, o = (c, k, d) => (A[c] && A[c][k] !== undefined ? A[c][k] : d);
  const db = {
    v: DB_VERSION,
    accounts: {
      TEST1: { code: 'TEST1', name: o('TEST1', 'name', '測試門市'), brand: 'mala', role: 'store', active: true, pw: o('TEST1', 'pw', 'store-test-1234'), must: false, fails: 0, lockUntil: 0, features: [...MODS], duty: o('TEST1', 'duty', '1234') },
      TEST2: { code: 'TEST2', name: o('TEST2', 'name', '墨竹亭測試店'), brand: 'mzt', role: 'store', active: true, pw: o('TEST2', 'pw', 'store-test-1234'), must: false, fails: 0, lockUntil: 0, features: [...MODS], duty: o('TEST2', 'duty', '1234') },
      ADMIN: { code: 'ADMIN', name: '系統管理者', brand: 'hq', role: 'admin', active: true, pw: o('ADMIN', 'pw', 'admin-test-1234'), must: false, fails: 0, lockUntil: 0, features: [...MODS], duty: '' },
    },
    sessions: {}, audit: [], slips: seedSlips(), alias: {}, vault: {},
    ui: { systemName: '鼎兆元｜門市營運系統', logoUrl: '', colors: { red: '#E8380D', black: '#231815' },
      cards: MODS.map((id, i) => ({ id, label: LABELS[id], visible: true, order: i + 1 })), banner: '' },
  };
  addHqAccounts(db);
  (E2E().extraAccounts || []).forEach(x => { db.accounts[x.code] = { code: x.code, name: x.name, brand: x.brand, role: 'store', active: true, pw: '000000', must: true, fails: 0, lockUntil: 0, features: [...x.features], duty: '' }; });
  return db;
}
// 總部自填排班（TESTHQ，服務帳號、打卡店別 hq）與央廚固定排班（TESTCF，打卡店別 cf）的示範店：不列在登入頁與後台清單（hidden），只有對應的假身分進得去
function addHqAccounts(d) {
  if (!d.accounts.TESTHQ) d.accounts.TESTHQ = { code: 'TESTHQ', name: '鼎兆元總部（測試）', brand: 'hq', role: 'service', active: true, pw: '', must: false, fails: 0, lockUntil: 0, features: ['duty', 'schedule'], duty: '', hidden: true, mode: 'self', clock: 'hq' };
  if (!d.accounts.TESTCF) d.accounts.TESTCF = { code: 'TESTCF', name: '央廚（測試）', brand: 'cf', role: 'store', active: true, pw: '', must: false, fails: 0, lockUntil: 0, features: ['duty', 'schedule'], duty: '', hidden: true, mode: 'fixed', clock: 'cf', managers: ['DZY111', 'DZY104'] };
}
let db;
function load() {
  if (db) return db;
  try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
  if (!db || db.v !== DB_VERSION) db = fresh();   // 版本不符（舊瀏覽器留著舊卡片名稱與順序）→ 整包重建
  addHqAccounts(db);
  return db;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} }
const rid = () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.split('').sort(() => Math.random() - .5).slice(0, 10).join('');
// 生效中的功能＝管理者開通的（features）減掉門市自己關掉的（storeOff）；與伺服器 featuresOf 一致
const eff = a => a.features.filter(f => !(a.storeOff || []).includes(f));
// 門市共用帳號、後台管理者沒有個人身分，不可用廠商叫貨（同 server/auth.js loginFeatures；開關在 server/vorder-access.js）
const loginFeatures = a => eff(a).filter(f => f !== 'vorder');
const pub = (a, token) => ({ code: a.code, name: a.name, role: a.role, brand: a.brand, mustChangePassword: a.must, features: loginFeatures(a), ...(token ? { token: token.token, expiresAt: token.expiresAt } : {}) });
let curActor = null;   // 個人登入的姓名（寫進操作紀錄的「操作人」；門市登入沒有＝畫面顯示「門市帳號」）
function log(code, module, action, okk, error, actor) { db.audit.unshift({ at: new Date().toISOString(), code, module, action, ok: okk, ms: 5, error: error || '', ...((actor || curActor) ? { actor: actor || curActor } : {}) }); db.audit.length = Math.min(db.audit.length, 500); }
// 個人帳號登入的假後端放在 mock-person.js（用到才載入）。PM＝已載入的模組
let PM = null, PMP = null;
const needPerson = (path, token) => {
  if (/^\/(sso|store-perm)/.test(path) || /^\/admin\/(unit-map|store-login-off)/.test(path)) return true;
  try { const raw = JSON.parse(localStorage.getItem(KEY) || 'null'); return !!(token && raw && raw.sessions && raw.sessions[token] && raw.sessions[token].sub); } catch (e) { return false; }
};
// 假的管理系統發入場券（示範模式的「用管理系統帳號登入」鍵與 e2e 用）；mockPersona＝這個瀏覽器扮演誰（localStorage dzystore_mockwho，預設陳小明店長）
export async function mintTicket(sub) {
  const P = await whileLeaving(import('./mock-person.js')); db = null; load();
  if (!db.personas) Object.assign(db, P.seed());
  const t = P.mint(db, sub); save(); return t;
}
export const mockPersona = () => { try { return localStorage.getItem('dzystore_mockwho') || 'DZY023'; } catch (e) { return 'DZY023'; } };

export async function handle(method, path, body, token) {
  await new Promise(r => setTimeout(r, 60));
  if (window.__netDown) throw new TypeError('Failed to fetch');      // e2e：模擬連不上系統（網路錯誤）
  if (path === '/logout' && window.__logoutMs) await new Promise(r => setTimeout(r, window.__logoutMs));      // e2e：模擬慢網路下 /logout 很晚才到伺服器
  const pth = path.split('?')[0];
  if (needPerson(pth, token)) { if (!PMP) PMP = whileLeaving(import('./mock-person.js')); PM = await PMP; } else PM = null;       // 先載入再讀資料庫，避免載入期間別的請求改掉 db
  db = null; load(); body = body || {};
  const before = JSON.stringify(db);      // 只在資料真的有改時才存（2026-11-14）：讀取請求晚到時不會把別處剛改的資料蓋回舊的
  if (PM && !db.personas) Object.assign(db, PM.seed());
  curActor = null;
  const r = await route(method, path.split('?')[0], path.includes('?') ? new URLSearchParams(path.split('?')[1]) : new URLSearchParams(), body, token);   // 自動排班假後端是 async（要讀假日表），等它做完才存
  if (JSON.stringify(db) !== before) save();
  return r;
}

function route(method, p, q, b, token) {
  if (method === 'GET' && p === '/ui') {
    const order = { mala: 1, mzt: 2, yiwu: 3, cf: 4 };
    const stores = Object.values(db.accounts).filter(a => !a.hidden).filter(a => a.role === 'store' && a.active)   // 示範帳號都是 TEST 開頭，不套伺服器的測試店過濾
      .sort((a, b) => (order[a.brand] || 5) - (order[b.brand] || 5) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)).map(a => ({ code: a.code, name: a.name }));
    return ok({ ...db.ui, stores, sso: E2E().sso !== false });      // sso：伺服器有設管理系統連線才有；示範模式預設有（e2e 可用 __E2E_DATA.sso=false 關掉，驗證舊畫面不變）
  }
  if (method === 'POST' && p === '/login') {
    const a = db.accounts[String(b.code || '').toUpperCase()];
    if (!a) return fail('AUTH', '代號或密碼不對');
    if (a.lockUntil > Date.now()) { return fail('LOCKED', '連續輸入錯誤，帳號已鎖定，請 15 分鐘後再試或請管理者解鎖'); }
    if (a.active && a.pw === b.password && a.role === 'store' && (db.storeLoginOff || []).includes(a.code)) return fail('FORBIDDEN', '這家店已改用個人帳號登入');
    if (!a.active || a.pw !== b.password) {
      if (a.active) a.fails++;
      if (a.fails >= 5) { a.lockUntil = Date.now() + 15 * 60000; a.fails = 0; }
      log(a.code, 'auth', 'login', false, '密碼錯誤'); return fail('AUTH', '代號或密碼不對');
    }
    a.fails = 0;
    if (b.password === '000000') a.must = true;   // 與伺服器一致：用預設密碼登入一律強制改
    const t = { token: hex(32), expiresAt: new Date(Date.now() + 12 * 3600e3).toISOString(), code: a.code, duty: false };
    db.sessions[t.token] = t; log(a.code, 'auth', 'login', true);
    return ok(pub(a, t));
  }
  const pub0 = PM && PM.publicRoute(db, method, p, b, eff, log);
  if (pub0) return pub0;
  const s = token && db.sessions[token];
  if (!s || Date.parse(s.expiresAt) <= Date.now()) return fail('AUTH', '登入已過期，請重新登入');
  const me = db.accounts[s.code];
  if (!me || !me.active) return fail('AUTH', '登入已過期，請重新登入');
  if (!s.sub && me.role === 'store' && (db.storeLoginOff || []).includes(me.code)) return fail('AUTH', '這家店已改用個人帳號登入，請重新登入');
  // 個人登入（管理系統帳號）：功能由「本店預設／自訂／支援」算出，每個請求重算（店長改權限立刻生效）；帳號停用或沒有權限就登出
  const per = s.sub && PM ? PM.personaOf(db, s.sub) : null;
  const pa = per ? PM.access(db, per, s.code, eff) : null;
  if (s.sub && (!per || per.active === false || !pa.features.length)) { delete db.sessions[token]; return fail('AUTH', '帳號已停用或沒有這家店的權限'); }
  const mx = per ? { ...me, features: pa.features, storeOff: [], must: false, person: { sub: per.sub, name: per.name }, canVoid: pa.canVoid, isManager: pa.isManager, scheduleAdmin: pa.scheduleAdmin } : me;
  if (per) { s.duty = pa.features.includes('duty'); curActor = per.name; }
  if (method === 'POST' && p === '/logout') { delete db.sessions[token]; return ok(); }
  if (method === 'GET' && p === '/me') return ok(per ? PM.sessionBody(db, per, s.code, eff, null) : pub(me));
  if (per && method === 'POST' && p === '/sso/switch') return PM.personRoute(db, method, p, b, s, per, eff, log);
  if (PM && /^\/store-perm/.test(p)) { const r = PM.storePermRoute(db, method, p, q, b, s, per, me, eff, log); if (r) return r; }
  if (per && method === 'POST' && p === '/password') return fail('FORBIDDEN', '個人帳號不使用門市密碼');
  if (method === 'POST' && p === '/password') {
    if (me.pw !== b.oldPassword) return fail('AUTH', '目前的密碼不對');
    if (b.newPassword === '000000') return fail('BAD_INPUT', '新密碼不可以是預設密碼 000000');
    if (String(b.newPassword || '').length < 8) return fail('BAD_INPUT', '新密碼至少要 8 碼');
    me.pw = b.newPassword; me.must = false; return ok();
  }
  if (mx.must) return fail('MUST_CHANGE_PASSWORD', '請先改密碼');
  if (method === 'POST' && p === '/duty/unlock') {
    if (per) return pa.features.includes('duty') ? ok({ unlocked: true }) : fail('FORBIDDEN', '這個帳號沒有開通出勤核定');      // 個人登入：有出勤核定入口就已解鎖，不用輸入核定密碼
    if (b.password !== (me.duty || '0000')) { log(me.code, 'duty', 'unlock', false, '密碼錯誤'); return fail('FORBIDDEN', '核定密碼不對'); }
    s.duty = true; s.dutyMust = !me.duty; log(me.code, 'duty', 'unlock', true); return ok(s.dutyMust ? { unlocked: true, mustChange: true } : { unlocked: true });
  }
  if (method === 'POST' && p === '/duty/password') {
    if (per) return fail('FORBIDDEN', '個人帳號不使用出勤核定通行碼');
    if (!s.duty) return fail('FORBIDDEN', '請先輸入目前的核定密碼');
    if (String(b.newPassword || '').length < 4) return fail('BAD_INPUT', '新的核定密碼至少 4 碼');
    if (b.newPassword === '0000') return fail('BAD_INPUT', '新的核定密碼不可以是預設的 0000');
    me.duty = b.newPassword; s.dutyMust = false;
    for (const t of Object.values(db.sessions)) if (t.code === me.code && t !== s) { t.duty = false; t.dutyMust = false; }
    log(me.code, 'duty', 'password', true); return ok();
  }
  if (p === '/my/features') {   // 門市自己開關功能（只限門市帳號、只動自己、只能在管理者開通的範圍內）
    if (me.role !== 'store') return fail('FORBIDDEN', '管理者帳號請到後台管理的功能開關設定');
    if (per && !pa.isManager) return fail('FORBIDDEN', '只有這家店的店長可以開關功能');
    me.storeOff = me.storeOff || [];
    if (method === 'GET') return ok({ items: ALL_MODS.filter(f => f !== 'duty' && f !== 'schedule' && (f !== 'vorder' || per) && me.features.includes(f)).map(id => ({ id, on: !me.storeOff.includes(id) })) });
    if (method === 'POST') {
      if (typeof b.on !== 'boolean') return fail('BAD_INPUT', '開關狀態必須是 true 或 false');
      if (b.feature === 'duty') return fail('BAD_INPUT', '出勤核定由管理系統考勤管理統一管理');   // 與伺服器一致（2026-10-24，spec §17.4）
      if (b.feature === 'schedule') return fail('BAD_INPUT', '自動排班由管理系統排班管理統一管理');
      if (!ALL_MODS.includes(b.feature) || !me.features.includes(b.feature)) return fail('BAD_INPUT', '這個功能沒有開通，要使用請洽管理者');
      me.storeOff = me.storeOff.filter(f => f !== b.feature);
      if (!b.on) me.storeOff.push(b.feature);
      log(me.code, 'settings', 'features', true);
      const vo = !!per && PM.access(db, per, s.code, eff).features.includes('vorder');      // 改完開關再算一次（同伺服器）
      return ok({ features: eff(me).filter(f => f !== 'vorder' || vo) });
    }
  }
  if (method === 'GET' && p === '/home') return ok(homeFor(mx));
  let m = p.match(/^\/m\/(\w+)\/(\w+)$/);
  if (method === 'POST' && m) {
    if (!ALL_MODS.includes(m[1]) || !eff(mx).includes(m[1]) || (m[1] === 'vorder' && !per)) return fail('FORBIDDEN', '這家店沒有開通這個功能');
    if ((db.fail || []).includes(m[1] + '/' + m[2])) return fail('UPSTREAM', '伺服器暫時沒有回應，請稍後再試');   // e2e 用：db.fail = ['模組/動作'] 讓那個動作失敗
    if (m[1] === 'duty' && s.dutyMust) return fail('DUTY_MUST_CHANGE', '請先把出勤核定通行碼改成自己的');
    if (m[1] === 'duty' && !s.duty) return fail('FORBIDDEN', '請先輸入出勤核定通行碼');
    if (m[1] === 'purchase') return purchase(m[2], mx, b);
    if (m[1] === 'cashbook') return cashbook(m[2], mx, b);
    if (m[1] === 'duty' && window.__dutySync && window.__dutySync[m[2]] > 0) {      // e2e（2026-11-21 資料更新中，mod_duty_sync）：window.__dutySync＝{動作: 前幾次回「資料更新中」}；記每次的店別、同仁
      const w = window; w.__dutySync[m[2]]--;
      (w.__dutySyncSeen = w.__dutySyncSeen || []).push({ a: m[2], store: (b && (b.asStore || b.store)) || '', emp: (b && b.emp_id) || '', at: Date.now() });
      return new Promise((res) => setTimeout(() => res(Object.assign(fail('CONFLICT', '資料更新中，請稍候…'), { reason: 'duty_syncing', retry_ms: w.__dutySyncRetryMs || 300 })), w.__dutySyncServerMs || 100));
    }
    if (m[1] === 'duty' && window.__dutyStuck && window.__dutyStuck[m[2]] > 0) {      // e2e（2026-11-21 寫回卡住，mod_duty_sync D）：window.__dutyStuck＝{動作: 前幾次回「這位同仁上一筆還在送往打卡系統…」（reason duty_stuck，不帶 retry_ms）}
      const w = window; w.__dutyStuck[m[2]]--;
      (w.__dutyStuckSeen = w.__dutyStuckSeen || []).push({ a: m[2], emp: (b && b.emp_id) || '', at: Date.now() });
      return new Promise((res) => setTimeout(() => res(Object.assign(fail('CONFLICT', '這位同仁上一筆還在送往打卡系統，暫時不能動這位同仁，可先處理其他人'), { reason: 'duty_stuck' })), 100));
    }
    if (m[1] === 'duty' && m[2] === 'mgr_approve_check' && Array.isArray(window.__dutyRecent)) {      // e2e（2026-12-04 核定前檢查不等副本，mod_duty_nowait）：window.__dutyRecent＝[員編]：這幾位的檢查結果標 recent_change（同伺服器 DUTY_CHECK_NOWAIT）；記每次檢查問了誰
      const w = window; (w.__dutyCheckSeen = w.__dutyCheckSeen || []).push(((b && b.items) || []).map((x) => String(x && x.emp_id)));
      return Promise.resolve(duty(m[2], mx, s, b)).then((x) => { if (x && x.ok && x.data && Array.isArray(x.data.results)) x.data.results.forEach((r) => { if (r && w.__dutyRecent.includes(String(r.emp_id))) r.recent_change = true; }); return x; });
    }
    if (m[1] === 'duty' && m[2] === 'mgr_approve' && window.__dutyDelay) {      // e2e：核定拖慢，並記同時進行的最大請求數（驗一鍵核定循序、不併發）
      const w = window; w.__dutyInflight = (w.__dutyInflight || 0) + 1; w.__dutyMax = Math.max(w.__dutyMax || 0, w.__dutyInflight);
      return new Promise(res => setTimeout(() => { try { res(duty(m[2], mx, s, b)); } finally { w.__dutyInflight--; } }, w.__dutyDelay));
    }
    if (m[1] === 'duty' && m[2] === 'mgr_pending_approvals' && window.__dutyPrev && !(b && b.__pv)) {      // e2e（2026-11-20 月初先畫本月、上個月晚到再補，mod_duty_late）：window.__dutyPrev＝{ ym, items 或 byStore:{店:items}, ms 或 msBy:{店:毫秒}, seq:[{ms,items}…], fail, curEmpty（本月沒有待核定）}
      const w = window, pv = w.__dutyPrev, as = (b && b.asStore) || (mx && mx.code) || '';
      if (b && b.ym === pv.ym) {      // 上個月那次：不走副本、慢慢回（或失敗）
        (w.__dutyPrevReads = w.__dutyPrevReads || []).push({ store: as, at: Date.now() });
        const sq = Array.isArray(pv.seq) ? pv.seq[Math.min(w.__dutyPrevReads.length - 1, pv.seq.length - 1)] : null;      // seq：依第幾次讀取各自的延遲與內容（驗同一家店重新讀之後，舊的那次晚到不蓋新的）
        const ms = sq ? sq.ms : pv.msBy && pv.msBy[as] !== undefined ? pv.msBy[as] : (pv.ms || 0);
        const items = sq ? sq.items : pv.byStore ? (pv.byStore[as] || []) : (pv.items || []);
        return new Promise(res => setTimeout(() => res(pv.fail ? fail('TIMEOUT', '打卡系統回應太久，請稍後再試') : ok({ ym: pv.ym, today: pv.ym + '-28', items: items.map(x => ({ ...x })) })), ms));
      }
      return Promise.resolve(route(method, p, q, Object.assign({}, b, { __pv: 1 }), token)).then(x => { if (x && x.ok && x.data && Array.isArray(x.data.items)) { x.data.prev_due = pv.ym; if (pv.curEmpty) x.data.items = []; } return x; });      // 本月那次：照常回，月初多標 prev_due
    }
    if (m[1] === 'duty' && (m[2] === 'mgr_req_pending' || m[2] === 'mgr_day') && window.__dutyPrev && window.__dutyPrev.curEmpty && !(b && b.__pv)) return Promise.resolve(route(method, p, q, Object.assign({}, b, { __pv: 1 }), token)).then(x => { if (x && x.ok && x.data) { if (Array.isArray(x.data.items)) x.data.items = []; if (Array.isArray(x.data.employees)) x.data.employees = []; } return x; });      // curEmpty：本月沒有待核定、沒有待審申請、昨天沒有要核的人（讓核定頁真的落到「到昨天為止都核定完了」那一畫面）
    if (m[1] === 'duty' && b && b.peek === true) {                              // 示範／e2e：window.__dutySnapAt 有值＝Mac mini 有上次資料，馬上回、不受延遲和故障影響
      if (!window.__dutySnapAt || m[2] === 'all') return ok({ snapshot_at: null });
      const peeked = dutyDo(dutyDb(), m[2], Object.assign({}, b, { peek: undefined }));
      if (peeked && peeked.ok && peeked.data) { peeked.data.snapshot_at = window.__dutySnapAt; if (window.__dutySnapReplica) peeked.data.snapshot_kind = 'replica'; }
      return peeked;
    }
    if (m[1] === 'duty' && typeof window.__dutyGate === 'function' && window.__dutyGate(m[2], b || {})) {      // e2e（mod_duty_interleave，2026-11-23）：這一趟先停住，測試決定什麼時候回、成功或失敗；送出核定記下送出當下畫面的日期、卡片在不在、示範後端當下的版本
      const w = window, id = (w.__dutyParkSeq = (w.__dutyParkSeq || 0) + 1);
      if (m[2] === 'mgr_approve') (w.__dutyWrites = w.__dutyWrites || []).push({ id, emp_id: String(b.emp_id || ''), date: b.date || '', base_ver: b.base_ver || '', cur_ver: mverOf(dutyDb(), b.date, b.emp_id), shown: (document.querySelector('#dqDate') || {}).value || '', on_screen: !!document.querySelector('.dq-card[data-key="' + b.emp_id + '"], .dq-card[data-key="' + (b.store || '') + '|' + b.emp_id + '"]'), step: w.__dqStep || 0, concurrent: (w.__dutyParked || []).filter((x) => x.a === 'mgr_approve').length, page_ver: (() => { const q = document.querySelector('.dq'), v = q && q.__dqDebug ? q.__dqDebug().vers : null; return v ? (v[String(b.emp_id || '')] !== undefined ? v[String(b.emp_id || '')] : v[(b.store || '') + '|' + b.emp_id]) : null; })(), dup: (w.__dutyParked || []).some((x) => x.a === 'mgr_approve' && x.emp_id === String(b.emp_id || '') && x.date === (b.date || '')) });
      return new Promise((res, rej) => { (w.__dutyParked = w.__dutyParked || []).push({ id, a: m[2], fresh: !!(b && b.fresh === true), emp_id: String((b && b.emp_id) || ''), date: (b && b.date) || '', go: () => res(duty(m[2], mx, s, b)), no: () => res(fail('UPSTREAM', '伺服器暫時沒有回應，請稍後再試')),
        cf: () => res(fail('CONFLICT', '你打開之後，這位同仁這天的資料有變動，請看過最新的再核定一次')), net: () => rej(new Error('network down')) }); });      // cf＝伺服器回 409；net＝連不上（fetch 被拒絕）
    }
    if (m[1] === 'duty' && b && b.fresh === true && window.__dutyFreshFail) return new Promise((res) => setTimeout(() => res(fail('TIMEOUT', '打卡系統回應太久，請稍後再試')), 200));      // e2e：「直接向打卡系統讀取」也讀不到（第 1 階段）
    if (m[1] === 'duty' && window.__dutyUpMs) (window.__dutyReads = window.__dutyReads || []).push({ a: m[2], date: (b && b.date) || '', store: (b && (b.asStore || b.store)) || '', fresh: !!(b && b.fresh), op: (b && b.op) || '', at: Date.now() });      // e2e：記讀了什麼（驗換頁後背景再問不再發；op＝全部門市合併讀的動作）
    if (m[1] === 'duty' && window.__dutyUpMs) {      // e2e（2026-11-18 核定工時 3 秒內，mod_duty_fast）：模擬打卡上游延遲 __dutyUpMs；__dutyMirrorFirst＝伺服器副本先給
      const w = window, MF = ['mgr_day', 'mgr_req_day', 'mgr_pending_approvals', 'mgr_req_pending', 'payroll_leave_options'];
      const cold = !!(b && typeof b.date === 'string' && w.__dutyColdBefore && b.date < w.__dutyColdBefore);      // 副本範圍外的日子（冷資料）
      const leaveHard = m[2] === 'payroll_leave_options' && w.__dutyLeaveHard;      // 假別額度剛收到跟假別有關的變動：伺服器照舊等新的
      if (w.__dutyLeaveFail && m[2] === 'payroll_leave_options') return new Promise((res) => setTimeout(() => res(fail('TIMEOUT', '打卡系統回應太久，請稍後再試')), (b && b.fresh === true && w.__dutyFreshBy && w.__dutyFreshBy[m[2]]) || 300));      // 直接問打卡的那一趟照 __dutyFreshBy 拖久再失敗（e2e mod_duty_inflight）
      if (b && b.fresh === true && w.__dutyFreshNoEmp && (m[2] === 'mgr_day' || (m[2] === 'all' && b.op === 'mgr_day'))) return new Promise((res) => setTimeout(() => res(ok({ date: b.date || '' })), 100));      // e2e（2026-11-24 獨立審查第 6 條）：直接問打卡回了成功卻沒有名單
      if (b && b.fresh === true) return new Promise((res) => setTimeout(() => res(duty(m[2], mx, s, b)), (w.__dutyFreshBy && w.__dutyFreshBy[m[2]] != null ? w.__dutyFreshBy[m[2]] : w.__dutyFreshMs) || 200));      // 送出前重讀：直接問打卡（不給副本）；__dutyFreshBy[動作]＝個別指定（e2e mod_duty_inflight：核定後重讀與送出前查額度分開拉長）
      const onlyActs = Array.isArray(w.__dutyStaleActs) ? w.__dutyStaleActs : null;      // 只有這幾支先給副本舊值（例：名單是新的、已核准申請是舊的，審查 R1）
      if (onlyActs && MF.includes(m[2]) && !onlyActs.includes(m[2])) return duty(m[2], mx, s, b);      // 其他支：馬上回新的
      if (w.__dutyMirrorFirst && MF.includes(m[2]) && !cold && !(b && b.ym) && !leaveHard && (!onlyActs || onlyActs.includes(m[2]))) {      // 副本馬上回；第一次問之後 __dutyUpMs 內都標 mirror_stale 而且是「第一次問到的那份」（舊值，之後資料變了也一樣），之後是新的
        w.__dutyMF = w.__dutyMF || {}; w.__dutyMFData = w.__dutyMFData || {};
        const key = ((me && me.code) || '') + '|' + (b && b.asStore || '') + '|' + m[2] + '|' + ((b && b.date) || ''), t0 = w.__dutyMF[key] || (w.__dutyMF[key] = Date.now());
        return Promise.resolve(duty(m[2], mx, s, b)).then((x) => {
          if (!(x && x.ok && x.data && typeof x.data === 'object')) return x;
          const st = Date.now() - t0 < w.__dutyUpMs;
          if (st && w.__dutyMFData[key]) x = JSON.parse(w.__dutyMFData[key]); else if (st) w.__dutyMFData[key] = JSON.stringify(x);
          x.data.mirror_at = st ? t0 - 60000 : Date.now(); if (st) x.data.mirror_stale = true; else delete x.data.mirror_stale;
          return x;
        });
      }
      if (m[2] === 'mgr_approve_check' && w.__dutyCheckMs !== undefined) return new Promise((res) => setTimeout(() => res(duty(m[2], mx, s, b)), w.__dutyCheckMs));
      if (MF.includes(m[2]) || ['mgr_approve_check', 'mgr_roster'].includes(m[2])) return new Promise((res) => setTimeout(() => res(duty(m[2], mx, s, b)), w.__dutyUpMs));
    }
    if (m[1] === 'duty' && window.__dutyDelays && window.__dutyDelays[m[2]]) {      // e2e：指定動作拖慢（驗名單先顯示）
      return new Promise(res => setTimeout(() => res(window.__dutyDelayFail && window.__dutyDelayFail[m[2]] ? fail('UPSTREAM', '伺服器暫時沒有回應，請稍後再試') : duty(m[2], mx, s, b)), window.__dutyDelays[m[2]]));      // __dutyDelayFail[動作]＝拖完之後才失敗（驗逾時後晚到的是錯誤）
    }
    if (m[1] === 'duty') return duty(m[2], mx, s, b);
    if (m[1] === 'transfer') return transferMock(m[2], mx, b, db);
    if (m[1] === 'inventory') return invMock(m[2], mx, b, db);
    if (m[1] === 'loss') return lossMock(m[2], mx, b, db);
    if (m[1] === 'board') return boardMock(m[2], mx, b, db);
    if (m[1] === 'vorder') return vorderMock(m[2], mx, b, db);
    if (m[1] === 'schedule' && !per && me.role === 'store' && !['load', 'dayPlan', 'annual', 'lockLog'].includes(m[2])) return fail('FORBIDDEN', '排班請用管理系統個人帳號：人資部門 → 排班管理');   // 門市帳號（共用店號）不能排班，同 server/schedule.js mod()
    if (m[1] === 'schedule' && per && !pa.scheduleAdmin && !['load', 'dayPlan', 'annual', 'lockLog'].includes(m[2]) && !/^(self|fixed)[A-Z]/.test(m[2]) && !(pa.shiftAdmin && ['saveShift', 'shiftUses', 'deleteShift'].includes(m[2]))) return fail('FORBIDDEN', '只有本店店長、人資主管或管理員可以排班，你只能查看');   // 同 server/schedule.js mod()（總部總監 shiftAdmin 只多放行 saveShift）
    if (m[1] === 'schedule' && per && !pa.scheduleAdmin && me.mode === 'self' && ['load', 'annual', 'lockLog'].includes(m[2])) return fail('FORBIDDEN', '總部的班表請到「我的班表」查看');   // 同 server/schedule.js mod()：總部整店班表只給能排班的人
    if (m[1] === 'schedule') return whileLeaving(import('./mock-schedule.js')).then(x => x.schedule(m[2], mx, b, db, s, { pa, addEmployee: name => dutyDo(dutyDb(), 'mgr_add_employee', { name }) }));   // 用到才載入（排班計算檔案多，放在開頁就載會拉長每一頁的載入時間，WebKit 換頁時更容易打斷其他假資料的讀取）
    return fail('NOT_FOUND', '還在搬移中，暫時請用原本的系統');
  }
  if (p.startsWith('/admin/')) {
    if (me.role !== 'admin') return fail('FORBIDDEN', '只有管理者可以使用');
    const ar = PM && PM.adminRoute(db, method, p, b, me, log);
    return ar || admin(method, p, q, b, me);
  }
  return fail('NOT_FOUND', '找不到這個功能');
}

// ---------- 首頁待辦與異常（對照 server/home.js 的規則；用假資料算）----------
// db.homeFaults（測試用，e2e 直接寫進 localStorage）：['cashbook', …]＝該模組讀不到；不動各模組的呼叫計數
function homeFor(me) {
  const has = id => eff(me).includes(id);
  const bad = id => (db.homeFaults || []).includes(id);
  const items = [], errors = [];
  const ERR = { purchase: '貨單辨識暫時讀不到', cashbook: '收支登記暫時讀不到' };
  const add = (module, level, text, count, link) => items.push({ module, level, text, count, link });
  // 出勤待辦（沒核定天數、加班請假申請、新手機）已移到管理系統首頁，這裡不再列 duty（2026-10-24，spec §17.4，與伺服器 /home 一致）
  if (has('purchase')) {
    if (bad('purchase')) errors.push({ module: 'purchase', message: ERR.purchase });
    else {
      if (!db.slips) db.slips = seedSlips();
      const mine = db.slips.filter(x => x.store === me.code && Date.parse(x.uploaded_at) >= Date.now() - STORE_SLIPS_DAYS * 86400e3);
      const nBad = mine.filter(x => x.status === 'failed' || x.status === 'returned').length;
      const nSlow = mine.filter(x => ['uploaded', 'queued', 'recognizing'].includes(x.status) && Date.now() - Date.parse(x.uploaded_at) > 2 * 3600e3).length;
      if (nBad) add('purchase', 'error', `${nBad} 張貨單要重拍或處理`, nBad, '#/purchase/mine');
      if (nSlow) add('purchase', 'warn', `${nSlow} 張貨單辨識超過 2 小時`, nSlow, '#/purchase/mine');
    }
  }
  if (has('cashbook')) {
    if (bad('cashbook')) errors.push({ module: 'cashbook', message: ERR.cashbook });
    else {
      const t = taipeiDay(), y = +t.slice(0, 4), mo = +t.slice(5, 7);
      const prev = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
      if (!db.cb) db.cb = cbSeed();
      const locked = ((db.cb.locks && db.cb.locks[me.code]) || []).includes(prev);
      if (+t.slice(8, 10) > 5 && !locked) add('cashbook', 'todo', `上個月（${prev}）還沒月結`, 1, `#/cashbook/close/${prev}`);
    }
  }
  if (has('transfer')) items.push(...transferHome(db, me));
  if (has('inventory')) items.push(...invHome(me, db));
  // 自動排班「班表還沒送到 LINE」已移到管理系統首頁排班管理那一組（2026-10-24，hr-move-spec §4，與伺服器 /home 一致）
  const rank = { error: 0, warn: 1, todo: 2 };
  items.sort((a, c) => rank[a.level] - rank[c.level]);
  return { items, errors, at: new Date().toISOString() };
}

function admin(method, p, q, b, me) {
  const acc = () => db.accounts[String(b.code || '').toUpperCase()];
  if (method === 'GET' && p === '/admin/accounts')
    return ok(Object.values(db.accounts).filter(a => !a.hidden).map(a => ({ code: a.code, name: a.name, brand: a.brand, role: a.role, active: a.active, locked: a.lockUntil > Date.now(), mustChangePassword: a.must, features: a.features, storeOff: (a.storeOff || []).filter(f => a.features.includes(f)) })));
  if (method === 'POST' && p === '/admin/accounts') {
    const code = String(b.code || '').toUpperCase();
    if (!/^[A-Z0-9]{2,10}$/.test(code)) return fail('BAD_INPUT', '門市代號要是 2-10 碼的大寫英數字');
    if (db.accounts[code]) return fail('BAD_INPUT', '這個代號已經有人用了');
    if (!String(b.name || '').trim()) return fail('BAD_INPUT', '請填店名');
    if (!['mala', 'mzt', 'yiwu', 'cf', 'hq'].includes(b.brand)) return fail('BAD_INPUT', '品牌不正確');
    if (!['store', 'admin'].includes(b.role)) return fail('BAD_INPUT', '角色不正確');
    const pw = '000000';
    db.accounts[code] = { code, name: b.name.trim(), brand: b.brand, role: b.role, active: true, pw, must: true, fails: 0, lockUntil: 0, features: [], duty: '' };
    log(me.code, 'admin', 'account.create', true); return ok({ tempPassword: pw });
  }
  if (method === 'POST' && p === '/admin/accounts/update') {
    const a = acc(); if (!a) return fail('NOT_FOUND', '找不到這個帳號');
    if (b.name !== undefined) { if (!String(b.name).trim()) return fail('BAD_INPUT', '店名不能空白'); a.name = String(b.name).trim(); }
    if (b.active !== undefined) { if (a.code === me.code && !b.active) return fail('BAD_INPUT', '不能停用自己'); a.active = !!b.active; }
    if (b.unlock) { a.lockUntil = 0; a.fails = 0; }
    log(me.code, 'admin', 'account.update', true); return ok();
  }
  if (method === 'POST' && p === '/admin/accounts/reset') {
    const a = acc(); if (!a) return fail('NOT_FOUND', '找不到這個帳號');
    a.pw = '000000'; a.must = true;
    for (const t of Object.keys(db.sessions)) if (db.sessions[t].code === a.code) delete db.sessions[t];
    log(me.code, 'admin', 'account.reset', true); return ok({ tempPassword: a.pw });
  }
  if (method === 'POST' && p === '/admin/features') {
    const a = acc(); if (!a) return fail('NOT_FOUND', '找不到這個帳號');
    const before = a.features;
    a.features = ALL_MODS.filter(x => (b.features || []).includes(x));
    a.storeOff = (a.storeOff || []).filter(f => before.includes(f) && a.features.includes(f));   // 只保留「原本就開通、這次仍開通」的關閉紀錄
    log(me.code, 'admin', 'features', true); return ok();
  }
  if (method === 'POST' && p === '/admin/duty-pass') {
    const a = acc(); if (!a) return fail('NOT_FOUND', '找不到這個帳號');
    if (String(b.password || '').length < 4) return fail('BAD_INPUT', '核定密碼至少要 4 碼');
    a.duty = b.password; log(me.code, 'admin', 'duty-pass', true); return ok();
  }
  if (method === 'POST' && p === '/admin/duty-pass/reset') {
    const a = acc(); if (!a) return fail('NOT_FOUND', '找不到這個帳號');
    a.duty = '';
    for (const t of Object.values(db.sessions)) if (t.code === a.code) { t.duty = false; t.dutyMust = false; }
    log(me.code, 'admin', 'duty-pass-reset', true); return ok();
  }
  if (method === 'GET' && p === '/admin/alias') {
    const stores = [['', '光復小辛辣', 'duty:_'], ['cf', '央廚', 'duty:cf'], ['hq', '總部', 'duty:hq'], ['mztjs', '墨竹亭金山', 'duty:mztjs'], ['mztgf', '墨竹亭光復', 'duty:mztgf']];
    return ok({ aliases: Object.values(db.accounts).filter(a => !a.hidden).filter(a => a.role === 'store').sort((x, y) => x.code.localeCompare(y.code))
        .map(a => ({ code: a.code, name: a.name, system: 'clock', value: Object.prototype.hasOwnProperty.call(db.alias, a.code) ? db.alias[a.code] : null, transfer: (db.aliasTr || DEFAULT_TRANSFER_ALIAS)[a.code] || null }))
        .concat([{ code: 'HQ', name: '總部（服務帳號）', system: 'clock', value: null, transfer: null }]),      // 真伺服器的 service 帳號也在這張表（不能登入、但要能設打卡對照），不是門市所以沒有管理系統單位
      stores: stores.map(([value, label]) => ({ value, label })),
      ...lossAlias.info(db),
      vault: stores.map(([, label, name]) => ({ name, label, set: !!db.vault[name], updatedAt: db.vault[name] || null })),
      transferNodes: TRANSFER_NODES.map(n => ({ code: n.code, name: n.name, short: n.short })),
      transferVault: TRANSFER_NODES.map(n => ({ name: 'transfer:' + n.code, label: n.name, set: !!db.vault['transfer:' + n.code], updatedAt: db.vault['transfer:' + n.code] || null })),
      boardVault: [{ name: 'board:_', label: '全部門市共用', set: true, updatedAt: '2026-10-11T02:00:00.000Z' }].concat(Object.values(db.accounts).filter(a => !a.hidden).filter(a => a.role === 'store').sort((x, y) => x.code.localeCompare(y.code))   // 假後端：共用已設；__E2E_DATA.board.unset 列的店當作連共用都用不到
        .map(a => { const no = (((E2E().board || {}).unset) || []).includes(a.code); return { name: 'board:' + a.code, label: a.name, set: false, shared: !no, store: { MZTGF: '光復', MZTJS: '金山', MZTLZL: '六張犁', TEST2: '光復' }[a.code] || null, updatedAt: null }; })) });
  }
  if (method === 'POST' && p === '/admin/alias') {
    const a = acc(); if (!a) return fail('NOT_FOUND', '找不到這個帳號');
    if (b.system === 'transfer') {
      if (b.value !== null && !TRANSFER_NODES.some(n => n.code === b.value)) return fail('BAD_INPUT', '調撥節點不正確');
      db.aliasTr = { ...(db.aliasTr || DEFAULT_TRANSFER_ALIAS) }; if (b.value === null) delete db.aliasTr[a.code]; else db.aliasTr[a.code] = b.value;
      log(me.code, 'admin', 'alias-set', true); return ok();
    }
    if (b.system === 'mzt_loss') return lossAlias.set(db, a, b);
    if (b.system !== 'clock') return fail('BAD_INPUT', '對照類型不正確');
    if (b.value === null) delete db.alias[a.code];
    else if (!['', 'cf', 'hq', 'mztjs', 'mztgf'].includes(b.value)) return fail('BAD_INPUT', '打卡店別不正確');
    else db.alias[a.code] = b.value;
    log(me.code, 'admin', 'alias-set', true); return ok();
  }
  if (method === 'POST' && p === '/admin/ui') {
    const hexc = /^#[0-9a-fA-F]{6}$/;
    if (!b.colors || !hexc.test(b.colors.red) || !hexc.test(b.colors.black)) return fail('BAD_INPUT', '顏色格式不正確');
    const ids = (b.cards || []).map(c => c.id);
    if (ids.length !== MODS.length || new Set(ids).size !== MODS.length || !MODS.every(m => ids.includes(m))) return fail('BAD_INPUT', `首頁卡片要 ${MODS.length} 張齊全、不能重複`);
    if (b.logoUrl && !/^(https:\/\/[^/]|\/[^/]|data:image\/(png|jpeg|webp);base64,)/.test(b.logoUrl)) return fail('BAD_INPUT', 'Logo 網址要以 https:// 開頭、或是 / 開頭的站內路徑（不能是 //），或 png／jpeg／webp 的內嵌圖片');
    if ((b.banner || '').length > 300) return fail('BAD_INPUT', '公告橫幅最多 300 字');
    db.ui = { systemName: String(b.systemName || '').trim() || '鼎兆元｜門市營運系統', logoUrl: b.logoUrl || '', colors: b.colors,
      cards: (b.cards || []).map(c => ({ id: c.id, label: c.label, visible: !!c.visible, order: c.order })), banner: b.banner || '' };
    log(me.code, 'admin', 'ui', true); return ok();
  }
  if (method === 'GET' && p === '/admin/audit') return ok(db.audit.slice(0, Math.min(+q.get('limit') || 500, 500)));
  return fail('NOT_FOUND', '找不到這個功能');
}

// ---------- 貨單辨識（模擬貨單伺服器：廠商、上傳、我的貨單、照片）----------
const VENDORS_DEFAULT = [{ id: 1, name: '大成肉品' }, { id: 2, name: '新鮮蔬果行' }, { id: 3, name: '冷凍食品批發' }];
const vendorList = () => { const v = (E2E().purchase || {}).vendors; return v || VENDORS_DEFAULT; };
const STORE_SLIPS_DAYS = 30;

function purchase(action, me, b) {
  if (!db.slips) db.slips = seedSlips();
  if (action === 'vendors') return ok(vendorList());
  if (action === 'mine') {
    const since = Date.now() - STORE_SLIPS_DAYS * 86400e3;
    return ok(db.slips.filter(x => x.store === me.code && Date.parse(x.uploaded_at) >= since).sort((a, c) => c.uploaded_at.localeCompare(a.uploaded_at) || c.id.localeCompare(a.id))
      .map(({ store, client_id, ...rest }) => rest));
  }
  if (action === 'slips') {
    const cid = String(b.get ? b.get('client_id') || '' : '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(cid)) return fail('BAD_INPUT', '送出的資料不完整，請重新整理再試');
    const dup = db.slips.find(x => x.client_id === cid);
    if (dup) return ok({ id: dup.id, status: dup.status, duplicate: true });
    const photos = (b.getAll ? b.getAll('photos[]') : []).filter(f => f && f.size > 0);
    if (!photos.length) return fail('BAD_INPUT', '至少要一張照片');
    if (photos.length > 6) return fail('BAD_INPUT', '一次最多 6 張照片');
    let vendor = null;
    const vid = b.get('vendor_id'), vname = String(b.get('vendor_name') || '').trim();
    if (vid) { vendor = vendorList().find(v => String(v.id) === String(vid)); if (!vendor) return fail('BAD_INPUT', '廠商不存在'); }
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const n = db.slips.filter(x => x.id.startsWith('S' + day)).length + 1;
    const slip = { id: `S${day}-${String(n).padStart(4, '0')}`, client_id: cid, store: me.code, status: 'queued', vendor_name: vendor ? vendor.name : (vname || null),
      uploaded_at: new Date().toISOString(), photo_count: photos.length, return_reason: null };
    db.slips.push(slip); log(me.code, 'purchase', 'slips', true);
    return ok({ id: slip.id, status: slip.status, duplicate: false });
  }
  return fail('NOT_FOUND', '找不到這個功能');
}

// GET 取圖：回 Blob（畫一張帶貨單編號的假照片），錯誤回 {ok:false}
export async function handleBlob(path, token) {
  await new Promise(r => setTimeout(r, 40));
  db = null; load();
  const s = token && db.sessions[token];
  if (!s || Date.parse(s.expiresAt) <= Date.now()) return fail('AUTH', '登入已過期，請重新登入');
  const m = path.match(/^\/m\/purchase\/photo\/([^/]+)\/(\d+)$/);
  const slip = m && (db.slips || []).find(x => x.id === m[1] && x.store === s.code);
  if (!slip || +m[2] < 1 || +m[2] > slip.photo_count) return fail('NOT_FOUND', '找不到這張照片');
  const c = document.createElement('canvas'); c.width = 240; c.height = 320;
  const g = c.getContext('2d'); g.fillStyle = '#f3ece4'; g.fillRect(0, 0, 240, 320); g.fillStyle = '#231815'; g.font = '20px sans-serif';
  g.fillText(slip.id, 14, 40); g.fillText('第 ' + m[2] + ' 張', 14, 70);
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', 0.8));
}

// ---------- 收支登記（模擬現金帳伺服器：多店、冪等、鎖月、作廢留痕、收據編號每店遞增）----------
// 資料在 db.cb：{ rows, frequent:{店:[...]}, locks:{店:[月]}, tokens:{店|token:id}, calls:{動作:次數}, faults:[...] }
// faults（測試用，由 e2e 直接寫進 localStorage）：{ action, mode, once }
//   mode='timeout'：不執行、回 TIMEOUT；'timeout-saved'：先寫進去再回 TIMEOUT（逾時但其實有記到）；'down'：回 UPSTREAM（連不上）
const CB_EXPENSE_D = ['食材', '包材', '瓦斯水電', '雜支', '交通'];
const CB_INCOME_D = ['雜項收入', '廢料回收'];
const cbSubj = () => { const c = E2E().cashbook || {}; return { exp: c.expense || CB_EXPENSE_D, inc: c.income || CB_INCOME_D }; };
function cbSeed() {
  const c = E2E().cashbook;
  if (!c) return { rows: [], frequent: {}, locks: {}, tokens: {}, calls: {}, faults: [] };
  return { rows: clone(c.rows || []), frequent: clone(c.frequent || {}), locks: clone(c.locks || {}), tokens: {}, calls: {}, faults: [] };
}
const cbTax = (amount, inv) => { const a = Math.round(Number(amount) || 0); if (!inv) return { net: a, tax: 0 }; const net = Math.round(a / 1.05); return { net, tax: a - net }; };   // 同原系統 splitTax

function cashbook(action, me, b) {
  if (!db.cb) db.cb = cbSeed();
  const cb = db.cb, store = me.code;
  cb.calls[action] = (cb.calls[action] || 0) + 1;
  const fi = cb.faults.findIndex(f => f.action === action);
  const fault = fi >= 0 ? cb.faults[fi] : null;
  if (fault && fault.once) cb.faults.splice(fi, 1);
  if (fault && fault.mode === 'timeout') return fail('TIMEOUT', '現金帳回應太久，這次不一定沒記進去，請先看明細確認');
  if (fault && fault.mode === 'down') return fail('UPSTREAM', '現金帳沒有回應，請稍後再試');
  if (action === 'void' && me.person && !me.canVoid) return fail('FORBIDDEN', '你沒有作廢收支的權限');   // 個人登入：只有 canVoid 的人能作廢（伺服器另外擋）
  const out = cbDo(cb, action, store, b);
  if (fault && fault.mode === 'timeout-saved') return fail('TIMEOUT', '現金帳回應太久，這次不一定沒記進去，請先看明細確認');
  if (out.ok) log(store, 'cashbook', action, true);
  return out;
}

function cbDo(cb, action, store, b) {
  const stamp = () => new Date().toISOString();
  const mine = () => cb.rows.filter(r => r.store === store);
  const locks = () => (cb.locks[store] = cb.locks[store] || []);
  const freq = () => (cb.frequent[store] = cb.frequent[store] || []);
  const view = r => ({ ...r });
  const monthRows = m => mine().filter(r => r.date.slice(0, 7) === m);
  const open = m => !locks().includes(m);
  if (action === 'bootstrap' || action === 'list') {
    const rows = b.month ? monthRows(String(b.month)).map(view) : undefined;
    if (action === 'list') return ok({ rows: rows || [] });
    return ok({ settings: { store: me_name(store), expenseSubjects: cbSubj().exp, incomeSubjects: cbSubj().inc }, frequent: freq().slice(), lockedMonths: locks().slice(), ...(rows ? { rows, month: b.month } : {}) });
  }
  if (action === 'create') {
    const tk = b.clientToken ? store + '|' + String(b.clientToken) : '';
    if (tk && cb.tokens[tk]) { const hit = cb.rows.find(r => r.id === cb.tokens[tk]); if (hit) return ok({ row: view(hit), frequent: freq().slice(), duplicate: true }); }
    const month = String(b.date || '').slice(0, 7);
    if (!open(month)) return fail('LOCKED', '這個月已經結帳鎖定，不能再新增或修改');
    const amount = Math.round(Number(b.amount));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) || !['支出', '收入'].includes(b.kind) || !String(b.subject || '').trim() || !String(b.name || '').trim() || !(amount >= 1 && amount <= 10000000)) return fail('BAD_INPUT', '有欄位沒填或金額不對');
    const mr = monthRows(month); let seq = 0; mr.forEach(r => { if (r.kind === b.kind && r.seq > seq) seq = r.seq; });   // 作廢的仍占編號
    let n = mr.length + 1; while (cb.rows.some(r => r.id === month + '-' + ('00' + n).slice(-3))) n++;
    const t = cbTax(amount, b.hasInvoice);
    const row = { id: month + '-' + ('00' + n).slice(-3), store, date: b.date, kind: b.kind, subject: String(b.subject).trim(), name: String(b.name).trim(), amount, hasInvoice: !!b.hasInvoice,
      net: t.net, tax: t.tax, seq: seq + 1, photo: b.photoBase64 ? 'https://example.invalid/cashbook/photo/' + cb.rows.length + '.jpg' : '', author: '店長', createdAt: stamp(), status: '正常' };
    cb.rows.push(row); if (tk) cb.tokens[tk] = row.id;
    const f = freq().find(x => x.subject === row.subject && x.name === row.name);
    if (f) { f.count++; f.lastUsed = stamp(); } else freq().push({ subject: row.subject, name: row.name, count: 1, lastUsed: stamp() });
    return ok({ row: view(row), frequent: freq().slice() });
  }
  const target = () => cb.rows.find(r => r.id === b.id && r.store === store);
  if (action === 'update') {
    const r = target(); if (!r) return fail('NOT_FOUND', '找不到這筆資料，請重新整理');
    if (!open(r.date.slice(0, 7))) return fail('LOCKED', '這個月已經結帳鎖定，不能再新增或修改');
    const date = b.date || r.date, amount = b.amount !== undefined ? Math.round(Number(b.amount)) : r.amount, inv = b.hasInvoice !== undefined ? !!b.hasInvoice : r.hasInvoice;
    if (!open(date.slice(0, 7))) return fail('LOCKED', '這個月已經結帳鎖定，不能再新增或修改');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(amount >= 1)) return fail('BAD_INPUT', '有欄位沒填或金額不對');
    const t = cbTax(amount, inv);
    Object.assign(r, { date, amount, hasInvoice: inv, net: t.net, tax: t.tax, subject: b.subject ? String(b.subject).trim() : r.subject, name: b.name ? String(b.name).trim() : r.name });
    return ok({ row: view(r) });
  }
  if (action === 'void') {   // 作廢留痕：資料列永遠留著，只是不計入合計
    const r = target(); if (!r) return fail('NOT_FOUND', '找不到這筆資料，請重新整理');
    if (!open(r.date.slice(0, 7))) return fail('LOCKED', '這個月已經結帳鎖定，不能再新增或修改');
    Object.assign(r, { status: '作廢', voidedAt: stamp(), voidReason: String(b.reason || '') });
    return ok({ row: view(r) });
  }
  if (action === 'lock' || action === 'unlock') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(b.month || ''))) return fail('BAD_INPUT', '有欄位沒填或金額不對');
    const l = locks();
    if (action === 'lock' && !l.includes(b.month)) l.push(b.month);
    if (action === 'unlock') cb.locks[store] = l.filter(m => m !== b.month);
    return ok({ lockedMonths: cb.locks[store].slice() });
  }
  return fail('NOT_FOUND', '找不到這個功能');
}
function me_name(store) { return (db.accounts[store] && db.accounts[store].name) || store; }

// ---------- 出勤核定（對照 ~/mala-gas/mala-clock-in/程式碼.js 的 mgr_* 與伺服器 server/proxy/duty.js 的錯誤白話）----------
// 假資料：E01 王小明（班 08:00–17:00、天天有打卡）E02 李小華（班 09:00–12:00、天天有打卡但遲到）E03 陳大文（休假沒打卡）
// E04 林小美（只有未入帳嘗試）。TEST1 這家店的休息帶 12:00–13:00（像央廚）；把 db.duty.brk 設成 ['',''] 就是沒有休息帶（像光復）。
// e2e 可用 localStorage 的 dzystore_mock_today（yyyy-mm-dd）把「今天」固定住，日期相關的測試才不會隨執行日漂移
const taipeiDay = (n = 0) => {
  let o = ''; try { o = localStorage.getItem('dzystore_mock_today') || ''; } catch (e) {}
  const base = o ? new Date(o + 'T12:00:00Z') : new Date();
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date(base.getTime() + n * 86400000));
};
const DUTY_FAKE_D = {
  E01: { shift: ['08:00', '17:00'], segs: [{ in: '08:00', out: '17:02', cross: false }], ref: 9.03 },
  E02: { shift: ['09:00', '12:00'], segs: [{ in: '09:12', out: '12:00', cross: false }], ref: 2.8 },
  E03: { shift: ['', ''], segs: [], ref: null },
  E04: { shift: ['', ''], segs: [], ref: null, attempts: 2 },
  // 班表連動示範（2026-10-29）：E05 分段班、E06 排休卻有打卡（沒有加班申請→提示）、E07 排休有打卡＋已核准加班申請（→依申請預填）
  E05: { shift: ['10:00', '19:00'], segs: [{ in: '10:58', out: '14:31', cross: false }, { in: '16:57', out: '21:32', cross: false }], ref: 8.13 },
  E06: { shift: ['09:00', '18:00'], segs: [{ in: '13:04', out: '17:01', cross: false }], ref: 3.95 },
  E07: { shift: ['09:00', '18:00'], segs: [{ in: '12:58', out: '17:03', cross: false }], ref: 4.08 },
};
// 示範店那天的班表（對照 server/schedule.js dutyPlans → mgr_day 每人的 plan）：每天一樣；E02、E04 沒排班＝退回個人預設時間
const DEMO_PLANS = () => ({
  E01: { work: true, day_type: 'W', shift_id: 'S1', shift_name: '早班', segs: [{ start: '08:00', end: '17:00' }], station: null },
  E03: { work: false, day_type: 'R', leave: null },
  E05: { work: true, day_type: 'W', shift_id: 'S2', shift_name: '二段班', segs: [{ start: '11:00', end: '14:30' }, { start: '17:00', end: '21:30' }], station: null },
  E06: { work: false, day_type: 'H', leave: null },
  E07: { work: false, day_type: 'H', leave: null },
});
const DEMO_PLAN_STAFF = [['E05', '同仁戊'], ['E06', '同仁己'], ['E07', '同仁庚']];
let curFake = null;     // 第二家以後的店（全部門市）用自己的打卡假資料，dutyDo 執行期間暫時指定
const fakeOver = emp => { try { const o = (JSON.parse(localStorage.getItem(KEY) || '{}').duty || {}).fake_over; return o && o[emp]; } catch (e) { return null; } };      // e2e 臨時換某人的打卡（2026-11-15）
const fakeOf = emp => (!curFake && fakeOver(emp)) || (curFake || (E2E().duty || {}).fake || DUTY_FAKE_D)[emp];
// 全部門市的示範：第二家（TEST2）有自己的名冊、打卡、申請，王小明（E01）同一天也在這家打卡；申請編號 R1 刻意和 TEST1 相同，驗證合併頁不會用編號混淆
const DUTY2_FAKE = {
  E01: { shift: ['13:00', '21:00'], segs: [{ in: '13:00', out: '21:00', cross: false }], ref: 8 },
  E21: { shift: ['10:00', '19:00'], segs: [{ in: '10:05', out: '19:00', cross: false }], ref: 8.9 },
};
function dutyStore(code) {
  if (!code || code === 'TEST1') return dutyDb();
  if (!db.duty2) db.duty2 = {};
  if (!db.duty2[code]) {
    const at = (n, hm) => taipeiDay(n) + 'T' + hm + ':00+08:00';
    db.duty2[code] = { brk: ['', ''], faults: [], calls: {}, approved: {}, leave: {}, devices: [], notices: [], binds: [],
      roster: [{ emp_id: 'E01', name: '王小明', active: true, created_by: '', removed_at: '', removed_by: '' }, { emp_id: 'E21', name: '周小芳', active: true, created_by: '', removed_at: '', removed_by: '' }],
      reqs: [{ id: 'R1', created_at: at(-1, '20:10'), emp_id: 'E21', name: '周小芳', kind: 'ot', date: taipeiDay(-1), leave_type: '', start: '19:00', end: '21:00', hours: 2, miss_type: '', reason: '盤點加班', attach_id: '', status: 'pending' }] };
  }
  if (!db.duty2[code].month) db.duty2[code].month = clone(((E2E().duty || {}).month || {})[code] || demoMonth(2));     // 申請單彙整（mgr_req_month）的整月資料
  return db.duty2[code];
}
function withFake(code, fn) { const prev = curFake; curFake = code && code !== 'TEST1' ? DUTY2_FAKE : null; try { return fn(); } finally { curFake = prev; } }
const ALL_OPS = { mgr_day: 'employees', mgr_pending_approvals: 'items', mgr_req_pending: 'items', mgr_req_day: null, payroll_leave_options: null, mgr_req_month: 'items', hr_return_list: 'items', duty_wait_list: 'items', duty_reopen_list: 'items' };
// 合併時要併的清單（mgr_req_month 有兩份：申請 items、核定 leaves）
const listsOfOp = op => (op === 'mgr_req_month' ? ['items', 'leaves', 'log'] : ALL_OPS[op] ? [ALL_OPS[op]] : []);
// 支援標示（對照 server/proxy/duty.js filterFor 的 support_from，2026-10-26）：示範人物的 support＝{門市代號: {員編: 原單位名稱}}，只在個人登入時加
const SUPPORT_LISTS = { mgr_day: 'employees', mgr_pending_approvals: 'items', mgr_req_pending: 'items', mgr_roster: 'roster' };
// 個人例外的歸屬（對照 home_tag，2026-11-01）：示範人物的 homeTag＝{門市代號: {員編: 標示}}；elsewhere＝{門市代號: [捷徑卡]}（只在單一門市的核定工時）
function markSupport(per, code, action, data) {
  const m = (per && per.support && per.support[code]) || {}, t = (per && per.homeTag && per.homeTag[code]) || {}, list = SUPPORT_LISTS[action];
  if (!list || !data || !Array.isArray(data[list])) return;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  data[list] = data[list].map(it => (!it ? it : has(m, it.emp_id) ? { ...it, support_from: m[it.emp_id] } : has(t, it.emp_id) ? { ...it, home_tag: t[it.emp_id] } : it));
}
// 個人登入的把關（對照 server/proxy/duty.js，2026-11-15）：假後端原本幾乎不擋，端到端測不到「按了會被擋」。
//   by＝代開人／核定人字樣「姓名（編號）」；director＝總監層級（示範：品牌總監 odir、總部總監 dir、廚藝總監 rdd、人資主管、管理員）；view＝這家店的只看資訊
const DENY_EMP_MSG = '你沒有核定這位同仁的權限；如果這位同仁是你要核的人，可能是他在管理系統還沒對上打卡帳號，請洽人資';
const DIR_DENY_MSG = '主管代開的申請要由總監層級（品牌總監／廚藝總監；總部是人資主管）審核';
const dirWho = (ids) => (ids === null ? {} : Object.assign({ dirHere: true }, ids ? { dirIds: ids } : {}));      // ids＝mock-person.js dirIdsOf
function whoOf(me, s, noView, store) {      // store＝這次寫入的目標店（跨店寫入；沒有＝登入店），總監層級看那一家（同伺服器 rowGates）
  if (!me || !me.person || !PM) return null;
  const p = PM.personaOf(db, s.sub) || {};
  return { by: (p.name || '') + '（' + s.sub + '）', director: !!(p.admin || p.hr_head || ['odir', 'dir', 'rdd'].includes(p.title)), view: noView ? null : (p.dutyView || null),
    ...dirWho(PM.dirIdsOf(p, store || s.code)) };      // 三份原始名單裡的員編（按店），不在裡面的（只因作廢權限看得到）伺服器不放行、畫面不給入口（總監代開不受 4 天限制，2026-12-01）
}
const hoursOnlyReq = (d, r) => r.kind !== 'miss' && Array.isArray(d.hoursOnlyEmps) && d.hoursOnlyEmps.includes(String(r.emp_id));
// 人資考勤代理（dutyView.void，e2e 設）對主管代開的單（2026-12-30，對照 duty.js holderVoidOk／holderRejectOk）：只能作廢、退回；自己的（selfEmps）、自己代開的不行
const holderProxyOk = (d, r, who) => !!who && !!r.upper_kind && !who.director && r.proxy_by !== who.by && !(Array.isArray(d.selfEmps) && d.selfEmps.includes(String(r.emp_id)))
  && !!(who.view && Array.isArray(who.view.void) && who.view.void.includes(String(r.emp_id)));
// 這張待審單這個人核不核得了：回 null＝可以，否則回要擋的回應。門市帳號（沒有 who）照舊不擋。decision＝'reject' 才套上面那條
function reqDeny(d, r, who, decision) {
  if (!who) return null;
  if (holderProxyOk(d, r, who)) return decision === 'reject' ? null : fail('FORBIDDEN', '主管代開的申請由總監層級核准；人資考勤代理只能退回或作廢，不能核准');
  if (r.upper_kind) return !who.director ? fail('FORBIDDEN', DIR_DENY_MSG) : r.proxy_by === who.by ? fail('FORBIDDEN', '這筆是你代開的，要由別的總監層級主管審核') : null;
  if (hoursOnlyReq(d, r) || !viewCanWrite(who.view, r.kind === 'miss' ? 'hours' : 'req', r.emp_id)) return fail('FORBIDDEN', DENY_EMP_MSG);
  return null;
}
// action=all（對照 server/proxy/duty.js handleAll）：e2e 可把門市代號放進 db.dutyDown，模擬那家打卡暫時讀不到
function dutyAll(b, s, me) {
  const per = PM && PM.personaOf(db, s.sub);
  const who = whoOf(me, s, true);
  const stores = per ? PM.attStoresOf(db, per) : [];
  if (stores.length < 2) return fail('FORBIDDEN', '你可核定的門市不到兩家，請直接用單一門市');
  if (!Object.prototype.hasOwnProperty.call(ALL_OPS, b.op)) return fail('BAD_INPUT', '這個動作不支援全部門市');
  const list = ALL_OPS[b.op], lists = listsOfOp(b.op), out = { stores: [], failed: [] };
  if (list) lists.forEach(l => { out[l] = []; }); else out.by_store = {};
  if (b.op === 'mgr_req_month') out.unmatched = 0;
  for (const st of stores) {
    const d = dutyStore(st.code);
    d.calls[b.op] = (d.calls[b.op] || 0) + 1;
    if ((db.dutyDown || []).includes(st.code)) { out.failed.push({ store: st.code, storeName: st.name, message: '打卡系統暫時沒有回應，請稍後再試' }); out.stores.push({ store: st.code, storeName: st.name, ok: false }); continue; }
    const r = withFake(st.code, () => dutyDo(d, b.op, Object.assign(b.date !== undefined ? { date: b.date } : b.ym !== undefined ? { ym: b.ym } : {}, who ? { __who: who } : {})));
    if (r.ok && b.op === 'mgr_day' && Array.isArray(r.data.employees)) { r.data.employees.forEach(e => { e.ver = mverOf(d, r.data.date, e.emp_id); e.calc_ver = mcalcOf(d, e.emp_id); }); noteSeen(st.code, r.data.date, r.data.employees); }      // 全部門市的名單也帶版本（2026-11-19）
    if (r.ok) markSupport(per, st.code, b.op, r.data);
    if (r.ok && b.op === 'mgr_req_month') { monthFilter(per, st.code, r.data); out.unmatched += r.data.unmatched; if (out.ym === undefined) out.ym = r.data.ym; }
    if (r.ok && b.op === 'mgr_req_pending' && Array.isArray(d.selfEmps) && d.selfEmps.length) r.data.items = r.data.items.map(it => (d.selfEmps.includes(String(it.emp_id)) ? { ...it, self: true } : it));
    if (!r.ok) { out.failed.push({ store: st.code, storeName: st.name, message: r.message }); out.stores.push({ store: st.code, storeName: st.name, ok: false }); continue; }
    out.stores.push({ store: st.code, storeName: st.name, ok: true, meta: { clockStore: st.code, label: st.name, breakStart: d.brk[0], breakEnd: d.brk[1] } });
    if (b.op === 'mgr_day' && out.date === undefined) out.date = r.data.date;
    if (b.op === 'mgr_pending_approvals') { if (out.ym === undefined) { out.ym = r.data.ym; out.today = r.data.today; } }
    if (list) lists.forEach(l => r.data[l].forEach(it => out[l].push({ ...it, store: st.code, storeName: st.name }))); else { const o = { ...r.data }; delete o.meta; out.by_store[st.code] = o; }
  }
  if (out.failed.length === stores.length) return fail('UPSTREAM', '打卡系統暫時沒有回應，請稍後再試');
  return ok(out);
}
// 總部同仁出差單（mock-hq.js）：某家店某個月的申請單（同 mgr_req_month 的 items 來源；單一門市時示範模式各店共用 dutyDb，登入那家店＝dutyDb）
function hqItemsOf(code, ym, own) { const d = code === own ? dutyDb() : dutyStore(code); const m = d.month || { reqs: [] }; return d.reqs.concat(m.reqs || []).filter(r => String(r.date).slice(0, 7) === ym); }
function dutyDb() {
  const E = E2E().duty;
  if (!db.duty && E) db.duty = { brk: [...E.brk], faults: [], calls: {}, approved: {}, leave: {}, roster: clone(E.roster), devices: clone(E.devices), notices: clone(E.notices), binds: clone(E.binds || []), reqs: clone(E.reqs || []), plans: clone(E.plans || {}) };
  if (!db.duty) db.duty = {
    brk: ['12:00', '13:00'], faults: [], calls: {}, approved: {}, leave: {},
    roster: [{ emp_id: 'E01', name: '王小明', active: true, created_by: '', removed_at: '', removed_by: '' }, { emp_id: 'E02', name: '李小華', active: true, created_by: '', removed_at: '', removed_by: '' },
      { emp_id: 'E03', name: '陳大文', active: true, created_by: '', removed_at: '', removed_by: '' }, { emp_id: 'E04', name: '林小美', active: true, created_by: '', removed_at: '', removed_by: '' },
      { emp_id: 'E00', name: '張前輩', active: false, created_by: '', removed_at: '2026-09-30T18:00:00+08:00', removed_by: '門市營運系統' }],
    devices: [{ emp_id: 'E02', name: '李小華', device_id: 'dev-aaaa-bbbbcc112233', count: 2, first_ts: '2026-10-06T08:55:00+08:00', last_ts: '2026-10-06T17:01:00+08:00', max_distance_m: 35, all_within_range: true },
      { emp_id: 'E04', name: '林小美', device_id: 'dev-dddd-eeee99887766', count: 1, first_ts: '2026-10-06T09:10:00+08:00', last_ts: '2026-10-06T09:10:00+08:00', max_distance_m: 420, all_within_range: false }],
    notices: [{ id: 'N1', text: '舊公告：10/1 起請準時打卡。', active: false, ends_on: '', expired: false, created_at: '2026-09-30T10:00:00+08:00', created_by: '門市營運系統' }],
    binds: [{ ts: '2026-10-08T09:02:00+08:00', emp_id: 'E01', name: '王小明', uid: 'U-mock-1', type: 'bind_name' }],
  };
  if (!db.duty.reqs) db.duty.reqs = defaultReqs();     // 舊瀏覽器留的假資料沒有申請：補上示範申請（不必整包重建）
  if (!db.duty.plans) {                                 // 班表連動示範（新建與舊瀏覽器都補）：三位示範同仁、排休那天已核准的加班申請
    db.duty.plans = DEMO_PLANS();
    DEMO_PLAN_STAFF.forEach(([id, name]) => { if (!db.duty.roster.some(r => r.emp_id === id)) db.duty.roster.push({ emp_id: id, name, active: true, created_by: '', removed_at: '', removed_by: '' }); });
    if (!db.duty.reqs.some(r => r.id === 'R5')) db.duty.reqs.push(planOtReq());
  }
  if (!db.duty.month) db.duty.month = clone(((E || {}).month || {}).TEST1 || demoMonth(1));     // 申請單彙整（mgr_req_month）：整月申請＋核定的示範（e2e 用 __E2E_DATA.duty.month.TEST1 換掉）
  return db.duty;
}
// 加班請假／忘打卡申請的示範資料（對照 ~/mala-clock-in apps-script/Requests.gs）：請假附圖片、加班附 PDF、忘打卡的打卡被擋且定位誤差很大
function defaultReqs() {
  const at = (n, hm) => taipeiDay(n) + 'T' + hm + ':00+08:00';
  return [
    { id: 'R1', created_at: at(-1, '07:12'), emp_id: 'E03', name: '陳大文', kind: 'leave', date: taipeiDay(-1), leave_type: '病假', start: '', end: '', hours: 8, miss_type: '', reason: '發燒去看醫生，附診斷證明', attach_id: 'att-img-R1', status: 'pending' },
    { id: 'R2', created_at: at(-1, '19:20'), emp_id: 'E01', name: '王小明', kind: 'ot', date: taipeiDay(-1), leave_type: '', start: '17:00', end: '19:00', hours: 2, miss_type: '', reason: '晚上客人多，店長請我留下來幫忙', attach_id: 'att-pdf-R2', status: 'pending' },
    { id: 'R3', created_at: at(-1, '09:40'), emp_id: 'E04', name: '林小美', kind: 'miss', date: taipeiDay(-2), leave_type: '', start: '10:00', end: '18:00', hours: null, miss_type: 'both', reason: '在店門口按打卡一直說不在範圍內', attach_id: '', status: 'pending',
      punches: [{ type: 'in', hm: '09:58', status: 'rejected_out_of_range', distance_m: 860, accuracy_m: 1414 }, { type: 'out', hm: '18:03', status: 'rejected_out_of_range', distance_m: 640, accuracy_m: 900 }] },
    // 出差單（2026-10-09）：leave_type＝出差、reason＝'地點：…；事由：…'
    { id: 'R4', created_at: at(-1, '21:05'), emp_id: 'E02', name: '李小華', kind: 'trip', date: taipeiDay(-1), leave_type: '出差', start: '', end: '', hours: 8, miss_type: '', reason: '地點：台中央廚；事由：支援月初盤點', attach_id: '', status: 'pending' },
  ];
}
function planOtReq() {      // 排休那天的加班申請（已核准）：核定頁依申請時段預填、標「來自加班申請」
  const at = (n, hm) => taipeiDay(n) + 'T' + hm + ':00+08:00';
  return { id: 'R5', created_at: at(-1, '18:00'), emp_id: 'E07', name: '同仁庚', kind: 'ot', date: taipeiDay(), leave_type: '', start: '13:00', end: '17:00', hours: 4, miss_type: '', reason: '休假日支援備料', attach_id: '', status: 'approved', decided_at: at(-1, '20:00'), decided_by: '門市營運系統' };
}
// 補單核准後打回待核定（2026-11-26；打卡端 Requests.gs reqReopenJudge_ 的示範版）：e2e 設 d.reopenOn＝true 才有（沒設＝跟今天一樣）。
//   請假／出差／加班單核准時那天已核定（d.approved）→ 「已包含」只看 e2e 給的 d.reopenCovered（單號陣列）；其他一律打回：拿掉 d.approved／d.leave 那天、記一筆 d.reopens
const REOPEN_KINDS = ['leave', 'trip', 'ot'];
const mdOf = (date) => (+String(date).slice(5, 7)) + '/' + (+String(date).slice(8, 10));
function reopenJudge(d, r) {
  if (!d.reopenOn || !REOPEN_KINDS.includes(r.kind) || !d.approved[r.date + r.emp_id]) return null;
  if (d.reopenLockUnknown) return 'unknown';      // 讀不到鎖月（定案 B）：照常核准、不打回，只回原本那句「請重新核定一次」（Requests.gs reqReopenLockOk_ 不通過、走原本 warn 那段）
  return (d.reopenCovered || []).includes(String(r.id)) ? 'covered' : 'reopen';
}
const unknownWarn = (r) => ({ warn: 'already_approved_day', warn_dates: [r.date], message: mdOf(r.date) + ' 已經核定過，請重新核定一次，假別才會寫進薪資' });
function reopenDo(d, r, by) {
  const k = r.date + r.emp_id, a = d.approved[k] || {};
  const before = { periods: (a.periods || []).map(p => p.start + '-' + p.end).join(','), approved_hours: Number(a.approved_hours) || 0, status_text: a.status_text || '', manager_name: a.manager_name || '', entered_at: a.entered_at || (r.date + 'T21:00:00+08:00'), leaves: [] };
  delete d.approved[k]; delete d.leave[k];
  d.reopens = d.reopens || [];
  if (!d.reopens.some(x => x.status === 'open' && x.emp_id === r.emp_id && x.date === r.date)) d.reopens.push({ id: d.reopens.length + 1, emp_id: r.emp_id, date: r.date, emp_name: r.name, req_id: String(r.id), kind: r.kind, summary: reqSummary(r), by_name: by, created_at: new Date().toISOString(), before, status: 'open' });
  return { warn: 'already_approved_day', warn_dates: [r.date], message: mdOf(r.date) + ' 原本已核定，已打回待核定，請重新核定這天', reopened: true, revoked: { approved: 1, leave: 0, before }, date: r.date, emp_id: r.emp_id, kind: r.kind, summary: reqSummary(r) };
}
function reqSummary(r) {     // Requests.gs reqSummary_
  const md = parseInt(r.date.slice(5, 7), 10) + '/' + parseInt(r.date.slice(8, 10), 10);
  if (r.kind === 'leave') return md + ' ' + r.leave_type + (r.start ? ' ' + r.start + '–' + r.end : ' 整天') + ' ' + Number(r.hours) + ' 小時';
  if (r.kind === 'ot') return md + ' 加班 ' + r.start + '–' + r.end + '（' + Number(r.hours) + ' 小時）';
  if (r.kind === 'trip') {
    const m = /^地點：(.*?)；事由：/.exec(r.reason || ''), place = m ? m[1] : '';
    return md + ' 出差' + (r.start ? ' ' + r.start + '–' + r.end : ' 整天') + ' ' + Number(r.hours) + ' 小時' + (place ? '（地點：' + place + '）' : '');
  }
  const parts = [];
  if (r.miss_type === 'break') return md + ' 忘打卡補登（中間休息：下班 ' + r.end + '、回來上班 ' + r.start + '）';
  if (r.miss_type === 'in' || r.miss_type === 'both') parts.push('上班 ' + r.start);
  if (r.miss_type === 'out' || r.miss_type === 'both') parts.push('下班 ' + r.end);
  return md + ' 忘打卡補登（' + parts.join('、') + '）';
}
const reqPublic = r => ({ id: r.id, created_at: r.created_at, emp_id: r.emp_id, name: r.name, kind: r.kind, date: r.date, leave_type: r.leave_type || '', start: r.start || '', end: r.end || '',
  hours: r.hours ?? null, miss_type: r.miss_type || '', reason: r.reason || '', has_attach: !!r.attach_id, status: r.status, decided_at: r.decided_at || '', decided_by: r.decided_by || '',
  reject_reason: r.reject_reason || '', summary: reqSummary(r), ...(r.upper ? { upper: true } : {}), ...(r.group ? { group: r.group, seg: r.seg || 0 } : {}) });      // group／seg：同一次送出（2026-11-18，Requests.gs reqPublic_ 同名欄位；舊資料沒有＝不帶）
// mgr_req_month 每筆申請的形狀（型別寫死，同打卡端 spec §2）
const reqMonthPublic = r => ({ id: String(r.id), emp_id: String(r.emp_id), name: r.name, kind: r.kind, date: r.date, leave_type: r.leave_type || '', start: r.start || '', end: r.end || '',
  hours: r.hours == null || r.hours === '' ? null : Number(r.hours), miss_type: r.miss_type || '', reason: r.reason || '', has_attach: !!r.attach_id, status: r.status,
  created_at: r.created_at || '', decided_at: r.decided_at || '', decided_by: r.decided_by || '', reject_reason: r.reject_reason || '', voided_at: r.voided_at || '', voided_by: r.voided_by || '',
  void_reason: r.void_reason || '', summary: reqSummary(r), upper: r.upper === true, upper_kind: r.upper_kind || '' });
const ymNext = ymd => { const y = +ymd.slice(0, 4), m = +ymd.slice(5, 7); return m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0'); };
// 申請單彙整的分資料集權限（對照 server/proxy/duty.js monthFilter；示範人物 monthKeys＝{門市代號: {req:[員編], hours:[員編]}}，沒設＝全部看得到；reqOnly＝沒有核定工時名單）
//   已核准申請：申請或工時名單有他；其他狀態：申請名單有他；核定結果：工時名單有他；姓名對不到（emp_id 空）：只有店長、人資主管、管理員。門市帳號登入不過濾
function monthFilter(per, code, data) {
  if (!per || !data) return;
  const k = (per.monthKeys || {})[code] || {};
  const reqL = Array.isArray(k.req) ? k.req : null, hrsL = per.reqOnly ? [] : Array.isArray(k.hours) ? k.hours : null;
  const inR = e => !reqL || reqL.includes(e), inH = e => !hrsL || hrsL.includes(e);
  const unit = Object.keys(db.unitMap || {}).find(u => db.unitMap[u] === code);
  const blankOk = !!(per.admin || per.hr_head || (unit && (per.units_managed || []).includes(unit)) || ((db.accounts[code] || {}).managers || []).includes(per.sub));
  data.items = data.items.filter(it => (it.status === 'approved' ? inR(it.emp_id) || inH(it.emp_id) : inR(it.emp_id)));
  data.leaves = data.leaves.filter(x => (x.emp_id === '' ? blankOk : inH(x.emp_id)));
  const visReq = new Set(data.items.map(it => 'R|' + it.id));
  data.log = (data.log || []).filter(e => (e.kind === 'req' ? visReq.has(e.ref) : inH(e.emp_id)));
  data.unmatched = data.leaves.filter(x => x.emp_id === '').length;
}
// 申請單彙整的內建示範（沒有 e2e 資料時）：上個月放齊各種對帳情況，本月放幾筆。which＝1（示範店）／2（第二家）
function demoMonth(which) {
  const t = taipeiDay(), y = +t.slice(0, 4), mo = +t.slice(5, 7);
  const pm = mo === 1 ? (y - 1) + '-12' : y + '-' + String(mo - 1).padStart(2, '0'), cm = t.slice(0, 7);
  const last = new Date(Date.UTC(+pm.slice(0, 4), +pm.slice(5, 7), 0)).getUTCDate();
  const D = (ym, d) => ym + '-' + String(d).padStart(2, '0'), at = (date, hm) => date + 'T' + hm + ':00+08:00';
  const MGR = '門市營運系統';
  let n = 0;
  const R = (emp, name, kind, date, o) => Object.assign({ id: 'M' + which + '-' + (++n), created_at: at(date, '08:' + String(10 + n).padStart(2, '0')), emp_id: emp, name, kind, date, leave_type: kind === 'trip' ? '出差' : '', start: '', end: '', hours: 8,
    miss_type: '', reason: '', attach_id: '', status: 'approved', decided_at: at(date, '12:00'), decided_by: MGR }, o);
  const L = (emp, name, date, type, hours) => ({ id: 'L|' + date + '|' + name.replace(/\s/g, '') + '|' + type, emp_id: emp, name, date, type, hours });
  if (which === 2) {
    return { reqs: [R('E21', '周小芳', 'ot', D(pm, 6), { start: '19:00', end: '21:00', hours: 2, reason: '盤點加班' }), R('E21', '周小芳', 'leave', D(pm, 12), { leave_type: '事假', hours: 4, start: '13:00', end: '17:00', reason: '家裡有事' }),
      R('E01', '王小明', 'trip', D(pm, 20), { hours: 8, reason: '地點：墨竹亭金山店；事由：支援開店' })],
      leaves: [L('E21', '周小芳', D(pm, 12), '事假', 4), L('E01', '王小明', D(pm, 20), '出差', 8)] };
  }
  return {
    reqs: [
      R('E01', '王小明', 'leave', D(pm, 3), { leave_type: '事假', reason: '家裡有事', attach_id: 'att-demo-1' }),
      R('E02', '李小華', 'leave', D(pm, 5), { leave_type: '病假', start: '09:00', end: '13:00', hours: 4, reason: '看醫生（上午）', attach_id: 'att-demo-2' }),
      R('E02', '李小華', 'leave', D(pm, 5), { leave_type: '病假', start: '14:00', end: '18:00', hours: 4, reason: '看醫生（下午）' }),
      R('E03', '陳大文', 'leave', D(pm, 8), { leave_type: '特休假', hours: 8, reason: '出國' }),
      R('E03', '陳大文', 'leave', D(pm, 9), { leave_type: '補休', start: '13:00', end: '17:00', hours: 4, reason: '補上個月加班' }),
      R('E01', '王小明', 'leave', D(pm, 10), { leave_type: '事假', status: 'voided', voided_at: at(D(pm, 11), '10:00'), voided_by: MGR, void_reason: '同仁改上班' }),
      R('E04', '林小美', 'trip', D(pm, 12), { hours: 4, start: '13:00', end: '17:00', reason: '地點：台中央廚；事由：教育訓練' }),
      R('E03', '陳大文', 'ot', D(pm, 14), { start: '18:00', end: '20:00', hours: 2, reason: '晚上客人多' }),
      R('E01', '王小明', 'ot', D(pm, 15), { start: '18:00', end: '19:30', hours: 1.5, reason: '補貨', status: 'rejected', reject_reason: '當天沒有加班需要' }),
      R('E04', '林小美', 'miss', D(pm, 16), { start: '09:00', end: '', miss_type: 'in', hours: null, reason: '手機沒電' }),
      R('E02', '李小華', 'leave', D(pm, 18), { leave_type: '事假', hours: 8, reason: '搬家', status: 'pending', decided_at: '', decided_by: '' }),
      R('E03', '陳大文', 'miss', D(pm, 19), { end: '18:00', miss_type: 'out', hours: null, reason: '忘記按', status: 'cancelled', decided_at: '', decided_by: '' }),
      R('E01', '王小明', 'ot', D(pm, last), { start: '22:00', end: '02:00', hours: 4, reason: '月底盤點（跨夜）' }),
      R('E01', '王小明', 'ot', D(cm, 2), { start: '18:00', end: '20:00', hours: 2, reason: '備料' }),
    ],
    leaves: [L('E01', '王小明', D(pm, 3), '事假', 8), L('E02', '李小華', D(pm, 5), '病假', 6), L('E01', '王小明', D(pm, 10), '事假', 8), L('E04', '林小美', D(pm, 12), '出差', 4),
      L('E03', '陳大文', D(pm, 9), '補休', 4), L('E03', '陳大文', D(pm, 22), '事假', 3), L('', '王 小名', D(pm, 25), '事假', 2)],
  };
}
// 示範附件：圖片用 canvas 畫一張「示範附件」；PDF 給一小段 PDF 檔頭（只是讓下載連結出得來）
function mockAttach(id) {
  if (/pdf/.test(id)) return { mime: 'application/pdf', data: btoa('%PDF-1.4\n% mock attachment ' + id + '\n%%EOF\n') };
  let data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
  try {
    const c = document.createElement('canvas'); c.width = 480; c.height = 300; const g = c.getContext('2d');
    g.fillStyle = '#fffdf6'; g.fillRect(0, 0, 480, 300); g.strokeStyle = '#c9b9a8'; g.lineWidth = 6; g.strokeRect(8, 8, 464, 284);
    g.fillStyle = '#231815'; g.font = 'bold 34px sans-serif'; g.fillText('診斷證明書（示範）', 60, 110);
    g.font = '22px sans-serif'; g.fillStyle = '#6b524a'; g.fillText('附件編號 ' + id, 60, 170); g.fillText('示範模式的假附件', 60, 210);
    const u = c.toDataURL('image/png'); if (u.indexOf('data:image/png;base64,') === 0) data = u.slice(22);
  } catch (e) {}
  return { mime: 'image/png', data };
}
// leave 紀錄：新格式是陣列 [{type,hours}]（一天多種假別），舊瀏覽器留的是 {type,hours}
const leaveList = v => (Array.isArray(v) ? v : v && v.type ? [v] : []);
function leaveOut(v) { const L = leaveList(v); return { leaves: L.map(x => ({ ...x })), leave_type: L[0] ? L[0].type : '', leave_hours: L[0] ? L[0].hours : '' }; }
// 本人自己的申請（對照 server/proxy/duty.js selfSet）：e2e 用 d.duty.selfEmps 指定「登入者本人」的員編。待審清單與某天已核准申請標 self；核准／退回／作廢一律擋
function markSelf(d, action, b, r) {
  const mine = Array.isArray(d.selfEmps) ? d.selfEmps : [];
  if (!mine.length) return r;
  const isMine = id => mine.includes(String(id));
  const reqEmp = id => { const x = d.reqs.find(q => String(q.id) === String(id)); return x ? x.emp_id : ''; };
  if (['mgr_req_decide', 'mgr_req_void'].includes(action) && isMine(reqEmp(b.id))) return { deny: fail('FORBIDDEN', '這是你自己的申請，要由上層主管（區督導或總監）審核') };
  if (action === 'mgr_req_decide_batch' && (Array.isArray(b.ids) ? b.ids : []).some(id => isMine(reqEmp(id)))) return { deny: fail('FORBIDDEN', '這是你自己的申請，要由上層主管（區督導或總監）審核') };
  return { mine: isMine };
}
// 薪資鎖月（2026-11-15 鎖月後不可再動；對照 server/proxy/duty.js payLockGuard 與打卡端 pay_locked）：e2e 設 d.duty.payLocked＝'YYYY-MM'（或陣列），
// 日期落在那個月的核定（含只檢查）、核准／退回申請、批次核准、主管代開一律擋下。回要給主管看的那句，沒鎖回 ''
function payLockMsg(d, date) { const ym = String(date || '').slice(0, 7); return ym && [].concat(d.payLocked || []).includes(ym) ? ym + ' 薪資已鎖定，請先到薪資頁解鎖這個月' : ''; }
function dutyHas(emp, date) { const f = fakeOf(emp); return !!f && (f.segs.length > 0 || !!f.attempts); }
function duty(action, me, s, b) {
  // 總部同仁出差單（2026-11-27，mock-hq.js）：只有 localStorage 有 dzystore_mock_hq 才開（＝伺服器 HQ_TRIP_ON=1）；個人登入才有
  if (hqCfg() && me.person && me.role !== 'admin') {
    if (action === 'req_mark_list' || action === 'req_mark_set') return hqAct(db, hqCfg(), action, me, s, b, { ok, fail, itemsOf: (code, ym) => hqItemsOf(code, ym, s.code), nameOf: sub => ((PM && PM.personaOf(db, sub)) || {}).name || sub });
    if ((action === 'mgr_req_month' || (action === 'all' && b.op === 'mgr_req_month')) && !b.__hqT) { const r = duty(action, me, s, Object.assign({}, b, { __hqT: 1 })); if (r && r.ok && r.data) r.data.hq_trip = 1; return r; }
  }
  // 管理者（2026-10-11）：admin_stores 列門市；其他動作要帶 asStore。示範模式各店共用同一份假出勤資料。
  if (me.role === 'admin') {
    if (action === 'admin_stores') return ok({ stores: Object.values(db.accounts).filter(a => !a.hidden).filter(a => a.role === 'store' && a.active).map(a => ({ code: a.code, name: a.name, label: a.name })) });
    const want = typeof b.asStore === 'string' ? b.asStore.trim().toUpperCase() : '';
    if (!want) return fail('BAD_INPUT', '請先選一家門市');
    const acc = db.accounts[want];
    if (!acc || acc.role !== 'store' || !acc.active) return fail('NOT_FOUND', '找不到這家門市，請重新整理');
    b = Object.assign({}, b); delete b.asStore;
  }
  if (action === 'all') return dutyAll(b, s, me);
  if (['mgr_req_decide', 'mgr_req_decide_batch', 'mgr_req_void', 'mgr_req_proxy'].includes(action)) window.__pgCache = {};      // 會動到申請的寫入（含逾時、失敗：可能其實寫進去了）：丟掉核定前問過的待審清單（同伺服器 pendGateDrop）
  // 個人登入帶 store＝全部門市的寫入／附件：目標店必須在他可核的店裡（同 server/proxy/duty.js），整店功能不給跨店
  let tgt = '';
  if (me.person && typeof b.store === 'string' && b.store && b.store.toUpperCase() !== s.code) {
    tgt = b.store.toUpperCase();
    const per = PM && PM.personaOf(db, s.sub);
    if (['mgr_qr_token', 'mgr_notices', 'mgr_add_notice', 'mgr_add_employee', 'mgr_set_active', 'mgr_set_notice_active', 'mgr_roster', 'mgr_pending_devices', 'mgr_device_decision', 'mgr_line_binds', 'mgr_line_unbind'].includes(action)) return fail('FORBIDDEN', '這些整店功能請切到單一門市再做');
    if (!per || !PM.attStoresOf(db, per).some(x => x.code === tgt)) return fail('FORBIDDEN', '你沒有這家店的出勤核定權限');
    if ((db.dutyDown || []).includes(tgt)) return fail('UPSTREAM', '打卡系統暫時沒有回應，請稍後再試');
  }
  const d = tgt ? dutyStore(tgt) : dutyDb();
  d.calls[action] = (d.calls[action] || 0) + 1;
  if (action === 'mgr_req_decide' || action === 'mgr_req_decide_batch') (d.reqlog = d.reqlog || []).push({ action, body: Object.fromEntries(Object.entries(b || {}).filter(([k]) => !/^__/.test(k))) });      // e2e 比對送出內容（2026-11-25 審單出勤試算：開關開關都不能變）
  if (action === 'mgr_req_proxy') (d.proxylog = d.proxylog || []).push({ store: b.store || '', emp_id: b.emp_id, date: b.date, kind: b.kind });      // e2e 比對代開送到哪一家
  const fi = d.faults.findIndex(f => f.action === action);
  const fault = fi >= 0 ? d.faults[fi] : null;
  if (fault && fault.once) d.faults.splice(fi, 1);
  if (fault && fault.mode === 'timeout') return fail('TIMEOUT', '打卡系統回應太久，請稍後再試');
  if (fault && fault.mode === 'timeout-saved') { if (tgt) withFake(tgt, () => dutyDo(d, action, b)); else dutyDo(d, action, b); return fail('TIMEOUT', '打卡系統回應太久，請稍後再試'); }      // 寫入其實成功了、只是回應逾時（兩步寫入對帳用）
  if (action === 'mgr_req_proxy' && !me.person) return fail('BAD_INPUT', '代開申請要用個人帳號登入');      // 同 server/proxy/duty.js acting_only
  if (fault && fault.mode === 'down') return fail('UPSTREAM', '打卡系統暫時沒有回應，請稍後再試');
  if (fault && fault.mode === 'unknown') return fail('NOT_FOUND', '找不到這個功能');     // 舊營運系統（還沒更新到這個動作）
  if (fault && fault.mode === 'clock_old') return fail('UPSTREAM', '這家店的打卡系統還沒更新到這個功能，請聯絡管理者。');
  { const who = whoOf(me, s, !!tgt, tgt); if (who) b = Object.assign({}, b, { __who: who }); }      // 個人登入：帶把關資訊給 dutyDo（全部門市的寫入不套本店的只看資訊）
  const ms = markSelf(d, action, b);
  if (ms && ms.deny) return ms.deny;
  // 考勤副本（2026-11-14，server/duty-mirror.js）：e2e 設 d.mirror＝true 才開（個人登入）。讀取帶 mirror_at、mgr_day 每人帶 ver；
  // 帶 bg 的核定／核准先回 queued，下一次 mirror_jobs 才真的做（跟伺服器背景送一樣慢一拍）；ver 對不上＝退回
  const runD = (a2, b2) => (tgt ? withFake(tgt, () => dutyDo(d, a2, b2)) : dutyDo(d, a2, b2));
  // 伺服器最後一道（2026-11-19 第三輪審查，server/proxy/duty.js pendGate）：新版前端（mf）的核定，這天這個人還有待審單就退回（背景送出時在 mockMirror 再看一次）；
  //   規則同 web/modules/duty/pend-gate.js pendingFor。e2e 設 window.__dutyPendGateFail＝true 模擬「待審清單讀不到」
  //   第四輪（2026-11-20）：之前問過的清單只有「在看到這個版本之後才問的」、10 秒內才共用（同伺服器 pendDecide）；window.__dutyPendGateFetch＝真的去問的次數
  const gKey = tgt || (me && me.code) || '';
  const pendGateMock = (bb) => {
    if (window.__dutyPendGateFail) return fail('CONFLICT', '待審的申請暫時讀不到（打卡系統沒有回應），為了避免核錯這次沒有送出，請稍後再按一次');
    const W = window, seen = (W.__pgSeen || {})[gKey + '|' + bb.date + '|' + bb.emp_id + '|' + bb.base_ver], need = seen === undefined ? Infinity : seen;
    const c = (W.__pgCache || {})[gKey];
    // 示範的版本（mverOf）不會因為申請單變動而變（打卡端的 ver 會）：這個人這天的申請跟問清單那時不一樣，就當成版本變了、重問
    const sigOf = (list) => JSON.stringify((list || []).filter((r) => r.date === bb.date && String(r.emp_id) === String(bb.emp_id)).map((r) => [String(r.id), r.status]));
    const reqsNow = () => (tgt ? [] : (d.reqs || []));
    let items;
    if (!tgt && c && c.startSeq > need && Date.now() - c.at < 10000 && sigOf(c.reqs) === sigOf(reqsNow())) items = c.items;      // 別家店（示範看不到那家的申請表變動）一律重問
    else {
      const startSeq = (W.__pgSeq = (W.__pgSeq || 0) + 1); W.__dutyPendGateFetch = (W.__dutyPendGateFetch || 0) + 1;
      const pr = runD('mgr_req_pending', {}); items = pr && pr.ok && Array.isArray(pr.data.items) ? pr.data.items : [];
      (W.__pgCache = W.__pgCache || {})[gKey] = { startSeq, at: Date.now(), items, reqs: reqsNow().map((r) => ({ id: r.id, status: r.status, date: r.date, emp_id: r.emp_id })) };
    }
    const mine = items.filter((it) => it.date === bb.date && String(it.emp_id) === String(bb.emp_id));
    if (!mine.length) return null;
    const sending = (d.jobs || []).some((j) => j.act === 'mgr_req_decide' && j.state === 'pending' && mine.some((it) => String(it.id) === String(j.body.id)));      // 核准還在背景佇列
    return fail('CONFLICT', sending ? '這天有申請的核准還在送出中，請稍候幾秒再核定' : '這天還有待審的申請，請先審單（審完才能核定）');
  };
  if (action === 'mirror_jobs' || action === 'mirror_ack') return d.mirror && me.person ? mockMirror(d, action, b, runD, pendGateMock) : ok({ on: false, items: [], acked: 0 });
  if (action === 'mgr_approve') { (window.__dutySent = window.__dutySent || []).push(JSON.parse(JSON.stringify(b))); }      // e2e：送出的核定內容（驗每條路徑都帶 base_ver，2026-11-19）
  if (action === 'mgr_approve' && !b.bg && typeof b.base_ver === 'string' && b.base_ver && b.base_ver !== mverOf(d, b.date, b.emp_id)) {      // 前景核定也比版本（同打卡端 dutyVerGuard_）
    return fail('BAD_INPUT', '你打開之後，這位同仁這天的資料有變動（補了打卡、申請單有變化，或別人已經核定），請看過最新的再核定一次');
  }
  if (action === 'mgr_approve' && typeof b.calc_ver === 'string' && b.calc_ver && b.calc_ver !== mcalcOf(d, b.emp_id)) {      // 班表版本（同伺服器 calcVerFor，2026-11-19 審查 R4）
    return fail('CONFLICT', '這位同仁這天的班表（或正職設定）在你打開之後改過了，這次沒有送出，請重新整理看過再核定');
  }
  if (action === 'mgr_approve' && b.mf && !b.bg && !b.dry_run) { const g = pendGateMock(b); if (g) { (window.__dutyPendGated = window.__dutyPendGated || []).push(String(b.emp_id)); return g; } }
  // 上班＋請假超過 8 小時（2026-12-19，同伺服器 duty.js：approveAugment 之後、送進引擎前擋；背景送出也在入列前擋）。window.__over8On 沒設＝這段不做事（開關關）
  if (action === 'mgr_approve' && window.__over8On && !b.dry_run) { const o8 = over8Of(b); if (o8) { (window.__over8Blocked = window.__over8Blocked || []).push(String(b.emp_id)); return Object.assign(fail('BAD_INPUT', OVER8_PREFIX + over8Text(o8)), { reason: 'over8_leave' }); } }
  // 核定接 mini（e2e，2026-11-24 #382 第五版）：d.miniAuth 或 window.__dutyMini 開著＝這家店核定由 mini 判（伺服器 miniExec）：核定、審單、作廢不走背景送出（bg 不理），成功的回應帶 mini:true
  const miniOn = !!(d.miniAuth || (typeof window !== 'undefined' && window.__dutyMini)) && ['mgr_approve', 'mgr_req_decide', 'mgr_req_decide_batch', 'mgr_req_void'].includes(action);
  if (miniOn && b && b.bg) { b = Object.assign({}, b); delete b.bg; }
  if (d.mirror && me.person) { const mm = mockMirror(d, action, b, runD, pendGateMock); if (mm) return mm; }
  const r = runD(action, b);
  if (miniOn && r && r.ok && r.data && !(b && b.dry_run)) r.data.mini = true;
  if (window.__over8On && r && r.ok && r.data) {      // 上班＋請假超過 8 小時：mgr_day 每列帶 over8_on:1；只檢查把「可以」的改成擋（打卡端已擋的在 message、probs 後面補一條）
    if (action === 'mgr_day' && Array.isArray(r.data.employees)) r.data.employees.forEach(e => { e.over8_on = 1; });
    if (action === 'mgr_approve_check' && Array.isArray(r.data.results)) {
      const byEmp = new Map((Array.isArray(b.items) ? b.items : []).map(it => [String(it && it.emp_id), it]));
      r.data.results = r.data.results.map(x => {
        const o8 = (x.ok === true || x.error === 'need_diff_reason' || x.error === 'need_request') ? over8Of(byEmp.get(String(x.emp_id))) : null; if (!o8) return x;
        const t = over8Text(o8);
        if (x.error === 'need_request') return Object.assign({}, x, { message: String(x.message || '這天還不能核定') + '；' + t }, Array.isArray(x.probs) && x.probs.length ? { probs: x.probs.concat([{ rule: 'over8', text: t }]) } : {});
        return { emp_id: x.emp_id, ok: false, error: 'need_request', message: OVER8_PREFIX + t, probs: [{ rule: 'over8', text: t }] };
      });
    }
  }
  if (miniOn && r && r.ok && r.data && !(b && b.dry_run) && typeof window !== 'undefined' && window.__dutyMiniNoHours && action === 'mgr_approve') { r.data = Object.assign({}, r.data); delete r.data.approved_hours; }      // e2e（2026-11-24 驗收 B）：mini 回應帶 mini:true 但缺核定時數
  if (r && r.ok && d.mirror) {      // 寫入成功＝那天那位的版本變了（同打卡端：核定、審單都會讓 dutyVerOf_ 變）
    const bump = (date, emp) => { if (!date || !emp) return; d.mirrorVer = d.mirrorVer || {}; d.mirrorVer[date + emp] = (d.mirrorVer[date + emp] || 0) + 1; };
    if (action === 'mgr_approve' && !b.bg) bump(b.date, b.emp_id);
    if (action === 'mgr_req_decide' || action === 'mgr_req_void') { const q = (d.reqs || []).find((x) => String(x.id) === String(b.id)); if (q) bump(q.date, q.emp_id); }
  }
  if (d.mirror && me.person && r.ok && ['mgr_day', 'mgr_req_pending', 'mgr_req_day', 'mgr_pending_approvals'].includes(action)) {
    if (!(b && b.fresh === true)) r.data.mirror_at = Date.now();      // 送出前重讀（fresh）＝直接問打卡，不是副本；版本照樣帶
    if (d.mirrorStale) r.data.mirror_stale = true;      // 上游慢、先給的舊值（2026-11-18，e2e mod_duty_mirror）
    // 只讀 mini（打卡正本收回 mini 第 1 階段，server DUTY_READ_MINI=1）：d.mirrorRo＝開了；d.mirrorRoStale＝打卡系統的變動暫時沒傳過來（過期）；
    //   d.mirrorRoAgeMs＝過期那份最後更新距今多久（預設 70 分；超過一天前端改紅底）。直接向打卡系統讀取（fresh）不標
    if (d.mirrorRo && !(b && b.fresh === true)) {
      r.data.mirror_ro = true; r.data.mirror_state = d.mirrorRoStale ? 'stale' : 'ok';
      if (d.mirrorRoStale) { r.data.mirror_stale = true; r.data.mirror_at = Date.now() - (d.mirrorRoAgeMs || 70 * 60e3); }
    }
  }
  if (r.ok && action === 'mgr_day' && Array.isArray(r.data.employees)) { r.data.employees.forEach(e => { e.ver = mverOf(d, r.data.date, e.emp_id); e.calc_ver = mcalcOf(d, e.emp_id); e.ver_req = true; if (d.lvCopy) { e.auth_mini = true; e.lv_copy_ok = true; } }); noteSeen(tgt || (me && me.code) || '', r.data.date, r.data.employees); }      // 名單一律帶版本（同伺服器 with_ver、calc_ver、ver_req，2026-11-19）
  if (fault && fault.mode === 'partial' && r.ok) r.data.failed = [{ store: 'cf', storeName: '央廚', message: '打卡系統暫時沒有回應，請稍後再試' }];      // 部分門市讀不到（伺服器 failed 契約）
  if (r.ok && ms && ms.mine) {
    if (action === 'mgr_req_pending') r.data.items = r.data.items.map(it => (ms.mine(it.emp_id) ? { ...it, self: true } : it));
    if (action === 'mgr_req_day') Object.keys(r.data.by_emp).forEach(e => { if (ms.mine(e)) r.data.by_emp[e] = r.data.by_emp[e].map(x => ({ ...x, self: true })); });
  }
  // 離職隔天起、只能看（2026-11-22，對照 server/proxy/duty.js rules.att_past）：e2e 設 d.leftView＝{ emp_id: 離職日 } 才有。
  //   個人登入時 mgr_day 那天 ≤ 離職日、已核定的列標 left_view／last_day、return_ok:false；mgr_req_day 那人的單 void_ok:false、標 left_view。
  //   伺服器的放行與寫入一律擋由 test/server/att-past-1122.test.js 驗，這裡只讓畫面拿得到同樣形狀的資料
  if (r.ok && me.person && d.leftView && typeof d.leftView === 'object') {
    const L = (e) => (Object.prototype.hasOwnProperty.call(d.leftView, String(e)) ? String(d.leftView[String(e)]) : '');
    // d.leftApprove＝{ emp_id: true }（2026-11-23 方案 A、離職隔天起）：can_approve 的人，那天 ≤ 離職日、還沒核定的列也留著，標 approve_only／last_day／return_ok:false（不標 left_view）
    const LA = (e) => !!(d.leftApprove && typeof d.leftApprove === 'object' && d.leftApprove[String(e)] === true);
    if (action === 'mgr_day' && Array.isArray(r.data.employees)) r.data.employees = r.data.employees.filter((e) => !L(e.emp_id) || (r.data.date <= L(e.emp_id) && (e.approved || LA(e.emp_id)))).map((e) => (!L(e.emp_id) ? e : e.approved ? Object.assign({}, e, { left_view: true, last_day: L(e.emp_id), return_ok: false }) : Object.assign({}, e, { approve_only: true, last_day: L(e.emp_id), return_ok: false })));
    if (action === 'mgr_req_day' && r.data.by_emp) Object.keys(r.data.by_emp).forEach((e) => { if (L(e)) r.data.by_emp[e] = r.data.by_emp[e].map((x) => Object.assign({}, x, { void_ok: false, left_view: true, last_day: L(e) })); });
    if (action === 'payroll_leave_options') ['quotas', 'events'].forEach((m) => { if (r.data[m] && typeof r.data[m] === 'object') { r.data[m] = Object.assign({}, r.data[m]); Object.keys(r.data[m]).forEach((e) => { if (L(e) && !(d.leftApprove && d.leftApprove[e] === true)) delete r.data[m][e]; }); } });      // 假別額度不吃離職名單（伺服器照名單過濾，她不在裡面）
  }
  if (r.ok && me.person) {
    const per = PM && PM.personaOf(db, s.sub);
    markSupport(per, tgt || s.code, action, r.data);
    if (action === 'mgr_req_month') monthFilter(per, tgt || s.code, r.data);
    // 總部那組直接列（對照 server/proxy/duty.js mergeHome，2026-11-02）：per.elsewhere[本店]＝歸屬這組、在別家打卡的人 → 單一門市讀取把他們那家的資料併進來
    const els = !tgt && Object.prototype.hasOwnProperty.call(ALL_OPS, action) && per && per.elsewhere && per.elsewhere[s.code];
    if (Array.isArray(els) && els.length) mockMergeHome(per, action, b, r.data, els);
  }
  if (r.ok) r.data.meta = { clockStore: tgt, label: tgt ? (db.accounts[tgt] || {}).name : (db.accounts[s.code] || {}).mode === 'self' ? db.accounts[s.code].name : '麻的小辛辣 新竹光復店', breakStart: d.brk[0], breakEnd: d.brk[1] };
  return r;
}
function mockMergeHome(per, action, b, data, els) {
  const list = ALL_OPS[action], lists = listsOfOp(action), groups = new Map();
  for (const x of els) { if (!groups.has(x.store)) groups.set(x.store, { name: x.storeName, emps: new Set() }); groups.get(x.store).emps.add(String(x.emp_id)); }
  data.home_stores = []; data.failed = [];
  for (const [code, g] of groups) {
    if ((db.dutyDown || []).includes(code)) { data.failed.push({ store: code, storeName: g.name, message: '打卡系統暫時沒有回應，請稍後再試' }); data.home_stores.push({ store: code, storeName: g.name, ok: false }); continue; }
    const d = dutyStore(code);
    const sub = {}; if (b.date !== undefined || data.date) sub.date = data.date || b.date;
    if (b.ym !== undefined) sub.ym = b.ym;
    const r = withFake(code, () => dutyDo(d, action, sub));
    if (r.ok && action === 'mgr_day' && Array.isArray(r.data.employees)) { r.data.employees.forEach(e => { e.ver = mverOf(d, r.data.date, e.emp_id); e.calc_ver = mcalcOf(d, e.emp_id); }); noteSeen(code, r.data.date, r.data.employees); }      // 併進來的別家也帶版本（2026-11-19）
    if (r.ok && action === 'mgr_req_month') monthFilter(per, code, r.data);
    if (!r.ok) { data.failed.push({ store: code, storeName: g.name, message: r.message || '暫時讀不到' }); data.home_stores.push({ store: code, storeName: g.name, ok: false }); continue; }
    markSupport(per, code, action, r.data);
    data.home_stores.push({ store: code, storeName: g.name, ok: true, meta: { clockStore: code, label: g.name, breakStart: d.brk[0], breakEnd: d.brk[1] } });
    if (list) for (const l of lists) for (const it of r.data[l] || []) { if (it && g.emps.has(String(it.emp_id))) data[l].push({ ...it, store: code, storeName: g.name }); }
    else {
      const o = Object.assign({}, r.data); delete o.meta;
      for (const m of ['by_emp', 'quotas', 'events']) if (o[m] && typeof o[m] === 'object') o[m] = Object.fromEntries(Object.entries(o[m]).filter(([k]) => g.emps.has(k)));
      data.by_store = data.by_store || {}; data.by_store[code] = o;
    }
  }
}
// window.__mirrorBump[日期+員編]＝e2e 假裝「主管打開之後資料變了」（不用重新載入頁面）
const mcalcOf = (d, emp) => { const t = JSON.stringify((d.plans && d.plans[emp]) || null); let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return 'c' + (h >>> 0).toString(16); };      // 班表版本（示範）
// 這個版本第一次回給畫面的那一刻（序號；同伺服器 noteVers，第四輪）
function noteSeen(st, date, emps) { const W = window, q = (W.__pgSeq = (W.__pgSeq || 0) + 1); W.__pgSeen = W.__pgSeen || {}; for (const e of emps || []) { const k = st + '|' + date + '|' + e.emp_id + '|' + e.ver; if (W.__pgSeen[k] === undefined) W.__pgSeen[k] = q; } }
const mverOf = (d, date, emp) => 'v' + (((d.mirrorVer || {})[date + emp] || 0) + ((window.__mirrorBump || {})[date + emp] || 0));
function mockMirror(d, action, b, run, pendGate) {
  d.jobs = d.jobs || [];
  if (action === 'mirror_jobs') {
    for (const j of d.jobs) {
      if (j.state !== 'pending' || window.__dutyJobsHold) continue;      // e2e：__dutyJobsHold＝背景佇列先不送（模擬核准還沒送到打卡）
      if (j.act === 'mgr_approve' && j.body.base_ver !== mverOf(d, j.body.date, j.body.emp_id)) { j.state = 'rejected'; j.msg = '你打開之後，這位同仁這天的資料有變動（補了打卡、申請單有變化，或別人已經核定），請看過最新的再核定一次'; continue; }
      if (j.act === 'mgr_approve' && j.body.mf && pendGate) { const g = pendGate(j.body); if (g) { (window.__dutyPendGated = window.__dutyPendGated || []).push(String(j.body.emp_id)); j.state = 'rejected'; j.msg = g.message; continue; } }      // 背景真正送出前（同伺服器 send）
      const body = Object.assign({}, j.body); delete body.bg; delete body.base_ver;
      const r = run(j.act, body);
      if (r.ok) {
        j.state = 'done'; j.result = r.data; j.doneAt = Date.now();
        if (j.act === 'mgr_approve') { d.mirrorVer = d.mirrorVer || {}; const k = j.body.date + j.body.emp_id; d.mirrorVer[k] = (d.mirrorVer[k] || 0) + 1; }
      } else { j.state = 'rejected'; j.msg = r.message || '打卡系統沒有接受這筆，請重新核定'; }
    }
    const later = (j) => d.jobs.some(x => x.id > j.id && x.state === 'done' && x.act === j.act && x.emp_id === j.emp_id && x.date === j.date);
    return ok({ on: true, items: d.jobs.filter(j => j.state === 'pending' || (j.state === 'done' ? Date.now() - j.doneAt < 600000 : !j.acked && !later(j)))
      .map(j => ({ id: j.id, act: j.act, emp_id: j.emp_id, date: j.date, state: j.state, msg: j.msg || '', result: j.state === 'done' ? j.result : undefined })) });
  }
  if (action === 'mirror_ack') { const j = d.jobs.find(x => x.id === Number(b.id) && x.state === 'rejected'); if (j) j.acked = true; return ok({ acked: j ? 1 : 0 }); }
  if (b.bg === true && (action === 'mgr_req_decide' || (action === 'mgr_approve' && b.base_ver))) {
    const id = (d.jobSeq = (d.jobSeq || 0) + 1);
    d.jobs.push({ id, act: action, body: Object.assign({}, b), emp_id: action === 'mgr_approve' ? b.emp_id : 'req:' + b.id, date: action === 'mgr_approve' ? b.date : '', state: 'pending', at: Date.now() });
    return ok({ queued: true, job: id });
  }
  return null;
}
/** 國定假日出勤旗標（示範，同伺服器 mgr_day：hol_free／hol_work）：甲＝d.ftEmps 的人班表排「國」；有出勤的上班日＝e2e 設 d.holFree[日期+員編]（班表要是上班日；
 *  d.ftEmps 沒有他＝支援帳號只標原單位正職，伺服器一樣兩個都帶） */
function mockHol(d, date, empId) {
  const pl = d.plans && d.plans[empId], ft = Array.isArray(d.ftEmps) && d.ftEmps.includes(empId);
  const free = !!(d.holFree && d.holFree[date + empId]) && !!pl && pl.day_type === 'W';
  const guo = ft && !!pl && pl.work === false && !pl.away && pl.day_type === 'L' && pl.leave === '國';
  return Object.assign({}, free ? { hol_free: true } : {}, free || guo ? { hol_work: true } : {});
}
function dutyDo(d, action, b) {
  const MGR = '門市營運系統';
  const today = taipeiDay();
  if (action === 'mgr_day') {
    const date = b.date || today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('BAD_INPUT', '日期格式不對。');
    const employees = d.roster.filter(r => r.active).map(r => {
      const f = fakeOf(r.emp_id) || { shift: ['', ''], segs: [], ref: null };
      const out = { emp_id: r.emp_id, name: r.name, segments: f.segs.map(x => ({ ...x })), reference: f.ref, attempts: f.attempts || 0,
        ...leaveOut(d.leave[date + r.emp_id]), shift_in: f.shift[0], shift_out: f.shift[1],
        plan: (d.plans && d.plans[r.emp_id]) || null, brk: { start: d.brk[0], end: d.brk[1] }, ...(Array.isArray(d.ftEmps) ? { ft: d.ftEmps.includes(r.emp_id) } : {}) };      // ft：正職（2026-11-13，e2e 設 d.ftEmps 才有）
      Object.assign(out, mockHol(d, date, r.emp_id));
      if (r.no_line) out.no_line = true;                // 打卡端 mgr_day 帶的「沒綁 LINE」（2026-11-10）
      if (d.empElse && d.empElse[date + r.emp_id]) Object.assign(out, JSON.parse(JSON.stringify(d.empElse[date + r.emp_id])));      // 伺服器 attachElsewhere 附的 elsewhere／cross_role（e2e 設 d.empElse 才有，2026-11-25）
      if (d.capSys && Array.isArray(d.capSys[date + r.emp_id])) out.cap_sys = d.capSys[date + r.emp_id].slice();
      if (d.kzDays && d.kzDays[date + r.emp_id] && b.__who) out.kz = JSON.parse(JSON.stringify(d.kzDays[date + r.emp_id]));
      if (d.kzOn) out.kz_on = true;      // 曠職功能啟用（外部審查第二輪 A：伺服器開關開時名單每一列都帶）      // 曠職（2026-11-26）：伺服器 kzAttach 附的疑似／已認定（開關開、個人登入才有；e2e 設 d.kzDays 才有）      // 系統鎖卡（打卡端 Cap10.gs capAnnotateDay_；e2e 設 d.capSys 才有，2026-11-23）
      const a = d.approved[date + r.emp_id]; if (a) out.approved = { ...a };
      // 人資退回（2026-11-13）：示範後端照伺服器的 attachReturns／return_ok；d.returnOk＝true 時示範人資身分（能退回）
      const ret = (d.returns || []).find(x => x.status === 'open' && x.emp_id === r.emp_id && x.date === date);
      if (ret) out.hr_return = { id: ret.id, emp_id: ret.emp_id, date: ret.date, emp_name: ret.emp_name, reason: ret.reason, by_name: ret.by_name, created_at: ret.created_at, lock_unknown: false };
      out.return_ok = !!(d.returnOk && a && !ret);
      const reo = (d.reopens || []).find(x => x.status === 'open' && x.emp_id === r.emp_id && x.date === date);      // 補單核准後打回（2026-11-26，伺服器 attachReopens）
      if (reo) out.reopen = { id: reo.id, emp_id: reo.emp_id, date: reo.date, emp_name: reo.emp_name, req_id: reo.req_id, kind: reo.kind, summary: reo.summary, by_name: reo.by_name, created_at: reo.created_at, before: clone(reo.before) };
      if (f.dup) {                                      // 重複打卡（2026-11-06）：打卡後端回 dup_groups；認定後打卡段改成合併後的那份（f.dup_segs／dup_ref）
        out.dup_groups = f.dup.map(g => ({ type: g.type, cards: g.cards.map(c => ({ ...c })) }));
        if (a && a.dup_ignore && a.dup_ignore.length && f.dup_segs) { out.segments = f.dup_segs.map(x => ({ ...x })); out.reference = f.dup_ref; }
      }
      return out;
    }).sort((x, y) => (dutyHas(y.emp_id) ? 1 : 0) - (dutyHas(x.emp_id) ? 1 : 0));
    return ok(Object.assign({ date, employees }, d.kzOn ? { kz_on: true } : {}, d.reopenOn || (d.reopens || []).some(x => x.status === 'open') ? { reopen_on: true } : {}));      // reopen_on：補單打回的框要不要讀（伺服器：營運系統開關開、或這家還有開著的打回；示範版用打卡端開關 d.reopenOn 代替，2026-12-17）      // 曠職功能啟用（伺服器開關開才帶 kz_on；e2e 設 d.kzOn 才有）
  }
  if (action === 'mgr_pending_approvals') {
    const items = [], ym = today.slice(0, 7);
    for (let n = 8; n >= 1; n--) {
      const date = taipeiDay(-n); if (date.slice(0, 7) !== ym) continue;
      d.roster.filter(r => r.active && dutyHas(r.emp_id) && !d.approved[date + r.emp_id]).forEach(r => items.push({ date, emp_id: r.emp_id, name: r.name }));
    }
    return ok({ ym, today, items });
  }
  if (action === 'mgr_approve_check') {      // 只檢查不寫入（2026-11-14）：一天多人，逐人照 mgr_approve 跑到寫入前（打卡端 reqMgrApproveCheck_）
    window.__checkCalls = (window.__checkCalls || 0) + 1;      // e2e 數次數（不存進示範資料）
    (window.__checkLog = window.__checkLog || []).push(JSON.parse(JSON.stringify({ date: b.date, items: b.items || [] })));      // e2e：送去只檢查的內容原樣留著（新舊前端比對送給打卡端的欄位，2026-11-25；不存進示範資料）
    if (payLockMsg(d, b.date)) return ok({ date: b.date, results: (Array.isArray(b.items) ? b.items : []).slice(0, 40).map(it => ({ emp_id: String(it.emp_id), ok: false, error: 'pay_locked', message: payLockMsg(d, b.date) })), denied: [] });      // 薪資鎖月：每個人都擋
    const results = (Array.isArray(b.items) ? b.items : []).slice(0, 40).map(it => {
      const r = dutyDo(d, 'mgr_approve', Object.assign({}, it, { date: b.date, dry_run: true }));
      return r.ok ? { emp_id: String(it.emp_id), ok: true, approved_hours: r.data.approved_hours, status_text: r.data.status_text } : { emp_id: String(it.emp_id), ok: false, error: r.error, message: r.message, probs: r.probs, need: r.need, need_doc: r.need_doc, cards: r.cards };
    });
    return ok({ date: b.date, results, denied: [] });
  }
  if (action === 'mgr_approve') {
    // 一天多種假別（Code.gs handleMgrApprove，2026-10-26）：新前端送 leaves:[{type,hours}]；只送 leave_type 的舊呼叫端遇到「那天已有多種假別」擋 multi_leave_day
    const date = String(b.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('BAD_INPUT', '日期格式不對。');
    if (payLockMsg(d, date)) return fail('BAD_INPUT', payLockMsg(d, date));      // 薪資鎖月
    const emp = d.roster.find(r => r.emp_id === b.emp_id); if (!emp) return fail('NOT_FOUND', '名冊裡找不到這位同仁，請重新整理。');
    if (b.__who && !viewCanWrite(b.__who.view, 'hours', b.emp_id)) return fail('FORBIDDEN', DENY_EMP_MSG);      // 只看名單的人不能核定（2026-11-15）
    // 認定曠職（2026-11-26，合約 v1.1；e2e 設 d.kzOn 才有）：門市共用登入＝今天的 bad_leave_type；d.kzFail[日期+工號]＝打卡端擋下的原句（句 9–13；kz_day_done 時伺服器換成既有的字）；
    //   成功＝核定 0 小時＋假別曠職（時數＝班表時數）、回句 8。沒設 d.kzOn＝照原本（示範模式不會有人送曠職）
    if (d.kzOn && (Array.isArray(b.leaves) ? b.leaves : []).some(x => x && String(x.type || '').trim() === '曠職')) {
      (window.__kzSent = window.__kzSent || []).push(JSON.parse(JSON.stringify(b)));
      if (!b.__who) return fail('BAD_INPUT', '這個假別尚未在薪酬假別表放行，請聯絡管理者。');
      if ((b.periods || []).length || b.leaves.length > 1) return fail('BAD_INPUT', '曠職不能跟其他假別或上班時段一起核定');
      const kf = (d.kzFail || {})[date + emp.emp_id]; if (kf) return fail('BAD_INPUT', kf);
      const k0 = (d.kzDays || {})[date + emp.emp_id] || {}, kh = Number(k0.h) || 0;
      const by = String(b.__who.by || '');
      d.approved[date + emp.emp_id] = { periods: [], approved_hours: 0, status_text: '全天請假', manager_name: by, dup_ignore: [] };
      d.leave[date + emp.emp_id] = [{ type: '曠職', hours: kh }];
      (d.kzDays = d.kzDays || {})[date + emp.emp_id] = { m: 1, h: kh, at: today, by: by.replace(/（[^（）]*）$/, '') };
      return ok({ date, emp_id: emp.emp_id, name: emp.name, periods: [], approved_hours: 0, leaves: [{ type: '曠職', hours: kh }], leave_type: '曠職', leave_hours: kh, status_text: '全天請假', manager_name: by, dup_ignore: [], kz: { hours: kh },
        message: '已認定 ' + (+date.slice(5, 7)) + '/' + (+date.slice(8, 10)) + ' 曠職（' + kh + ' 小時）' });
    }
    // 撤銷認定曠職（2026-11-29 主管定案選 B；打卡端 Code.gs kzRevokePlan_；e2e 設 d.kzOn 才有）：已認定那天、個人登入、空時段＋假別陣列全空白＝撤銷：
    //   那天核定與假別都拿掉（回到未核定）、回 kz_revoked。其他情況照原本（往下走，空送出照舊 bad_periods）
    if (d.kzOn && b.__who && Array.isArray(b.periods) && !b.periods.length && Array.isArray(b.leaves) && b.leaves.every(x => !x || !String(x.type || '').trim())
        && ((d.kzDays || {})[date + emp.emp_id] || {}).m === 1 && d.approved[date + emp.emp_id]) {
      const k = date + emp.emp_id, revoked = { approved: 1, leave: leaveList(d.leave[k]).length };
      delete d.approved[k]; delete d.leave[k]; delete d.kzDays[k];
      return ok({ date, emp_id: emp.emp_id, name: emp.name, periods: [], approved_hours: '', leaves: [], leave_type: '', leave_hours: '', status_text: '', manager_name: String(b.__who.by || ''), entered_at: '', dup_ignore: [], kz_revoked: true, revoked });
    }
    const multi = Array.isArray(b.leaves);
    const raw = multi ? b.leaves : [{ type: b.leave_type, hours: b.leave_hours }];
    if (raw.length > 4) return fail('BAD_INPUT', '一天最多記 4 種假別');
    const leaves = [];
    for (const x0 of raw) {
      const x = x0 || {}, t = String(x.type || '').trim(); if (!t) continue;
      if (leaves.some(y => y.type === t)) return fail('BAD_INPUT', '同一個假別選了兩次：' + t);
      let lh = ''; if (x.hours !== '' && x.hours != null) { const h = Number(x.hours); if (!isFinite(h) || h < 0) return fail('BAD_INPUT', '請假時數不能是負數，請修正後再送出。'); lh = Math.round(h * 100) / 100; }
      leaves.push({ type: t, hours: lh });
    }
    if (!multi && leaveList(d.leave[date + emp.emp_id]).length > 1) return fail('BAD_INPUT', '這天記了多種假別，請到打卡系統的值班核定頁修改');
    const periods = b.periods || [], hasTrip = leaves.some(x => x.type === '出差');
    if (b.dry_run === true && !periods.length && !leaves.length) return { ok: false, error: 'bad_periods' };      // 只檢查：沒時段也沒假別＝打卡端 Code.gs 回 bad_periods、不帶說明（2026-11-14 呂小明情境；正式核定照舊不擋，免得動到舊測試）
    // 時段每段兩頭都要有、不能是零長度（真後端 bad_periods；12:00–12:00 不能被算成 24 小時，2026-11-09 審查）
    if (periods.some(p => !p || !/^\d{2}:\d{2}$/.test(p.start || '') || !/^\d{2}:\d{2}$/.test(p.end || '') || p.start === p.end)) return fail('BAD_INPUT', '上班時段格式不對，或沒有填任何時段也沒選假別。');
    // 沒單不能核定（伺服器 need_request，11/06 起）：那天打卡缺上班或下班卡、又沒有已核准的忘打卡／加班／假單。示範模式預設不擋；e2e 設 d.needReq 才打開
    if (d.needReq) {
      const f0 = fakeOf(emp.emp_id), openSeg = !!f0 && f0.segs.some(x => !x.in || !x.out), covered = d.reqs.some(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved');
      if (openSeg && !covered) {
        const nr = fail('BAD_INPUT', '這天還不能核定：缺加班單、假單或忘打卡單' + (emp.no_line ? '。這位同仁沒綁 LINE，請店長在考勤管理「代開申請」，送總監層級審核。' : ''));
        return d.needReqProbs ? Object.assign(nr, { probs: [{ rule: 'miss', text: '少 1 張忘打卡單' }], need_doc: true }) : nr;      // needReqProbs（e2e 設，2026-12-01）：照真的打卡端帶 probs（rule miss），卡片才列「要補齊」與「幫同仁開單」
      }
    }
    // 核定沒超過 8 小時卻有已核准加班單（打卡端 Requests.gs reqBindCheck_ ot_void，字句照抄；核定時數＝上班時段＋出差時數）：示範模式預設不擋；e2e 設 d.strictOt 才打開（2026-11-24 出差＋同時段加班單）
    const voidText = (() => {
      if (!d.strictOt) return '';
      const oh = d.reqs.filter(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved' && r.kind === 'ot').reduce((a, r) => a + (Number(r.hours) || 0), 0);
      if (!(oh > 0.005)) return '';
      let wk = leaves.reduce((a, x) => a + (x.type === '出差' && x.hours !== '' ? x.hours : 0), 0);
      periods.forEach(p => { const [a, c] = [p.start, p.end].map(t => +t.slice(0, 2) * 60 + +t.slice(3)); wk += ((c <= a ? c + 1440 : c) - a) / 60; });
      return wk - 8 > 0.005 ? '' : '核定沒有超過 8 小時，卻有 ' + Math.round(oh * 100) / 100 + ' 小時的已核准加班單，請先把加班單作廢';
    })();
    if (voidText && !d.strictLeave) return Object.assign(fail('BAD_INPUT', '這天還不能核定：' + voidText + '。請照上面調整核定時段，或處理那張單。'), { probs: [{ rule: 'ot_void', text: voidText }], need_doc: false });
    // 核定登記的假 vs 已核准的假單／出差單（打卡端 Requests.gs reqStrictLeaveProbs_，字句照抄）：示範模式預設不擋；e2e 設 d.strictLeave 才打開（2026-11-18 Q2，docs/approve-once/）
    if (d.strictLeave) {
      const okRows = d.reqs.filter(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved' && (r.kind === 'leave' || r.kind === 'trip'));
      const sumBy = list => list.reduce((o, x) => { o[x.t] = (o[x.t] || 0) + (Number(x.h) || 0); return o; }, {});
      const have = sumBy(leaves.map(x => ({ t: String(x.type), h: x.hours }))), reqd = sumBy(okRows.map(r => ({ t: r.kind === 'trip' ? '出差' : String(r.leave_type), h: r.hours })));
      const fmt = n => String(Math.round(n * 100) / 100), out = [];
      Object.keys(have).forEach(t => { if (!(t in reqd)) out.push('登記了' + t + ' ' + fmt(have[t]) + ' 小時，但沒有已核准的' + (t === '出差' ? '出差單' : '假單')); else if (Math.abs(have[t] - reqd[t]) > 0.005) out.push(t + '核定登記 ' + fmt(have[t]) + ' 小時，已核准的單是 ' + fmt(reqd[t]) + ' 小時'); });
      Object.keys(reqd).forEach(t => { if (!(t in have)) out.push('有已核准的' + t + ' ' + fmt(reqd[t]) + ' 小時，核定沒有登記'); });
      if (out.length || voidText) return Object.assign(fail('BAD_INPUT', '這天還不能核定：' + (voidText ? [voidText] : []).concat(out).join('；')), { probs: (voidText ? [{ rule: 'ot_void', text: voidText }] : []).concat(out.map(t => ({ rule: 'leave', text: t }))), need_doc: !!out.length });
      // 核定上班時段跟已核准、有時段的假單／出差單重疊（打卡端 Requests.gs reqLeaveOverlapProbs_，2026-11-18 第 6 題；字句照抄，任何重疊都擋）
      const mm = t => +t.slice(0, 2) * 60 + +t.slice(3), hmOf = n => String(Math.floor((n % 1440) / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
      const PS = periods.filter(p => p && /^\d{2}:\d{2}$/.test(p.start || '') && /^\d{2}:\d{2}$/.test(p.end || '')).map(p => [mm(p.start), mm(p.end) <= mm(p.start) ? mm(p.end) + 1440 : mm(p.end)]);
      const ov = [];
      okRows.filter(r => /^\d{2}:\d{2}$/.test(r.start || '') && /^\d{2}:\d{2}$/.test(r.end || '') && r.start !== r.end).forEach(r => {
        const a = mm(r.start), b2 = mm(r.end) <= a ? mm(r.end) + 1440 : mm(r.end);
        let best = 0, hit = [];
        [0, -1440, 1440].forEach(dd => { let t = 0; const hh = []; PS.forEach(p => { const m = Math.min(p[1], b2 + dd) - Math.max(p[0], a + dd); if (m > 0) { t += m; hh.push(p); } }); if (t > best) { best = t; hit = hh; } });
        if (best > 0) ov.push('核定上班 ' + hit.map(p => hmOf(p[0]) + '–' + hmOf(p[1])).join('、') + ' 跟已核准的' + (r.kind === 'trip' ? '出差' : String(r.leave_type || '假')) + ' ' + r.start + '–' + r.end + ' 重疊 ' + best + ' 分鐘，同一段不能同時算上班和' + (r.kind === 'trip' ? '出差' : '請假') + '，請把上班時段改到' + (r.kind === 'trip' ? '出差單' : '假單') + '以外（要算上班就先作廢那張單）');
      });
      if (ov.length) return Object.assign(fail('BAD_INPUT', '這天還不能核定：' + ov.join('；') + '。請照上面調整核定時段，或處理那張單。'), { probs: ov.map(t => ({ rule: 'leave_overlap', text: t })), need_doc: false });
    }
    const trip = leaves.reduce((a, x) => a + (x.type === '出差' && x.hours !== '' ? x.hours : 0), 0);
    // 正職上班日滿 8 小時（打卡端 reqFt8_，2026-11-13）：e2e 設 d.ftEmps 才打開；班表 W＋上班＋出差＋已核准假單（看申請單）< 8 就擋
    const pl0 = d.plans && d.plans[emp.emp_id];
    // 別家店摘要（打卡端 reqPeerDay_ 的結果，e2e 設 d.ftPeer[日期+員編] 才走這條；2026-11-25）：照打卡端 #233 reqFt8_／reqFt8Split_ 的規則與字句（mala-clock-in apps-script/Requests.gs）。
    //   d.ftRole[日期+員編]＝{support:true|false, home:'hq'}（營運系統帶的 sched_support／sched_home）。沒設 d.ftPeer 的人照下面舊的單店寫法（舊測試不變）
    const peer = d.ftPeer && d.ftPeer[date + emp.emp_id];
    const holFree = mockHol(d, date, emp.emp_id).hol_free === true;      // 國定假日當天有出勤：打卡端只跳過「不滿 8」（sched_hol_free，2026-12-26）；超過 8、跨店合計照舊
    if (peer && Array.isArray(d.ftEmps) && d.ftEmps.includes(emp.emp_id) && pl0 && pl0.day_type === 'W') {
      const r2 = x => Math.round(x * 100) / 100, f = x => String(r2(x));
      const NM = { gf: '小辛辣新竹光復', mztjs: '墨竹亭新竹金山', mztgf: '墨竹亭新竹光復', mztlzl: '墨竹亭台北六張犁', mztmc: '墨竹亭台中美村', mztrg: '墨竹亭內湖瑞光', mztwx: '墨竹亭台中文心', hq: '總部', cf: '中央廚房' };
      const names = cs => cs.map(c => NM[c] || c).join('、') || '別家店';
      const tp0 = leaves.reduce((a, x) => a + (x.type === '出差' && x.hours !== '' ? x.hours : 0), 0);
      let ownWork = tp0; periods.forEach(p => { const [a, c] = [p.start, p.end].map(t => +t.slice(0, 2) * 60 + +t.slice(3)); ownWork += ((c <= a ? c + 1440 : c) - a) / 60; });
      ownWork = r2(ownWork);
      const lvH = r2(d.reqs.filter(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved' && r.kind === 'leave').reduce((a, r) => a + (Number(r.hours) || 0), 0));
      const otHave = r2(d.reqs.filter(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved' && r.kind === 'ot').reduce((a, r) => a + (Number(r.hours) || 0), 0));
      const work = r2(ownWork - tp0), own = r2(ownWork + lvH);
      const role = (d.ftRole && d.ftRole[date + emp.emp_id]) || {}, support = role.support === true, home = role.support === false;
      const pr = Object.assign({ worked: false, pending: false, failed: false, work: 0, leave: 0, names: [] }, peer);
      const probs = []; let gap = 0, otNeed = 0;
      if (own < 8 - 0.005 && !pr.failed && !isVoteDay(date) && !holFree) {      // 投票日不檢查不滿 8（同打卡端 REQ_VOTE_DAYS_）
        if (!pr.worked && !pr.leave) {
          gap = r2(8 - own);
          probs.push({ rule: 'ft8', text: '正職上班日要滿 8 小時（上班 ' + f(work) + '＋出差 ' + f(tp0) + '＋假單 ' + f(lvH) + '＝' + f(own) + ' 小時），還差 ' + f(gap) + ' 小時，要有已核准的假單或補休單' });
        } else if (!pr.pending) {
          const ptp = Number(pr.trip) || 0, comb = r2(own + pr.work + pr.leave);
          if (comb < 8 - 0.005) {
            gap = r2(8 - comb);
            probs.push({ rule: 'ft8', text: '正職上班日要滿 8 小時：這家 ' + f(own) + ((pr.names || []).length || !ptp ? '＋' + names(pr.names || []) + ' ' + f(r2(pr.work - ptp + pr.leave)) : '') +
              (ptp ? '＋' + names(pr.tnames || []) + '出差單 ' + f(ptp) : '') + '＝' + f(comb) + ' 小時，還差 ' + f(gap) + ' 小時，要有已核准的假單或補休單' });
          }
        }
      }
      if ((support || home) && pr.worked && !pr.failed && !pr.pending) {      // reqFt8Split_：兩家合計超過 8 的加班算支援單位（最多它自己上班的時數）
        const by = pr.by || {}, codes = Object.keys(by);
        const comb = r2(ownWork + codes.reduce((a, c) => a + (Number(by[c].work) || 0), 0)), need = Math.max(0, r2(comb - 8));
        const homeCode = support ? String(role.home || '') : '', sups = support ? [{ code: '', work: ownWork, fs: null, ot: 0 }] : [];
        codes.forEach(c => { if (support && (!homeCode || c === homeCode)) return; sups.push({ code: c, work: Number(by[c].work) || 0, fs: by[c].fs == null ? null : Number(by[c].fs), ot: Number(by[c].ot) || 0 }); });
        let abs = null;
        sups.forEach(x => { if (!(x.work > 0)) return; if (!abs || x.work > abs.work + 0.005) { abs = x; return; } if (Math.abs(x.work - abs.work) <= 0.005 && x.fs != null && (abs.fs == null || x.fs > abs.fs)) abs = x; });
        const atSup = abs ? r2(Math.min(need, abs.work)) : 0, atHome = r2(need - atSup), selfAbs = !!abs && abs.code === '';
        const here = r2(selfAbs ? atSup : (support ? 0 : atHome));
        const tx = Number(pr.trip) > 0 ? '（含' + names(pr.tnames || []) + '出差單 ' + f(Number(pr.trip)) + ' 小時）' : '';
        if (here > 0.005 && otHave + 0.005 < here) {
          otNeed = here;
          probs.push({ rule: 'ot_hours', text: '兩家上班合計 ' + f(comb) + ' 小時' + tx + '，超過 8 的部分要在這家' + (support ? '（被支援）' : '（原單位）') + '開 ' + f(here) + ' 小時加班單（已核准 ' + f(otHave) + ' 小時）' +
            (atSup > 0.005 && !selfAbs ? '；另外 ' + f(atSup) + ' 小時算在 ' + names([abs.code]) : '') });
        }
      }
      if (probs.length) {
        const hint = emp.no_line ? '這位同仁沒綁 LINE，請店長在考勤管理「代開申請」，送總監層級審核。' : '請同仁在 LINE「加班請假」補申請；超過 4 天請店長在考勤管理「代開申請」，送總監層級審核（當月的請假、出差，同仁自己也能補）。';
        return Object.assign(fail('BAD_INPUT', '這天還不能核定：' + probs.map(p => p.text).join('；') + '。' + hint), { probs, need: { ot_hours: otNeed, ot_have: otHave, leave_hours: gap }, need_doc: true });
      }
    } else if (Array.isArray(d.ftEmps) && d.ftEmps.includes(emp.emp_id) && pl0 && pl0.day_type === 'W') {
      let wk = trip; periods.forEach(p => { const [a, c] = [p.start, p.end].map(t => +t.slice(0, 2) * 60 + +t.slice(3)); wk += ((c <= a ? c + 1440 : c) - a) / 60; });
      const lv = d.reqs.filter(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved' && r.kind === 'leave').reduce((a, r) => a + (Number(r.hours) || 0), 0);
      const sum = Math.round((wk + lv) * 100) / 100;
      if (sum < 7.995 && !isVoteDay(date) && !holFree) return Object.assign(fail('BAD_INPUT', '這天還不能核定：正職上班日要滿 8 小時（上班 ' + Math.round((wk - trip) * 100) / 100 + '＋出差 ' + trip + '＋假單 ' + lv + '＝' + sum + ' 小時），還差 ' + Math.round((8 - sum) * 100) / 100 + ' 小時，要有已核准的假單或補休單。請同仁在 LINE「加班請假」補申請；超過 4 天請店長在考勤管理「代開申請」，送總監層級審核（當月的請假、出差，同仁自己也能補）。'),
        { probs: [{ rule: 'ft8', text: '正職上班日要滿 8 小時，還差 ' + Math.round((8 - sum) * 100) / 100 + ' 小時' }], need: { leave_hours: Math.round((8 - sum) * 100) / 100 }, need_doc: true });
    }
    let hours, status;
    if (!periods.length) {
      if (!leaves.length) return fail('BAD_INPUT', '上班時段格式不對，或沒有填任何時段也沒選假別。');
      if (hasTrip) { if (!(trip > 0)) return fail('BAD_INPUT', '整天出差請填出差時數（填幾小時就核定幾小時）。'); hours = trip; status = '出差'; }
      else { hours = 0; status = '全天請假'; }
    } else {
      hours = trip; periods.forEach(p => { const [a, c] = [p.start, p.end].map(t => +t.slice(0, 2) * 60 + +t.slice(3)); hours += ((c <= a ? c + 1440 : c) - a) / 60; });
      hours = Math.round(hours * 100) / 100;
      const late = String(b.late_min ?? '').trim();
      status = late === '0' ? '主管認定不計遲到' : late !== '' && Number(late) > 0 ? '遲到' + Number(late) + '分(認定)' : '正常';
      if (late === '' && window.__dutyStatusFor && typeof window.__dutyStatusFor[emp.emp_id] === 'string') status = window.__dutyStatusFor[emp.emp_id];      // e2e：指定打卡端會回的狀態（上午整段沒到改算遲到的灰字，test/e2e/mod_duty_latelead.py）
    }
    if (b.dry_run !== true && window.__dutyFailEmp && window.__dutyFailEmp[b.emp_id]) { delete window.__dutyFailEmp[b.emp_id]; return fail('UPSTREAM', '打卡系統暫時沒有回應，請稍後再試'); }      // e2e：指定某人的核定失敗一次
    // 規則 4（核定和打卡差 30 分鐘以上要原因）：伺服器才有的規則，示範模式預設不擋；e2e 設 d.diffRule＝分鐘數才打開（手機一頁核定測「伺服器說要原因」用）
    // 核定比打卡多（2026-11-14 打卡端 reqOverCreditMin_）：核定時段裡沒打卡涵蓋的分鐘，不算開頭遲到那段；早到晚走不算。e2e 設 d.diffRule＝分鐘數才打開
    let coreOn = true; try { coreOn = localStorage.getItem('dzystore_core') !== '0'; } catch (e) {}      // e2e 舊測試（dzystore_core＝0）照舊規則：差太多要寫原因
    if (!coreOn && d.diffRule && periods.length && !String(b.diff_reason ?? '').trim()) {
      const f = fakeOf(emp.emp_id);
      if (f && f.segs.length && f.segs.every(x => x.in && x.out)) {
        const raw = f.segs.reduce((a, x) => { const [i, o] = [x.in, x.out].map(t => +t.slice(0, 2) * 60 + +t.slice(3)); return a + (o <= i ? o + 1440 : o) - i; }, 0);
        if (Math.abs(hours * 60 - raw) >= (Number(d.diffRule) || 30)) return fail('BAD_INPUT', '核定和打卡差太多，要填原因才能送出');
      }
    }
    if (coreOn && d.diffRule && periods.length) {
      const f = fakeOf(emp.emp_id);
      if (f && f.segs.length && f.segs.every(x => x.in && x.out)) {
        const mm = t => +t.slice(0, 2) * 60 + +t.slice(3);
        const P = periods.map(p => [mm(p.start), mm(p.end) <= mm(p.start) ? mm(p.end) + 1440 : mm(p.end)]).sort((x, y) => x[0] - y[0]);
        const G = f.segs.map(x => [mm(x.in), mm(x.out) <= mm(x.in) ? mm(x.out) + 1440 : mm(x.out)]).sort((x, y) => x[0] - y[0]);
        let over = P.reduce((a, p) => a + (p[1] - p[0]) - G.reduce((c, g) => c + Math.max(0, Math.min(p[1], g[1]) - Math.max(p[0], g[0])), 0), 0);
        over -= Math.max(0, Math.min(G[0][0], P[0][1]) - P[0][0]);
        // 中間假單結束後晚回來＝遲到、不算多核（打卡端 reqOverCreditMin_ backs，2026-11-18 Eason 選 B）：第二段以後的開頭＝已核准有時段假單／出差單的結束（或結束在休息帶、開頭＝休息結束）
        const bk = Array.isArray(d.brk) && d.brk[0] && d.brk[1] ? [mm(d.brk[0]), mm(d.brk[1])] : null;
        const backs = d.reqs.filter(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved' && (r.kind === 'leave' || r.kind === 'trip') && /^\d{2}:\d{2}$/.test(r.start || '') && /^\d{2}:\d{2}$/.test(r.end || '')).map(r => mm(r.end));
        P.slice(1).forEach(p => {
          if (!backs.some(e => e === p[0] || e === p[0] - 1440 || (bk && p[0] === bk[1] && e >= bk[0] && e <= bk[1]))) return;
          if (G.some(g => g[0] <= p[0] && g[1] > p[0])) return;
          const ins = G.filter(g => g[0] > p[0] && g[0] < p[1]).map(g => g[0]);
          if (ins.length) over -= Math.min(...ins) - p[0];
        });
        // 請假前提早離開＝早退、不算多核（打卡端 reqOverCreditMin_ starts，2026-11-18 Eason）：核定結尾＝已核准有時段假單的開始（或開始在休息帶、結尾＝休息開始）
        const starts = d.reqs.filter(r => r.emp_id === emp.emp_id && r.date === date && r.status === 'approved' && (r.kind === 'leave' || r.kind === 'trip') && /^\d{2}:\d{2}$/.test(r.start || '') && /^\d{2}:\d{2}$/.test(r.end || '')).map(r => mm(r.start));
        P.forEach(p => {
          if (!starts.some(t => t === p[1] || t + 1440 === p[1] || (bk && p[1] === bk[0] && t >= bk[0] && t <= bk[1]))) return;
          if (G.some(g => g[0] < p[1] && g[1] >= p[1])) return;
          const outs = G.filter(g => g[1] > p[0] && g[1] < p[1]).map(g => g[1]);
          if (outs.length) over -= p[1] - Math.max(...outs);
        });
        if (over >= (Number(d.diffRule) || 30)) return Object.assign(fail('BAD_INPUT', '這天還不能核定：核定比打卡多 ' + over + ' 分鐘（沒有打卡的時間要有忘打卡單、假單或補休單）。請同仁在 LINE「加班請假」補申請。'),
          { probs: [{ rule: 'over_credit', text: '核定比打卡多 ' + over + ' 分鐘（沒有打卡的時間要有忘打卡單、假單或補休單）' }], need: { over_min: over }, need_doc: true });
      }
    }
    // 每張卡跟核定差超過 30 分鐘要原因（2026-11-16 Eason；打卡端 REQ_CARD_REASON_FROM 預設 2026-11-01）：示範模式預設不擋（舊 e2e 的日子都在之後）；
    // e2e 設 d.cardRule＝起算日（或 true＝2026-11-01）才打開。缺單的檢查在上面，單齊了才看這條，同打卡端
    const cardFrom = d.cardRule === true ? '2026-11-01' : d.cardRule;      // 2026-11-18 起算日改 11/1（同打卡端）
    if (cardFrom && date >= cardFrom && periods.length && !String(b.diff_reason ?? '').trim()) {
      const f = fakeOf(emp.emp_id);
      const cards = f ? cardDiffs(f.segs, periods, String(b.late_min ?? '').trim() === '' ? null : Number(b.late_min)) : [];      // 已記成遲到／早退的不用原因（2026-11-18，同打卡端）
      // 出差單蓋住卡差（2026-12-07，同打卡端 Requests.gs reqTripCoverCards_）：示範後端預設關（跟改之前一樣）；e2e 設 d.tripCover＝true 才開。
      //   本店＝d.reqs 這人這天的已核准出差單；別家＝d.peerTrips[工號+日期]（[{start,end,status?}]，打卡端從別家讀來的那幾張）。有卡被蓋掉才帶 trip_cover:1（同打卡端）
      let tripCut = false;
      if (d.tripCover && cards.length) {
        const prev = new Date(Date.parse(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);      // 本店前一天的跨夜單也算（同打卡端）
        const tr = d.reqs.filter(r => r.emp_id === emp.emp_id && (r.date === date || r.date === prev) && r.kind === 'trip').map(r => ({ kind: 'trip', status: r.status, date: r.date, start: r.start, end: r.end }))
          .concat(((d.peerTrips || {})[emp.emp_id + date] || []).map(r => ({ kind: 'trip', status: r.status || 'approved', date, start: r.start, end: r.end })));
        const left = tripCoverCards(f.segs, cards, tr, date);
        tripCut = left.length < cards.length; cards.splice(0, cards.length, ...left);
      }
      if (cards.length) return Object.assign(fail('need_diff_reason', '核定和打卡差超過 30 分鐘：' + cards.map(c => (c.side === 'in' ? '上班卡 ' : '下班卡 ') + c.card + '（核定 ' + c.core + '，差 ' + c.min + ' 分）').join('、') + '，每張卡要選原因才能送出。'), { cards }, tripCut ? { trip_cover: 1 } : {});
    }
    // 跨午夜晚班（2026-12-29）：打卡端用時鐘時間判——時段互相重疊、時段對不到打卡、整段打卡沒核定到，三種都不收（字句照打卡端）。示範模式預設不擋；e2e 設 d.nightRule 才打開
    if (d.nightRule && periods.length) {
      const mn = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)), sp = (x, y) => [mn(x), mn(y) <= mn(x) ? mn(y) + 1440 : mn(y)], hit = (p, q) => Math.min(p[1], q[1]) > Math.max(p[0], q[0]);
      const ps = periods.map(p => sp(p.start, p.end)), cs = ((fakeOf(emp.emp_id) || {}).segs || []).filter(x => x.in && x.out).map(x => sp(x.in, x.out));
      if (ps.some((p, i) => ps.some((q, j) => j < i && hit(p, q)))) return fail('bad_periods', '上班時段格式不對，或時段互相重疊。');
      const none = ps.filter(p => !cs.some(c => hit(p, c))).length;
      if (none) return Object.assign(fail('need_request', '這天還不能核定：少了 ' + none * 2 + ' 張打卡，要有忘打卡單（已核准 0 張）。'), { probs: [{ rule: 'miss', text: '少了 ' + none * 2 + ' 張打卡，要有忘打卡單（已核准 0 張）' }], need_doc: true });
      if (cs.some(c => !ps.some(p => hit(p, c))) && !String(b.diff_reason ?? '').trim()) return fail('need_diff_reason', '核定和打卡差超過 30 分鐘，要寫原因才能送出。');
    }
    const dupIgn = Array.isArray(b.dup_ignore) ? b.dup_ignore.slice() : ((d.approved[date + emp.emp_id] || {}).dup_ignore || []);
    if (periods.length && dupIgn.length) status = (status === '正常' ? '' : status + '、') + '主管認定重複打卡（' + dupIgn.map(t => String(t).slice(11, 16)).sort().join('／') + '）';
    if (b.dry_run === true) return ok({ dry_run: true, date, emp_id: emp.emp_id, name: emp.name, periods, approved_hours: hours, ...leaveOut(leaves), status_text: status });      // 只檢查（打卡端 mgr_approve_check）：檢查都過了就停，不寫
    (d.applog = d.applog || []).push(JSON.parse(JSON.stringify(b)));      // e2e：收到的核定內文原樣留著，驗「手機一頁核定送的和舊卡片一樣」
    const rec = { periods: periods.map(p => ({ ...p })), approved_hours: hours, status_text: status, manager_name: MGR, dup_ignore: periods.length ? dupIgn : [], ...(String(b.diff_reason ?? '').trim() ? { diff_reason: String(b.diff_reason).trim() } : {}) };
    d.approved[date + emp.emp_id] = rec; d.leave[date + emp.emp_id] = leaves;
    for (const x of (d.returns || [])) if (x.status === 'open' && x.emp_id === emp.emp_id && x.date === date) x.status = 'resolved';      // 人資退回：重核就結案
    for (const x of (d.waits || [])) if (x.status === 'open' && x.emp_id === emp.emp_id && x.date === date) x.status = 'resolved';      // 等同仁補單：核定成功就結案（2026-11-15）
    for (const x of (d.reopens || [])) if (x.status === 'open' && x.emp_id === emp.emp_id && x.date === date) x.status = 'resolved';      // 補單打回：重核就結案（2026-11-26）
    (d.hlog = d.hlog || []).push({ at: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19) + '+08:00', date, emp_id: emp.emp_id, name: emp.name, hours, status, periods: periods.map(p => p.start + '-' + p.end).join(','), by: MGR });   // 核定紀錄（打卡端 approved 分頁只追加）
    return ok({ date, emp_id: emp.emp_id, name: emp.name, periods, approved_hours: hours, ...leaveOut(leaves), status_text: status, manager_name: MGR });
  }
  if (action === 'payroll_leave_options') {      // 薪酬假別表＋額度＋期限事件日；e2e 可把 d.leaveOpts 換成自己的（含 blocked、window_days、events）
    if (b.ym && !d.leaveOpts) {      // 指定月份（補休帳總表，2026-11-14）：示範補休帳——在職同仁單號是正職，加班／補休依員編與月份算；e2e 可設 d.compBank＝{員編:{ot_h,used_h,allowed}}
      const types = MOCK_LEAVES.map((n, i) => ({ code: 'lt' + i, name: n })), cc = (types.find(t => t.name === '補休') || {}).code || 'comp', quotas = {};
      d.roster.forEach((r, i) => {
        const k = Number(String(b.ym).slice(5, 7)) + i, over = (d.compBank || {})[r.emp_id];
        const ot = over ? over.ot_h : (k % 3) * 2, used = over ? over.used_h : ((k + 1) % 4) * 1.5, allowed = over ? over.allowed !== false : i % 2 === 0;
        quotas[r.emp_id] = { [cc]: { comp: true, monthly: true, allowed, ot_h: ot, used_h: used, balance_h: Math.round((ot - used) * 100) / 100, ym: b.ym } };
      });
      // 總部另外問的薪酬單位讀不到（2026-11-23，伺服器 pay_failed；前端補休明細帶 comp_book 才回）：e2e 設 d.compPayFailed＝[{store, storeName}]；d.compPayEmpty＝true 時額度整份空
      // 薪資在這組、打卡在別家的個人例外（伺服器 home_people，2026-11-23）：e2e 設 d.compHome＝[{emp_id, name, active}]，額度用 d.compBank 或加班 2、補休 5
      const home = b.comp_book === true && Array.isArray(d.compHome) ? d.compHome : [];
      home.forEach(p => { const o = (d.compBank || {})[p.emp_id] || { ot_h: 2, used_h: 5 }; quotas[p.emp_id] = { [cc]: { comp: true, monthly: true, allowed: true, ot_h: o.ot_h, used_h: o.used_h, balance_h: Math.round((o.ot_h - o.used_h) * 100) / 100, ym: b.ym } }; });
      return ok(Object.assign({ ok: true, store: 'SSLGF', ym: String(b.ym), day_hours: 8, types, quotas: d.compPayEmpty ? {} : quotas, events: {} }, b.comp_book === true && Array.isArray(d.compPayFailed) ? { pay_failed: clone(d.compPayFailed) } : {}, home.length ? { home_people: clone(home) } : {}));
    }
    return ok(clone(d.leaveOpts || { ok: true, store: 'SSLGF', ym: taipeiDay().slice(0, 7), day_hours: 8, types: MOCK_LEAVES.map((n, i) => ({ code: 'lt' + i, name: n })), quotas: {}, events: {} }));
  }
  if (action === 'mgr_req_pending') {
    const items = d.reqs.filter(r => r.status === 'pending').sort((x, y) => (x.created_at < y.created_at ? -1 : 1)).map(r => {
      // 只在工時名單、不在申請名單的人（e2e 設 d.hoursOnlyEmps＝員編陣列；忘刷單除外）：只回最小列（對照 server/proxy/duty.js hours_only），沒有內容、不能核、不算待辦
      if (r.kind !== 'miss' && Array.isArray(d.hoursOnlyEmps) && d.hoursOnlyEmps.includes(String(r.emp_id))) return { id: r.id, date: r.date, emp_id: r.emp_id, name: r.name, kind: r.kind, can_decide: false, hours_only: true };
      const o = reqPublic(r); o.attach_id = r.attach_id || '';
      if (r.upper_kind) o.upper_kind = r.upper_kind; if (r.proxy_by) o.proxy_by = r.proxy_by;
      if (b.__who) o.can_decide = !reqDeny(d, r, b.__who);      // 個人登入才有（伺服器 duty.js can_decide）：代開的單這個示範主管核不了      // 主管代開的單（mgr_req_proxy）：標代開，只有總監層級核得了
      if (holderProxyOk(d, r, b.__who)) o.reject_only = true;      // 人資考勤代理：只能退回（2026-12-30）
      if (r.date <= today) o.punches = clone(r.punches || []);   // 還沒到的日期沒有打卡可看
      if (r.xover) o.xover = clone(r.xover);      // 跨店出差重疊補強（2026-12-10）：伺服器 markXover 附的別家打卡／核定重疊（e2e 設在申請單上才有）
      if (r.ot_check) o.ot_check = clone(r.ot_check);      // 審單出勤試算（e2e 直接給伺服器 server/ot-check.js 會附的那一欄；真伺服器只在個人登入、DUTY_REQ_OT_CHECK=1 時附）
      if (r.date <= today && reopenJudge(d, r) === 'reopen') o.day_approved = true;      // 補單核准後打回（2026-11-26）：現在核准會打回
      return o;
    });
    return ok({ items });
  }
  if (action === 'mgr_req_decide') {
    const decision = String(b.decision || '');
    if (decision !== 'approve' && decision !== 'reject') return fail('BAD_INPUT', '核准或退回的選項不對，請重新整理。');
    const reason = String(b.reason ?? '').trim().slice(0, 100);
    if (decision === 'reject' && !reason) return fail('BAD_INPUT', '退回要寫理由');
    const r = d.reqs.find(x => String(x.id) === String(b.id || ''));
    if (!r) return fail('NOT_FOUND', '找不到這筆申請');
    if (r.status !== 'pending') return fail('BAD_INPUT', r.status === 'cancelled' ? '同仁已經取消這筆申請' : '這筆已經處理過了');
    { const deny = reqDeny(d, r, b.__who, decision); if (deny) return deny; }
    if (payLockMsg(d, r.date)) return fail('BAD_INPUT', payLockMsg(d, r.date));      // 薪資鎖月：看申請單的日期（權限先擋，同真伺服器）
    if (decision === 'approve' && d.decideFail && d.decideFail[String(r.id)]) return fail('BAD_INPUT', d.decideFail[String(r.id)]);      // e2e：伺服器拒絕核准（申請和打卡對不上）
    if (decision === 'approve' && d.reopenFail && d.reopenFail.includes(String(r.id)) && reopenJudge(d, r) === 'reopen') return fail('BAD_INPUT', '這天的核定沒有打回成功，這張還沒核准，請再按一次');      // e2e：打回失敗
    const rj = decision === 'approve' ? reopenJudge(d, r) : null, extra = rj === 'reopen' ? reopenDo(d, r, MGR) : rj === 'unknown' ? unknownWarn(r) : rj === 'covered' ? { day_ok: true, message: mdOf(r.date) + ' 的核定已經包含這張單，不用重新核定' } : {};
    r.status = decision === 'approve' ? 'approved' : 'rejected'; r.decided_at = new Date().toISOString(); r.decided_by = MGR; r.reject_reason = decision === 'reject' ? reason : '';
    return ok(Object.assign({ id: r.id, status: r.status }, extra));
  }
  if (action === 'mgr_req_decide_batch') {      // Requests.gs handleMgrReqDecideBatch_：只能核准、最多 30 筆，不是審核中的略過並說原因
    if (String(b.decision || '') !== 'approve') return fail('BAD_INPUT', '批次只能核准；退回請一筆一筆處理');
    const ids = (Array.isArray(b.ids) ? b.ids.map(String) : []).filter((x, i, a) => x && a.indexOf(x) === i);
    if (!ids.length) return fail('BAD_INPUT', '請先勾選要核准的申請');
    if (ids.length > 30) return fail('BAD_INPUT', '一次最多核准 30 筆');
    for (const id of ids) { const r0 = d.reqs.find(x => String(x.id) === id); const deny = r0 && r0.status === 'pending' ? reqDeny(d, r0, b.__who) : null; if (deny) return deny; }      // 有一筆核不了＝整批擋（同伺服器）
    const done = [], skipped = [], now = new Date().toISOString(), warn_items = [], day_ok_items = [], hit = {};
    ids.forEach(id => {
      const r = d.reqs.find(x => String(x.id) === id);
      if (!r) return skipped.push({ id, reason: '找不到這筆申請' });
      if (r.status !== 'pending') return skipped.push({ id, reason: r.status === 'cancelled' ? '同仁已經取消這筆申請' : '這筆已經處理過了' });
      if (payLockMsg(d, r.date)) return skipped.push({ id, reason: payLockMsg(d, r.date) });      // 薪資鎖月：那筆略過並說原因，其他照做
      const key = r.date + r.emp_id, rj = hit[key] ? null : reopenJudge(d, r);      // 補單打回（2026-11-26）：同一批同人同日只打回一次
      if (rj === 'reopen' && d.reopenFail && d.reopenFail.includes(String(r.id))) return skipped.push({ id, reason: '這天的核定沒有打回成功，這張還沒核准，請再按一次' });
      if (rj === 'reopen') { warn_items.push(Object.assign({ id }, reopenDo(d, r, MGR))); hit[key] = true; }
      else if (rj === 'unknown') warn_items.push(Object.assign({ id }, unknownWarn(r)));
      else if (rj === 'covered') day_ok_items.push({ id, day_ok: true, message: mdOf(r.date) + ' 的核定已經包含這張單，不用重新核定' });
      r.status = 'approved'; r.decided_at = now; r.decided_by = MGR; r.reject_reason = ''; done.push(id);
    });
    return ok(Object.assign({ done, skipped }, warn_items.length ? { warn_items } : {}, day_ok_items.length ? { day_ok_items } : {}));
  }
  if (action === 'mgr_req_day') {
    const date = String(b.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('BAD_INPUT', '日期格式不對。');
    const by_emp = {};
    d.reqs.filter(r => r.date === date && r.status === 'approved').forEach(r => { const o = reqPublic(r); o.attach_id = r.attach_id || '';
      if (b.__who) { const w = b.__who, mine = Array.isArray(d.selfEmps) && d.selfEmps.includes(String(r.emp_id));      // 個人登入：每張附 void_ok（對照 duty.js mgr_req_day）
        o.void_ok = r.upper_kind ? (w.director && r.proxy_by !== w.by) || holderProxyOk(d, r, w) : r.kind === 'miss' ? viewCanWrite(w.view, 'hours', r.emp_id) : !mine && !hoursOnlyReq(d, r) && viewCanWrite(w.view, 'req', r.emp_id); }
      (by_emp[r.emp_id] = by_emp[r.emp_id] || []).push(o); });   // attach_id：核定工時看證明（2026-10-30）
    return ok({ date, by_emp });
  }
  if (action === 'mgr_req_month') {             // 申請單彙整（docs/req-print/spec.md §2）：整月申請（全部狀態，跨夜單只看開始日）＋核定結果（leave 分頁）
    const ym = String(b.ym || '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym) || ym > ymNext(today)) return fail('BAD_INPUT', '月份格式不對，或超過下個月');
    const m = d.month || { reqs: [], leaves: [] };
    const items = d.reqs.concat(m.reqs || []).filter(r => String(r.date).slice(0, 7) === ym)
      .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.created_at < y.created_at ? -1 : 1)).map(reqMonthPublic);
    const leaves = (m.leaves || []).filter(x => String(x.date).slice(0, 7) === ym).map(x => ({ id: String(x.id), emp_id: String(x.emp_id || ''), name: x.name, date: x.date, type: x.type, hours: Number(x.hours) || 0 }));
    for (const k of Object.keys(d.leave)) {        // 核定工時送出寫的假別（同 leave 分頁）
      const date = k.slice(0, 10), emp = k.slice(10);
      if (date.slice(0, 7) !== ym) continue;
      const nm = (d.roster.find(r => r.emp_id === emp) || {}).name || emp;
      leaveList(d.leave[k]).forEach(x => leaves.push({ id: 'L|' + date + '|' + String(nm).replace(/\s/g, '') + '|' + x.type, emp_id: emp, name: nm, date, type: x.type, hours: x.hours === '' ? 0 : Number(x.hours) }));
    }
    const seenId = {};                            // 同 Requests.gs：同日同人同假別第二列起 id 加 |2、|3（2026-11-03 審查）
    leaves.forEach(x => { seenId[x.id] = (seenId[x.id] || 0) + 1; if (seenId[x.id] > 1) x.id += '|' + seenId[x.id]; });
    // 核定紀錄（Requests.gs reqAuditLog_ 的示範版）：工時核定、申請送出／核准／退回／取消／作廢
    const log = [];
    (d.hlog || []).filter(x => x.date.slice(0, 7) === ym).forEach(x => log.push({ at: x.at, kind: 'hours', action: 'hours', emp_id: x.emp_id, name: x.name, date: x.date, ref: 'H|' + x.date + '|' + x.emp_id, by: x.by, system: false, detail: { hours: x.hours, status: x.status, periods: x.periods } }));
    const firstH = {};
    log.slice().sort((a, c) => (a.at < c.at ? -1 : 1)).forEach(e => { if (firstH[e.ref]) e.action = 'rehours'; else firstH[e.ref] = true; });
    items.forEach(r => {
      const base = { kind: 'req', emp_id: r.emp_id, name: r.name, date: r.date, ref: 'R|' + r.id, system: false }, put = o => log.push({ ...base, ...o });
      put({ at: r.created_at, action: 'submit', by: r.name, detail: { summary: r.summary } });
      if (r.status === 'approved' || r.status === 'voided') put({ at: r.decided_at, action: 'approve', by: r.decided_by, detail: { summary: r.summary } });
      else if (r.status === 'rejected') put({ at: r.decided_at, action: 'reject', by: r.decided_by, detail: { summary: r.summary, reason: r.reject_reason } });
      else if (r.status === 'cancelled') put({ at: r.decided_at || r.created_at, action: 'cancel', by: r.decided_by || '本人取消', detail: { summary: r.summary } });
      if (r.status === 'voided') put({ at: r.voided_at, action: 'void', by: r.voided_by, detail: { summary: r.summary, reason: r.void_reason } });
    });
    log.sort((a, c) => (a.at < c.at ? 1 : a.at > c.at ? -1 : 0));
    return ok({ ym, items, leaves, log: log.filter(e => e.at), unmatched: leaves.filter(x => !x.emp_id).length, ...(d.monthXAt ? { mirror_x_at: d.monthXAt } : {}) });      // monthXAt：e2e 用，模擬從副本給（伺服器 mirror_x_at）
  }
  if (action === 'mgr_req_proxy') {              // Requests.gs mgr_req_proxy：超過 4 天才能代開（當月的請假、出差同仁自己也能補），一律送總監層級審；原因必填
    const emp = d.roster.find(r => r.emp_id === b.emp_id); if (!emp) return fail('NOT_FOUND', '名冊裡找不到這位同仁，請重新整理。');
    const reason = String(b.reason ?? '').trim().slice(0, 100);
    if (!reason) return fail('BAD_INPUT', '代開要寫原因');
    if (payLockMsg(d, b.date)) return fail('BAD_INPUT', payLockMsg(d, b.date));      // 薪資鎖月
    const leftL = (d.leftDays || {})[emp.emp_id];      // leftDays（e2e 設，2026-12-01）：員編 → 離職日；同伺服器 proxy/duty.js「只准處理離職日（含）以前」，字句照抄。沒設就不作用
    if (leftL && String(b.date || '') > leftL) return fail('FORBIDDEN', `這位同仁已離職（離職日 ${Number(leftL.slice(5, 7))}/${Number(leftL.slice(8, 10))}），只能核定離職日（含）以前的日子`);
    // 2026-11-14：請假／加班／出差／忘打卡都 4 天（11/28 以前 11 月的日子不給代開，同仁自己補；同 Requests.gs reqPastLimit_）
    const dt = String(b.date || '');
    const openT01 = taipeiDay(0) <= '2026-11-28' && dt >= '2026-11-01';
    const lim = 4;
    const dirAny = !!(b.__who && b.__who.dirHere && (!b.__who.dirIds || b.__who.dirIds.includes(emp.emp_id))) && dt <= taipeiDay(0);      // 總監代開（2026-12-01，同 Requests.gs director_ok）：今天和以前不受 4 天限制
    if (!dirAny && (openT01 || !(dt < taipeiDay(-lim))) && !(emp.no_line && dt <= taipeiDay(0))) return fail('BAD_INPUT', `${lim} 天內請同仁自己在 LINE 申請；超過 ${lim} 天才能代開`);
    // 加班多段（2026-11-18 一次填兩段、2026-11-21 加班最多四段，Requests.gs segments 分支）：只有加班；各段都過才寫好幾張、同一個 group，任一段不過一張都不寫；代開上限 10 小時（單張與合計）
    if (Array.isArray(b.segments)) {
      if (String(b.kind) !== 'ot') return fail('BAD_INPUT', '只有加班單可以分段');
      if (b.segments.length < 2) return fail('BAD_INPUT', '分段至少要兩段（只有一段請直接填開始、結束）');
      if (b.segments.length > 4) return fail('BAD_INPUT', '加班一次最多填四段時間');
      if (b.start || b.end) return fail('BAD_INPUT', '分段時不要同時送 start／end');      // 前端兩段只送 segments：舊打卡端不認時才會因缺時間被擋，不會默默只開第一張
      const hm = x => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(x || '')); return m ? +m[1] * 60 + +m[2] : null; };
      const sg = b.segments.map(x => { const a = hm(x && x.start), e0 = hm(x && x.end); return a === null || e0 === null ? null : { start: x.start, end: x.end, a, e: e0 <= a ? e0 + 1440 : e0 }; });
      if (sg.some(x => !x)) return fail('BAD_INPUT', '請填時間');
      sg.sort((x, y) => x.a - y.a);
      for (let i = 1; i < sg.length; i++) if (sg[i].a <= sg[i - 1].e) return fail('BAD_INPUT', (sg.length === 2 ? '兩段' : '相鄰兩段') + (sg[i].a === sg[i - 1].e ? '時間剛好接在一起，請填成一段' : '時間重疊了'));
      const total = Math.round(sg.reduce((t, x) => t + (x.e - x.a) / 60, 0) * 100) / 100;
      if (total > 10) return fail('BAD_INPUT', ['', '', '兩', '三', '四'][sg.length] + '段合計 ' + total + ' 小時，店長代開最多 10 小時');
      const grp = 'G' + (d.reqs.length + 1), at = new Date().toISOString(), made = sg.map((x, i) => ({ id: 'P' + (d.reqs.length + 1 + i), created_at: at, emp_id: emp.emp_id, name: emp.name, kind: 'ot', date: b.date, leave_type: '', start: x.start, end: x.end, hours: Math.round((x.e - x.a) / 60 * 100) / 100, miss_type: '', reason, attach_id: '', status: 'pending', upper_kind: 'director', proxy_by: b.__who ? b.__who.by : MGR, group: grp, seg: i + 1 }));
      made.forEach(r => d.reqs.push(r));
      return ok({ id: made[0].id, ids: made.map(r => r.id), group: grp, requests: made.map(r => reqPublic(r)), summary: parseInt(b.date.slice(5, 7), 10) + '/' + parseInt(b.date.slice(8, 10), 10) + ' 加班' + ['', '', '兩', '三', '四'][made.length] + '段 ' + made.map(r => r.start + '–' + r.end).join('、') + '（共 ' + total + ' 小時）（主管代開）' });
    }
    const r = { id: 'P' + (d.reqs.length + 1), created_at: new Date().toISOString(), emp_id: emp.emp_id, name: emp.name, kind: String(b.kind || 'miss'), date: b.date, leave_type: '', start: b.start || '', end: b.end || '', hours: null, miss_type: b.miss_type || '', reason, attach_id: '', status: 'pending', upper_kind: 'director', proxy_by: b.__who ? b.__who.by : MGR };
    d.reqs.push(r);
    return ok({ id: r.id, summary: reqSummary(r) });
  }
  // 等同仁補單（2026-11-15，營運系統 proxy/duty.js localAction duty_wait_*，docs/duty-timeline）：同一人同一天只能一筆在等；核定成功就結案
  if (action === 'duty_reopen_list') d.reopenListCalls = (d.reopenListCalls || 0) + 1;      // e2e：開關關時一次都不該讀（2026-12-17）
  if (action === 'duty_reopen_list') return ok({ items: (d.reopens || []).filter(x => x.status === 'open').map(x => ({ id: x.id, emp_id: x.emp_id, date: x.date, emp_name: x.emp_name, req_id: x.req_id, kind: x.kind, summary: x.summary, by_name: x.by_name, created_at: x.created_at, before: clone(x.before) })) });      // 補單核准後打回（2026-11-26）
  if (action === 'duty_wait_list') return ok({ items: (d.waits || []).filter(x => x.status === 'open').map(x => ({ id: x.id, emp_id: x.emp_id, date: x.date, emp_name: x.emp_name, what: x.what, req_ids: x.req_ids, by_name: x.by_name, created_at: x.created_at, can_cancel: true })) });
  if (action === 'duty_wait_add') {
    const what = String(b.what ?? '').trim();
    if (!what) return fail('BAD_INPUT', '要寫等什麼單');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))) return fail('BAD_INPUT', '日期格式不對');
    d.waits = d.waits || [];
    if (d.waits.some(x => x.status === 'open' && x.emp_id === b.emp_id && x.date === b.date)) return fail('BAD_INPUT', '這天已經在等同仁補單');
    const emp = d.roster.find(r => r.emp_id === b.emp_id);
    const x = { id: d.waits.length + 1, emp_id: String(b.emp_id), date: String(b.date), emp_name: emp ? emp.name : String(b.emp_name || ''), what: what.slice(0, 200), req_ids: Array.isArray(b.req_ids) ? b.req_ids.map(String).slice(0, 20) : [], by_name: MGR, created_at: new Date().toISOString(), status: 'open' };
    d.waits.push(x);
    return ok({ id: x.id });
  }
  if (action === 'duty_wait_cancel') {
    const x = (d.waits || []).find(y => y.id === Number(b.id) && y.status === 'open');
    if (!x) return fail('NOT_FOUND', '這筆已經處理過或找不到，請重新整理');
    x.status = 'cancelled';
    return ok({ cancelled: true, id: x.id });
  }
  if (action === 'duty_redo_list') return Array.isArray(d.redoList) ? ok({ items: clone(d.redoList) }) : fail('NOT_FOUND', '找不到這個功能');      // 要重核清單（2026-12-10）：e2e 設 d.redoList 才有；沒設＝伺服器開關關
  if (action === 'hr_return_list') return ok({ items: (d.returns || []).filter(x => x.status === 'open').map(x => ({ id: x.id, emp_id: x.emp_id, date: x.date, emp_name: x.emp_name, reason: x.reason, by_name: x.by_name, created_at: x.created_at, lock_unknown: false, can_cancel: !!d.returnOk })) });
  if (action === 'hr_return_create') {           // 營運系統 proxy/duty.js localAction（2026-11-13）
    if (!d.returnOk) return fail('FORBIDDEN', '只有人資主管、管理員或有「人資考勤代理」的人資同仁可以退回給店長重核');
    const reason = String(b.reason ?? '').trim();
    if (!reason) return fail('BAD_INPUT', '退回要寫理由（店長看得到）');
    if (!d.approved[String(b.date) + b.emp_id]) return fail('BAD_INPUT', '這天還沒核定，不用退回；請店長直接核定');
    d.returns = d.returns || [];
    if (d.returns.some(x => x.status === 'open' && x.emp_id === b.emp_id && x.date === b.date)) return fail('BAD_INPUT', '這天已經退回過、店長還沒重核');
    const emp = d.roster.find(r => r.emp_id === b.emp_id);
    const x = { id: d.returns.length + 1, emp_id: String(b.emp_id), date: String(b.date), emp_name: emp ? emp.name : '', reason, by_name: '示範人資', created_at: new Date().toISOString(), status: 'open' };
    d.returns.push(x);
    return ok({ id: x.id, lock_unknown: false });
  }
  if (action === 'hr_return_cancel') {
    const x = (d.returns || []).find(y => y.id === Number(b.id) && y.status === 'open');
    if (!x) return fail('NOT_FOUND', '這筆退回已經處理過或找不到，請重新整理');
    if (!d.returnOk) return fail('FORBIDDEN', '只有人資主管、管理員或有「人資考勤代理」的人資同仁可以取消退回');
    x.status = 'cancelled';
    return ok({ cancelled: true, id: x.id });
  }
  if (action === 'mgr_req_void') {               // Requests.gs handleMgrReqVoid_（2026-10-26）：只能作廢已核准的、理由必填
    const reason = String(b.reason ?? '').trim().slice(0, 100);
    if (!reason) return fail('BAD_INPUT', '作廢要寫理由');
    const r = d.reqs.find(x => String(x.id) === String(b.id || ''));
    if (!r) return fail('NOT_FOUND', '找不到這筆申請');
    if (r.status !== 'approved') return fail('BAD_INPUT', r.status === 'voided' ? '這筆已經作廢了' : r.status === 'pending' ? '這筆還在審核中，請用退回' : '只有已核准的申請可以作廢');
    if (r.upper) return fail('FORBIDDEN', '這是值班主管本人的申請，要由上層主管在申請審核處理');
    if (b.__who && r.upper_kind && !holderProxyOk(d, r, b.__who) && (!b.__who.director || r.proxy_by === b.__who.by)) return fail('FORBIDDEN', r.proxy_by === b.__who.by ? '這筆是你代開的，要由別的總監層級主管審核' : DIR_DENY_MSG);      // 主管代開的單：總監層級作廢，代開人不行
    // 那天的核定一起打回待核定（Requests.gs reqRevokeFinal_，2026-11-14）：工時核定與假別紀錄都拿掉
    const k = String(r.date) + r.emp_id, revoked = { approved: d.approved[k] ? 1 : 0, leave: leaveList(d.leave[k]).length };
    delete d.approved[k]; delete d.leave[k];
    r.status = 'voided'; r.voided_at = new Date().toISOString(); r.voided_by = MGR; r.void_reason = reason;
    return ok({ id: String(r.id), status: 'voided', date: String(r.date), revoked });
  }
  if (action === 'mgr_qr_token') {               // 店別代碼由伺服器依打卡對照填：示範店＝光復（'' → gk）
    const now = Date.now(), win = Math.floor(now / 30000);
    return ok({ token: 'gk~' + win + '~2~' + hex(8), expires_in: 30000 - (now % 30000), manager: MGR });
  }
  if (action === 'line_hub_attach_get') {
    const id = String(b.attach_id || '');
    // 帶 date＝核定工時看那天已核准申請的證明；沒帶＝申請審核的待審清單（照 LineHub.gs handleLineHubAttachGet_，2026-10-30）
    const date = b.date === undefined ? '' : String(b.date);
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('BAD_INPUT', '日期格式不對');
    if (!id || !d.reqs.some(r => r.attach_id === id && (date ? r.date === date && r.status === 'approved' : r.status === 'pending'))) return fail('NOT_FOUND', '找不到這筆資料，請重新整理。');
    return ok(mockAttach(id));
  }
  if (action === 'mgr_pending_devices') return ok({ pending: d.devices.map(x => ({ ...x })) });
  if (action === 'mgr_device_decision') {
    const i = d.devices.findIndex(x => x.emp_id === b.emp_id && x.device_id === b.device_id);
    if (i < 0) return fail('BAD_INPUT', '這批待核准已被處理過了，請重新整理頁面。');
    const [g] = d.devices.splice(i, 1); return ok({ emp_id: g.emp_id, approve: !!b.approve, changed: g.count });
  }
  if (action === 'mgr_roster') return ok({ roster: d.roster.map(r => ({ ...r })), manager_name: MGR });
  if (action === 'mgr_line_binds') {   // 與打卡後端 Liff.js handleMgrLineBinds_ 同形狀：新的在前、still_bound
    const bound = {}; (d.binds || []).forEach(x => { if (String(x.type).indexOf('bind') === 0) bound[x.emp_id] = x.uid; else delete bound[x.emp_id]; });
    return ok({ days: 30, items: (d.binds || []).map(x => ({ ts: x.ts, emp_id: x.emp_id, name: x.name, type: x.type,
      still_bound: String(x.type).indexOf('bind') === 0 && bound[x.emp_id] === x.uid })).reverse() });
  }
  if (action === 'mgr_bind_code') return ok({ name: '測試同仁', code: '123456' });
  if (action === 'mgr_line_unbind') {
    const last = [...(d.binds || [])].reverse().find(x => x.emp_id === String(b.emp_id || ''));
    if (!last || String(last.type).indexOf('bind') !== 0) return ok({ already: true });
    if (!d.binds) d.binds = [];
    d.binds.push({ ts: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19) + '+08:00', emp_id: last.emp_id, name: last.name, uid: last.uid, type: 'unbind_by:' + MGR });
    return ok({});
  }
  if (action === 'mgr_add_employee') {
    const name = String(b.name || '').trim();
    if (!name) return fail('BAD_INPUT', '請輸入同仁姓名');
    if (name.length > 20) return fail('BAD_INPUT', '姓名過長');
    if (name === MGR) return fail('BAD_INPUT', '不能新增與自己同名的同仁');
    const dup = d.roster.find(r => r.active && r.name === name);
    if (dup) return fail('BAD_INPUT', '名冊已經有在職的「' + name + '」（編號 ' + dup.emp_id + '）。薪資是用姓名對應請假與工時，同名會算錯——如果真的是不同人，請改用可區分的名字。');
    const n = d.roster.reduce((m, r) => Math.max(m, +r.emp_id.slice(1)), 0) + 1, emp_id = 'E' + String(n).padStart(2, '0');
    d.roster.push({ emp_id, name, active: true, created_by: MGR, removed_at: '', removed_by: '' });
    return ok({ emp_id, name, key: 'MOCKKEY' + hex(4), created_by: MGR, created_at: new Date().toISOString() });
  }
  if (action === 'mgr_set_active') {
    const r = d.roster.find(x => x.emp_id === String(b.emp_id || '').trim());
    if (!b.emp_id) return fail('BAD_INPUT', '請先選擇同仁');
    if (!r) return fail('NOT_FOUND', '名冊裡找不到這位同仁');
    const active = b.active === true || String(b.active).toLowerCase() === 'true';
    if (!active && r.name === MGR) return fail('BAD_INPUT', '不能把自己設為離職');
    if (active && d.roster.some(x => x !== r && x.active && x.name === r.name)) return fail('BAD_INPUT', '名冊已經有在職的「' + r.name + '」，不能同時有兩位同名在職。');
    r.active = active; r.removed_at = active ? '' : new Date().toISOString(); r.removed_by = active ? '' : MGR;
    return ok({ emp_id: r.emp_id, name: r.name, active });
  }
  if (action === 'mgr_notices') {
    const rows = d.notices.map(n => ({ ...n, expired: !!n.ends_on && n.ends_on < today })).sort((x, y) => (x.created_at < y.created_at ? 1 : -1));
    return ok({ notices: rows, max_len: 120, max_show: 5 });
  }
  if (action === 'mgr_add_notice') {
    const text = String(b.text ?? '').trim();
    if (!text) return fail('BAD_INPUT', '請先輸入公告內容');
    if (text.length > 120) return fail('BAD_INPUT', '公告最多 120 個字（目前 ' + text.length + ' 個字）');
    const ends = String(b.ends_on ?? '').trim();
    if (ends && !/^\d{4}-\d{2}-\d{2}$/.test(ends)) return fail('BAD_INPUT', '下架日期格式不對');
    if (ends && ends < today) return fail('BAD_INPUT', '下架日期已經過了，這則公告發出來不會顯示');
    const n = { id: 'N' + Date.now(), text, active: true, ends_on: ends, expired: false, created_at: new Date().toISOString(), created_by: MGR };
    d.notices.push(n); return ok({ id: n.id, text, ends_on: ends, created_at: n.created_at, created_by: MGR });
  }
  if (action === 'mgr_set_notice_active') {
    const n = d.notices.find(x => x.id === String(b.id || '')); if (!n) return fail('NOT_FOUND', '找不到這則公告');
    n.active = b.active === true || String(b.active).toLowerCase() === 'true'; return ok({ id: n.id, active: n.active });
  }
  return fail('NOT_FOUND', '找不到這個功能');
}
