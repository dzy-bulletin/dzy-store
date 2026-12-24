// 廠商叫貨假後端（?mode=mock）。回傳格式照規格第 4 節；廠商、品項、單價全部是編的，不是任何一家的真實資料。
// e2e 控制（寫在假資料庫 db.vorder）：priceOk:false、none:true（這家店沒有品項表）、vendors（整包換掉）、fail（'FORBIDDEN'｜'UPSTREAM'）、delay（毫秒）。
// db.vorderN＝被讀了幾次（驗「換步驟不重抓」）。
// 匯入 Excel、修改品項（2026-12-24）假後端沒有做：規則在伺服器，測試走真後端（test/e2e/vo_import_browser.py）。
const ok = data => ({ ok: true, data });
const fail = (error, message) => ({ ok: false, error, message });
const it = (key, name, unit, price, lastQty = null, lastDate = null) => ({ key, name, unit, price, lastQty: price == null ? null : lastQty, lastDate: price == null ? null : lastDate });

export function mockVendors() {
  const v1 = [
    it('v01-01', '高麗菜', '斤', 30, 5, '2026-12-20'), it('v01-02', '青蔥', '把', 35, 8, '2026-12-20'), it('v01-03', '香菜', '把', null),
    it('v01-04', '白蘿蔔', '斤', 10.5, 3, '2026-12-11'), it('v01-05', '紅蘿蔔', '斤', 10.5), it('v01-06', '洋蔥', '斤', 22),
    it('v01-07', '大蒜', '斤', 90), it('v01-08', '辣椒', '斤', 80), it('v01-09', '九層塔', '', 60), it('v01-10', '豆芽菜', '斤', 18),
  ];
  const v2 = [it('v02-01', '甜筒', '箱', 1048, 1, '2026-12-19'), it('v02-02', '紙杯', '箱', 650, 2, '2026-12-19'), it('v02-03', '冰淇淋', '桶', 1047.62)];
  const v3 = [it('v03-01', '濃縮汁', '瓶', null)];
  return [
    { key: 'v01', name: '示範菜行', kind: '菜商', taxAdded: false, lastDate: '2026-12-20', items: v1 },
    { key: 'v02', name: '示範食品', kind: '冰品、包材', taxAdded: true, lastDate: '2026-12-19', items: v2 },
    { key: 'v03', name: '示範飲料行', kind: '飲料濃縮汁', taxAdded: false, lastDate: null, items: v3 },
  ];
}

export async function vorderMock(action, me, b, db) {
  if (action === 'canEdit') return ok({ canEdit: !!(me.person && me.isManager) });
  if (['catalog', 'importPreview', 'importSave', 'itemSave', 'setOff'].includes(action)) return fail('NOT_FOUND', '示範模式不能匯入或修改品項');
  if (action !== 'load') return fail('NOT_FOUND', '找不到這個功能');
  const c = db.vorder || {};
  db.vorderN = (db.vorderN || 0) + 1;
  if (c.delay) await new Promise(r => setTimeout(r, c.delay));
  if (c.fail) return fail(c.fail, c.fail === 'FORBIDDEN' ? '你沒有使用廠商叫貨的權限' : '伺服器暫時沒有回應，請稍後再試');
  const vendors = c.none ? [] : c.vendors || mockVendors();
  const priceOk = c.priceOk !== false;
  return ok({ store: { code: me.code, title: '麻的小辛辣 示範光復店', short: '光復', address: '新竹市示範路 1 號' }, asOf: new Date().toISOString(), priceOk,
    vendors: priceOk ? vendors : vendors.map(v => ({ ...v, lastDate: null, items: v.items.map(t => ({ ...t, price: null, lastQty: null, lastDate: null })) })) });
}
