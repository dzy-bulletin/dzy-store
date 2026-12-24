// 品牌辦公室「只能看」（2026-12-24，伺服器 server/office-readonly.js 算好放在 session.roFeatures）。
// 真正擋寫入的是伺服器；這裡只決定畫面：外殼 shell.js 用 isRo 選模組的 roTabs、在頁頂寫「只能查看」、把 ctx.readonly 交給模組。
export const isRo = (s, id) => !!s && Array.isArray(s.roFeatures) && s.roFeatures.includes(id);
export const roHas = s => !!s && Array.isArray(s.roFeatures) && s.roFeatures.length > 0;
export const RO_NOTE = '只能查看';
export const RO_BLANK = '這家店還沒有建立內容';
export const roNoteHtml = () => `<p class="hint" id="roNote" role="note" style="margin:0 0 8px">${RO_NOTE}</p>`;
export const roBlankHtml = () => `<div class="card"><p class="hint" id="roBlank" style="margin:0">${RO_BLANK}</p></div>`;
// 純文字表：head＝[[欄名, 是否數字]]，rows＝已跳脫的 <tr>…
export function roTable(head, rows) {
  if (!document.getElementById('roCss')) { const l = document.createElement('link'); l.id = 'roCss'; l.rel = 'stylesheet'; l.href = new URL('../css/ro.css', import.meta.url).href; document.head.appendChild(l); }
  return `<div class="ro-scroll"><table class="ro-tbl"><thead><tr>${head.map(([t, n]) => `<th${n ? ' class="num"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
