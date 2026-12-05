/*
 * 存档（localStorage 自动保存）。
 * 键名和 v2 格式沿用不变，旧版页面的存档可以直接读取。
 */
const SAVE_KEY = 'hoodie-cs-designer-v1';

export function loadSave() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return null; }
}

/** 写入存档；空间不够（上传的图太大）时返回 false，其它错误忽略 */
export function saveDesign(snapshot) {
  try {
    // _hw/_hh 是绘制时算出的点击热区，不必存
    localStorage.setItem(SAVE_KEY, JSON.stringify(snapshot, (k, v) => (k === '_hw' || k === '_hh') ? undefined : v));
    return true;
  } catch (e) {
    return e.name !== 'QuotaExceededError';
  }
}
