/*
 * 设计数据：衣色 + 4 个印花区，每个区是一组按图层顺序排列的元素。
 *   logo  { type:'logo', teamId, scale, rot, flip, zone, point, normal }      队徽库里的战队
 *   image { type:'image', imgId, scale, rot, flip, zone, point, normal }      自定义图片，imgId 对应图片库里的条目（随存档存在 images 里）
 *   text  { type:'text', text, size, scale, rot, color, stroke, zone, point, normal }
 * point / normal 是元素在模型上的锚点和表面法线（世界坐标，见 engine/painter.js），
 * zone 是按法线归的印花区。
 * 预设（presets.js）里的元素还没有锚点，用的是一块虚拟印花区贴图上的像素坐标 x / y（左上为原点），
 * 套到模型上时才换算成锚点（见 engine/designer.js 的 placePreset）。
 */
export const ZONE_KEYS = ['front', 'back', 'sleeveL', 'sleeveR'];
export const ZONE_LABELS = { front: '正面', back: '背面', sleeveL: '左袖', sleeveR: '右袖' };

export const DEFAULT_COLOR = '#181A20';

export function createDesign() {
  return {
    color: DEFAULT_COLOR,
    zones: {
      front:   { items: [] },
      back:    { items: [] },
      sleeveL: { items: [] },
      sleeveR: { items: [] },
    },
  };
}

export function mkText(text, zoneW, opt = {}) {
  return { type: 'text', text, size: opt.size || 120, scale: 1, rot: opt.rot || 0, color: opt.color || 'auto', stroke: !!opt.stroke, x: opt.x ?? zoneW / 2, y: opt.y ?? 200 };
}
export function mkLogo(teamId, x, y, scale = 1, rot = 0) {
  return { type: 'logo', teamId, x, y, scale, rot, flip: false };
}
