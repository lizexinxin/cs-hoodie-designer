/*
 * 存档（localStorage 自动保存）。
 * 键名和 v2 格式不变：真实模型的旧存档可以直接读取；更早的内置模型存档（元素没有锚点）读不了，
 * 设计器会改用默认排版（见 engine/designer.js 的 restoreSave）。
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
