/*
 * 图片的读取与加工：队徽文件（public/images/logo_team/）和用户添加的自定义图片。
 * 画笔（painter.js）要的是能画进 canvas 的图，这里统一给 canvas；加载时顺手裁掉四周的透明边——
 * 各队 logo 文件的留白差很多（有的图案只占图宽的一半），不裁的话同样大小的徽章看起来会差一倍。
 */

const MAX_SIDE = 1024;      // 图片长边上限：画笔采样最多用到这么大，再大只是占内存和存档空间
const THUMB_SIDE = 96;      // 侧栏缩略图的长边
const TRIM_ALPHA = 12;      // alpha 不高于它的像素算透明（忽略很淡的光晕 / 投影）
const TRIM_MARGIN = 0.04;   // 裁完四周再留的边，按图案的长边算

/* 读一张图，读完 resolve（读不出来 resolve null，不 reject） */
export function loadImage(src) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/* 把图画在 canvas 上：长边超过 maxSide 的等比缩小 */
function canvasOf(source, maxSide) {
  const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height;
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k));
  c.height = Math.max(1, Math.round(sh * k));
  c.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/* 裁掉图四周的透明边（返回裁好的新 canvas）；整张都透明时返回 null */
function trimTransparent(c) {
  const w = c.width, h = c.height;
  const px = c.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] <= TRIM_ALPHA) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const m = Math.max(1, Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * TRIM_MARGIN));
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m);
  x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/* 图里有没有透明像素（决定存成 PNG 还是 JPEG） */
function hasAlpha(c) {
  const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return true;
  return false;
}

/* 侧栏缩略图：长边压到 THUMB_SIDE 的 data URL（PNG，保住透明） */
export const thumbUrl = c => canvasOf(c, THUMB_SIDE).toDataURL();

/* 一张图（canvas）→ 图片库条目里跟存档无关的那部分：画笔用的图（裁好边）+ 缩略图 */
function pictureOf(c) {
  const img = trimTransparent(c) || c;   // 整张透明的不裁
  return { img, thumb: thumbUrl(img) };
}

/* 队徽文件 → 裁好透明边的 canvas；读不出来 / 整张透明返回 null */
export async function logoCanvas(url) {
  const img = await loadImage(url);
  if (!img || !(img.naturalWidth || img.width)) return null;
  return trimTransparent(canvasOf(img, MAX_SIDE));
}

/* 用户选的图片文件 → 图片库的一条 { name, data, img, thumb }。读不出来返回 null。
   data 是存进存档的 data URL：长边压到 1024 以内；带透明像素的存 PNG（保住透明），不透明的存 JPEG（照片能小一个数量级） */
export async function imageFromFile(file) {
  const url = URL.createObjectURL(file);
  const src = await loadImage(url);
  URL.revokeObjectURL(url);
  if (!src || !(src.naturalWidth || src.width)) return null;
  const c = canvasOf(src, MAX_SIDE);
  return { name: file.name.replace(/\.[^.]+$/, ''), data: c.toDataURL(hasAlpha(c) ? 'image/png' : 'image/jpeg', 0.92), ...pictureOf(c) };
}

/* 存档里的图片（data URL）→ 图片库的一条，data / name 原样保留。读不出来返回 null */
export async function imageFromData(entry) {
  const src = await loadImage(entry.data);
  if (!src || !(src.naturalWidth || src.width)) return null;
  return { ...entry, ...pictureOf(canvasOf(src, MAX_SIDE)) };
}

let blank = null;
/* 全透明的占位图：图还没解码完时先给画笔这个，画上去看不见 */
export function blankImage() {
  if (!blank) {
    blank = document.createElement('canvas');
    blank.width = blank.height = 2;
  }
  return blank;
}

const missing = new Map();
/* 找不到队徽图（logo 文件被拿走 / 改了名）时的占位徽章：深灰圆底 + 战队 id。
   设计里用到它的地方还看得见、点得中、删得掉 */
export function missingBadge(text) {
  let c = missing.get(text);
  if (!c) {
    c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#3a3d46';
    g.beginPath(); g.arc(128, 128, 116, 0, Math.PI * 2); g.fill();
    let s = 72;
    g.font = `900 ${s}px "Arial Black", Impact, sans-serif`;
    while (s > 14 && g.measureText(text).width > 170) {
      s -= 4;
      g.font = `900 ${s}px "Arial Black", Impact, sans-serif`;
    }
    g.fillStyle = '#cfd3da';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 128, 128);
    missing.set(text, c);
  }
  return c;
}
