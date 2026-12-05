import * as THREE from 'three';

/**
 * 视口交互：点选 / 拖动元素、放置徽章、拖空白处旋转视角、滚轮与双指缩放，
 * 外加键盘（Esc 取消、Delete 删除）和把图片拖进窗口替换徽章。
 * 正在进行的手势记在 d.gesture 上，主循环用它判断要不要暂停自动旋转。
 * 返回解绑函数。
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
    if (d.mode === 'model') {
      const hit = d.pickModel(e.clientX, e.clientY);
      if (hit && hit.kind === 'decal') {
        d.setPlacing(null);
        d.select(hit.item.zone, hit.item);
        gesture.drag = { item: hit.item, mode: 'model' };
        return;
      }
      if (d.placingTeam) {
        if (hit && hit.kind === 'surface') d.placeOnModel(d.placingTeam, hit);
        else d.toast('点在模型外面了，往卫衣上点');
        return;
      }
    } else {
      const hit = d.pickZone(e.clientX, e.clientY);
      if (hit) {
        const item = d.hitItem(hit.key, hit.px, hit.py);
        if (item) {
          d.setPlacing(null);
          d.select(hit.key, item);
          gesture.drag = { item, zoneKey: hit.key, dx: hit.px - item.x, dy: hit.py - item.y };
          return;
        }
        if (d.placingTeam) { d.placeLogo(d.placingTeam, hit.key, hit.px, hit.py); return; }
      }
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
      const drag = gesture.drag;
      if (drag.mode === 'model') {
        const hit = d.pickModel(e.clientX, e.clientY);
        if (hit && hit.kind === 'surface') {
          drag.item.point = hit.point.toArray();
          drag.item.normal = hit.normal.toArray();
          d.rebuildItemDecal(drag.item.zone, drag.item);
          d.commit();
        }
        return;
      }
      const hit = d.pickZone(e.clientX, e.clientY);
      if (hit) {
        if (drag.zoneKey !== hit.key) d.refreshZone(drag.zoneKey);
        drag.zoneKey = hit.key;
        drag.item.x = hit.px - drag.dx;
        drag.item.y = hit.py - drag.dy;
        d.refreshZone(hit.key);
        d.commit();
      }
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

  /* 把图片拖进窗口 = 替换选中徽章的图 */
  function drop(e) {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (!f || !f.type.startsWith('image/')) return;
    const sel = d.selected;
    if (sel && sel.item.type === 'logo') d.uploadImage(sel.item.teamId, f);
    else d.toast('请先在卫衣上点选一个徽章，再拖入图片替换它');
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
