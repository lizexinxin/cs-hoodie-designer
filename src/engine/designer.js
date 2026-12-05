import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { teamById, loadTeams, logoUrl, currentTeamId, presetTeams } from '../core/teams.js';
import { ZONE_KEYS, createDesign } from '../core/design.js';
import { PRESETS, PRESET_LIST } from '../core/presets.js';
import { loadSave, saveDesign } from '../core/storage.js';
import { detectModel, assetUrl } from '../core/assets.js';
import { contrastFor } from './color.js';
import { buildSurface } from './surface.js';
import { TexturePainter } from './painter.js';
import { createStudio } from './studio.js';
import { bindInteraction } from './interaction.js';
import { blankImage, missingBadge, logoCanvas, thumbUrl, imageFromFile, imageFromData } from './images.js';

export const VIEW_PRESETS = {
  front: { az: 0, pol: 1.30 },
  back:  { az: Math.PI, pol: 1.30 },
  left:  { az: -Math.PI / 2, pol: 1.35 },
  right: { az: Math.PI / 2, pol: 1.35 },
};
export const EXPORT_VIEWS = { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 };
const SAVE_DELAY = 350;   // 停止修改这么久后写 localStorage
/* 预设排版的坐标空间：一块虚拟的印花区贴图，单位是它的像素。预设里元素的位置（x / y）、
   默认徽章宽度（210px）、字号都按它来定，套到模型上时等比铺到正 / 背面（见 zoneMap） */
const ZONE_CFG = { front: { W: 1024, H: 1520 }, back: { W: 1024, H: 1520 } };
/* 单独放置的队名的默认宽度 / 字号范围，宽度是印花区像素（和默认徽章的 210 同一个单位），见 nameSize() */
const NAME_WIDTH = 300, NAME_SIZE_MIN = 30, NAME_SIZE_MAX = 72;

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
 * 卫衣是 model/ 里的真实模型，队徽 / 自定义图片 / 文字由纹理画笔画进它自己的 UV 贴图（painter.js）。
 * 模型是异步加载的，就绪之前（loadState 不是 'ready'）场景里只有摄影棚：
 * 设计操作一律提示并忽略，也不写存档——设计要等模型就绪后才读档，不能拿空设计把存档覆盖掉。
 */
export class HoodieDesigner {
  constructor(container) {
    this.container = container;

    /* 设计数据与交互状态 */
    this.design = createDesign();
    this.loadState = 'loading';  // 'loading' 模型加载中 | 'ready' 可以设计 | 'error' 没有可用模型（原因在 loadError）
    this.loadError = null;
    this.selected = null;        // { zone, item }
    this.placing = null;         // 放置模式中要放的东西：{ kind: 'logo' | 'teamName' | 'image', id }，见 setPlacing
    this.autoRotate = true;
    this.teams = [];             // 队徽库：[{ id, name, file, thumb }]，loadTeamLibrary() 填
    this.logos = new Map();      // 战队 id → 裁好边的队徽图（画笔用）
    this.images = {};            // 自定义图片库：图片 id → { name, data, img, thumb }
    this.gesture = { drag: null, rotating: false, pinch: null };   // 视口里正在进行的手势

    /* 相机：自写轨道，带阻尼（t* 是目标值） */
    this.orbit = { az: 0, pol: 1.30, radius: 3.7, tAz: 0, tPol: 1.30, tRadius: 3.7 };

    /* 场景 */
    const studio = createStudio(container);
    this.renderer = studio.renderer;
    this.scene = studio.scene;
    this.camera = studio.camera;
    this.pmrem = studio.pmrem;

    /* 模型：加载完成后才有 */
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
      // 模型就绪之前不自动转：不管加载多久，卫衣都是从正面开始转
      if (this.loadState === 'ready' && this.autoRotate && !g.drag && !g.rotating && !g.pinch) this.orbit.tAz += dt * 0.35;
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
      const library = this.loadTeamLibrary();   // 队徽库（清单 + 各队的图）与模型并行加载
      const ok = await this.loadDetectedModel();
      if (this._disposed) return;
      await library;                            // 队徽都备齐了再读档 / 排默认版式，第一帧画出来的就是正式的队徽
      if (this._disposed) return;
      if (ok) {
        const hadSave = this.restoreSave();
        this.setColor(this.design.color);
        if (!hadSave) {
          // 首次打开：给一套默认排版（正面 A + 背面 B）
          this.placePreset({ front: PRESETS.A().front, back: PRESETS.B().back });   // 里面已经整体重画过
          this.commit();
        }
        this.updateCamera();
      }
      this.notify();   // 加载状态定了：视口上的提示跟着变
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

  /* 模型还没就绪（加载中 / 加载失败）：设计都得有模型，提示一句，调用方直接返回 */
  notReady() {
    if (this.loadState === 'ready') return false;
    this.toast(this.loadState === 'error' ? '模型没加载成功，暂时没法编辑' : '模型还在加载，稍等一下');
    return true;
  }

  /* ========== 模型 ========== */

  /* 加载 model/ 里探测到的模型，成功返回 true。没找到模型、加载失败、或者模型没法印花（没有 UV）时
     把模型拿掉、记下原因（视口上显示），返回 false：这时没有可用的卫衣，既不读档也不写档 */
  async loadDetectedModel() {
    const fail = why => {
      this.unloadModel();
      this.loadState = 'error';
      this.loadError = why;
    };
    try {
      const url = await detectModel();
      if (this._disposed) return false;   // 取清单期间被卸载了（React 开发模式会挂载两次）：别再去下载模型
      if (!url) {
        fail('没有找到卫衣模型：把 GLB 放进 public/model/ 后刷新页面');
        return false;
      }
      await this.loadModel(url);
    } catch (e) {
      console.error(e);
      fail(`模型加载失败：${e && (e.message || e)}。刷新页面重试，或者换一个模型`);
      return false;
    }
    if (this._disposed) return false;
    if (!this.surface.parts.some(p => p.paintable)) {
      fail('这个模型没有 UV 贴图坐标，没法在上面印花：换一个带 UV 的模型后刷新页面');
      return false;
    }
    this.loadState = 'ready';
    return true;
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
    this.painter = new TexturePainter(this.renderer, this.surface, item => this.resolveImg(item));
    this.painter.contrast = contrastFor(this.design.color);
  }

  /* 读队徽库：清单里的每支战队配上裁好边的 logo 图（画笔用）和缩略图（界面用）。
     图读不出来的战队照样列出来——画笔给它占位徽章，缩略图还指向原文件 */
  async loadTeamLibrary() {
    const list = await loadTeams();
    const logos = new Map();
    const teams = await Promise.all(list.map(async t => {
      const c = await logoCanvas(logoUrl(t));
      if (c) logos.set(t.id, c);
      return { ...t, thumb: c ? thumbUrl(c) : logoUrl(t) };
    }));
    this.logos = logos;
    this.teams = teams;   // 换成新的数组：界面靠引用变化才知道清单到了
  }

  /* 把加载了却用不了的模型从场景里拿掉 */
  unloadModel() {
    if (this.modelRoot) this.scene.remove(this.modelRoot);
    this.painter?.dispose();
    this.modelRoot = null;
    this.modelMeshes = [];
    this.surface = null;
    this.painter = null;
  }

  /* 参与绘制的元素：带锚点（point）的，按「区 → 图层」排成一条清单 */
  modelItems() {
    return ZONE_KEYS.flatMap(k => this.design.zones[k].items.filter(it => it.point));
  }
  /* 增删 / 调序之后调用：把新清单交给画笔。只更新清单，重画另行触发 */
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

  /* 模型材质换色（材质颜色 × 底色贴图），文字的自动对比色要跟着变。
     模型没就绪时只记下颜色，就绪后 init() 会统一套一次 */
  applyColor() {
    if (!this.painter) return;
    const base = new THREE.Color(this.design.color);
    for (const m of this.modelMeshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mm of mats) mm.color?.set(base);
    }
    // 印花是在着色器里后盖上去的，不会被衣色染到；只有文字的自动对比色 / 自动描边依赖衣色
    this.painter.contrast = contrastFor(this.design.color);
    this.painter.repaintWhere(it => it.type === 'text' && (it.color === 'auto' || it.stroke));
  }

  /* ========== 贴图 ========== */

  /* 元素要画的图：队徽取裁好边的 logo 文件（找不到战队时是占位徽章），
     自定义图片取图片库里的（还没解码完时是全透明的占位图，解码完由 pictureReady() 重画） */
  resolveImg(item) {
    if (item.type === 'logo') return this.logos.get(item.teamId) || missingBadge(item.teamId);
    return this.images[item.imgId]?.img || blankImage();
  }

  /* 一张图（图源编号见 painter.picKey()）备好了：让画笔丢掉它的旧位图，把用到它的元素重画一遍 */
  pictureReady(key) {
    if (!this.painter) return;
    this.painter.invalidate(key);
    this.painter.repaintWhere(it => this.painter.picKey(it) === key);
  }

  refreshAllZones() {
    this.syncPainter();
    this.painter.repaintAll();
  }

  /* ========== 拾取 ========== */

  /* 把屏幕坐标换成过相机的射线 */
  setRay(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
  }

  /* 打一条射线，返回命中的表面 hit，以及这个位置最上层的元素 item（可能没有）。模型没就绪时返回 null */
  pickModel(clientX, clientY) {
    if (!this.surface) return null;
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
    // 选中框是画进贴图的：只有选中态变了的两个元素需要重画（模型没就绪时没有元素可选中）
    if (this.painter) {
      this.painter.selected = item;
      if (prev && prev.item !== item) this.painter.repaintItem(prev.item);
      if (item) this.painter.repaintItem(item);
    }
    this.notify();
  }

  /* 进入 / 退出放置模式：下一步点在卫衣上的位置就是落点。
     what 是 { kind: 'logo' | 'teamName' | 'image', id }（id 是战队 id 或图片 id）；对同一个再点一次是取消 */
  setPlacing(what) {
    if (what && this.notReady()) return;
    const cur = this.placing;
    this.placing = what && !(cur && cur.kind === what.kind && cur.id === what.id) ? what : null;
    this.notify();
  }

  /* 放置模式提示里对要放的东西的叫法：「G2」的队徽 / 「G2」的队名 / 图片「我的图」 */
  placingLabel({ kind, id }) {
    if (kind === 'image') return `图片「${this.images[id]?.name || ''}」`;
    return `「${teamById(id)?.name || id}」的${kind === 'teamName' ? '队名' : '队徽'}`;
  }

  /* 单独放置的队名用多大的字号：宽度按 NAME_WIDTH 个印花区像素算（文字位图的宽 = 字号 × 1.45 × 宽高比），
     再夹进 [MIN, MAX]——短的队名不至于撑得很高，长的也不至于小到看不清 */
  nameSize(text) {
    return Math.round(THREE.MathUtils.clamp(NAME_WIDTH / (1.45 * this.painter.textAspect(text)), NAME_SIZE_MIN, NAME_SIZE_MAX));
  }

  /* hit 是 pickModel() 返回的表面命中 */
  placeOnModel(what, hit) {
    const zoneKey = zoneByNormal(hit.normal);
    const placed = { zone: zoneKey, point: hit.point.toArray(), normal: hit.normal.toArray() };
    let item;
    if (what.kind === 'image') {
      if (!this.images[what.id]) return;
      item = { type: 'image', imgId: what.id, scale: 1, rot: 0, flip: false, ...placed };
    } else if (what.kind === 'teamName') {
      const t = teamById(what.id);
      if (!t) return;
      // 队名就是一段普通的文字元素：放上之后照常改内容 / 颜色 / 描边
      item = { type: 'text', text: t.name, size: this.nameSize(t.name), scale: 1, rot: 0, color: 'auto', stroke: false, ...placed };
    } else {
      item = { type: 'logo', teamId: what.id, scale: 1, rot: 0, flip: false, ...placed };
    }
    this.design.zones[zoneKey].items.push(item);
    this.setPlacing(null);
    this.syncPainter();
    this.select(zoneKey, item);
    this.commit();
    this.toast(`已放置${this.placingLabel(what)}，拖动可调整位置`);
  }

  /* 拖动元素：锚点跟着指针底下的表面走。拖到别的区（比如从正面拖到袖子）时归属也跟着改 */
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
    this.painter.repaintItem(sel.item);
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
    // 清单顺序（图层）变了：与它重叠的元素要按新顺序重画
    this.syncPainter();
    this.painter.repaintItem(sel.item);
    this.commit();
  }

  /* 从设计里拿掉一个元素：贴图上它的图案和选中框一起清掉。之后要 syncPainter() */
  removeItem(item) {
    const arr = this.design.zones[item.zone]?.items;
    if (arr) arr.splice(arr.indexOf(item), 1);
    if (this.selected?.item === item) {
      this.selected = null;
      this.painter.selected = null;
    }
    this.painter.dropItem(item);
  }

  deleteSelected() {
    const sel = this.selected;
    if (!sel) return;
    this.removeItem(sel.item);
    this.syncPainter();
    this.commit();
  }

  /* 加一段自定义文字，落在当前视角正对的位置 */
  addText(str) {
    if (this.notReady()) return;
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
  }

  /* 预设元素的尺寸是按印花区像素定的（徽章宽度、字号……）：贴到模型上时按同一个比例缩放 */
  fitPreset(items, fit) {
    return items.map(it => ({
      ...it,
      scale: (it.scale || 1) * fit,
      size: it.size ? it.size * fit : undefined,
    }));
  }

  /* 套用一套预设：各区的元素按「印花区 → 模型」的比例缩放，再钉到正 / 背面上 */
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
    if (this.notReady()) return;
    const make = PRESETS[key];
    if (!make) return;
    if (!presetTeams().length) { this.toast('队徽库里没有战队，没法套用预设'); return; }
    this.placePreset(make());
    this.commit();
    const name = PRESET_LIST.find(p => p.key === key)?.name || key;
    this.toast(`已应用预设 ${key} · ${name}，可继续手动微调`);
  }

  clearAll() {
    if (this.notReady()) return;
    this.select(null);
    for (const k of ZONE_KEYS) this.design.zones[k].items = [];
    this.painter.clear();
    this.syncPainter();
    this.commit();
  }

  /* ========== 自定义图片 ========== */

  /* 卫衣上有几处元素用到了图片库里的这张图（界面上删图前提示用） */
  imageUsage(id) {
    return this.modelItems().filter(it => it.type === 'image' && it.imgId === id).length;
  }

  /* 往图片库里加一个图片文件，resolve 新条目的 id；读不了、或本地存档放不下时 resolve null */
  async addImage(file) {
    if (this.notReady()) return null;
    const entry = await imageFromFile(file);
    if (this._disposed) return null;
    if (!entry) { this.toast(`「${file.name}」读不出来，换一张图片试试`); return null; }
    const id = 'img' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const images = { ...this.images, [id]: entry };
    this.images = images;
    // 马上试写一次存档：图片是跟着存档存在浏览器本地的，放不下就不收这张图，免得用户以为已经存下了
    if (!this.save()) {
      delete images[id];
      this.toast('浏览器本地存储放不下这张图片：换一张小一点的，或者先删掉几张已添加的图片');
      return null;
    }
    this.notify();
    return id;
  }

  /* 从图片库里删掉一张图，卫衣上用到它的元素一起删掉 */
  removeImage(id) {
    if (!this.images[id]) return;
    for (const it of this.modelItems()) {
      if (it.type === 'image' && it.imgId === id) this.removeItem(it);
    }
    if (this.placing?.kind === 'image' && this.placing.id === id) this.placing = null;
    const images = { ...this.images };
    delete images[id];
    this.images = images;
    this.syncPainter();
    this.commit();
  }

  /* 图片文件拖进窗口：加进图片库，并放在松手的位置（at 是视口里的屏幕坐标；没给就只是加进图片库） */
  async dropImage(file, at) {
    if (this.notReady()) return;
    // 先按松手的位置算好落点：读图要等一会儿，这期间卫衣可能还在自动转
    const hit = at ? this.pickModel(at.x, at.y)?.hit : null;
    const id = await this.addImage(file);
    if (!id || this._disposed) return;
    if (hit) this.placeOnModel({ kind: 'image', id }, hit);
    else this.toast('图片已添加，点图片卡片上的「放置」放到卫衣上');
  }

  /* ========== 存档 / 读档 ========== */

  /* 写一次存档；本地空间不够（图片太大）返回 false */
  save() {
    this._saveTimer = null;
    // 模型没就绪时设计还没读档，写出去会把存档覆盖成空的
    if (this._disposed || this.loadState !== 'ready') return true;
    const images = {};
    for (const k in this.images) images[k] = { name: this.images[k].name, data: this.images[k].data };
    // mode 固定是 'model'：更早的内置模型存档没有这个值，读档时靠它区分（见 restoreSave）
    const ok = saveDesign({ v: 3, mode: 'model', color: this.design.color, zones: this.design.zones, images });
    if (!ok) this.toast('本地存档空间不足（图片太大），设计仍可用但不会自动保存');
    return ok;
  }

  /* 读档，返回是否读到了可用存档（格式见 core/storage.js） */
  restoreSave() {
    const data = loadSave();
    /* 更早的内置模型留下的存档：元素只有印花区坐标、没有锚点，搬不到真实模型上。提示一下，改用默认排版 */
    if (data && data.mode !== 'model') {
      this.toast('本地存档来自旧版的内置模型，没法搬到真实模型上，已换成默认排版');
      return false;
    }
    if (!(data && (data.v === 1 || data.v === 2 || data.v === 3))) return false;

    // 自定义图片库：数据先登记上（下面筛元素要用），图等解码完再补
    const savedImages = data.images || {};
    this.images = {};
    for (const id in savedImages) this.images[id] = { ...savedImages[id] };

    this.design.color = data.color || this.design.color;
    for (const k of ZONE_KEYS) {
      this.design.zones[k].items = [];
      for (const it of data.zones?.[k]?.items || []) {
        if (!it || !it.point) continue;
        if (it.type === 'text') { if (!it.text) continue; }
        else if (it.type === 'image') { if (!this.images[it.imgId]) continue; }   // 图已经不在图片库里，这个元素也画不出来
        else if (it.type === 'logo' && it.teamId) it.teamId = currentTeamId(it.teamId);   // 旧存档里的小写 id 换成现在的文件名
        else continue;
        this.design.zones[k].items.push(it);
      }
    }
    this.painter.contrast = contrastFor(this.design.color);
    for (const k of ZONE_KEYS) {
      for (const it of this.design.zones[k].items) {
        it.zone = k;
        this.snapToSurface(it);
      }
    }
    this.refreshAllZones();

    // 自定义图片逐张解码：解码完一张就把它在卫衣上的元素重画一遍；存档里坏掉的图连同用到它的元素一起拿掉
    for (const id in savedImages) {
      imageFromData(savedImages[id]).then(entry => {
        if (this._disposed) return;
        if (!entry) { this.removeImage(id); return; }
        this.images = { ...this.images, [id]: entry };
        this.pictureReady(this.painter.picKey({ type: 'image', imgId: id }));
        this.notify();
      });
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
    if (this.notReady()) return;
    const sel = this.selected;
    if (sel) {   // 重画一遍选中的元素，这回不带选中框
      this.painter.showSelection = false;
      this.painter.repaintItem(sel.item);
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
    if (sel) {   // 选中框画回来
      this.painter.showSelection = true;
      this.painter.repaintItem(sel.item);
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
      state: d.design,
      camera: d.camera,
      orbit: d.orbit,
      get loadState() { return d.loadState; },
      get modelMeshes() { return d.modelMeshes; },
      get surface() { return d.surface; },
      get painter() { return d.painter; },
      modelRoot: () => d.modelRoot,
    };
  }
}
