import * as THREE from 'three';

/**
 * 视口交互：点选 / 拖动元素、放置队徽 / 队名 / 图片、拖空白处旋转视角、滚轮与双指缩放，
 * 外加键盘（Esc 取消、Delete 删除）和把图片文件拖进窗口（加进自定义图片库，放在松手的位置）。
 * 正在进行的手势记在 d.gesture 上，主循环用它判断要不要暂停自动旋转。
 * 返回解绑函数。
 *
 * 绑定时模型可能还没加载完：涉及元素的交互都经 d.pickModel()，它这时恒返回 null，只剩下转视角。
 */
export function bindInteraction(d) {
  const el = d.renderer.domElement;
  const gesture = d.gesture;
  const activePtrs = new Map();

  function pointerDown(e) {
    el.setPointerCapture(e.pointerId);
    activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePtrs.size === 2) {
      const [a, b] = [...activePtrs.values()];
      gesture.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), radius: d.orbit.tRadius };
      gesture.drag = null; gesture.rotating = false;
      return;
    }
    /* 模型没就绪时 pickModel() 返回 null：这时点哪里都只是转视角 */
    const pick = d.pickModel(e.clientX, e.clientY);
    if (pick && pick.item) {
      d.setPlacing(null);
      d.select(pick.item.zone, pick.item);
      gesture.drag = { item: pick.item };
      return;
    }
    if (d.placing) {
      if (pick) d.placeOnModel(d.placing, pick.hit);
      else d.toast('点在模型外面了，往卫衣上点');
      return;
    }
    d.select(null);
    gesture.rotating = true;
  }

  function pointerMove(e) {
    const prev = activePtrs.get(e.pointerId);
    if (prev) activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture.pinch && activePtrs.size === 2) {
      const [a, b] = [...activePtrs.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      d.orbit.tRadius = THREE.MathUtils.clamp(gesture.pinch.radius * gesture.pinch.dist / Math.max(dist, 20), 1.8, 7);
      return;
    }
    if (gesture.drag) {
      // 锚点跟着指针底下的表面走（指针压在元素自己身上也算）
      const pick = d.pickModel(e.clientX, e.clientY);
      if (pick) d.moveModelItem(gesture.drag.item, pick.hit);
      return;
    }
    if (gesture.rotating && prev) {
      d.orbit.tAz -= (e.clientX - prev.x) * 0.0052;
      d.orbit.tPol = THREE.MathUtils.clamp(d.orbit.tPol - (e.clientY - prev.y) * 0.0052, 0.4, 2.5);
    }
  }

  function pointerEnd(e) {
    activePtrs.delete(e.pointerId);
    if (activePtrs.size < 2) gesture.pinch = null;
    if (gesture.drag) { gesture.drag = null; d.commit(); }
    gesture.rotating = false;
  }

  function wheel(e) {
    e.preventDefault();
    d.orbit.tRadius = THREE.MathUtils.clamp(d.orbit.tRadius * (1 + e.deltaY * 0.0011), 1.8, 7);
  }

  function keydown(e) {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key === 'Escape') { d.setPlacing(null); d.select(null); }
    if (e.key === 'Delete' || e.key === 'Backspace') d.deleteSelected();
  }

  /* 把图片文件拖进窗口 = 加进自定义图片库。落在画布上时按松手的位置放到卫衣上（没对准卫衣就只是加进图片库） */
  function drop(e) {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (!f || !f.type.startsWith('image/')) return;
    const r = el.getBoundingClientRect();
    const onCanvas = e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
    d.dropImage(f, onCanvas ? { x: e.clientX, y: e.clientY } : null);
  }
  function dragOver(e) { e.preventDefault(); }

  el.addEventListener('pointerdown', pointerDown);
  el.addEventListener('pointermove', pointerMove);
  el.addEventListener('pointerup', pointerEnd);
  el.addEventListener('pointercancel', pointerEnd);
  el.addEventListener('wheel', wheel, { passive: false });
  document.addEventListener('keydown', keydown);
  window.addEventListener('dragover', dragOver);
  window.addEventListener('drop', drop);

  return () => {
    el.removeEventListener('pointerdown', pointerDown);
    el.removeEventListener('pointermove', pointerMove);
    el.removeEventListener('pointerup', pointerEnd);
    el.removeEventListener('pointercancel', pointerEnd);
    el.removeEventListener('wheel', wheel);
    document.removeEventListener('keydown', keydown);
    window.removeEventListener('dragover', dragOver);
    window.removeEventListener('drop', drop);
  };
}
