// 核定前檢查不等副本（2026-12-04，伺服器開關 DUTY_CHECK_NOWAIT；server/duty-check-nowait.js）：
//   伺服器遇到「這位同仁剛有異動（剛核定、剛審單、手機剛送單、剛代開）、Mac mini 的資料還沒更新」時不再讓畫面等，
//   直接回現有資料判的結果，並在那幾位的結果標 recent_change:true。畫面在那張卡片多一行提示；這種結果不記住（下一次一定重問）。
//   伺服器開關關著＝結果裡永遠沒有這個欄位＝畫面跟改之前一模一樣。
export const RECENT_TEXT = '這位剛有異動，送出時會再確認一次';      // 主管看過才上線（候選見 _brain_out/duty-check-nowait-1204/visible-strings.txt）
export const isRecent = (r) => !!(r && typeof r === 'object' && r.recent_change === true);
