import { contrastFor } from './color.js';

function drawItem(g, item, zone, color, resolveImg) {
  g.save();
  g.translate(item.x, item.y);
  g.rotate(item.rot * Math.PI / 180);
  if (item.type === 'logo') {
    const img = resolveImg(item.teamId);
    if (!img) { g.restore(); return; }
    const w = zone.cfg.base * item.scale;
    const h = w * img.height / img.width;
    if (item.flip) g.scale(-1, 1);
    g.drawImage(img, -w / 2, -h / 2, w, h);
    item._hw = w / 2; item._hh = h / 2;
  } else {
    const size = item.size * item.scale;
    g.font = `900 ${size}px "Arial Black", Impact, "PingFang SC", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (item.stroke) {
      g.lineWidth = size * 0.10; g.lineJoin = 'round';
      g.strokeStyle = contrastFor(color);
      g.strokeText(item.text, 0, 0);
    }
    g.fillStyle = item.color === 'auto' ? contrastFor(color) : item.color;
    g.fillText(item.text, 0, 0);
    item._hw = g.measureText(item.text).width / 2;
    item._hh = size * 0.62;
  }
  g.restore();
}

/* 袋鼠兜（参考图样式：斜开口 + 袋口下垂 + 开口进深阴影），只画在正面 */
function drawPocketSeams(g) {
  const L = 200, R = 820, TOP = 950, BOT = 1390;
  const dip = 34, inX = 84, botY = 1372;
  g.save();
  // 开口内侧进深阴影（往下渐隐）
  const sh = g.createLinearGradient(0, TOP, 0, BOT);
  sh.addColorStop(0, 'rgba(0,0,0,0.22)');
  sh.addColorStop(1, 'rgba(0,0,0,0.03)');
  g.fillStyle = sh;
  g.beginPath();
  g.moveTo(L, TOP + dip);
  g.quadraticCurveTo((L + R) / 2, TOP + dip * 2, R, TOP + dip);
  g.lineTo(R - inX, botY);
  g.lineTo(L + inX, botY);
  g.closePath();
  g.fill();
  // 缝线
  g.strokeStyle = 'rgba(0,0,0,0.38)';
  g.lineWidth = 5; g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath();
  g.moveTo(L, TOP); g.quadraticCurveTo((L + R) / 2, TOP + dip, R, TOP);
  g.moveTo(L, TOP); g.lineTo(L + inX, botY);
  g.moveTo(R, TOP); g.lineTo(R - inX, botY);
  g.moveTo(L + inX, botY); g.quadraticCurveTo((L + R) / 2, botY + 14, R - inX, botY);
  g.stroke();
  // 缝线下侧细高光（布料厚度感）
  g.strokeStyle = 'rgba(255,255,255,0.10)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(L, TOP + 6); g.quadraticCurveTo((L + R) / 2, TOP + dip + 6, R, TOP + 6);
  g.moveTo(L, TOP + 6); g.lineTo(L + inX, botY + 6);
  g.moveTo(R, TOP + 6); g.lineTo(R - inX, botY + 6);
  g.stroke();
  g.restore();
}

/**
 * 把一个印花区重画到它的 canvas 上：底色 + 噪点 + 全部元素 + 选中框。
 * 绘制时顺带把元素的半宽/半高写回 item._hw/_hh，点击拾取要用。
 *
 * @param selection 该区选中的元素（没有则 null）；exporting 时不画选中框
 */
export function paintZone(zone, { color, items, selection, exporting, noise, resolveImg }) {
  const g = zone.ctx;
  const { W, H } = zone.cfg;
  g.clearRect(0, 0, W, H);
  g.fillStyle = color; g.fillRect(0, 0, W, H);
  g.save();
  g.globalAlpha = 0.03;
  g.fillStyle = g.createPattern(noise, 'repeat');
  g.fillRect(0, 0, W, H);
  g.restore();
  if (zone.key === 'front') drawPocketSeams(g);

  for (const item of items) drawItem(g, item, zone, color, resolveImg);

  if (selection && !exporting) {
    g.save();
    g.strokeStyle = '#4da3ff'; g.lineWidth = 4; g.setLineDash([12, 9]);
    g.strokeRect(selection.x - selection._hw - 10, selection.y - selection._hh - 10, (selection._hw + 10) * 2, (selection._hh + 10) * 2);
    g.restore();
  }
  zone.tex.needsUpdate = true;
}
