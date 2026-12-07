// 出差單蓋住卡差（2026-12-07 主管）：純函式，不碰畫面。判斷正本在打卡端（apps-script/Requests.gs reqBindCheck_ 叫同一段 tripCoverLeft_），
// 營運系統畫面只顯示打卡端回來的卡（mgr_approve_check 有卡被蓋掉時帶 cards＋trip_cover:1）；這份給示範後端（web/js/mock.js）與對照測試用。
// 下面 <trip-cover v2> 那一段跟 Requests.gs 逐字相同：test/server/trip-cover.test.js 與 mala-clock-in tests/trip-cover-diff-reason.test.js 釘同一個 sha256，
// 改了要兩邊一起改（mala-clock-in 的凍結副本 tests/fixtures/storeops-trip-cover.js 也要換成這份）。
/* <trip-cover v2> 出差單蓋住卡差（2026-12-07 主管：打卡跟核定的差距整段落在這位同仁已核准的出差單時段裡＝已說明，不用選原因）。
   這一段在打卡端 apps-script/Requests.gs 與營運系統 web/modules/duty/trip-cover.js 逐字相同，兩邊測試都釘同一個 sha256；改一邊要同步另一邊。
   day：核定的那一天（'YYYY-MM-DD'，台北時間）；以下「分鐘」都從 day 的 00:00 起算（隔天凌晨＝1440 以上，前一天晚上＝負數）。
   cards：reqCardDiffs_／cardDiffs 算出來的卡 [{side, card:'HH:MM', core:'HH:MM', min}]；pos：跟 cards 一一對應的 [卡的分鐘, 核定邊界的分鐘]（實際日期時間，呼叫端算）。
   reqs：這位同仁的申請 [{kind, status, date:'YYYY-MM-DD', start:'HH:MM', end:'HH:MM'}]（本店＋別家都可以放）；只認 kind＝trip、status＝approved、日期與起訖都有、起訖不一樣。
   出差單只蓋它那一天的實際時段（結束比開始早＝跨到隔天）；前一天的跨夜單只有呼叫端放進來才算（2026-12-07 驗收：不可只比時分）。
   差距＝卡和核定邊界之間那一段；整段落在出差時段裡才拿掉那張卡，多張出差單相連可以接起來（剛好相接也算）。
   pos 缺、不是數字、或兩點的差跟卡的分鐘數（min）差超過 1 分＝照舊要原因。只拿掉卡，不改卡的內容；回新的陣列，照原順序。 */
function tripCoverLeft_(cards, reqs, pos, day) {
  var mm = function (s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s == null ? '' : s).trim());
    if (!m) return null;
    var h = Number(m[1]), n = Number(m[2]);
    return h < 24 && n < 60 ? h * 60 + n : null;
  };
  var dn = function (d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d == null ? '' : d));
    return m ? Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000) : null;
  };
  var d0 = dn(day), sp = [];
  (reqs || []).forEach(function (r) {
    if (d0 == null || !r || r.kind !== 'trip' || r.status !== 'approved') return;
    var a = mm(r.start), b = mm(r.end), rd = dn(r.date);
    if (a == null || b == null || a === b || rd == null) return;
    if (b < a) b += 1440;
    var off = (rd - d0) * 1440;
    sp.push([a + off, b + off]);
  });
  var list = (cards || []).slice();
  if (!sp.length) return list;
  sp.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; });
  var un = [];
  sp.forEach(function (x) {
    var l = un.length ? un[un.length - 1] : null;
    if (l && x[0] <= l[1]) { if (x[1] > l[1]) l[1] = x[1]; } else un.push([x[0], x[1]]);
  });
  return list.filter(function (c, i) {
    var p = pos && pos[i], k = p ? Number(p[0]) : NaN, e = p ? Number(p[1]) : NaN, n = c ? Number(c.min) : NaN;
    if (!c || !isFinite(k) || !isFinite(e) || !isFinite(n)) return true;
    var lo = Math.min(k, e), hi = Math.max(k, e);
    if (!(hi > lo) || Math.abs(n - (hi - lo)) > 1) return true;
    return !un.some(function (u) { return u[0] <= lo && hi <= u[1]; });
  });
}
/* </trip-cover v2> */

export const tripCoverLeft = tripCoverLeft_;
/** 營運系統這邊算卡的實際位置（打卡端是 reqCardDiffs_ 帶 posOut 直接算）：cardDiffs 的卡照打卡段順序出（同一段先上班卡、再下班卡），
 *  一張張對回打卡段，回跟 cards 一一對應的 [卡的分鐘, 核定邊界的分鐘]（從那天 00:00 起算；跨夜段的下班卡加 1440，同 cardDiffs）；對不回去＝null（那張照舊要原因）。 */
export function cardPos(segs, cards) {
  const toM = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s == null ? '' : s)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const md = (x) => ((x % 1440) + 1440) % 1440;
  const gs = (segs || []).filter(Boolean).map((g) => { const a = toM(g.in); let b = toM(g.out); if (a != null && b != null && (g.cross || b < a)) b += 1440; return { a, b }; });
  let si = 0, inDone = false;
  return (cards || []).map((c) => {
    const k = toM(c && c.card), e = toM(c && c.core), n = Number(c && c.min);
    if (k == null || e == null || !Number.isFinite(n)) return null;
    for (let i = si; i < gs.length; i++) {
      const t = c.side === 'in' ? (i === si && inDone ? null : gs[i].a) : gs[i].b;
      if (t == null || md(t) !== k) continue;
      if (c.side === 'in') { si = i; inDone = true; } else { si = i + 1; inDone = false; }
      return md(t + n) === e ? [t, t + n] : md(t - n) === e ? [t, t - n] : null;
    }
    return null;
  });
}
/** 示範後端與測試用：cardDiffs 的卡 → 拿掉被出差單蓋住的（day＝核定那天） */
export const tripCoverCards = (segs, cards, reqs, day) => tripCoverLeft_(cards, reqs, cardPos(segs, cards), day);
