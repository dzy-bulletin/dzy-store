import { createGateway } from './gateway.js';
// API 基底網址。開發：與網頁同一主機（伺服器同時供應 /store/api）。
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
// 正式：GitHub Pages 開頁 → 連公司 Mac mini。新路＝Cloudflare 櫃台；舊路＝Tailscale Funnel（與貨單、現金帳同一台），櫃台故障時自動改走
export const GW_HOST_NEW = 'https://dzy-gw.dingzhaoyuan888.workers.dev';
export const GW_HOST_OLD = 'https://dingzhaoyuandemac-mini.tailc27c34.ts.net';
export const GATEWAY_ON = true;   // 總開關：false＝全部走舊網址，不再試新路
const API_PATH = '/store/api';
export const gateway = createGateway({ on: GATEWAY_ON, local: LOCAL, newBase: GW_HOST_NEW + API_PATH, oldBase: GW_HOST_OLD + API_PATH, storage: (() => { try { return sessionStorage; } catch (e) { return null; } })() });
export const API_BASE = gateway.apiBase();   // 載入當下的主機；實際發請求請用 gateway.apiBase()（會隨故障記號切換）
// 網址帶 ?mode=mock → 改用 mock.js 的瀏覽器內假後端（示範與 e2e，不需要真伺服器）。只在本機開發有效：正式網址加這個參數不理它（2026-10-11 審查）
export const MOCK = LOCAL && new URLSearchParams(location.search).get('mode') === 'mock';

// ---- 個人帳號登入／嵌入管理系統（docs/approver/spec.md §2、§11；契約 test/fixtures/dzy-store-contract-v2.json 的 postMessage 段）----
export const DZY_ORIGIN = 'https://dzy.mozhuting.com';
const QS = new URLSearchParams(location.search);
// 嵌入管理系統時只認這個 origin。本機測試可用 ?embedOrigin=http://localhost:埠 換掉，而且只在 localhost 開頁（LOCAL）時生效，正式網址加了也不理
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
export const EMBED_ORIGIN = LOCAL && LOCAL_ORIGIN.test(QS.get('embedOrigin') || '') ? QS.get('embedOrigin') : DZY_ORIGIN;
// ?embed=dzy 只在真的被嵌在別的頁面裡（window.parent 不是自己）才算嵌入模式
export const EMBED = QS.get('embed') === 'dzy' && window.parent !== window;
// ?only=duty／?only=schedule：只顯示該功能（出勤核定含換考勤店、自動排班），其他功能與首頁都不顯示（排班：2026-10-24 hr-move-spec §3）
export const ONLY = ['duty', 'schedule'].includes(QS.get('only')) ? QS.get('only') : '';
export const ONLY_DUTY = ONLY === 'duty';
// 「用管理系統帳號登入」要從管理系統的哪個功能進：營運工具只開放小辛辣、墨竹亭（2026-12-24），考勤、排班專頁改走自己的功能，央廚、一悟的人才進得來
export const DZY_LOGIN_URL = DZY_ORIGIN + '/#/' + (ONLY === 'duty' ? 'attendance' : ONLY === 'schedule' ? 'schedule' : 'storeops');
// 登入存在 sessionStorage，同一個分頁裡「營運工具」「考勤管理」「排班管理」三個嵌入框共用同一份。營運工具只列小辛辣、墨竹亭的店，跟考勤、排班停在總部／央廚的人會互相把對方換店，
// 所以嵌入的營運工具自己用一份（2026-12-24）；考勤、排班與獨立網址照舊用原本那份
export const KEYS = { code: 'dzystore_code', session: EMBED && !ONLY ? 'dzystore_session_ops' : 'dzystore_session' };
