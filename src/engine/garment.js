import * as THREE from 'three';

/* 印花区贴图尺寸与默认徽章宽度（px） */
export const ZONE_CFG = {
  front:   { W: 1024, H: 1520, base: 210 },
  back:    { W: 1024, H: 1520, base: 210 },
  sleeveL: { W: 800,  H: 1080, base: 160 },
  sleeveR: { W: 800,  H: 1080, base: 160 },
};

/* ---------- 版型放样：截面轮廓 → 布面 ---------- */
const PROFILE = [ // 躯干横截面 [y, rx, rz]：oversized 落肩版，箱型衣身微收下摆
  [-0.900, 0.540, 0.415],
  [-0.550, 0.548, 0.420],
  [-0.200, 0.535, 0.410],
  [ 0.100, 0.518, 0.395],
  [ 0.300, 0.502, 0.380],
  [ 0.420, 0.492, 0.372],
  [ 0.500, 0.478, 0.360],
  [ 0.575, 0.400, 0.310],
  [ 0.625, 0.300, 0.258],
  [ 0.660, 0.240, 0.212],
];
function sectionAt(y) {
  const P = PROFILE;
  if (y <= P[0][0]) return { rx: P[0][1], rz: P[0][2] };
  for (let i = 0; i < P.length - 1; i++) {
    if (y <= P[i + 1][0]) {
      const f = (y - P[i][0]) / (P[i + 1][0] - P[i][0]);
      return { rx: P[i][1] + (P[i + 1][1] - P[i][1]) * f, rz: P[i][2] + (P[i + 1][2] - P[i][2]) * f };
    }
  }
  const L = P[P.length - 1];
  return { rx: L[1], rz: L[2] };
}
const SE_N = 2.6; // 超椭圆指数：2=椭圆，越大越"方"（更像布料的扁截面）
function sePoint(rx, rz, t) { // t=0 正前(+z)，t=π/2 右侧，t=π 背后
  const c = Math.cos(t), s = Math.sin(t);
  return new THREE.Vector3(
    rx * Math.sign(s) * Math.pow(Math.abs(s), 2 / SE_N), 0,
    rz * Math.sign(c) * Math.pow(Math.abs(c), 2 / SE_N));
}
function seNormal(rx, rz, t) { // 截面外法线（xz 平面，数值求导）
  const p2 = sePoint(rx, rz, t + 0.01), p0 = sePoint(rx, rz, t - 0.01);
  const tx = p2.x - p0.x, tz = p2.z - p0.z;
  const l = Math.hypot(tx, tz) || 1;
  return { nx: -tz / l, nz: tx / l };
}

/* ---------- 有机褶皱：确定性值噪声 fBm（不规则、不对称，像真布料） ---------- */
function hash2(i, j) {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(u, v) {
  const i = Math.floor(u), j = Math.floor(v);
  const fu = u - i, fv = v - j;
  const sm = x => x * x * (3 - 2 * x);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  const su = sm(fu), sv = sm(fv);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}
function fbm(u, v) {
  return vnoise(u, v) * 0.55 + vnoise(u * 2.3 + 7.1, v * 2.3 + 3.7) * 0.28 + vnoise(u * 5.1 + 13.3, v * 5.1 + 9.2) * 0.17;
}
function wrinkle(t, y) { // 衣身：低频大褶 + fBm 细褶，越靠下摆越明显
  const drape = THREE.MathUtils.clamp((-y + 0.30) / 1.15, 0, 1);
  const u = (t + Math.PI) / (Math.PI * 2) * 14;
  const v = (y + 0.90) / 1.56 * 16;
  const folds = (fbm(u, v) - 0.5) * 2;
  const ridge = Math.sin(t * 3 + (fbm(u * 0.5, v * 0.5) - 0.5) * 4.5);
  const waist = Math.exp(-Math.pow((y + 0.42) / 0.18, 2)) * (fbm(u * 0.8 + 5.3, 1.7) - 0.5) * 1.5;
  return (ridge * 0.5 + folds * 0.62 * (0.35 + 0.65 * drape) + waist * 0.55 * drape) * 0.017;
}
function sleeveWrinkle(u, th) { // 袖管：fBm 缓起伏
  const uu = u * 20, vv = (th + Math.PI) / (Math.PI * 2) * 12;
  return (fbm(uu + 21.7, vv + 8.4) - 0.5) * 0.024;
}

/** 把一串截面环放样成布面。closed = 环自身闭合（衣身/袖管），否则是条带（印花区） */
function loftGeometry(rings, closed) {
  const rows = rings.length, cols = rings[0].length;
  const jmax = closed ? cols : cols - 1;
  const pos = [], uvs = [], idx = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j <= jmax; j++) {
      const p = rings[i][j % cols];
      pos.push(p.x, p.y, p.z);
      uvs.push(j / jmax, i / (rows - 1));
    }
  }
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < jmax; j++) {
      const a = i * (jmax + 1) + j, b = a + 1, c = a + jmax + 1, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ---------- 袖子放样辅助 ---------- */
const smoothstep = u => u * u * (3 - 2 * u);
function sleeveFrame(curve, u) {
  const P = curve.getPointAt(u);
  const T = curve.getTangentAt(u).normalize();
  const U = new THREE.Vector3(P.x, 0, P.z).normalize();          // 朝外
  const V = new THREE.Vector3().crossVectors(T, U).normalize();  // 截面另一轴
  return { P, U, V, r: 0.235 - 0.10 * smoothstep(u) };
}
function sleeveRing(P, U, V, r, th, w = 0, rzK = 0.94) {
  const rr = r + w;
  return new THREE.Vector3(
    P.x + (U.x * Math.cos(th) + V.x * Math.sin(th) * rzK) * rr,
    P.y + (U.y * Math.cos(th) + V.y * Math.sin(th) * rzK) * rr,
    P.z + (U.z * Math.cos(th) + V.z * Math.sin(th) * rzK) * rr);
}

/* 正 / 背印花区：沿版型截面外扩，严丝合缝 */
const Z_Y_TOP = 0.50, Z_Y_BOT = -0.80, Z_TW = 0.83, Z_OFF = 0.007;
function garmentZoneRings(yTop, yBot, t0, t1) {
  const rings = [];
  for (let i = 0; i < 16; i++) {
    const y = yBot + (yTop - yBot) * (i / 15);
    const { rx, rz } = sectionAt(y);
    const ring = [];
    for (let j = 0; j < 26; j++) {
      const t = t0 + (t1 - t0) * (j / 25);
      const p = sePoint(rx, rz, t);
      const n = seNormal(rx, rz, t);
      const d = Z_OFF + wrinkle(t, y);
      ring.push(new THREE.Vector3(p.x + n.nx * d, y, p.z + n.nz * d));
    }
    rings.push(ring);
  }
  return rings;
}

/**
 * 程序化卫衣（没有真实模型时的内置版型）：
 * 版型截面放样出衣身和袖子，再加兜帽、罗纹、帽绳等细节。
 * 返回可挂进场景的 root，和 4 个印花区 zoneMeshes（贴在衣身上的 canvas 纹理条带）。
 */
export function buildProceduralGarment(renderer, fabric) {
  const root = new THREE.Group();
  const zoneMeshes = {};
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

  /* ---------- 印花区域（Zone） ---------- */
  function zoneMaterial(tex) {
    return new THREE.MeshPhysicalMaterial({
      map: tex, roughness: 0.94, metalness: 0,
      sheen: 0.55, sheenRoughness: 0.85,
      envMapIntensity: 0.72,
      bumpMap: fabric.knit(12, 9), bumpScale: 0.5,
      side: THREE.DoubleSide,
    });
  }
  function addZone(key, rings) {
    const { W, H, base } = ZONE_CFG[key];
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAnisotropy;
    const mesh = new THREE.Mesh(loftGeometry(rings, false), zoneMaterial(tex));
    if (!key.startsWith('sleeve')) mesh.receiveShadow = true;
    mesh.userData.zoneKey = key;
    root.add(mesh);
    zoneMeshes[key] = { key, mesh, canvas, ctx: canvas.getContext('2d'), tex, cfg: { W, H, base } };
  }

  /* 躯干：版型截面逐层放样 + 布料褶皱，领口内卷 */
  {
    const prof = [...PROFILE, [0.672, 0.220, 0.198], [0.660, 0.196, 0.178]];
    const rings = [];
    for (const [y, rx, rz] of prof) {
      const ring = [];
      for (let j = 0; j < 72; j++) {
        const t = -Math.PI + (j / 72) * Math.PI * 2;
        const p = sePoint(rx, rz, t);
        const n = seNormal(rx, rz, t);
        const d = wrinkle(t, y);
        ring.push(new THREE.Vector3(p.x + n.nx * d, y, p.z + n.nz * d));
      }
      rings.push(ring);
    }
    const torso = new THREE.Mesh(loftGeometry(rings, true), fabric.plainMat(0, fabric.knit(12, 9)));
    torso.castShadow = true; torso.receiveShadow = true;
    root.add(torso);
  }
  /* 下摆罗纹（跟随衣身褶皱） */
  {
    const rings = [];
    for (const y of [-0.895, -0.862, -0.832, -0.815]) {
      const { rx, rz } = sectionAt(y);
      const ring = [];
      for (let j = 0; j < 72; j++) {
        const t = -Math.PI + (j / 72) * Math.PI * 2;
        const p = sePoint(rx + 0.004, rz + 0.004, t);
        const n = seNormal(rx + 0.004, rz + 0.004, t);
        const d = wrinkle(t, y);
        ring.push(new THREE.Vector3(p.x + n.nx * d, y, p.z + n.nz * d));
      }
      rings.push(ring);
    }
    const hem = new THREE.Mesh(loftGeometry(rings, true), fabric.plainMat(0.05, fabric.rib(46, 2), 1.4));
    hem.castShadow = true; hem.receiveShadow = true;
    root.add(hem);
  }
  /* 兜帽：立起的"帽筒"——倾斜部分圆环（隧道开口朝前下）+ 暗色内衬 + 圆头收边 */
  {
    const R = 0.28, ARC = Math.PI * 2 * 0.72; // 环半径 / 弧长（大缺口=前胸 V 型开口）
    const hoodGrp = new THREE.Group();
    const inner = new THREE.Group();
    // 缺口（帽筒开口）转到环的 -Y 方向：缺口中心角 = ARC + gap/2
    inner.rotation.z = Math.PI * 1.5 - (ARC + (2 * Math.PI - ARC) / 2);
    const tubeGeo = new THREE.TorusGeometry(R, 0.175, 20, 64, ARC);
    { // 帽筒表面有机起伏（确定性 fBm）
      const pa = tubeGeo.attributes.position;
      for (let k = 0; k < pa.count; k++) {
        const x = pa.getX(k), y = pa.getY(k), z = pa.getZ(k);
        const n = (fbm(x * 9 + 2.2, y * 9 + z * 9 + 4.4) - 0.5) * 0.03;
        pa.setXYZ(k, x + n * 0.7, y + n, z + n * 0.7);
      }
      tubeGeo.computeVertexNormals();
    }
    const tubeOuter = new THREE.Mesh(tubeGeo, fabric.plainMat(0.03, fabric.knit(10, 8)));
    const tubeInner = new THREE.Mesh(
      new THREE.TorusGeometry(R, 0.140, 14, 48, ARC),
      new THREE.MeshStandardMaterial({ color: '#0f1013', roughness: 0.97, side: THREE.DoubleSide }));
    inner.add(tubeOuter, tubeInner);
    // 弧线两端加圆头（帽筒收进领口）
    const capMat = fabric.plainMat(0.03, fabric.knit(6, 6));
    for (const a of [0, ARC]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.168, 16, 12), capMat);
      cap.position.set(R * Math.cos(a), R * Math.sin(a), 0);
      inner.add(cap);
    }
    hoodGrp.add(inner);
    hoodGrp.rotation.x = -1.15;  // 环面大幅后仰：开口朝前，拱顶后脑上扬、帽身垂到中背
    hoodGrp.position.set(0, 0.60, -0.05);
    hoodGrp.scale.set(1.15, 1.0, 1.25);
    hoodGrp.traverse(o => { if (o.isMesh) o.castShadow = true; });
    root.add(hoodGrp);
    // 帽筒内腔壁（挡住隧道透视，形成暗色帽内空间）
    const cavity = new THREE.Mesh(
      new THREE.SphereGeometry(0.150, 24, 16),
      new THREE.MeshStandardMaterial({ color: '#0c0d10', roughness: 0.98 }));
    cavity.position.set(0, 0.630, -0.10);
    cavity.scale.set(1.20, 1.10, 1.20);
    root.add(cavity);
  }
  /* 领口开口 */
  {
    const neck = new THREE.Mesh(new THREE.CircleGeometry(0.235, 32),
      new THREE.MeshBasicMaterial({ color: '#0a0b0e' }));
    neck.rotation.x = -Math.PI / 2 + 0.35;
    neck.position.set(0, 0.648, 0.02);
    root.add(neck);
  }
  /* 领口罗纹圈 */
  {
    const rib = new THREE.Mesh(
      new THREE.TorusGeometry(0.26, 0.021, 10, 48),
      fabric.plainMat(0.12, fabric.rib(30, 1), 1.2));
    rib.position.set(0, 0.622, -0.008);
    rib.rotation.x = Math.PI / 2 - 0.15;
    rib.scale.set(1.18, 1, 0.92);
    rib.castShadow = true; rib.receiveShadow = true;
    root.add(rib);
  }
  /* 帽绳 + 金属绳头 + 气眼 */
  for (const sx of [-1, 1]) {
    const pts = [
      new THREE.Vector3(0.095 * sx, 0.560, 0.262),
      new THREE.Vector3(0.110 * sx, 0.420, 0.375),
      new THREE.Vector3(0.105 * sx, 0.260, 0.418),
      new THREE.Vector3(0.098 * sx, 0.140, 0.428),
    ];
    const rope = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 0.0115, 8),
      new THREE.MeshStandardMaterial({ color: '#dad6cc', roughness: .85 }));
    rope.castShadow = true;
    root.add(rope);
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.05, 10),
      new THREE.MeshStandardMaterial({ color: '#8f8c85', roughness: .35, metalness: .8 }));
    tip.position.copy(pts[3]);
    tip.rotation.x = 0.12;
    root.add(tip);
    const eye = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.0055, 8, 20),
      new THREE.MeshStandardMaterial({ color: '#1c1d22', roughness: .4, metalness: .3 }));
    eye.position.set(0.095 * sx, 0.562, 0.260);
    eye.rotation.x = -0.12;
    root.add(eye);
  }

  addZone('front', garmentZoneRings(Z_Y_TOP, Z_Y_BOT, -Z_TW, Z_TW));
  addZone('back',  garmentZoneRings(Z_Y_TOP, Z_Y_BOT, Math.PI - Z_TW, Math.PI + Z_TW));

  /* 袖子：肩→肘→袖口曲线放样（锥形 + 微前弯）+ 罗纹袖口 + 外侧印花条带 */
  function buildSleeve(side) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.435 * side, 0.400, 0.010),   // 落肩袖根
      new THREE.Vector3(0.640 * side, 0.100, -0.020),
      new THREE.Vector3(0.720 * side, -0.280, -0.040), // 肘
      new THREE.Vector3(0.745 * side, -0.550, 0.030),
      new THREE.Vector3(0.730 * side, -0.760, 0.160),  // 袖口（微前）
    ]);
    // 袖管
    const rings = [];
    for (let i = 0; i < 18; i++) {
      const u = i / 17;
      const { P, U, V, r } = sleeveFrame(curve, u);
      const ring = [];
      for (let j = 0; j < 28; j++) {
        const th = (j / 28) * Math.PI * 2;
        ring.push(sleeveRing(P, U, V, r, th, sleeveWrinkle(u, th)));
      }
      rings.push(ring);
    }
    const arm = new THREE.Mesh(loftGeometry(rings, true), fabric.plainMat(0, fabric.knit(12, 9)));
    arm.castShadow = true; arm.receiveShadow = true;
    root.add(arm);
    // 罗纹袖口
    const cr = [];
    for (let i = 0; i < 4; i++) {
      const uu = 0.88 + 0.12 * (i / 3);
      const { P, U, V, r } = sleeveFrame(curve, uu);
      const ring = [];
      for (let j = 0; j < 28; j++) {
        const th = (j / 28) * Math.PI * 2;
        ring.push(sleeveRing(P, U, V, r + 0.0045, th, sleeveWrinkle(uu, th)));
      }
      cr.push(ring);
    }
    const cuff = new THREE.Mesh(loftGeometry(cr, true), fabric.plainMat(0.14, fabric.rib(26, 1.6), 1.4));
    cuff.castShadow = true; cuff.receiveShadow = true;
    root.add(cuff);
    // 外侧印花条带（行序：袖口侧→肩侧；θ 排序保证外侧看文字正向）
    const zrings = [];
    for (let i = 0; i < 8; i++) {
      const uu = 0.42 + (0.10 - 0.42) * (i / 7);
      const { P, U, V, r } = sleeveFrame(curve, uu);
      const span = 0.80, ring = [];
      for (let j = 0; j < 16; j++) {
        const f = j / 15;
        const th = side > 0 ? span * (1 - f) : -span + 2 * span * f;
        ring.push(sleeveRing(P, U, V, r + 0.006, th, sleeveWrinkle(uu, th)));
      }
      zrings.push(ring);
    }
    addZone(side > 0 ? 'sleeveR' : 'sleeveL', zrings);
  }
  buildSleeve(-1); // 左袖（-x）
  buildSleeve(1);  // 右袖（+x）

  return { root, zoneMeshes };
}
