/*
 * 设计数据：衣色 + 4 个印花区，每个区是一组按图层顺序排列的元素。
 *   logo  { type:'logo', teamId, x, y, scale, rot, flip }
 *   text  { type:'text', text, size, x, y, scale, rot, color, stroke }
 * x/y 是印花区贴图上的像素坐标（左上为原点）。真实模型模式下没有 x/y，
 * 改为印花锚点 point / normal（世界坐标，见 engine/painter.js）。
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
