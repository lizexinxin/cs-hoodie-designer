import * as THREE from 'three';

const TEX_FONT = 256;          // 文字先按这个字号渲染成位图，再投到贴图上
const TEX_FONT_SPEC = `900 ${TEX_FONT}px "Arial Black", Impact, "PingFang SC", sans-serif`;
const TEX_PAD_X = 0.47;        // 文字位图左右合计留的边（字号的倍数）
const TEX_LINE_H = 1.45;       // 文字位图的行高（字号的倍数）
const PIC_BOX = 210;           // 队徽 / 自定义图片装进的方框边长（印花区像素；scale = 1 时）
const MAX_OVERLAY = 4096;      // 叠加层边长上限；实际跟材质底色贴图同尺寸（取 2 的幂）
const DEFAULT_OVERLAY = 1024;  // 材质没有贴图时的叠加层边长
const TILE = 64;               // 脏区按 tile 记：叠加层上 64×64 纹素
const TILE_SHIFT = 6;          // log2(TILE)
const PAD = 4;                 // 画完向外扩几个纹素，填满 UV 岛之间的缝
const COS_LIMIT = 0.25;        // 面法线与投影轴夹角超过约 75° 的面不印（太斜会被拉丝）
const DEPTH_BEHIND = 0.35;     // 锚点后面这么远以内的面才参与（再往里是内衬、身体另一面）
const DEPTH_FRONT = 0.6;       // 锚点前面这么远以内的面才参与（袖子、帽子会挡在锚点前面）
const Z_N = 256;               // 深度缓冲：投影框长边方向的格数
const MAX_IMG_CACHE = 48;      // 元素位图缓存条数上限（改文字会不断产生新的位图）
const SELECT_RGBA = [0x4d, 0xa3, 0xff];   // 选中框颜色
const DASH_DUTY = 12 / 21;     // 选中框虚线：12 画 / 9 空

/* 把边长压到不超过 limit 的 2 的幂（WebGL1 下非 2 的幂的贴图不能生成 mipmap） */
const potBelow = (n, limit) => 2 ** Math.floor(Math.log2(Math.min(Math.max(n, 2), limit)));

function insertSorted(arr, v) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1; else hi = mid;
  }
  arr.splice(lo, 0, v);
}

/* 容量不够时翻倍 */
function grow(arr, Type) {
  const next = new Type(arr.length * 2);
  next.set(arr);
  return next;
}

/* tile 下标去重并升序 */
function uniqSorted(tiles) {
  const sorted = Int32Array.from(tiles);
  sorted.sort();
  const uniq = new Int32Array(sorted.length);
  let m = 0;
  for (let q = 0; q < sorted.length; q++) if (m === 0 || uniq[m - 1] !== sorted[q]) uniq[m++] = sorted[q];
  return uniq.subarray(0, m);
}

/* 把一张图（canvas / img）读成 RGBA 像素；超过 maxSide 的先缩小，采样用不了那么大 */
function pixelsOf(source, maxSide) {
  const sw = source.width || source.naturalWidth || 256, sh = source.height || source.naturalHeight || 256;
  const k = Math.min(1, maxSide / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.max(2, Math.round(sw * k));
  c.height = Math.max(2, Math.round(sh * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(source, 0, 0, c.width, c.height);
  return { data: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
}

/**
 * 纹理画笔（设计器的印花系统）：把队徽 / 文字直接画进模型的 UV 贴图，
 * 而不是在衣服外面另贴一层悬浮的网格。
 *
 * 每个元素是一个正交投影——以锚点为中心、沿锚点处的表面法线看过去：
 *   1. 用表面索引找出投影框盖住的面（surface.query），筛掉太斜的；
 *   2. 沿投影方向做一遍深度缓冲，知道每个位置最外面的是哪层布（口袋盖住衣身、帽子盖住后背）；
 *   3. 逐面在 UV 空间光栅化：每个纹素算出对应的投影坐标，取图上的颜色，
 *      只画在最外面那层布上。结果编译成一份「绘制清单」：写到哪些纹素、写什么颜色。
 * 叠加层是每个材质一张、与底色贴图对齐的 RGBA 贴图；材质着色器在「底色 × 衣色」之后
 * 按它的 alpha 盖上去——所以印花跟着布面起伏走，换衣色也不会把队徽染掉。
 *
 * 增量更新：叠加层按 tile 记着「哪些元素画进了这一块」。一个元素变了，先重新编译它的清单，
 * 再清掉并回放它新旧占到的 tile（连同同一块里的其它元素，按原顺序），最后把这块区域传显卡。
 * 模型的 UV 岛在图集里散得很开，一块印花的碎片会跟很多别的元素共用 tile，所以回放必须是纯拷贝。
 *
 * 画笔的内部状态记在 WeakMap 里，不往元素对象上挂属性（元素会被原样存进 localStorage）。
 */
export class TexturePainter {
  /**
   * @param renderer   用来上传贴图
   * @param surface    buildSurface() 的返回值
   * @param resolveImg 元素 → 要画的图（canvas 或 img）：队徽 / 自定义图片的图源
   */
  constructor(renderer, surface, resolveImg) {
    this.renderer = renderer;
    this.surface = surface;
    this.resolveImg = resolveImg;
    /* 尺寸单位：元素尺寸 = 像素值 × unit，和预设排版的 1024px 宽印花区等比例（210px 的徽章约占衣高一成） */
    const height = surface.box.getSize(new THREE.Vector3()).y;
    this.unit = height / 2048;
    const k = height / 1.76;
    this.lineW = 0.0035 * k;     // 选中框线宽
    this.margin = 0.009 * k;     // 选中框离图案的留白
    this.dashLen = 0.0087 * k;   // 选中框虚线段长（一段画 + 一段空）

    this.items = [];             // 绘制顺序：下标即图层序号
    this.ord = new Map();        // item → 下标
    this.state = new WeakMap();  // item → { fr, ops, tiles }
    this.overlays = [];          // 叠加层，按材质建；像素在第一次画到时才分配
    this.matOv = new Map();      // 材质 → 叠加层下标
    this.partOv = new Int16Array(surface.parts.length).fill(-1);   // 部件 → 叠加层下标；不能印花的部件为 -1
    this.tileItems = [];         // tile → 画进来的元素下标（升序）
    this.tileCount = 0;
    this.tileStamp = new Uint32Array(0);
    this.touched = new Uint8Array(0);   // 自上次整张上传以来传过显卡的 tile（整体重画时这些都要重传）
    this.imgCache = new Map();
    this.picVersion = {};        // 图源编号 → 版本号（图加载完 / 换了图后 +1，让缓存失效），编号见 picKey()
    this.uniforms = new Map();   // 材质 → 着色器里的叠加层贴图 uniform
    this.contrast = '#FFFFFF';   // 文字的自动对比色（深色衣用白，浅色衣用深灰）
    this.selected = null;        // 选中框画在这个元素上
    this.showSelection = true;   // 导出时关掉
    /* 外扩填充（dilate）是增量更新里最贵的一步。拖动过程中可以先把 skipFringe 置真，
       期间重画过的 tile 记在 stale 里，松手后调 restoreFringe() 一次性补上 */
    this.skipFringe = false;
    this.stale = new Set();

    /* 复用的中转数组 */
    this.queryOut = new Int32Array(surface.count);
    this._c = new Int32Array(1 << 12);
    this._s = new Float32Array(9 << 12);
    this._k = new Uint8Array(1 << 12);
    this._t = new Int32Array(256);
    this._stamp = 1;
    this._box = new THREE.Box3();
    this._pos = new THREE.Vector2();
    /* 局部上传时的中转：每一块的像素先拷成紧凑的一张小图，再整块拷进叠加层贴图 */
    this.scratch = null;
    this.scratchTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);

    /* 给能印花的材质接上叠加层 */
    this.emptyTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    this.emptyTex.colorSpace = THREE.SRGBColorSpace;
    this.emptyTex.needsUpdate = true;
    for (const [pi, p] of surface.parts.entries()) {
      if (p.paintable && p.material) p.paintable = this.attach(p.material, pi);
    }
  }

  /* ========== 材质 / 叠加层 ========== */

  /* 在材质的着色器里接上叠加层：片元颜色算完「底色 × 衣色」之后，按 alpha 把印花盖上去 */
  attach(mat, pi) {
    let k = this.matOv.get(mat);
    if (k === undefined) {
      k = this.overlays.length;
      this.matOv.set(mat, k);
      this.overlays.push({ mat, w: 0, h: 0, tw: 0, th: 0, base: 0, data: null, cover: null, tex: null, uploaded: false });
      const prev = mat.onBeforeCompile;
      mat.onBeforeCompile = (shader, r) => {
        prev.call(mat, shader, r);
        const u = { value: this.overlays[k].tex || this.emptyTex };
        this.uniforms.set(mat, u);
        shader.uniforms.paintMap = u;
        shader.vertexShader = shader.vertexShader
          .replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>\nvarying vec2 vPaintUv;')
          .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvPaintUv = uv;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <map_pars_fragment>',
            '#include <map_pars_fragment>\nvarying vec2 vPaintUv;\nuniform sampler2D paintMap;')
          .replace('#include <map_fragment>',
            '#include <map_fragment>\n\tvec4 painted = texture2D( paintMap, vPaintUv );\n' +
            '\tdiffuseColor.rgb = mix( diffuseColor.rgb, painted.rgb, painted.a );');
      };
      mat.needsUpdate = true;
    }
    this.partOv[pi] = k;
    return true;
  }

  /* 取某材质的叠加层，第一次用到时创建：与底色贴图同尺寸，v 向下，与 glTF 的 UV 约定一致 */
  overlay(k) {
    const ov = this.overlays[k];
    if (ov.data) return ov;
    const img = ov.mat.map?.image;
    ov.w = potBelow(img?.width || DEFAULT_OVERLAY, MAX_OVERLAY);
    ov.h = potBelow(img?.height || DEFAULT_OVERLAY, MAX_OVERLAY);
    ov.tw = ov.w / TILE;
    ov.th = ov.h / TILE;
    ov.data = new Uint8Array(ov.w * ov.h * 4);
    ov.cover = this.buildCover(ov.w, ov.h, k);
    ov.tex = new THREE.DataTexture(ov.data, ov.w, ov.h, THREE.RGBAFormat);
    ov.tex.colorSpace = THREE.SRGBColorSpace;
    ov.tex.magFilter = THREE.LinearFilter;
    ov.tex.minFilter = THREE.LinearMipmapLinearFilter;
    ov.tex.generateMipmaps = true;
    ov.tex.needsUpdate = true;
    ov.base = this.tileCount;
    this.tileCount += ov.tw * ov.th;
    this.tileItems.length = this.tileCount;
    if (this.touched.length < this.tileCount) this.touched = new Uint8Array(this.tileCount);
    if (this.tileStamp.length < this.tileCount) {
      const fresh = new Uint32Array(this.tileCount);   // 保留旧 stamp：正在进行的投影不会因此记重 tile
      fresh.set(this.tileStamp);
      this.tileStamp = fresh;
    }
    const u = this.uniforms.get(ov.mat);
    if (u) u.value = ov.tex;
    return ov;
  }

  /* 哪些纹素落在模型的面上（cover[i] = 1）。外扩填充只填面以外的缝，图案边缘不会被撑大 */
  buildCover(w, h, ovIndex) {
    const cover = new Uint8Array(w * h);
    const { triUV, recPart } = this.surface;
    const mine = this.partOv;
    for (let r = 0; r < this.surface.count; r++) {
      if (mine[recPart[r]] !== ovIndex) continue;
      const o = r * 6;
      const U0 = triUV[o] * w, V0 = triUV[o + 1] * h, U1 = triUV[o + 2] * w, V1 = triUV[o + 3] * h, U2 = triUV[o + 4] * w, V2 = triUV[o + 5] * h;
      const area = (U1 - U0) * (V2 - V0) - (U2 - U0) * (V1 - V0);
      if (-1e-6 < area && area < 1e-6) continue;
      const ia = 1 / area;
      const x0 = Math.max(0, Math.floor(Math.min(U0, U1, U2))), x1 = Math.min(w, Math.ceil(Math.max(U0, U1, U2)));
      const y0 = Math.max(0, Math.floor(Math.min(V0, V1, V2))), y1 = Math.min(h, Math.ceil(Math.max(V0, V1, V2)));
      for (let y = y0; y < y1; y++) {
        const cy = y + 0.5;
        for (let x = x0; x < x1; x++) {
          const cx = x + 0.5;
          const w0 = ((U1 - cx) * (V2 - cy) - (U2 - cx) * (V1 - cy)) * ia;
          if (w0 < 0) continue;
          const w1 = ((U2 - cx) * (V0 - cy) - (U0 - cx) * (V2 - cy)) * ia;
          if (w1 < 0 || 1 - w0 - w1 < 0) continue;
          cover[y * w + x] = 1;
        }
      }
    }
    return cover;
  }

  /* 把若干块矩形区域（闭区间 [x0, y0, x1, y1]）传显卡，最后统一重新生成一次 mipmap。
     模型的 UV 岛在图集里很分散，一块印花的脏区是几十个互不相邻的小块——按块传比传包围盒小两个数量级。
     局部更新走 renderer.copyTextureToTexture()：贴图的绑定 / 解绑由它管。
     （initTexture() 返回时贴图是解绑着的，之后自己调 gl.texSubImage2D 传不上去。） */
  upload(ov, rects) {
    if (!rects.length) return;
    const whole = rects.length === 1 && rects[0][2] - rects[0][0] + 1 === ov.w && rects[0][3] - rects[0][1] + 1 === ov.h;
    if (!ov.uploaded || whole) {   // 第一次 / 整张：交给 three.js 整张上传
      ov.uploaded = true;
      ov.tex.needsUpdate = true;
      this.renderer.initTexture(ov.tex);
      this.touched.fill(0, ov.base, ov.base + ov.tw * ov.th);   // 这张叠加层整个都是新的，不用再记哪些块传过
      return;
    }
    const mip = ov.tex.generateMipmaps;
    const src = this.scratchTex;
    rects.forEach(([x0, y0, x1, y1], i) => {
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (!this.scratch || this.scratch.length < w * h * 4) this.scratch = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        const s = ((y0 + y) * ov.w + x0) * 4;
        this.scratch.set(ov.data.subarray(s, s + w * 4), y * w * 4);
      }
      src.image = { data: this.scratch, width: w, height: h };
      ov.tex.generateMipmaps = mip && i === rects.length - 1;   // 每块都重建 mipmap 太浪费，跟最后一块一起
      this.renderer.copyTextureToTexture(this._pos.set(x0, y0), src, ov.tex, 0);
    });
    ov.tex.generateMipmaps = mip;
  }

  /* ========== 元素的位图 ========== */

  /* 图片类元素（队徽 / 自定义图片）的图源编号：'logo:<战队 id>' 或 'image:<图片 id>'。
     位图缓存和换图版本号都按它分：同一个队徽放了多处，只采样一次 */
  picKey(item) {
    return item.type + ':' + (item.teamId ?? item.imgId);
  }

  /* 元素的 RGBA 像素图（缓存）：队徽 / 自定义图片取图片库里的图，文字先渲染成位图 */
  image(item) {
    let key;
    if (item.type === 'text') key = 'text:' + [item.text, item.color, item.stroke ? 1 : 0, this.contrast].join('|');
    else key = this.picKey(item) + ':' + (this.picVersion[this.picKey(item)] || 0);
    let img = this.imgCache.get(key);
    if (!img) {
      if (this.imgCache.size >= MAX_IMG_CACHE) this.imgCache.clear();
      img = item.type === 'text' ? this.renderText(item) : pixelsOf(this.resolveImg(item), 1024);
      this.imgCache.set(key, img);
    }
    return img;
  }

  renderText(item) {
    const c = document.createElement('canvas');
    c.width = Math.max(Math.ceil(this.measureText(item.text).width + TEX_FONT * TEX_PAD_X), 64);
    c.height = Math.ceil(TEX_FONT * TEX_LINE_H);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.font = TEX_FONT_SPEC;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (item.stroke) {
      g.lineWidth = TEX_FONT * 0.10; g.lineJoin = 'round';
      g.strokeStyle = this.contrast;
      g.strokeText(item.text, c.width / 2, c.height / 2);
    }
    g.fillStyle = item.color === 'auto' ? this.contrast : item.color;
    g.fillText(item.text, c.width / 2, c.height / 2);
    return { data: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  }

  /* 一段文字渲染成位图后的宽度（TEX_FONT 字号下，含左右留的边） */
  measureText(text) {
    const g = this._meas || (this._meas = document.createElement('canvas').getContext('2d'));
    g.font = TEX_FONT_SPEC;
    return g.measureText(text);
  }

  /* 文字位图的宽高比（与 renderText 同一套版式）。文字元素的宽度 = 字号 × scale × TEX_LINE_H × 这个值，
     给外部按目标宽度定字号用 */
  textAspect(text) {
    return (this.measureText(text).width + TEX_FONT * TEX_PAD_X) / Math.ceil(TEX_FONT * TEX_LINE_H);
  }

  /* 一张图换了内容（加载完 / 被替换）：让它的像素图缓存失效，之后要重画用到它的元素 */
  invalidate(key) {
    const old = this.picVersion[key] || 0;
    this.imgCache.delete(key + ':' + old);
    this.picVersion[key] = old + 1;
  }

  /* ========== 投影 ========== */

  /* 元素的投影框（模型单位）：锚点、投影轴 ax/ay/az、right（水平）与 up（图案的上方向）、图案宽高 */
  frame(item, img) {
    const sel = this.showSelection && this.selected === item;
    /* 队徽 / 自定义图片装进边长 210 × scale 的方框（210px 是印花区里的默认徽章宽度），长宽比不变；
       文字按字号定尺寸（位图高度 = 1.45 倍字号） */
    const unit = this.unit;
    const pic = item.type !== 'text';
    const box = PIC_BOX * item.scale * unit;
    const h = pic ? box * Math.min(1, img.h / img.w) : item.size * item.scale * TEX_LINE_H * unit;
    const w = pic ? box * Math.min(1, img.w / img.h) : h * img.w / img.h;
    const [px, py, pz] = item.point;
    const [nx, ny, nz] = item.normal;
    /* 投影轴：表面法线，但把竖直分量压掉七成——印花是给人正面看的，
       落在肩 / 帽顶这种朝上的面时只会被压扁，不会整个摊平 */
    let ax = nx, ay = ny * 0.3, az = nz;
    let l = Math.hypot(ax, ay, az);
    if (l < 1e-6) { ax = 0; ay = 0; az = 1; l = 1; }
    ax /= l; ay /= l; az /= l;
    let hl = Math.hypot(ax, az);
    if (hl < 1e-3) {
      /* 法线接近竖直：改用「从模型中轴指向锚点」的方向 */
      const c = this.surface.box.getCenter(new THREE.Vector3());
      ax = px - c.x; az = pz - c.z;
      hl = Math.hypot(ax, az);
      if (hl < 1e-3) { ax = 0; az = 1; hl = 1; }
      ax /= hl; az /= hl; ay = 0; hl = 1;
    }
    /* right = 世界 up × 投影轴（保持水平），up = 投影轴 × right：从锚点外侧正对着看，图案不左右颠倒、文字头朝上 */
    const rx = az / hl, rz = -ax / hl;
    const ux = ay * rz, uy = az * rx - ax * rz, uz = -ay * rx;
    const rot = (item.rot || 0) * Math.PI / 180;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    /* 图案斜着占地方：投影框要罩住它转了之后的外接框，不然转出去的角不在框里、印不出来。
       选中框跟着图案转，它外扩的那一圈按对角方向算（没转的时候就是 margin） */
    const ac = Math.abs(cos), as = Math.abs(sin);
    const pad = sel ? this.margin * (ac + as) + this.lineW : 0;
    return {
      w, h, px, py, pz, ax, ay, az, rx, rz, ux, uy, uz,
      cos, sin, flip: !!item.flip, sel,
      HW: w / 2 + this.margin, HH: h / 2 + this.margin,      // 选中框的位置（图案自己坐标里的）
      HS: (w * ac + h * as) / 2 + pad,                        // 投影框：图案的外接框；选中时带外框
      HT: (w * as + h * ac) / 2 + pad,
    };
  }

  /* 算元素当前状态下的投影，并编译出绘制清单。返回 { fr, ops, tiles }，不碰叠加层 */
  prepare(item) {
    const img = this.image(item);
    const fr = this.frame(item, img);
    const { HS, HT, px, py, pz, ax, ay, az, rx, rz, ux, uy, uz } = fr;
    /* 投影框在世界坐标里的包围盒（深度方向只取锚点前后一段） */
    const dc = (DEPTH_FRONT - DEPTH_BEHIND) / 2, dd = (DEPTH_FRONT + DEPTH_BEHIND) / 2;
    const ex = Math.abs(rx) * HS + Math.abs(ux) * HT + Math.abs(ax) * dd;
    const ey = Math.abs(uy) * HT + Math.abs(ay) * dd;      // right 没有竖直分量
    const ez = Math.abs(rz) * HS + Math.abs(uz) * HT + Math.abs(az) * dd;
    const cx = px + ax * dc, cy = py + ay * dc, cz = pz + az * dc;
    const box = this._box;
    box.min.set(cx - ex, cy - ey, cz - ez);
    box.max.set(cx + ex, cy + ey, cz + ez);
    const nq = this.surface.query(box, this.queryOut);

    const { triPos, triUV, recPart } = this.surface;
    const out = this.queryOut;
    let c = this._c, s = this._s, k = this._k;
    let n = 0;
    for (let q = 0; q < nq; q++) {
      const r = out[q];
      const ovIndex = this.partOv[recPart[r]];
      if (ovIndex < 0) continue;        // 这个部件不能印花
      const o = r * 9, o6 = r * 6;
      const dx0 = triPos[o] - px, dy0 = triPos[o + 1] - py, dz0 = triPos[o + 2] - pz;
      const dx1 = triPos[o + 3] - px, dy1 = triPos[o + 4] - py, dz1 = triPos[o + 5] - pz;
      const dx2 = triPos[o + 6] - px, dy2 = triPos[o + 7] - py, dz2 = triPos[o + 8] - pz;
      const s0 = dx0 * rx + dz0 * rz, s1 = dx1 * rx + dz1 * rz, s2 = dx2 * rx + dz2 * rz;
      const t0 = dx0 * ux + dy0 * uy + dz0 * uz, t1 = dx1 * ux + dy1 * uy + dz1 * uz, t2 = dx2 * ux + dy2 * uy + dz2 * uz;
      const d0 = dx0 * ax + dy0 * ay + dz0 * az, d1 = dx1 * ax + dy1 * ay + dz1 * az, d2 = dx2 * ax + dy2 * ay + dz2 * az;
      if (Math.min(s0, s1, s2) > HS || Math.max(s0, s1, s2) < -HS) continue;
      if (Math.min(t0, t1, t2) > HT || Math.max(t0, t1, t2) < -HT) continue;
      if (Math.max(d0, d1, d2) < -DEPTH_BEHIND || Math.min(d0, d1, d2) > DEPTH_FRONT) continue;
      /* 面法线（几何法线，不分正反面）与投影轴的夹角 */
      const e1x = triPos[o + 3] - triPos[o], e1y = triPos[o + 4] - triPos[o + 1], e1z = triPos[o + 5] - triPos[o + 2];
      const e2x = triPos[o + 6] - triPos[o], e2y = triPos[o + 7] - triPos[o + 1], e2z = triPos[o + 8] - triPos[o + 2];
      const fnx = e1y * e2z - e1z * e2y, fny = e1z * e2x - e1x * e2z, fnz = e1x * e2y - e1y * e2x;
      if (Math.abs(fnx * ax + fny * ay + fnz * az) < COS_LIMIT * Math.sqrt(fnx * fnx + fny * fny + fnz * fnz)) continue;
      /* UV 整个落在贴图外面的面不印 */
      const ov = this.overlay(ovIndex);
      const umin = Math.min(triUV[o6], triUV[o6 + 2], triUV[o6 + 4]), umax = Math.max(triUV[o6], triUV[o6 + 2], triUV[o6 + 4]);
      const vmin = Math.min(triUV[o6 + 1], triUV[o6 + 3], triUV[o6 + 5]), vmax = Math.max(triUV[o6 + 1], triUV[o6 + 3], triUV[o6 + 5]);
      if (umax * ov.w <= 0 || umin * ov.w >= ov.w || vmax * ov.h <= 0 || vmin * ov.h >= ov.h) continue;
      if (n === c.length) { this._c = c = grow(c, Int32Array); this._s = s = grow(s, Float32Array); this._k = k = grow(k, Uint8Array); }
      c[n] = r; k[n] = ovIndex;
      s[n * 9] = s0; s[n * 9 + 1] = t0; s[n * 9 + 2] = d0;
      s[n * 9 + 3] = s1; s[n * 9 + 4] = t1; s[n * 9 + 5] = d1;
      s[n * 9 + 6] = s2; s[n * 9 + 7] = t2; s[n * 9 + 8] = d2;
      n++;
    }

    /* 深度缓冲：投影方向上每个位置最外面那层布的深度。网格约 256 × 256 格 */
    const cellZ = Math.max(HS, HT) * 2 / Z_N;
    const zw = Math.max(1, Math.ceil(HS * 2 / cellZ)), zh = Math.max(1, Math.ceil(HT * 2 / cellZ));
    const zbuf = new Float32Array(zw * zh).fill(-Infinity);
    for (let q = 0; q < n; q++) {
      const o9 = q * 9;
      const s0 = s[o9], t0 = s[o9 + 1], s1 = s[o9 + 3], t1 = s[o9 + 4], s2 = s[o9 + 6], t2 = s[o9 + 7];
      const e1s = s1 - s0, e1t = t1 - t0, e2s = s2 - s0, e2t = t2 - t0;
      const area = e1s * e2t - e1t * e2s;
      if (Math.abs(area) < 1e-12) continue;
      const sc = 1 / cellZ;
      const gx0 = (s0 + HS) * sc, gy0 = (t0 + HT) * sc, gx1 = (s1 + HS) * sc, gy1 = (t1 + HT) * sc, gx2 = (s2 + HS) * sc, gy2 = (t2 + HT) * sc;
      let x0 = Math.floor(Math.min(gx0, gx1, gx2)), x1 = Math.ceil(Math.max(gx0, gx1, gx2));
      let y0 = Math.floor(Math.min(gy0, gy1, gy2)), y1 = Math.ceil(Math.max(gy0, gy1, gy2));
      if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
      if (x1 > zw) x1 = zw; if (y1 > zh) y1 = zh;
      const ia = 1 / area, dBase = s[o9 + 2], d1 = s[o9 + 5] - dBase, d2 = s[o9 + 8] - dBase;
      for (let y = y0; y < y1; y++) {
        const cy = y + 0.5 - gy0;
        for (let x = x0; x < x1; x++) {
          const cx = x + 0.5 - gx0;
          const w1 = (cx * e2t - cy * e2s) * ia;
          if (w1 < 0) continue;
          const w2 = (e1s * cy - e1t * cx) * ia;
          if (w2 < 0 || w1 + w2 > 1) continue;
          const d = dBase + d1 * w1 + d2 * w2;
          const zi = y * zw + x;
          if (d > zbuf[zi]) zbuf[zi] = d;
        }
      }
    }

    const st = { fr, ops: new Map(), tiles: null };
    this.compile(st, img, c, s, k, n, zbuf, zw, zh, cellZ * 5.5);
    return st;
  }

  /* 把元素在当前投影下会写到的纹素编译成绘制清单：ops 是「tile → [纹素下标, 颜色, 纹素下标, 颜色 …]」，
     颜色按 RGBA 打包成一个 32 位整数。之后重画任何一块 tile 都只是按清单回放，不用再逐面光栅化 */
  compile(st, img, cands, std, cov, n, zbuf, zw, zh, eps) {
    const { fr } = st;
    const { HS, HT, w, h, cos, sin, flip, sel } = fr;
    const zsx = zw / (HS * 2), zsy = zh / (HT * 2);
    const triUV = this.surface.triUV;
    const iw = img.w, ih = img.h, src = img.data, iw1 = iw - 1, ih1 = ih - 1;
    const ops = st.ops;
    const outline = sel ? (SELECT_RGBA[0] | SELECT_RGBA[1] << 8 | SELECT_RGBA[2] << 16 | 0xff000000) : 0;
    /* 元素占到的 tile 按实际写到的纹素算，并向外扩 PAD（外扩填充会溢到相邻 tile）：
       被遮挡的面、图案的透明部分都不算，脏区跟着图案的实际形状走 */
    const stamp = ++this._stamp;
    let tiles = this._t, nt = 0;
    let W = 0, H = 0, tw = 0, th = 0, base = 0, lastOv = -1, lastTile = -1, list = null, mTx = -1, mTy = -1;
    for (let q = 0; q < n; q++) {
      const ovIndex = cov[q];
      if (ovIndex !== lastOv) {        // 换了一张叠加层：纹素 → tile 的换算跟着变
        const ov = this.overlays[ovIndex];
        W = ov.w; H = ov.h; tw = ov.tw; th = ov.th; base = ov.base;
        lastOv = ovIndex; lastTile = -1; mTx = -1;
      }
      const o6 = cands[q] * 6, o9 = q * 9;
      const U0 = triUV[o6] * W, V0 = triUV[o6 + 1] * H, U1 = triUV[o6 + 2] * W, V1 = triUV[o6 + 3] * H, U2 = triUV[o6 + 4] * W, V2 = triUV[o6 + 5] * H;
      const area = (U1 - U0) * (V2 - V0) - (U2 - U0) * (V1 - V0);
      if (-1e-6 < area && area < 1e-6) continue;      // 在 UV 里没有面积
      let bx0 = Math.floor(Math.min(U0, U1, U2)), bx1 = Math.ceil(Math.max(U0, U1, U2));
      let by0 = Math.floor(Math.min(V0, V1, V2)), by1 = Math.ceil(Math.max(V0, V1, V2));
      if (bx0 < 0) bx0 = 0; if (by0 < 0) by0 = 0;      // 一部分落在贴图外面的面，只画贴图里的那部分
      if (bx1 > W) bx1 = W; if (by1 > H) by1 = H;
      if (bx0 >= bx1 || by0 >= by1) continue;
      const ia = 1 / area;
      const s0 = std[o9], t0 = std[o9 + 1], d0 = std[o9 + 2];
      const s1 = std[o9 + 3], t1 = std[o9 + 4], d1 = std[o9 + 5];
      const s2 = std[o9 + 6], t2 = std[o9 + 7], d2 = std[o9 + 8];
      for (let y = by0; y < by1; y++) {
        const cy = y + 0.5, row = y * W, trow = base + (y >> TILE_SHIFT) * tw;
        for (let x = bx0; x < bx1; x++) {
          const cx = x + 0.5;
          const w0 = ((U1 - cx) * (V2 - cy) - (U2 - cx) * (V1 - cy)) * ia;
          if (w0 < 0) continue;
          const w1 = ((U2 - cx) * (V0 - cy) - (U0 - cx) * (V2 - cy)) * ia;
          if (w1 < 0) continue;
          const w2 = 1 - w0 - w1;
          if (w2 < 0) continue;
          const s = w0 * s0 + w1 * s1 + w2 * s2, t = w0 * t0 + w1 * t1 + w2 * t2;
          /* 深度：取这一格最外面那层的深度，容差之内才算露在外面（口袋、帽子挡住的里层不印） */
          let zi = ((t + HT) * zsy) | 0;
          if (zi >= zh) zi = zh - 1; else if (zi < 0) zi = 0;
          let zj = ((s + HS) * zsx) | 0;
          if (zj >= zw) zj = zw - 1; else if (zj < 0) zj = 0;
          if (w0 * d0 + w1 * d1 + w2 * d2 < zbuf[zi * zw + zj] - eps) continue;
          /* 投影坐标 → 图上位置（canvas 约定：x 向右、y 向下、角度顺时针） */
          const T = -t;
          let lx = s * cos + T * sin, ly = T * cos - s * sin;
          if (flip) lx = -lx;
          const iu = lx / w + 0.5, iv = ly / h + 0.5;
          let color;
          if (iu < 0 || iu >= 1 || iv < 0 || iv >= 1) {
            /* 图以外：只有选中框的虚线段 */
            if (!sel || !this.onOutline(lx, ly, fr)) continue;
            color = outline;
          } else {
            /* 双线性取样，按预乘 alpha 插值（边缘不会掺进透明像素的黑色） */
            const fx = iu * iw1, fy = iv * ih1;
            const xi = fx | 0, yi = fy | 0, tx = fx - xi, ty = fy - yi;
            const q00 = (yi * iw + xi) * 4, q10 = q00 + 4, q01 = q00 + iw * 4, q11 = q01 + 4;
            const b0 = (1 - tx) * (1 - ty), b1 = tx * (1 - ty), b2 = (1 - tx) * ty, b3 = tx * ty;
            const a00 = src[q00 + 3], a10 = src[q10 + 3], a01 = src[q01 + 3], a11 = src[q11 + 3];
            const a = a00 * b0 + a10 * b1 + a01 * b2 + a11 * b3;
            if (a < 1) {
              if (!sel || !this.onOutline(lx, ly, fr)) continue;
              color = outline;
            } else {
              const inv = 1 / a;
              color = ((src[q00] * a00 * b0 + src[q10] * a10 * b1 + src[q01] * a01 * b2 + src[q11] * a11 * b3) * inv + 0.5 | 0)
                | (((src[q00 + 1] * a00 * b0 + src[q10 + 1] * a10 * b1 + src[q01 + 1] * a01 * b2 + src[q11 + 1] * a11 * b3) * inv + 0.5 | 0) << 8)
                | (((src[q00 + 2] * a00 * b0 + src[q10 + 2] * a10 * b1 + src[q01 + 2] * a01 * b2 + src[q11 + 2] * a11 * b3) * inv + 0.5 | 0) << 16)
                | ((a > 255 ? 255 : a + 0.5 | 0) << 24);
            }
          }
          const tx = x >> TILE_SHIFT, ty = y >> TILE_SHIFT, tile = trow + tx;
          if (tile !== lastTile) {
            list = ops.get(tile);
            if (!list) ops.set(tile, list = []);
            lastTile = tile;
          }
          list.push(row + x, color);
          /* 离 tile 边界不到 PAD 的纹素，它的外扩会进相邻 tile */
          const ox = x - (tx << TILE_SHIFT), oy = y - (ty << TILE_SHIFT);
          if (tx !== mTx || ty !== mTy || ox < PAD || ox >= TILE - PAD || oy < PAD || oy >= TILE - PAD) {
            mTx = tx; mTy = ty;
            const ax = Math.max(0, tx - (ox < PAD ? 1 : 0)), bx = Math.min(tw - 1, tx + (ox >= TILE - PAD ? 1 : 0));
            const ay = Math.max(0, ty - (oy < PAD ? 1 : 0)), by = Math.min(th - 1, ty + (oy >= TILE - PAD ? 1 : 0));
            for (let yy = ay; yy <= by; yy++) {
              for (let xx = ax; xx <= bx; xx++) {
                const id = base + yy * tw + xx;
                if (this.tileStamp[id] === stamp) continue;
                this.tileStamp[id] = stamp;
                if (nt === tiles.length) this._t = tiles = grow(tiles, Int32Array);
                tiles[nt++] = id;
              }
            }
          }
        }
      }
    }
    const sorted = tiles.subarray(0, nt);
    sorted.sort();
    const uniq = new Int32Array(nt);
    let m = 0;
    for (let q = 0; q < nt; q++) if (m === 0 || uniq[m - 1] !== sorted[q]) uniq[m++] = sorted[q];
    st.tiles = uniq.subarray(0, m);
  }

  /* 图案坐标 (lx, ly)（投影坐标转回图案自己的朝向之后，x 向右、y 向下）是否落在选中框的实线段上。
     框跟着图案一起转，在图案外扩 margin 处 */
  onOutline(lx, ly, fr) {
    const qx = Math.abs(lx) - fr.HW, qy = Math.abs(ly) - fr.HH;
    if (qx <= 0 && qy <= 0) return false;
    const dist = qx > 0 && qy > 0 ? Math.sqrt(qx * qx + qy * qy) : Math.max(qx, qy);
    if (dist > this.lineW) return false;
    /* 沿边界的周长位置（从左上角起顺时针），用来排虚线 */
    const { HW, HH } = fr;
    let pos;
    if (qx > qy) {
      const y = Math.max(-HH, Math.min(HH, ly));
      pos = lx > 0 ? 2 * HW + (y + HH) : 4 * HW + 2 * HH + (HH - y);
    } else {
      const x = Math.max(-HW, Math.min(HW, lx));
      pos = ly > 0 ? 2 * HW + 2 * HH + (HW - x) : x + HW;
    }
    return (pos / this.dashLen) % 1 < DASH_DUTY;
  }

  /* 按清单把纹素写进叠加层的像素。不透明直接写；半透明叠在已有颜色上（非预乘 alpha 的 over） */
  replay(list, data) {
    for (let q = 0; q < list.length; q += 2) {
      const o = list[q] * 4, color = list[q + 1], a = color >>> 24;
      if (a === 255 || data[o + 3] === 0) {
        data[o] = color & 255; data[o + 1] = color >>> 8 & 255; data[o + 2] = color >>> 16 & 255; data[o + 3] = a;
      } else if (a !== 0) {
        const A = a / 255, O = data[o + 3] / 255, na = A + O * (1 - A);
        data[o] = ((color & 255) * A + data[o] * O * (1 - A)) / na;
        data[o + 1] = ((color >>> 8 & 255) * A + data[o + 1] * O * (1 - A)) / na;
        data[o + 2] = ((color >>> 16 & 255) * A + data[o + 2] * O * (1 - A)) / na;
        data[o + 3] = na * 255;
      }
    }
  }

  /* 只填面以外的纹素（cover 为 0），图案在面上的大小不变。
     在 [x0, x1] × [y0, y1] 里找最近的有色纹素，但只往 [ax0, ax1] × [ay0, ay1] 里落笔：
     查找范围比落笔范围大一圈，结果才不会随条带怎么切而变 */
  dilate(ov, x0, y0, x1, y1, ax0, ay0, ax1, ay1) {
    const w = x1 - x0 + 1, h = y1 - y0 + 1, n = w * h;
    if (!this.dist || this.dist.length < n) {
      this.dist = new Float32Array(n);
      this.near = new Int32Array(n);
    }
    const dist = this.dist, near = this.near, data = ov.data, W = ov.w, cover = ov.cover;
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        const p = (y0 + y) * W + x0 + x, o = p * 4;
        /* 只有「面上、且画了颜色」的纹素是来源：缝里原先扩出来的不算，扩多远才不会随操作历史变 */
        if (data[o + 3] && cover[p]) { dist[i] = 0; near[i] = o; } else { dist[i] = 1e9; near[i] = -1; }
      }
    }
    /* 两遍松弛（倒角距离变换）：前向看左上 / 上 / 右上 / 左，后向看右下 / 下 / 左下 / 右。邻距 3，斜向 4 */
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (dist[i] === 0) continue;
        let d = dist[i], src = near[i];
        if (x > 0 && dist[i - 1] + 3 < d) { d = dist[i - 1] + 3; src = near[i - 1]; }
        if (y > 0) {
          if (dist[i - w] + 3 < d) { d = dist[i - w] + 3; src = near[i - w]; }
          if (x > 0 && dist[i - w - 1] + 4 < d) { d = dist[i - w - 1] + 4; src = near[i - w - 1]; }
          if (x < w - 1 && dist[i - w + 1] + 4 < d) { d = dist[i - w + 1] + 4; src = near[i - w + 1]; }
        }
        dist[i] = d; near[i] = src;
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        if (dist[i] === 0) continue;
        let d = dist[i], src = near[i];
        if (x < w - 1 && dist[i + 1] + 3 < d) { d = dist[i + 1] + 3; src = near[i + 1]; }
        if (y < h - 1) {
          if (dist[i + w] + 3 < d) { d = dist[i + w] + 3; src = near[i + w]; }
          if (x < w - 1 && dist[i + w + 1] + 4 < d) { d = dist[i + w + 1] + 4; src = near[i + w + 1]; }
          if (x > 0 && dist[i + w - 1] + 4 < d) { d = dist[i + w - 1] + 4; src = near[i + w - 1]; }
        }
        dist[i] = d; near[i] = src;
      }
    }
    const lim = PAD * 3, base = y0 * W + x0;
    const ry0 = Math.max(0, ay0 - y0), ry1 = Math.min(h - 1, ay1 - y0);
    const rx0 = Math.max(0, ax0 - x0), rx1 = Math.min(w - 1, ax1 - x0);
    for (let y = ry0; y <= ry1; y++) {
      const prow = base + y * W;
      for (let x = rx0; x <= rx1; x++) {
        const i = y * w + x;
        if (dist[i] <= 0 || dist[i] > lim) continue;
        const p = prow + x;
        if (cover[p]) continue;
        const o = p * 4, s = near[i];
        data[o] = data[s]; data[o + 1] = data[s + 1]; data[o + 2] = data[s + 2]; data[o + 3] = data[s + 3];
      }
    }
  }

  /* ========== 增量更新 ========== */

  /* tile → 所在的叠加层下标、它的纹素矩形 [x0, x1) × [y0, y1) */
  tileOf(t) {
    let k = this.overlays.length - 1;
    while (k > 0 && this.overlays[k].base > t) k--;
    const ov = this.overlays[k], local = t - ov.base, tx = local % ov.tw, ty = (local / ov.tw) | 0;
    return { k, ov, x0: tx * TILE, x1: Math.min(ov.w, (tx + 1) * TILE), y0: ty * TILE, y1: Math.min(ov.h, (ty + 1) * TILE) };
  }

  /* 重新准备一个元素（投影 / 清单 / 占的 tile / 各 tile 的元素清单），返回因此变脏的 tile。不碰叠加层的像素 */
  refresh(item) {
    const i = this.ord.get(item);
    if (i === undefined) return [];
    const st = this.prepare(item), old = this.state.get(item);
    this.state.set(item, st);
    const stamp = ++this._stamp, dirty = [];
    const touch = t => { if (this.tileStamp[t] !== stamp) { this.tileStamp[t] = stamp; dirty.push(t); } };
    if (old) {
      for (const t of old.tiles) {
        touch(t);
        if (!st.tiles.includes(t)) {
          const list = this.tileItems[t], at = list ? list.indexOf(i) : -1;
          if (at >= 0) list.splice(at, 1);
        }
      }
    }
    for (const t of st.tiles) {
      if (!old || !old.tiles.includes(t)) {
        insertSorted(this.tileItems[t] || (this.tileItems[t] = []), i);
        touch(t);
      }
    }
    return dirty;
  }

  /* 重画一批 tile：先清空，再按图层顺序回放每个 tile 里的元素，最后外扩并上传。
     同一个 tile 只能出现一次：回放两遍的话半透明的边缘会被叠两次 */
  recompose(tiles) {
    tiles = uniqSorted(tiles);
    if (this.skipFringe) for (const t of tiles) this.stale.add(t);
    for (const t of tiles) {
      const { ov, x0, x1, y0, y1 } = this.tileOf(t);
      for (let y = y0; y < y1; y++) {
        const a = (y * ov.w + x0) * 4;
        ov.data.fill(0, a, a + (x1 - x0) * 4);
      }
    }
    for (const t of tiles) {
      const list = this.tileItems[t];
      if (!list) continue;
      const data = this.overlays[this.tileOf(t).k].data;
      for (const i of list) {
        const ops = this.state.get(this.items[i])?.ops.get(t);
        if (ops) this.replay(ops, data);
      }
    }
    this.flush(tiles);
  }

  /* 一批脏 tile 收尾：每张叠加层里，同一行相邻的 tile 并成一条，各条外扩 PAD 做填充，按条上传 */
  flush(tiles) {
    if (!tiles.length) return;
    const byOv = new Map();
    for (const t of tiles) {
      this.touched[t] = 1;      // 显卡上这块有内容了：整体重画时要连它一起重传
      const k = this.tileOf(t).k;
      if (!byOv.has(k)) byOv.set(k, []);
      byOv.get(k).push(t - this.overlays[k].base);
    }
    for (const [k, local] of byOv) {
      const ov = this.overlays[k];
      local.sort((a, b) => a - b);
      const strips = [];
      for (let q = 0; q < local.length;) {
        const ty = (local[q] / ov.tw) | 0;
        let q1 = q;
        while (q1 + 1 < local.length && local[q1 + 1] === local[q1] + 1 && ((local[q1 + 1] / ov.tw) | 0) === ty) q1++;
        const ax = Math.max(0, (local[q] % ov.tw) * TILE - PAD), ay = Math.max(0, ty * TILE - PAD);
        const bx = Math.min(ov.w - 1, ((local[q1] % ov.tw) + 1) * TILE + PAD - 1), by = Math.min(ov.h - 1, (ty + 1) * TILE + PAD - 1);
        if (!this.skipFringe) this.dilate(ov, Math.max(0, ax - PAD), Math.max(0, ay - PAD), Math.min(ov.w - 1, bx + PAD), Math.min(ov.h - 1, by + PAD), ax, ay, bx, by);
        strips.push([ax, ay, bx, by]);
        q = q1 + 1;
      }
      this.upload(ov, strips);
    }
  }

  /* ========== 对外接口 ========== */

  /* 元素清单变了（增删 / 调序）：items 是按图层顺序排列、带 point 的元素 */
  setItems(items) {
    this.items = items;
    this.ord = new Map(items.map((it, i) => [it, i]));
    this.tileItems = new Array(this.tileCount);
    items.forEach((it, i) => {
      const st = this.state.get(it);
      if (st) for (const t of st.tiles) (this.tileItems[t] || (this.tileItems[t] = [])).push(i);
    });
  }

  /* 全部重画。内存是整张清空的，所以显卡上传过的 tile 都得重传：
     新元素没盖到的地方要擦掉，旧元素也已经不在清单里、没法按元素去查 */
  repaintAll() {
    const dirty = [];
    for (let t = 0; t < this.tileCount; t++) if (this.touched[t]) dirty.push(t);
    this.clear(false);
    this.items.forEach((item, i) => {
      const st = this.prepare(item);
      this.state.set(item, st);
      for (const t of st.tiles) { (this.tileItems[t] || (this.tileItems[t] = [])).push(i); dirty.push(t); }
    });
    for (const item of this.items) {
      for (const [t, ops] of this.state.get(item).ops) this.replay(ops, this.overlays[this.tileOf(t).k].data);
    }
    this.flush(uniqSorted(dirty));
  }

  /* 一个元素变了（位置 / 大小 / 旋转 / 文字内容 / 选中态……） */
  repaintItem(item) {
    this.recompose(this.refresh(item));
  }

  /* skipFringe 期间重画过的 tile 统一补一次外扩填充 */
  restoreFringe() {
    if (!this.stale.size) return;
    const tiles = [...this.stale];
    this.stale.clear();
    this.skipFringe = false;
    this.recompose(tiles);
  }

  /* 重画一组元素，合成一次上传（如某一区、换衣色后的文字、换了图的队徽）。
     脏 tile 由 recompose 统一去重：几个元素共用 tile 时各算各的会重复 */
  repaintItems(list) {
    let dirty = [];
    for (const it of list) if (this.ord.has(it)) dirty = dirty.concat(this.refresh(it));
    this.recompose(dirty);
  }

  /* 重画满足条件的元素，合成一次上传 */
  repaintWhere(pred) {
    this.repaintItems(this.items.filter(pred));
  }

  /* 把一个元素从清单里拿掉：先调这个把它占的 tile 重画一遍（其余元素按原顺序补回来），再 setItems(新清单) */
  dropItem(item) {
    const st = this.state.get(item), i = this.ord.get(item);
    this.state.delete(item);
    if (!st) return;
    for (const t of st.tiles) {
      const list = this.tileItems[t], at = list ? list.indexOf(i) : -1;
      if (at >= 0) list.splice(at, 1);
    }
    this.recompose([...st.tiles]);
  }

  /* 世界坐标的点是否落在这个元素的图案上（拾取用）。按图案转过之后的朝向算，
     图案四周多留一点可点范围，细的图案也好点中 */
  contains(item, p) {
    const f = this.state.get(item)?.fr;
    if (!f) return false;
    const dx = p.x - f.px, dy = p.y - f.py, dz = p.z - f.pz;
    const s = dx * f.rx + dz * f.rz;
    const t = dx * f.ux + dy * f.uy + dz * f.uz;
    const d = dx * f.ax + dy * f.ay + dz * f.az;
    const m = Math.max(0.006, Math.min(f.w, f.h) * 0.06);
    const T = -t;
    const lx = s * f.cos + T * f.sin, ly = T * f.cos - s * f.sin;
    return Math.abs(lx) <= f.w / 2 + m && Math.abs(ly) <= f.h / 2 + m && d >= -DEPTH_BEHIND && d <= DEPTH_FRONT;
  }

  /* 清空叠加层（upload 为真时同步到显卡）。调用后要重新 setItems / 重画 */
  clear(upload = true) {
    for (const ov of this.overlays) {
      if (!ov.data) continue;
      ov.data.fill();
      if (upload) this.upload(ov, [[0, 0, ov.w - 1, ov.h - 1]]);
    }
    this.state = new WeakMap();
    this.tileItems = new Array(this.tileCount);
  }

  dispose() {
    for (const ov of this.overlays) ov.tex?.dispose();
    this.emptyTex.dispose();
  }
}
