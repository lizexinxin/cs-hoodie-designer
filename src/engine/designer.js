import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { teamById, badgeCanvas } from '../core/teams.js';
import { ZONE_KEYS, createDesign, mkText, mkLogo } from '../core/design.js';
import { PRESETS, PRESET_LIST } from '../core/presets.js';
import { loadSave, saveDesign } from '../core/storage.js';
import { detectModel, assetUrl } from '../core/assets.js';
import { contrastFor } from './color.js';
import { createFabric, createNoiseCanvas } from './fabric.js';
import { buildProceduralGarment, ZONE_CFG } from './garment.js';
import { paintZone as paintZoneCanvas } from './paint.js';
import { buildSurface } from './surface.js';
import { TexturePainter } from './painter.js';
import { createStudio } from './studio.js';
import { bindInteraction } from './interaction.js';

export const VIEW_PRESETS = {
  front: { az: 0, pol: 1.30 },
  back:  { az: Math.PI, pol: 1.30 },
  left:  { az: -Math.PI / 2, pol: 1.35 },
  right: { az: Math.PI / 2, pol: 1.35 },
};
export const EXPORT_VIEWS = { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 };
const SAVE_DELAY = 350;   // 停止修改这么久后写 localStorage

/* 按表面法线判断落在哪个印花区 */
export function zoneByNormal(n) {
  if (n.z > 0.45) return 'front';
  if (n.z < -0.45) return 'back';
  if (n.x > 0.5) return 'sleeveR';
  if (n.x < -0.5) return 'sleeveL';
  return 'front';
}

/**
 * 卫衣设计器引擎：拥有 three.js 场景和设计数据（design），
 * 负责渲染、拾取、印花、导出和存档。
 *
 * 它不依赖 React，除自己创建的画布外不碰 DOM。设计数据在引擎里原地修改
 * （拖动时每帧都要改），每次界面可见的变化都通过 subscribe() 发一条事件：
 *   { type: 'change' }           状态变了，订阅方自己来引擎读
 *   { type: 'toast', message }   提示一条消息
 * React 侧（state/store.js）据此把可见状态投影成 React state。
 *
 * 印花有两种画法：没有真实模型时画在程序化卫衣的印花区贴图上（paint.js）；
 * model/ 里有 GLB 时交给纹理画笔，把队徽 / 文字画进模型自己的 UV 贴图（painter.js）。
 */
export class HoodieDesigner {
  constructor(container) {
    this.container = container;

    /* 设计数据与交互状态 */
    this.design = createDesign();
    this.mode = 'procedural';    // 'procedural' 内置卫衣 | 'model' 真实模型（印花画进它的贴图）
    this.selected = null;        // { zone, item }
    this.placingTeam = null;     // 放置模式中的队伍 id
    this.autoRotate = true;
    this.uploads = {};           // teamId -> { data, img }
    this.exporting = false;
    this.gesture = { drag: null, rotating: false, pinch: null };   // 视口里正在进行的手势

    /* 相机：自写轨道，带阻尼（t* 是目标值） */
    this.orbit = { az: 0, pol: 1.30, radius: 3.7, tAz: 0, tPol: 1.30, tRadius: 3.7 };

    /* 场景 */
    const studio = createStudio(container);
    this.renderer = studio.renderer;
    this.scene = studio.scene;
    this.camera = studio.camera;
    this.pmrem = studio.pmrem;

    this.fabric = createFabric();
    this.garment = buildProceduralGarment(this.renderer, this.fabric);
    this.scene.add(this.garment.root);
    this.hitTargets = Object.values(this.garment.zoneMeshes).map(z => z.mesh);
    this.noise = createNoiseCanvas();

    /* 模型模式 */
    this.modelRoot = null;
    this.modelMeshes = [];
    this.draco = null;
    this.surface = null;         // 模型表面索引：射线拾取 / 区域查询
    this.painter = null;         // 纹理画笔：把元素画进模型的 UV 贴图

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();

    this._listeners = new Set();
    this._disposed = false;
    this._saveTimer = null;
    this._unbindInteraction = bindInteraction(this);
    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(container);
    this.resize();

    /* 主循环 */
    this._lastT = performance.now();
    this._tick = now => {
      this._raf = requestAnimationFrame(this._tick);
      const dt = Math.min((now - this._lastT) / 1000, 0.1);
      this._lastT = now;
      const g = this.gesture;
      if (this.autoRotate && !g.drag && !g.rotating && !g.pinch) this.orbit.tAz += dt * 0.35;
      const k = 1 - Math.exp(-dt * 9);
      this.orbit.az += (this.orbit.tAz - this.orbit.az) * k;
      this.orbit.pol += (this.orbit.tPol - this.orbit.pol) * k;
      this.orbit.radius += (this.orbit.tRadius - this.orbit.radius) * k;
      this.updateCamera();
      this.renderer.render(this.scene, this.camera);
    };
    this._raf = requestAnimationFrame(this._tick);
  }

  /* ========== 生命周期 ========== */

  async init() {
    try {
      await this.loadDetectedModel();
      if (this._disposed) return;
      const hadSave = this.restoreSave();
      this.setColor(this.design.color);
      if (!hadSave) {
        // 首次打开：给一套默认排版（正面 A + 背面 B）
        const back = PRESETS.B().back;
        if (this.mode === 'model') {
          this.placePreset({ front: PRESETS.A().front, back });   // 里面已经整体重画过
        } else {
          this.applyPreset('A');
          this.design.zones.back.items = back;
          this.refreshAllZones();
        }
        this.commit();
      }
      this.updateCamera();
    } catch (e) {
      document.title = 'INIT ERR ' + (e && (e.message || e));
      console.error(e);
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    cancelAnimationFrame(this._raf);
    if (this._saveTimer) this.save();   // 把还没落盘的修改写掉
    this._resizeObserver.disconnect();
    this._unbindInteraction();
    this.painter?.dispose();
    this.draco?.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this._listeners.clear();
  }

  /* ========== 事件 ========== */

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
  notify() { for (const fn of this._listeners) fn({ type: 'change' }); }
  toast(message) { for (const fn of this._listeners) fn({ type: 'toast', message }); }
  /* 设计被修改：通知界面 + 延时存档 */
  commit() {
    this.notify();
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.save(), SAVE_DELAY);
  }

  /* ========== 模型模式 ========== */

  /* 加载 model/ 里探测到的真实模型；加载失败、或模型没法印花（没有 UV）时退回内置卫衣 */
  async loadDetectedModel() {
    const url = await detectModel();
    if (!url || this._disposed) return;
    this.mode = 'model';
    this.garment.root.visible = false;   // 避免内置卫衣盖住真实模型
    try {
      await this.loadModel(url);
    } catch (e) {
      console.error(e);
      this.unloadModel();
      this.toast('真实模型加载失败，已改用内置卫衣');
      return;
    }
    if (this._disposed) return;
    if (!this.surface.parts.some(p => p.paintable)) {
      this.unloadModel();
      this.toast('这个模型没有 UV 贴图坐标，没法在上面印花，已改用内置卫衣');
      return;
    }
    this.toast('已加载真实模型');
  }

  async loadModel(url) {
    const draco = new DRACOLoader();
    draco.setDecoderPath(assetUrl('draco') + '/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    this.draco = draco;

    const gltf = await new Promise((res, rej) => loader.load(url, res, undefined, rej));
    if (this._disposed) return;
    const root = gltf.scene;
    // 归一化：身高拉到 1.76，脚踩在 -0.92，水平居中
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const sc = 1.76 / Math.max(size.y, 0.001);
    root.scale.setScalar(sc);
    const c = box.getCenter(new THREE.Vector3());
    root.position.set(-c.x * sc, -0.92 - box.min.y * sc, -c.z * sc);
    root.traverse(o => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true;
        this.modelMeshes.push(o);
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          if ('roughness' in m) m.roughness = Math.max(0.85, m.roughness ?? 0.9);
          if ('envMapIntensity' in m) m.envMapIntensity = 0.55;
          if ('metalness' in m) m.metalness = Math.min(m.metalness ?? 0, 0.1);
          m.side = THREE.DoubleSide;
        }
      }
    });
    root.updateMatrixWorld(true);
    this.scene.add(root);
    this.modelRoot = root;
    this.surface = buildSurface(this.modelMeshes, new THREE.Box3().setFromObject(root));
    this.painter = new TexturePainter(this.renderer, this.surface, id => this.resolveImg(id));
    this.painter.contrast = contrastFor(this.design.color);
  }

  unloadModel() {
    if (this.modelRoot) this.scene.remove(this.modelRoot);
    this.painter?.dispose();
    this.modelRoot = null;
    this.modelMeshes = [];
    this.surface = null;
    this.painter = null;
    this.mode = 'procedural';
    this.garment.root.visible = true;
  }

  /* 模型模式下参与绘制的元素：带锚点（point）的，按「区 → 图层」排成一条清单 */
  modelItems() {
    return ZONE_KEYS.flatMap(k => this.design.zones[k].items.filter(it => it.point));
  }
  /* 模型模式下增删 / 调序之后调用：把新清单交给画笔。只更新清单，重画另行触发 */
  syncPainter() {
    this.painter.setItems(this.modelItems());
  }

  /* 把元素的锚点重新钉到当前模型的表面：锚点可能是在别的模型上记下的（换过 model/ 里的文件） */
  snapToSurface(item) {
    const n = new THREE.Vector3().fromArray(item.normal);
    if (n.lengthSq() < 1e-8) n.set(0, 0, 1);
    const p = new THREE.Vector3().fromArray(item.point);
    const hit = this.surface.raycast(p.clone().addScaledVector(n, 0.6), n.negate());
    if (hit && hit.point.distanceTo(p) > 0.01) {   // 本来就在表面上的不动，免得每次读档都漂一点
      item.point = hit.point.toArray();
      item.normal = hit.normal.toArray();
    }
  }

  /* 预设排版的元素只有贴图坐标（印花区贴图上的像素位置）。把它们钉到模型上：
     印花区贴图等比贴到躯干的正面 / 背面——上沿在领口以下（背面在垂下来的帽子下沿以下），
     下沿在下摆罗纹以上，左右居中；1 贴图像素 = k，位置和大小（zoneMap 的 fit）都用这个比例。
     每个元素的位置用平行于 z 轴的射线钉到表面 */
  placeItemsOnModel(zoneKey, map) {
    if (!this.surface) return;
    const box = this.surface.box;
    const back = zoneKey === 'back';
    const { W, H } = ZONE_CFG[zoneKey];
    const { k, yTop } = map || this.zoneMap(zoneKey);
    for (const it of this.design.zones[zoneKey].items) {
      const u = it.x / W;                          // 0..1 左→右（背面是从背后看的左右）
      const v = it.y / H;                          // 0..1 上→下
      const y = yTop - v * H * k;
      const x = (back ? 0.5 - u : u - 0.5) * W * k;
      const hit = this.surface.raycast(new THREE.Vector3(x, y, back ? box.min.z - 1 : box.max.z + 1), new THREE.Vector3(0, 0, back ? 1 : -1));
      if (!hit) continue;
      it.zone = zoneKey;
      it.point = hit.point.toArray();
      it.normal = hit.normal.toArray();
    }
  }

  /* 印花区贴图贴到模型上的比例：k = 1 贴图像素的长度，yTop = 贴图上沿的高度，
     fit = 元素尺寸（按印花区像素定的）要乘的系数。高度上铺满「可印上沿 → 下摆罗纹」，
     贴图比躯干还宽时按躯干宽度缩小 */
  zoneMap(zoneKey) {
    const box = this.surface.box;
    const { W, H } = ZONE_CFG[zoneKey];
    const back = zoneKey === 'back';
    const yTop = this.printTop(back);
    const yBot = box.min.y + 0.09 * (box.max.y - box.min.y);   // 下摆罗纹不印
    const k = Math.min((yTop - yBot) / H, this.torsoHalfWidth(yTop - 0.25 * (yTop - yBot), back) * 0.92 / (W / 2));
    return { k, yTop, fit: k * 2048 / (box.max.y - box.min.y) };   // 2048：元素尺寸的单位是衣高 / 2048，见 painter.js
  }

  /* 正 / 背面躯干从多高开始能印：从躯干中部往上扫，沿 z 轴打射线，
     直到命中的不再是「朝向这一面、深度和躯干相当」的那层布——正面到领口为止（再往上打穿的是领口 / 帽子里面），
     背面到垂下来的帽子下沿为止（帽子在躯干背面之外）。正面还要让开领口和帽子的两片前襟，多留一些 */
  printTop(back) {
    const box = this.surface.box, s = this.surface;
    const H = box.max.y - box.min.y;
    const origin = new THREE.Vector3(0, 0, back ? box.min.z - 1 : box.max.z + 1);
    const dir = new THREE.Vector3(0, 0, back ? 1 : -1);
    const probe = y => { const h = s.raycast(origin.setY(y), dir); return h ? { z: h.point.z, nz: Math.abs(h.normal.z) } : null; };
    /* 躯干的参考深度：下摆以上 10%–40% 这一段命中深度的中位数 */
    const ref = [];
    for (let f = 0.10; f <= 0.40; f += 0.03) { const d = probe(box.min.y + f * H); if (d) ref.push(d.z); }
    if (!ref.length) return box.max.y - 0.30 * H;
    ref.sort((a, b) => a - b);
    const zBody = ref[ref.length >> 1];
    let top = box.min.y + 0.40 * H, misses = 0;   // 至少从躯干中部开始
    for (let f = 0.42; f <= 0.99; f += 0.02) {
      const y = box.min.y + f * H, d = probe(y);
      if (d && d.nz > 0.8 && Math.abs(d.z - zBody) < 0.14 * H) { top = y; misses = 0; }
      else if (++misses > 3) break;   // 中途个别一行打在折边上（比如袋鼠兜口）不算到头
    }
    return top - (back ? 0.015 : 0.06) * H;
  }

  /* 正 / 背面在高度 y 处躯干的半宽：从中间往外沿 z 轴打平行射线，
     命中面的深度和中间差太多（袖子在躯干后面 / 前面，或者打穿了）就算出了躯干 */
  torsoHalfWidth(y, back) {
    const box = this.surface.box;
    const dir = new THREE.Vector3(0, 0, back ? 1 : -1);
    const origin = new THREE.Vector3(0, y, back ? box.min.z - 1 : box.max.z + 1);
    const mid = this.surface.raycast(origin, dir);
    if (!mid) return box.max.x;
    const z0 = mid.point.z;
    let half = 0;
    for (let x = 0.02; x <= box.max.x; x += 0.01) {
      const hit = this.surface.raycast(origin.setX(x), dir);
      if (!hit || Math.abs(hit.point.z - z0) > 0.1) break;
      half = x;
    }
    return Math.max(half, 0.05);
  }

  /* ========== 颜色 ========== */

  setColor(hex) {
    this.design.color = hex;
    this.applyColor();
    this.commit();
  }

  /* 素布材质统一换色；模型模式下模型材质也换色（材质颜色 × 底色贴图），文字的自动对比色要跟着变 */
  applyColor() {
    this.fabric.applyColor(this.design.color);
    if (this.mode === 'model') {
      const base = new THREE.Color(this.design.color);
      for (const m of this.modelMeshes) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mm of mats) mm.color?.set(base);
      }
      // 印花是在着色器里后盖上去的，不会被衣色染到；只有文字的自动对比色 / 自动描边依赖衣色
      this.painter.contrast = contrastFor(this.design.color);
      this.painter.repaintWhere(it => it.type === 'text' && (it.color === 'auto' || it.stroke));
      return;
    }
    this.refreshAllZones();
  }

  /* ========== 印花区 / 贴图 ========== */

  resolveImg(teamId) {
    const up = this.uploads[teamId];
    if (up && up.img) return up.img;
    return badgeCanvas(teamById(teamId));
  }

  refreshZone(zoneKey) {
    if (this.mode === 'model') this.painter.repaintItems(this.design.zones[zoneKey].items);
    else this.paintZone(zoneKey);
  }
  refreshAllZones() {
    if (this.mode === 'model') {
      this.syncPainter();
      this.painter.repaintAll();
    } else for (const k in this.garment.zoneMeshes) this.paintZone(k);
  }

  /* 程序化模式：把一个区重画到贴图上 */
  paintZone(zoneKey) {
    const sel = this.selected;
    paintZoneCanvas(this.garment.zoneMeshes[zoneKey], {
      color: this.design.color,
      items: this.design.zones[zoneKey].items,
      selection: sel && sel.zone === zoneKey ? sel.item : null,
      exporting: this.exporting,
      noise: this.noise,
      resolveImg: id => this.resolveImg(id),
    });
  }

  /* ========== 拾取 ========== */

  /* 把屏幕坐标换成过相机的射线 */
  setRay(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
  }

  /* 程序化模式：射线打印花区条带，返回 { key, px, py }（贴图像素坐标） */
  pickZone(clientX, clientY) {
    this.setRay(clientX, clientY);
    const hits = this.raycaster.intersectObjects(this.hitTargets, false);
    if (!hits.length) return null;
    const h = hits[0];
    const z = this.garment.zoneMeshes[h.object.userData.zoneKey];
    return { key: z.key, px: h.uv.x * z.cfg.W, py: (1 - h.uv.y) * z.cfg.H };
  }

  /* 命中测试：从上层到下层找点到的元素（用绘制时记下的半宽 / 半高） */
  hitItem(zoneKey, px, py) {
    const items = this.design.zones[zoneKey].items;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      const hw = Math.max((it._hw || 60) * 1.12 + 12, 40);
      const hh = Math.max((it._hh || 60) * 1.12 + 12, 40);
      if (Math.abs(px - it.x) <= hw && Math.abs(py - it.y) <= hh) return it;
    }
    return null;
  }

  /* 模型模式：打一条射线，返回命中的表面 hit，以及这个位置最上层的元素 item（可能没有） */
  pickModel(clientX, clientY) {
    this.setRay(clientX, clientY);
    const hit = this.surface.raycast(this.raycaster.ray.origin, this.raycaster.ray.direction);
    if (!hit) return null;
    let item = null;
    search: for (let zi = ZONE_KEYS.length - 1; zi >= 0; zi--) {
      const items = this.design.zones[ZONE_KEYS[zi]].items;
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].point && this.painter.contains(items[i], hit.point)) { item = items[i]; break search; }
      }
    }
    return { hit, item };
  }

  /* ========== 选择 / 放置 ========== */

  select(zoneKey, item) {
    const prev = this.selected;
    this.selected = item ? { zone: zoneKey, item } : null;
    if (this.mode === 'model') {
      // 选中框是画进贴图的：只有选中态变了的两个元素需要重画
      this.painter.selected = item;
      if (prev && prev.item !== item) this.painter.repaintItem(prev.item);
      if (item) this.painter.repaintItem(item);
    } else {
      if (prev) this.refreshZone(prev.zone);
      if (this.selected) this.refreshZone(this.selected.zone);
    }
    this.notify();
  }

  /* 进入 / 退出放置模式：下一步点在卫衣上的位置就是落点 */
  setPlacing(teamId) {
    this.placingTeam = teamId;
    this.notify();
  }

  placeLogo(teamId, zoneKey, px, py) {
    const item = mkLogo(teamId, px, py);
    this.design.zones[zoneKey].items.push(item);
    this.setPlacing(null);
    this.select(zoneKey, item);
    this.commit();
    this.toast(`已放置 ${teamById(teamId).name}，拖动可调整位置`);
  }

  /* hit 是 pickModel() 返回的表面命中 */
  placeOnModel(teamId, hit) {
    const zoneKey = zoneByNormal(hit.normal);
    const item = { type: 'logo', teamId, scale: 1, rot: 0, flip: false, zone: zoneKey,
      point: hit.point.toArray(), normal: hit.normal.toArray() };
    this.design.zones[zoneKey].items.push(item);
    this.setPlacing(null);
    this.syncPainter();
    this.select(zoneKey, item);
    this.commit();
    this.toast(`已放置 ${teamById(teamId).name}，拖动可调整位置`);
  }

  /* 拖动模型模式下的元素：锚点跟着指针底下的表面走。拖到别的区（比如从正面拖到袖子）时归属也跟着改 */
  moveModelItem(item, hit) {
    item.point = hit.point.toArray();
    item.normal = hit.normal.toArray();
    const zoneKey = zoneByNormal(hit.normal);
    if (zoneKey !== item.zone) {
      const arr = this.design.zones[item.zone]?.items;
      if (arr) {
        const i = arr.indexOf(item);
        if (i >= 0) arr.splice(i, 1);
        this.design.zones[zoneKey].items.push(item);
        item.zone = zoneKey;
        if (this.selected?.item === item) this.selected = { zone: zoneKey, item };
        this.syncPainter();
      }
    }
    this.painter.repaintItem(item);
  }

  /* ========== 元素操作 ========== */

  /* 修改选中元素的属性，如 { scale: 1.2, rot: -15, text: 'CS2', color: '#fff', stroke: true, flip: true } */
  updateSelected(patch) {
    const sel = this.selected;
    if (!sel) return;
    Object.assign(sel.item, patch);
    if (this.mode === 'model') this.painter.repaintItem(sel.item);
    else this.refreshZone(sel.zone);
    this.commit();
  }

  /* 图层顺序：delta = 1 上移 / -1 下移 / Infinity 置顶 */
  reorder(delta) {
    const sel = this.selected;
    if (!sel) return;
    const arr = this.design.zones[sel.zone].items;
    const i = arr.indexOf(sel.item);
    const j = THREE.MathUtils.clamp(delta === Infinity ? arr.length - 1 : i + delta, 0, arr.length - 1);
    arr.splice(j, 0, arr.splice(i, 1)[0]);
    if (this.mode === 'model') {
      // 清单顺序（图层）变了：与它重叠的元素要按新顺序重画
      this.syncPainter();
      this.painter.repaintItem(sel.item);
    } else this.refreshZone(sel.zone);
    this.commit();
  }

  deleteSelected() {
    const sel = this.selected;
    if (!sel) return;
    const arr = this.design.zones[sel.zone].items;
    arr.splice(arr.indexOf(sel.item), 1);
    if (this.mode === 'model') {
      this.selected = null;
      this.painter.selected = null;
      this.painter.dropItem(sel.item);
      this.syncPainter();
    } else {
      this.select(null);
      this.refreshZone(sel.zone);
    }
    this.commit();
  }

  /* 加一段自定义文字。程序化模式落在指定印花区正中；模型模式落在当前视角正对的位置 */
  addText(str, zoneKey) {
    if (this.mode === 'model') {
      this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);   // 当前视角正对的位置
      const hit = this.surface.raycast(this.raycaster.ray.origin, this.raycaster.ray.direction);
      if (!hit) { this.toast('当前视角没对准卫衣，转一下视角再试'); return; }
      const zk = zoneByNormal(hit.normal);
      const item = { type: 'text', text: str, size: 130, scale: 1, rot: 0, color: 'auto', stroke: false, zone: zk,
        point: hit.point.toArray(), normal: hit.normal.toArray() };
      this.design.zones[zk].items.push(item);
      this.syncPainter();
      this.select(zk, item);
      this.commit();
      return;
    }
    const { W, H } = ZONE_CFG[zoneKey];
    const item = mkText(str, W, { size: zoneKey.startsWith('sleeve') ? 110 : 130, x: W / 2, y: H / 2 });
    this.design.zones[zoneKey].items.push(item);
    this.select(zoneKey, item);
    this.commit();
  }

  /* 预设元素的尺寸是按印花区像素定的（徽章宽度、字号……）：贴到模型上时按同一个比例缩放 */
  fitPreset(items, fit) {
    return items.map(it => ({
      ...it,
      scale: (it.scale || 1) * fit,
      size: it.size ? it.size * fit : undefined,
    }));
  }

  /* 模型模式套用一套预设：各区的元素按「印花区 → 模型」的比例缩放，再钉到正 / 背面上 */
  placePreset(out) {
    this.selected = null;
    this.painter.selected = null;
    for (const zk of ['front', 'back']) {
      const items = out[zk] || [];
      this.design.zones[zk].items = items;
      if (!items.length) continue;
      const map = this.zoneMap(zk);
      this.design.zones[zk].items = this.fitPreset(items, map.fit);
      this.placeItemsOnModel(zk, map);
    }
    this.refreshAllZones();   // 清单交给画笔后整体重画
  }

  applyPreset(key) {
    const make = PRESETS[key];
    if (!make) return;
    const out = make();
    if (this.mode === 'model') this.placePreset(out);
    else {
      for (const k in out) {
        this.design.zones[k].items = out[k];
        if (out[k].length) this.refreshZone(k);
      }
      // 未涉及的区域重绘（可能被旧选择影响）
      this.refreshAllZones();
      this.select(null);
    }
    this.commit();
    const name = PRESET_LIST.find(p => p.key === key)?.name || key;
    this.toast(`已应用预设 ${key} · ${name}，可继续手动微调`);
  }

  clearAll() {
    this.select(null);
    for (const k of ZONE_KEYS) this.design.zones[k].items = [];
    if (this.mode === 'model') {
      this.painter.clear();
      this.syncPainter();
    } else this.refreshAllZones();
    this.commit();
  }

  /* ========== 队徽上传图 ========== */

  /* 读取图片文件并设为该战队的队徽图，resolve(true) 表示成功 */
  uploadImage(teamId, file) {
    return new Promise(resolve => {
      const r = new FileReader();
      r.onload = () => {
        const img = new Image();
        img.onload = () => { this.setUpload(teamId, r.result, img); resolve(true); };
        img.onerror = () => resolve(false);
        img.src = r.result;
      };
      r.onerror = () => resolve(false);
      r.readAsDataURL(file);
    });
  }

  setUpload(teamId, data, img) {
    this.uploads = { ...this.uploads, [teamId]: { data, img } };
    if (this.mode === 'model') {
      this.painter.invalidateLogo(teamId);
      this.painter.repaintWhere(it => it.type === 'logo' && it.teamId === teamId);
    } else this.refreshAllZones();
    this.commit();
    this.toast(`已替换 ${teamById(teamId).name} 的队徽图`);
  }

  /* ========== 存档 / 读档 ========== */

  save() {
    if (this._disposed) return;
    this._saveTimer = null;
    const uploads = {};
    for (const k in this.uploads) uploads[k] = this.uploads[k].data;
    const ok = saveDesign({ v: 2, mode: this.mode, color: this.design.color, zones: this.design.zones, uploads });
    if (!ok) this.toast('本地存档空间不足（图片太大），设计仍可用但不会自动保存');
  }

  /* 读档，返回是否读到了可用存档（格式见 core/storage.js） */
  restoreSave() {
    const data = loadSave();
    if (data && data.mode === 'model' && this.mode !== 'model') {
      this.toast('本地存档来自真实模型模式，把 GLB 放进 model/ 文件夹后可恢复');
      return false;
    }
    if (data && data.mode === 'procedural' && this.mode === 'model') {
      this.toast('本地存档来自程序化模式，模型模式下请重新排版');
      return false;
    }
    if (!(data && (data.v === 1 || data.v === 2))) return false;

    this.design.color = data.color || this.design.color;
    for (const k of ZONE_KEYS) {
      this.design.zones[k].items = (data.zones?.[k]?.items || []).filter(it =>
        it && (it.type === 'text' ? it.text : it.teamId) &&
        (this.mode !== 'model' || it.point));
    }
    if (this.mode === 'model') {
      this.painter.contrast = contrastFor(this.design.color);
      for (const k of ZONE_KEYS) {
        for (const it of this.design.zones[k].items) {
          it.zone = k;
          this.snapToSurface(it);
        }
      }
      this.refreshAllZones();
    }

    // 上传过的队徽图：数据先登记上（缩略图立即可用），图片都解码完再整体重绘一遍
    const ups = data.uploads || {};
    const ids = Object.keys(ups);
    if (!ids.length) return true;
    let pending = ids.length;
    const done = () => { if (--pending === 0 && !this._disposed) this.setColor(this.design.color); };
    this.uploads = { ...this.uploads };
    for (const id of ids) {
      const img = new Image();
      img.onload = img.onerror = done;
      img.src = ups[id];
      this.uploads[id] = { data: ups[id], img };
    }
    return true;
  }

  /* ========== 相机 / 导出 ========== */

  updateCamera() {
    const { az, pol, radius } = this.orbit;
    this.camera.position.set(
      radius * Math.sin(pol) * Math.sin(az),
      radius * Math.cos(pol) - 0.05,
      radius * Math.sin(pol) * Math.cos(az));
    this.camera.lookAt(0, -0.05, 0);
  }

  /* 切到预设视角（VIEW_PRESETS 的键） */
  setView(name) {
    const v = VIEW_PRESETS[name];
    if (!v) return;
    this.orbit.tAz = v.az; this.orbit.tPol = v.pol; this.orbit.tRadius = 3.7;
  }

  setAutoRotate(on) {
    this.autoRotate = on;
    this.notify();
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /* 按 EXPORT_VIEWS 里的方位导出一张 1400×1750 的高清 PNG（自动下载） */
  exportView(az) {
    this.exporting = true;
    const sel = this.selected;
    if (sel) {   // 重画一遍选中的元素，这回不带选中框
      if (this.mode === 'model') {
        this.painter.showSelection = false;
        this.painter.repaintItem(sel.item);
      } else this.refreshZone(sel.zone);
    }
    const cw = this.container.clientWidth, ch = this.container.clientHeight;
    const pr = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(1400, 1750, false);
    this.camera.aspect = 1400 / 1750;
    this.camera.updateProjectionMatrix();
    const saved = { ...this.orbit };
    this.orbit.az = this.orbit.tAz = az; this.orbit.pol = this.orbit.tPol = 1.30; this.orbit.radius = this.orbit.tRadius = 3.7;
    this.updateCamera();
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `hoodie-${az === 0 ? 'front' : az === Math.PI ? 'back' : az > 0 ? 'right' : 'left'}.png`;
    a.click();
    Object.assign(this.orbit, saved);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(cw, ch, false);
    this.camera.aspect = cw / ch;
    this.camera.updateProjectionMatrix();
    this.exporting = false;
    if (sel) {   // 选中框画回来
      if (this.mode === 'model') {
        this.painter.showSelection = true;
        this.painter.repaintItem(sel.item);
      } else this.refreshZone(sel.zone);
    }
    this.toast('已导出高清 PNG（1400×1750）');
  }

  /* ========== 调试 ========== */

  /* 调试口（供自动化测试检查场景），Viewport 挂载后暴露为 window.__dbg */
  debug() {
    const d = this;
    return {
      designer: d,
      scene: d.scene,
      zoneMeshes: d.garment.zoneMeshes,
      state: d.design,
      camera: d.camera,
      orbit: d.orbit,
      get MODE() { return d.mode; },
      get modelMeshes() { return d.modelMeshes; },
      get surface() { return d.surface; },
      get painter() { return d.painter; },
      modelRoot: () => d.modelRoot,
    };
  }
}
