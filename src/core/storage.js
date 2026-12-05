/*
 * 存档（localStorage 自动保存）。
 * 键名不变：v3 在 v2 的基础上多了自定义图片库（images）和图片元素（type 'image'），v1 / v2 的存档照样能读
 * （更早的队伍 id 会被换成现在的文件名，见 teams.js 的 currentTeamId）。
 * 更早的内置模型存档（元素没有锚点）读不了，设计器会改用默认排版（见 engine/designer.js 的 restoreSave）。
 */
const SAVE_KEY = 'hoodie-cs-designer-v1';

export function loadSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return null; }
}

/** 写入存档；空间不够（上传的图太大）时返回 false，其它错误忽略 */
export function saveDesign(snapshot) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(snapshot));
    return true;
  } catch (e) {
    return e.name !== 'QuotaExceededError';
  }
}
