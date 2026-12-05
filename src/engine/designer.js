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
import { DecalFactory, buildRadiusField } from './decals.js';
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
 * 负责渲染、拾取、贴花、导出和存档。
 *
 * 它不依赖 React，除自己创建的画布外不碰 DOM。设计数据在引擎里原地修改
 * （拖动时每帧都要改），每次界面可见的变化都通过 subscribe() 发一条事件：
 *   { type: 'change' }           状态变了，订阅方自己来引擎读
 *   { type: 'toast', message }   提示一条消息
 * React 侧（state/store.js）据此把可见状态投影成 React state。
 */
export class HoodieDesigner {
  constructor(container) {
    this.container = container;

    /* 设计数据与交互状态 */
    this.design = createDesign();
    this.mode = 'procedural';    // 'procedural' 内置卫衣 | 'model' 真实模型（贴花）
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
    this.modelHeight = 1.76;
    this.radiusField = null;
    this.draco = null;
    this.decalRoot = new THREE.Group();
    this.decalRoot.visible = false;
    this.scene.add(this.decalRoot);
    this.decalMeshes = [];
    this.decals = new DecalFactory(this.renderer, id => this.resolveImg(id));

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
      const modelUrl = await detectModel();
      if (this._disposed) return;
      if (modelUrl) {
        // 用户模型优先：隐藏程序化卫衣，避免盖住 model/ 里的真实模型
        this.mode = 'model';
        this.garment.root.visible = false;
        await this.loadModel(modelUrl);
        if (this._disposed) return;
        this.toast('已加载真实模型（贴花模式）');
      }
      const hadSave = this.restoreSave();
      this.setColor(this.design.color);
      if (!hadSave) {
        // 首次打开：给一套默认排版（正面 A + 背面 B）
        this.applyPreset('A');
        this.design.zones.back.items = PRESETS.B().back;
        if (this.mode === 'model') this.placeItemsOnModel('back');
        this.refreshAllZones();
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

  async loadModel(url) {
    const draco = new DRACOLoader();
    draco.setDecoderPath(assetUrl('draco') + '/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    this.draco = draco;

    const gltf = await new Promise((res, rej) => loader.load(url, res, undefined, rej));
    const root = gltf.scene;
    // 归一化：身高拉到 1.76，脚踩在 -0.92，水平居中
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    this.modelHeight = size.y;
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
    this.radiusField = buildRadiusField(this.modelMeshes, new THREE.Box3().setFromObject(root));
  }

  /* ========== 颜色 ========== */

  setColor(hex) {
    this.design.color = hex;
    this.applyColor();
    this.commit();
  }

  /* 素布材质统一换色；模型模式下模型材质也换色，并清掉贴花纹理（自动对比色要跟着变） */
  applyColor() {
    this.fabric.applyColor(this.design.color);
    if (this.mode === 'model') {
      const base = new THREE.Color(this.design.color);
      for (const m of this.modelMeshes) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mm of mats) mm.color?.set(base);
      }
      this.decals.clearTextures();
    }
    this.refreshAllZones();
  }

  /* ========== 印花区 / 贴花 ========== */

  resolveImg(teamId) {
    const up = this.uploads[teamId];
    if (up && up.img) return up.img;
    return badgeCanvas(teamById(teamId));
  }

  refreshZone(zoneKey) {
    if (this.mode === 'model') this.rebuildZoneDecals(zoneKey);
    else this.paintZone(zoneKey);
  }
  refreshAllZones() {
    if (this.mode === 'model') for (const k of ZONE_KEYS) this.rebuildZoneDecals(k);
    else for (const k in this.garment.zoneMeshes) this.paintZone(k);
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

  /* 模型模式：移除 / 新建一个元素（或一整区）的贴花网格 */
  removeDecal(mesh) {
    this.decalRoot.remove(mesh);
    this.decalMeshes.splice(this.decalMeshes.indexOf(mesh), 1);
    mesh.geometry.dispose();
  }
  makeDecal(item, order) {
    const mesh = this.decals.build(item, {
      order,
      modelHeight: this.modelHeight,
      field: this.radiusField,
      contrast: contrastFor(this.design.color),
    });
    if (mesh && this.selected && this.selected.item === item) {
      mesh.material.emissive = new THREE.Color('#123c66');   // 选中态：带一点自发光
    }
    return mesh;
  }
  rebuildItemDecal(zoneKey, item) {
    for (const m of [...this.decalMeshes]) if (m.userData.item === item) this.removeDecal(m);
    item.zone = zoneKey;
    const mesh = this.makeDecal(item, this.design.zones[zoneKey].items.indexOf(item));
    if (!mesh) return;
    this.decalRoot.add(mesh);
    this.decalMeshes.push(mesh);
  }
  rebuildZoneDecals(zoneKey) {
    for (const m of [...this.decalMeshes]) if (m.userData.zone === zoneKey) this.removeDecal(m);
    this.design.zones[zoneKey].items.forEach((it, idx) => {
      if (!it.point) return;
      it.zone = zoneKey;
      const mesh = this.makeDecal(it, idx);
      if (!mesh) return;
      this.decalRoot.add(mesh);
      this.decalMeshes.push(mesh);
    });
    this.decalRoot.visible = this.decalMeshes.length > 0;
  }

  /* 预设排版的元素只有贴图坐标：从模型外侧对着对应面打射线，把元素钉到模型表面上 */
  placeItemsOnModel(zoneKey) {
    if (!this.modelMeshes.length || !this.modelRoot) return;
    const box = new THREE.Box3().setFromObject(this.modelRoot);
    const size = box.getSize(new THREE.Vector3());
    const back = zoneKey === 'back';
    const zOut = back ? box.min.z - 1.2 : box.max.z + 1.2;
    const dir = new THREE.Vector3(0, 0, back ? 1 : -1);
    const isStitch = m => /stitches/i.test(m.name || '');
    const { W, H } = ZONE_CFG[zoneKey];
    for (const it of this.design.zones[zoneKey].items) {
      const u = it.x / W;       // 0..1 左→右
      const v = it.y / H;       // 0..1 上→下
      const fx = back ? 1 - u : u;
      const x = (fx - 0.5) * size.x * 0.78;
      const y = box.max.y - size.y * (0.36 + v * 0.50);
      this.raycaster.set(new THREE.Vector3(x, y, zOut), dir);
      const hits = this.raycaster.intersectObjects(this.modelMeshes, false)
        .filter(h => !isStitch(h.object));
      // 优先取"朝向本面且不太朝上"的命中（跳过兜帽顶等），没有则用第一个
      let h = hits.find(h => {
        if (!h.face) return true;
        const wn = h.face.normal.clone().transformDirection(h.object.matrixWorld);
        return back ? (wn.z < -0.25 && wn.y < 0.45) : (wn.z > 0.25 && wn.y < 0.45);
      }) || hits[0];
      if (h) {
        const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate();
        it.point = h.point.toArray();
        it.normal = n.toArray();
      }
    }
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

  /* 模型模式：优先打贴花，其次打模型表面 */
  pickModel(clientX, clientY) {
    this.setRay(clientX, clientY);
    const d = this.raycaster.intersectObjects(this.decalMeshes, false);
    if (d.length) return { kind: 'decal', item: d[0].object.userData.item };
    const m = this.raycaster.intersectObjects(this.modelMeshes, false);
    if (m.length) {
      const h = m[0];
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 0, 1);
      return { kind: 'surface', point: h.point.clone(), normal: n };
    }
    return null;
  }

  /* ========== 选择 / 放置 ========== */

  select(zoneKey, item) {
    const prev = this.selected;
    this.selected = item ? { zone: zoneKey, item } : null;
    if (prev) this.refreshZone(prev.zone);
    if (this.selected) this.refreshZone(this.selected.zone);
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
    const item = { type: 'logo', teamId, scale: 1, rot: 0, flip: false,
      point: hit.point.toArray(), normal: hit.normal.toArray() };
    this.design.zones[zoneKey].items.push(item);
    this.setPlacing(null);
    this.select(zoneKey, item);
    this.commit();
    this.toast(`已放置 ${teamById(teamId).name}，拖动可调整位置`);
  }

  /* ========== 元素操作 ========== */

  /* 修改选中元素的属性，如 { scale: 1.2, rot: -15, text: 'CS2', color: '#fff', stroke: true, flip: true } */
  updateSelected(patch) {
    const sel = this.selected;
    if (!sel) return;
    Object.assign(sel.item, patch);
    this.refreshZone(sel.zone);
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
    this.refreshZone(sel.zone);
    this.commit();
  }

  deleteSelected() {
    const sel = this.selected;
    if (!sel) return;
    const arr = this.design.zones[sel.zone].items;
    arr.splice(arr.indexOf(sel.item), 1);
    this.select(null);
    this.refreshZone(sel.zone);
    this.commit();
  }

  /* 加一段自定义文字。程序化模式落在指定印花区正中；模型模式落在当前视角正对的位置 */
  addText(str, zoneKey) {
    if (this.mode === 'model') {
      this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
      const hits = this.raycaster.intersectObjects(this.modelMeshes, false);
      if (!hits.length) { this.toast('当前视角没对准卫衣，转一下视角再试'); return; }
      const h = hits[0];
      const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 0, 1);
      const zk = zoneByNormal(n);
      const item = { type: 'text', text: str, size: 130, scale: 1, rot: 0, color: 'auto', stroke: false,
        point: h.point.toArray(), normal: n.toArray() };
      this.design.zones[zk].items.push(item);
      this.select(zk, item);   // select 会重画该区，贴花随之建出来
      this.commit();
      return;
    }
    const { W, H } = ZONE_CFG[zoneKey];
    const item = mkText(str, W, { size: zoneKey.startsWith('sleeve') ? 110 : 130, x: W / 2, y: H / 2 });
    this.design.zones[zoneKey].items.push(item);
    this.select(zoneKey, item);
    this.commit();
  }

  applyPreset(key) {
    const make = PRESETS[key];
    if (!make) return;
    const out = make();
    if (this.mode === 'model') {
      for (const zk of ['front', 'back']) {
        this.design.zones[zk].items = (out[zk] || []).map(it => ({
          ...it,
          scale: (it.scale || 1) * 0.62,
          size: it.size ? it.size * 0.62 : undefined,
        }));
        this.placeItemsOnModel(zk);
      }
      for (const k of ZONE_KEYS) this.rebuildZoneDecals(k);
    } else {
      for (const k in out) {
        this.design.zones[k].items = out[k];
        if (out[k].length) this.refreshZone(k);
      }
      // 未涉及的区域重绘（可能被旧选择影响）
      this.refreshAllZones();
    }
    this.select(null);
    this.commit();
    const name = PRESET_LIST.find(p => p.key === key)?.name || key;
    this.toast(`已应用预设 ${key} · ${name}，可继续手动微调`);
  }

  clearAll() {
    for (const k of ZONE_KEYS) this.design.zones[k].items = [];
    this.select(null);
    this.refreshAllZones();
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
    this.decals.clearTextures('logo:' + teamId);
    this.refreshAllZones();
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
    if (sel) this.refreshZone(sel.zone);   // 重画一遍，这回不带选中框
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
    if (sel) this.refreshZone(sel.zone);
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
      get decalMeshes() { return d.decalMeshes; },
      modelRoot: () => d.modelRoot,
    };
  }
}
