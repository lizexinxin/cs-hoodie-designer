import * as THREE from 'three';

/**
 * 半径场：把模型顶点按（方位角 φ, 高度 y）分桶，记录每桶离中轴最远的半径。
 * 贴花顶点按它取样，就能贴着布面起伏（褶皱 / 落肩 / 袖子隆起）走。
 */
export function buildRadiusField(modelMeshes, box) {
  const PB = 96, YB = 80;
  const data = new Float32Array(PB * YB);
  const v = new THREE.Vector3();
  const H = Math.max(box.max.y - box.min.y, 1e-4);
  for (const m of modelMeshes) {
    if (/stitches/i.test(m.name || '')) continue;
    m.updateMatrixWorld(true);
    const pa = m.geometry.attributes.position;
    for (let k = 0; k < pa.count; k++) {
      v.fromBufferAttribute(pa, k).applyMatrix4(m.matrixWorld);
      const r = Math.hypot(v.x, v.z);
      if (r < 1e-4) continue;
      let phi = Math.atan2(v.x, v.z); // -π..π
      let pb = Math.floor((phi + Math.PI) / (Math.PI * 2) * PB) % PB;
      let yb = Math.floor((v.y - box.min.y) / H * YB);
      if (yb < 0) yb = 0; else if (yb >= YB) yb = YB - 1;
      const idx = pb * YB + yb;
      if (r > data[idx]) data[idx] = r;
    }
  }
  return { PB, YB, minY: box.min.y, maxY: box.max.y, data };
}

export function fieldRadius(field, phi, y) {
  if (!field) return 0;
  const { PB, YB, minY, maxY, data } = field;
  const H = Math.max(maxY - minY, 1e-4);
  const uf = ((phi % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI * 2) * PB;
  const vf = Math.min(Math.max((y - minY) / H, 0), 0.999) * YB;
  const i0 = Math.floor(uf) % PB, i1 = (i0 + 1) % PB;
  const j0 = Math.min(Math.floor(vf), YB - 1), j1 = Math.min(j0 + 1, YB - 1);
  const fu = uf - Math.floor(uf), fv = vf - Math.floor(vf);
  const a = data[i0 * YB + j0], b = data[i1 * YB + j0];
  const c = data[i0 * YB + j1], d = data[i1 * YB + j1];
  return a + (b - a) * fu + (c - a) * fv + (a - b - c + d) * fu * fv;
}

/**
 * 贴花工厂：给设计里的一个元素生成贴花纹理和曲面网格。
 * 纹理按内容缓存；衣色变化（自动对比色要跟着变）或队徽换图后要 clearTextures()。
 */
export class DecalFactory {
  constructor(renderer, resolveImg) {
    this.renderer = renderer;
    this.resolveImg = resolveImg;
    this.cache = {};
  }

  /* 让缓存的纹理失效；prefix 只清对应的那一类（如 'logo:mouz'），不传则全清 */
  clearTextures(prefix = '') {
    for (const k in this.cache) if (k.startsWith(prefix)) delete this.cache[k];
  }

  texture(item, contrast) {
    let key, c;
    if (item.type === 'logo') {
      key = 'logo:' + item.teamId + (item.flip ? ':F' : '');
      if (this.cache[key]) return this.cache[key];
      const img = this.resolveImg(item.teamId);
      c = document.createElement('canvas');
      c.width = img.width || 256; c.height = img.height || 256;
      const g = c.getContext('2d');
      if (item.flip) { g.translate(c.width, 0); g.scale(-1, 1); }
      g.drawImage(img, 0, 0);
    } else {
      key = 'text:' + item.text + '|' + item.color + '|' + Math.round(item.size) + '|' +
        (item.stroke ? 1 : 0) + '|' + contrast;
      if (this.cache[key]) return this.cache[key];
      const font = `900 128px "Arial Black", Impact, "PingFang SC", sans-serif`;
      const meas = document.createElement('canvas').getContext('2d');
      meas.font = font;
      c = document.createElement('canvas');
      c.width = Math.max(Math.ceil(meas.measureText(item.text).width) + 60, 64);
      c.height = Math.ceil(128 * 1.45);
      const g = c.getContext('2d');
      g.font = font;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      if (item.stroke) {
        g.lineWidth = 128 * 0.10; g.lineJoin = 'round';
        g.strokeStyle = contrast;
        g.strokeText(item.text, c.width / 2, c.height / 2);
      }
      g.fillStyle = item.color === 'auto' ? contrast : item.color;
      g.fillText(item.text, c.width / 2, c.height / 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.cache[key] = tex;
    return tex;
  }

  /**
   * 曲面贴花：从模型轴心向贴花网格顶点逐点取真实表面半径（半径场），
   * 生成贴合布面的曲面贴片，外浮 0.045。item.zone 需在调用前设好。
   */
  build(item, { order, modelHeight, field, contrast }) {
    const tex = this.texture(item, contrast);
    const unit = modelHeight / 1500;
    let w, h;
    if (item.type === 'logo') {
      w = 210 * item.scale * unit;
      h = w * (tex.image.height || 1) / (tex.image.width || 1);
    } else {
      h = item.size * item.scale * unit;
      w = h * (tex.image.width || 1) / (tex.image.height || 1);
    }
    const p = new THREE.Vector3().fromArray(item.point);
    const nRaw = new THREE.Vector3().fromArray(item.normal);
    const n = new THREE.Vector3(nRaw.x, 0, nRaw.z);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    n.normalize();
    const phiC = Math.atan2(n.x, n.z);
    const rC = Math.max(Math.hypot(p.x, p.z), 0.15);
    const yC = p.y;
    const dPhi = w / rC;
    const N = 8, M = 10, lift = 0.045;
    // 顶点方向用"朝向贴花中心的水平方向"，保持贴片不随斜坡打转
    // 顶点竖直成行：贴花不随布面斜坡打转，行半径由半径场贴合布面
    const pos = [], uvs = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const y = yC + h * (0.5 - i / N);
      for (let j = 0; j <= M; j++) {
        const phi = phiC + dPhi * (j / M - 0.5);
        const dir = new THREE.Vector3(Math.sin(phi), 0, Math.cos(phi));
        const rad = Math.max(fieldRadius(field, phi, y), rC) + lift;
        pos.push(dir.x * rad, y, dir.z * rad);
        uvs.push(j / M, 1 - i / N);
      }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      const a = i * (M + 1) + j, b = a + 1, c = a + M + 1, d = c + 1;
      idx.push(a, d, b, a, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mat = new THREE.MeshPhysicalMaterial({
      map: tex, transparent: true, depthWrite: false,
      roughness: 0.88, metalness: 0, envMapIntensity: 0.25,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 10 + order;
    mesh.userData.item = item;
    mesh.userData.zone = item.zone;
    return mesh;
  }
}
