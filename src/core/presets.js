import { TEAMS } from './teams.js';
import { mkText, mkLogo } from './design.js';

/* 一键排版预设：返回 { 区域名: 元素数组 }，没提到的区域保持不动 */

/* 预设清单（界面按钮的顺序与文案） */
export const PRESET_LIST = [
  { key: 'A', name: '前胸荣誉墙', desc: '2×5 网格 + 大标题' },
  { key: 'B', name: '背面环绕',   desc: 'CS2 大字 + 9 队弧形环绕' },
  { key: 'C', name: '前小后大',   desc: '左胸小徽 + 背面 3×3' },
  { key: 'D', name: '斜向色带',   desc: '斜线排列 · 电竞街头风' },
];

export const PRESETS = {
  A() { // 前胸荣誉墙：大标题 + 2×5 网格（徽章 + 队名）
    const items = [mkText('CS2 ALL-STARS', 1024, { size: 116, y: 150 })];
    const cols = [300, 724], startY = 332, rowH = 224;
    TEAMS.forEach((t, i) => {
      const x = cols[i % 2], y = startY + Math.floor(i / 2) * rowH;
      items.push(mkLogo(t.id, x, y, 0.92));
      items.push(mkText(t.name.toUpperCase(), 1024, { size: 26, x, y: y + 108 }));
    });
    return { front: items, back: [] };
  },
  B() { // 背面环绕：CS2 大字 + 9 队弧形 + 收尾
    const items = [
      mkText('CS2', 1024, { size: 300, y: 560 }),
      mkText('ALL-STARS', 1024, { size: 104, y: 776 }),
    ];
    const cx = 512, cy = 700, R = 440;
    const nine = TEAMS.slice(0, 9);
    nine.forEach((t, i) => {
      const ang = (-155 + i * (130 / 8)) * Math.PI / 180;
      items.push(mkLogo(t.id, cx + R * Math.cos(ang), cy + R * Math.sin(ang), 0.74, ang * 180 / Math.PI + 90));
    });
    items.push(mkLogo(TEAMS[9].id, 512, 1348, 0.86));
    return { front: [], back: items };
  },
  C() { // 前小后大：左胸小徽 + 背面 3×3 + 压轴
    const front = [
      mkLogo(TEAMS[0].id, 285, 330, 0.60),
      mkText(TEAMS[0].name.toUpperCase(), 1024, { size: 24, x: 285, y: 415 }),
      mkText('CS2', 1024, { size: 52, x: 770, y: 330 }),
    ];
    const back = [mkText('CS2 ALL-STARS', 1024, { size: 122, y: 152 })];
    const cols = [215, 512, 819], rows = [412, 700, 988];
    TEAMS.slice(0, 9).forEach((t, i) => {
      const x = cols[i % 3], y = rows[Math.floor(i / 3)];
      back.push(mkLogo(t.id, x, y, 0.88));
      back.push(mkText(t.name.toUpperCase(), 1024, { size: 22, x, y: y + 100 }));
    });
    back.push(mkLogo(TEAMS[9].id, 512, 1268, 0.92));
    back.push(mkText(TEAMS[9].name.toUpperCase(), 1024, { size: 24, x: 512, y: 1372 }));
    return { front, back };
  },
  D() { // 斜向色带（电竞街头风）+ 背面错落
    const front = [];
    TEAMS.forEach((t, i) => {
      const x = 150 + i * 80.4, y = 268 + i * 112;
      front.push(mkLogo(t.id, x, y, 0.80, -36));
    });
    const back = [
      mkText('ALL-STARS', 1024, { size: 150, y: 260 }),
      mkText('10 TEAMS · ONE HOODIE', 1024, { size: 40, y: 388 }),
    ];
    const rows = [[210, 640, 4], [360, 930, 3], [280, 1220, 3]];
    let idx = 0;
    for (const [x0, y, n] of rows) {
      for (let j = 0; j < n; j++) {
        const t = TEAMS[idx++];
        back.push(mkLogo(t.id, x0 + j * 190, y, 0.72, (idx % 2 ? 7 : -7)));
      }
    }
    return { front, back };
  },
};
