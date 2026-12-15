// 考勤管理頁首（2026-12-15 重新設計）：每個分頁同一排——門市（選單或店名）｜（核定工時才有：‹ 日期 ›、還剩 N 人沒核定、本月還有 N 天沒核定）｜⋯｜操作手冊。
// 只放畫面零件，不碰任何核定規則；選單的換店邏輯仍在 overview.js（storeBar／personStoreBar），這裡只管單一門市與沒有選單時的「換店」連結。
import { h } from './state.js';
import { EMBED } from '../../js/config.js';

// 目前這個登入能不能換店（沿用 shell.js 的條件：個人登入、考勤店超過一家）
export const dutyStores = (s) => (Array.isArray(s && s.stores) ? s.stores.filter((x) => x.duty !== false) : []);
export const canSwitchStore = (s) => !!(s && s.person && dutyStores(s).length > 1);

// 沒有門市選單時的門市欄：只有一家店＝店名；有多家店但沒選單＝店名＋「換店」連結（#embedSwitch，嵌入時才有，非嵌入側邊欄自己有）
export function plainStoreEl(ctx, label) {
  const box = h('div', 'du-store1', null, { id: 'duStoreName' });
  box.append(h('span', 'du-store1n', label || (ctx.session && ctx.session.name) || ''));
  if (EMBED && canSwitchStore(ctx.session)) box.append(h('a', 'du-store1sw', '換店', { href: '#/switch', id: 'embedSwitch' }));
  return box;
}

// 操作手冊（嵌入的考勤管理才有；原本放在 shell.js 的 embed-who 裡）
export function guideEl() {
  return h('a', 'du-guide', '📖 操作手冊', { href: 'duty-guide.html', id: 'embedGuide', target: '_blank', rel: 'noopener' });
}

// 非核定工時分頁的頁首：門市欄＋右側操作手冊（核定工時分頁由 quick.js 自己接管這一排，加上日期等）
export function fillBar(ctx, storeEl) {
  const bar = ctx.barEl; if (!bar) return;
  bar.innerHTML = ''; bar.className = 'du-hdr';
  if (storeEl) bar.append(storeEl);
  bar.append(h('span', 'du-hsp'));
  if (EMBED) bar.append(guideEl());
}
