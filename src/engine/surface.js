import * as THREE from 'three';

/* 单个三角形跨越的格子数超过这个值就不进网格（查询时总是参与测试），免得个别巨大的面撑爆内存 */
const MAX_CELLS_PER_TRI = 4096;
const MAX_GRID = 256;    // 网格每个方向最多这么多格
const SAMPLE_STEP = 16;  // 估算平均三角形尺寸时的抽样间隔

/**
 * 表面索引：把模型的三角形按均匀网格分桶，整理成按格子顺序排列的扁平数组。
 * 真实模型模式靠它做两件事——射线拾取（点到了模型哪里）和区域查询（一块印花盖住了哪些面）。
 * 自带模型约 200 万面，three.js 的 Raycaster 要逐面测试，每拖一下都要等上百毫秒；
 * 分桶之后只测射线 / 盒子经过的格子里的面，单次查询在毫秒以内。
 *
 * 面按「记录」编号（0..count-1），数据都是扁平数组：
 *   triPos[rec*9 ..]  三个顶点的世界坐标
 *   triUV[rec*6 ..]   对应的 UV（0..1）
 *   recPart[rec]      所属部件下标
 *   recTri[rec]       在该部件里的三角形序号
 * 部件（parts）= 网格 + 材质：多材质网格按 group 拆开，共用同一材质的面共用同一套 UV。
 * 没有 UV 的部件照常参与拾取，但不能印花（paintable 为 false）。
 *
 * @param meshes 已挂进场景、matrixWorld 最新的网格
 * @param box    模型的世界坐标包围盒
 */
export function buildSurface(meshes, box) {
  const parts = [];
  for (const mesh of meshes) {
    const geo = mesh.geometry;
    if (!geo?.attributes?.position) continue;
    const multi = Array.isArray(mesh.material);
    const groups = multi && geo.groups.length
      ? geo.groups
      : [{ start: 0, count: geo.index ? geo.index.count : geo.attributes.position.count, materialIndex: 0 }];
    for (const g of groups) {
      if (!(g.count >= 3)) continue;
      parts.push({
        mesh,
        material: multi ? mesh.material[g.materialIndex ?? 0] : mesh.material,
        start: Math.ceil(g.start / 3) * 3,           // 索引下标范围 [start, end)，3 个一组
        end: Math.floor((g.start + g.count) / 3) * 3,
        idx: geo.index?.array || null,               // 索引数组（非索引几何为 null，顶点号 = 下标）
        normal: geo.attributes.normal || null,
        paintable: !!geo.attributes.uv,
        first: 0, wp: null, wu: null,
      });
    }
  }

  /* 顶点先一次性变换到世界坐标（wp），UV 也抄一份（wu）：后面几遍只读扁平数组，不再逐个访问 attribute */
  const v = new THREE.Vector3();
  let triCount = 0;
  for (const p of parts) {
    const { position, uv } = p.mesh.geometry.attributes;
    const wp = new Float32Array(position.count * 3);
    const wu = uv ? new Float32Array(position.count * 2) : null;
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(p.mesh.matrixWorld);
      wp[i * 3] = v.x; wp[i * 3 + 1] = v.y; wp[i * 3 + 2] = v.z;
      if (wu) { wu[i * 2] = uv.getX(i); wu[i * 2 + 1] = uv.getY(i); }
    }
    p.wp = wp; p.wu = wu;
    p.first = triCount;
    triCount += (p.end - p.start) / 3;
  }
  const size = box.getSize(new THREE.Vector3());
  const maxExt = Math.max(size.x, size.y, size.z, 1e-6);
  const surface = {
    box, parts, count: triCount,
    triPos: new Float32Array(triCount * 9),
    triUV: new Float32Array(triCount * 6),
    recPart: new Uint16Array(triCount),
    recTri: new Uint32Array(triCount),
    raycast: () => null,
    query: () => 0,
  };
  if (!triCount) return surface;

  /* 逐个三角形过一遍：fn(t, p, a, b, c)，a/b/c 是顶点号 */
  function eachTri(fn) {
    let t = 0;
    for (const p of parts) {
      for (let i = p.start; i < p.end; i += 3, t++) {
        fn(t, p, p.idx ? p.idx[i] : i, p.idx ? p.idx[i + 1] : i + 1, p.idx ? p.idx[i + 2] : i + 2);
      }
    }
  }

  /* 平均三角形尺寸（抽样）决定格子大小：约等于 2.5 个三角形，面小而密的模型格子就小 */
  let sumExt = 0, sampled = 0;
  eachTri((t, p, a, b, c) => {
    if (t % SAMPLE_STEP) return;
    const a3 = a * 3, b3 = b * 3, c3 = c * 3;
    sumExt += Math.max(
      Math.max(p.wp[a3], p.wp[b3], p.wp[c3]) - Math.min(p.wp[a3], p.wp[b3], p.wp[c3]),
      Math.max(p.wp[a3 + 1], p.wp[b3 + 1], p.wp[c3 + 1]) - Math.min(p.wp[a3 + 1], p.wp[b3 + 1], p.wp[c3 + 1]),
      Math.max(p.wp[a3 + 2], p.wp[b3 + 2], p.wp[c3 + 2]) - Math.min(p.wp[a3 + 2], p.wp[b3 + 2], p.wp[c3 + 2]));
    sampled++;
  });
  const cell = THREE.MathUtils.clamp((sampled ? sumExt / sampled : 0) * 2.5, maxExt / MAX_GRID, maxExt / 40);
  const nx = Math.max(1, Math.ceil(size.x / cell));
  const ny = Math.max(1, Math.ceil(size.y / cell));
  const nz = Math.max(1, Math.ceil(size.z / cell));
  const ncells = nx * ny * nz;
  const inv = 1 / cell;
  const clampCell = (val, min, n) => Math.min(n - 1, Math.max(0, Math.floor((val - min) * inv)));

  /* 第 1 遍：数每个格子里的面，前缀和得到每格的起始下标。跨格子过多的面进 overflow，查询时全量参与 */
  const start = new Uint32Array(ncells + 1);
  const ranges = new Uint8Array(triCount * 6);   // 每个面覆盖的格子范围 [ix0, iy0, iz0, ix1, iy1, iz1]
  const isOverflow = new Uint8Array(triCount);
  let totalRefs = 0;
  eachTri((t, p, a, b, c) => {
    const a3 = a * 3, b3 = b * 3, c3 = c * 3, r = t * 6;
    ranges[r] = clampCell(Math.min(p.wp[a3], p.wp[b3], p.wp[c3]), box.min.x, nx);
    ranges[r + 3] = clampCell(Math.max(p.wp[a3], p.wp[b3], p.wp[c3]), box.min.x, nx);
    ranges[r + 1] = clampCell(Math.min(p.wp[a3 + 1], p.wp[b3 + 1], p.wp[c3 + 1]), box.min.y, ny);
    ranges[r + 4] = clampCell(Math.max(p.wp[a3 + 1], p.wp[b3 + 1], p.wp[c3 + 1]), box.min.y, ny);
    ranges[r + 2] = clampCell(Math.min(p.wp[a3 + 2], p.wp[b3 + 2], p.wp[c3 + 2]), box.min.z, nz);
    ranges[r + 5] = clampCell(Math.max(p.wp[a3 + 2], p.wp[b3 + 2], p.wp[c3 + 2]), box.min.z, nz);
    const n = (ranges[r + 3] - ranges[r] + 1) * (ranges[r + 4] - ranges[r + 1] + 1) * (ranges[r + 5] - ranges[r + 2] + 1);
    if (n > MAX_CELLS_PER_TRI) { isOverflow[t] = 1; return; }
    totalRefs += n;
    for (let iz = ranges[r + 2]; iz <= ranges[r + 5]; iz++)
      for (let iy = ranges[r + 1]; iy <= ranges[r + 4]; iy++)
        for (let ix = ranges[r]; ix <= ranges[r + 3]; ix++) start[(iz * ny + iy) * nx + ix + 1]++;
  });
  for (let c = 0; c < ncells; c++) start[c + 1] += start[c];

  /* 第 2 遍：按格子把三角形序号填进扁平数组。start[c] 是格子 c 的起始下标，cursor 是各自的写入游标 */
  const cellRec = new Uint32Array(totalRefs);
  const cursor = start.slice(0, ncells);
  eachTri((t, _p, _a, _b, _c) => {
    if (isOverflow[t]) return;
    const r = t * 6;
    for (let iz = ranges[r + 2]; iz <= ranges[r + 5]; iz++)
      for (let iy = ranges[r + 1]; iy <= ranges[r + 4]; iy++)
        for (let ix = ranges[r]; ix <= ranges[r + 3]; ix++) cellRec[cursor[(iz * ny + iy) * nx + ix]++] = t;
  });

  /* 第 3 遍：按格子顺序给面编号并写记录——同一片区域的面在内存里挨着，查询时缓存命中率高 */
  const { triPos, triUV, recPart, recTri } = surface;
  const partOf = new Uint16Array(triCount);       // 三角形 → 部件下标
  const localOf = new Uint32Array(triCount);      // 三角形 → 部件内的序号
  const vtx = new Uint32Array(triCount * 3);      // 三角形 → 三个顶点号
  {
    let t = 0;
    for (const [pi, p] of parts.entries()) {
      for (let i = p.start; i < p.end; i += 3, t++) {
        partOf[t] = pi; localOf[t] = t - p.first;
        vtx[t * 3] = p.idx ? p.idx[i] : i; vtx[t * 3 + 1] = p.idx ? p.idx[i + 1] : i + 1; vtx[t * 3 + 2] = p.idx ? p.idx[i + 2] : i + 2;
      }
    }
  }
  const recOf = new Int32Array(triCount).fill(-1);
  let nrec = 0;
  function writeRec(t, r) {
    const p = parts[partOf[t]];
    for (let k = 0; k < 3; k++) {
      const vi = vtx[t * 3 + k];
      triPos[r * 9 + k * 3] = p.wp[vi * 3];
      triPos[r * 9 + k * 3 + 1] = p.wp[vi * 3 + 1];
      triPos[r * 9 + k * 3 + 2] = p.wp[vi * 3 + 2];
      if (p.wu) { triUV[r * 6 + k * 2] = p.wu[vi * 2]; triUV[r * 6 + k * 2 + 1] = p.wu[vi * 2 + 1]; }
    }
    recPart[r] = partOf[t];
    recTri[r] = localOf[t];
  }
  for (let c = 0; c < ncells; c++) {
    for (let k = start[c], e = start[c + 1]; k < e; k++) {
      const t = cellRec[k];
      let r = recOf[t];
      if (r < 0) { r = recOf[t] = nrec++; writeRec(t, r); }
      cellRec[k] = r;
    }
  }
  const overflow = [];
  for (let t = 0; t < triCount; t++) {
    if (!isOverflow[t]) continue;
    const r = recOf[t] = nrec++;
    writeRec(t, r);
    overflow.push(r);
  }

  const mark = new Uint32Array(triCount);
  let stamp = 0;

  /* 盒子覆盖的格子范围 [ix0, ix1, iy0, iy1, iz0, iz1]；与网格包围盒不相交时返回 null */
  function clipCells(b) {
    if (b.max.x < box.min.x || b.min.x > box.max.x || b.max.y < box.min.y || b.min.y > box.max.y || b.max.z < box.min.z || b.min.z > box.max.z) return null;
    return [
      clampCell(b.min.x, box.min.x, nx), clampCell(b.max.x, box.min.x, nx),
      clampCell(b.min.y, box.min.y, ny), clampCell(b.max.y, box.min.y, ny),
      clampCell(b.min.z, box.min.z, nz), clampCell(b.max.z, box.min.z, nz),
    ];
  }

  /** 与 AABB 相交的面的记录编号，写进 out（长度 ≥ count 的 Int32Array），返回个数 */
  function query(b, out) {
    const c = clipCells(b);
    if (!c) return 0;
    let n = 0;
    stamp++;
    for (let iz = c[4]; iz <= c[5]; iz++)
      for (let iy = c[2]; iy <= c[3]; iy++) {
        const row = (iz * ny + iy) * nx;
        for (let ix = c[0]; ix <= c[1]; ix++) {
          for (let k = start[row + ix], e = start[row + ix + 1]; k < e; k++) {
            const r = cellRec[k];
            if (mark[r] !== stamp) { mark[r] = stamp; out[n++] = r; }
          }
        }
      }
    for (let k = 0; k < overflow.length; k++) {
      const r = overflow[k];
      if (mark[r] !== stamp) { mark[r] = stamp; out[n++] = r; }
    }
    return n;
  }

  /* Möller–Trumbore：射线与记录 r 的三角形相交则更新最近命中。命中变量在 raycast() 里设置 */
  let bestT = 0, bestRec = -1, bestU = 0, bestV = 0, nearT = 0;
  let px = 0, py = 0, pz = 0, dx = 0, dy = 0, dz = 0;
  function test(r) {
    const o = r * 9;
    const e1x = triPos[o + 3] - triPos[o], e1y = triPos[o + 4] - triPos[o + 1], e1z = triPos[o + 5] - triPos[o + 2];
    const e2x = triPos[o + 6] - triPos[o], e2y = triPos[o + 7] - triPos[o + 1], e2z = triPos[o + 8] - triPos[o + 2];
    const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
    const det = e1x * hx + e1y * hy + e1z * hz;
    if (det > -1e-12 && det < 1e-12) return;
    const f = 1 / det;
    const sx = px - triPos[o], sy = py - triPos[o + 1], sz = pz - triPos[o + 2];
    const u = f * (sx * hx + sy * hy + sz * hz);
    if (u < 0 || u > 1) return;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const w = f * (dx * qx + dy * qy + dz * qz);
    if (w < 0 || u + w > 1) return;
    const t = f * (e2x * qx + e2y * qy + e2z * qz);
    if (t > nearT && t < bestT) { bestT = t; bestRec = r; bestU = u; bestV = w; }
  }

  /**
   * 射线拾取：返回第一个命中的面，没有则返回 null。
   *   { point, normal, uv, part, rec }   都是世界坐标；normal 是插值后的顶点法线
   */
  function raycast(origin, dir) {
    /* 射线与网格包围盒的进出参数 [t0, t1] */
    let t0 = -Infinity, t1 = Infinity;
    const o = [origin.x, origin.y, origin.z], d = [dir.x, dir.y, dir.z];
    const mn = [box.min.x, box.min.y, box.min.z], mx = [box.max.x, box.max.y, box.max.z];
    for (let a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-12) { if (o[a] < mn[a] || o[a] > mx[a]) return null; continue; }
      let ta = (mn[a] - o[a]) / d[a], tb = (mx[a] - o[a]) / d[a];
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    }
    const lo = Math.max(t0, 1e-6);   // 相机在包围盒里也照常拾取
    if (!(lo <= t1)) return null;    // 不相交，或 origin / dir 不是有限数

    /* 沿射线逐格前进（Amanatides–Woo） */
    const n = [nx, ny, nz];
    const cur = [0, 0, 0], step = [1, 1, 1], tMax = [Infinity, Infinity, Infinity], tDelta = [Infinity, Infinity, Infinity];
    for (let a = 0; a < 3; a++) {
      cur[a] = Math.min(n[a] - 1, Math.max(0, Math.floor((o[a] + d[a] * lo - mn[a]) * inv)));
      if (Math.abs(d[a]) < 1e-12) continue;
      step[a] = d[a] > 0 ? 1 : -1;
      tMax[a] = (mn[a] + (cur[a] + (d[a] > 0 ? 1 : 0)) * cell - o[a]) / d[a];
      tDelta[a] = cell / Math.abs(d[a]);
    }
    px = o[0]; py = o[1]; pz = o[2];
    dx = d[0]; dy = d[1]; dz = d[2];
    bestT = t1; bestRec = -1; nearT = lo;
    stamp++;
    for (;;) {
      const cellId = (cur[2] * ny + cur[1]) * nx + cur[0];
      for (let k = start[cellId], e = start[cellId + 1]; k < e; k++) {
        const r = cellRec[k];
        if (mark[r] !== stamp) { mark[r] = stamp; test(r); }
      }
      /* 出了这个格子还没命中，才需要继续往前走 */
      const tExit = Math.min(tMax[0], tMax[1], tMax[2]);
      if (!(tExit < t1) || bestT <= tExit) break;
      const a = tMax[0] <= tMax[1] ? (tMax[0] <= tMax[2] ? 0 : 2) : (tMax[1] <= tMax[2] ? 1 : 2);
      cur[a] += step[a];
      tMax[a] += tDelta[a];
      if (!(cur[a] >= 0 && cur[a] < n[a])) break;
    }
    for (let k = 0; bestRec < 0 && k < overflow.length; k++) test(overflow[k]);
    if (bestRec < 0) return null;

    const w = 1 - bestU - bestV;
    const u6 = bestRec * 6;
    return {
      point: new THREE.Vector3(px + dx * bestT, py + dy * bestT, pz + dz * bestT),
      normal: faceNormal(bestRec, w, bestU, bestV, new THREE.Vector3()),
      uv: new THREE.Vector2(
        triUV[u6] * w + triUV[u6 + 2] * bestU + triUV[u6 + 4] * bestV,
        triUV[u6 + 1] * w + triUV[u6 + 3] * bestU + triUV[u6 + 5] * bestV),
      part: recPart[bestRec],
      rec: bestRec,
    };
  }

  /* 命中处的法线：优先插值顶点法线（拖动时投影方向才不会随小三角面抖动），没有法线属性就用几何法线 */
  function faceNormal(r, w, u, vv, target) {
    const p = parts[recPart[r]];
    const nAttr = p.normal;
    if (nAttr) {
      const i = p.start + recTri[r] * 3;
      const a = p.idx ? p.idx[i] : i, b = p.idx ? p.idx[i + 1] : i + 1, c = p.idx ? p.idx[i + 2] : i + 2;
      target.set(
        nAttr.getX(a) * w + nAttr.getX(b) * u + nAttr.getX(c) * vv,
        nAttr.getY(a) * w + nAttr.getY(b) * u + nAttr.getY(c) * vv,
        nAttr.getZ(a) * w + nAttr.getZ(b) * u + nAttr.getZ(c) * vv);
      if (target.lengthSq() > 1e-12) return target.transformDirection(p.mesh.matrixWorld);
    }
    const o = r * 9;
    const ax = triPos[o], ay = triPos[o + 1], az = triPos[o + 2];
    const ux = triPos[o + 3] - ax, uy = triPos[o + 4] - ay, uz = triPos[o + 5] - az;
    const wx = triPos[o + 6] - ax, wy = triPos[o + 7] - ay, wz = triPos[o + 8] - az;
    return target.set(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx).normalize();
  }

  Object.assign(surface, { raycast, query, cell });
  for (const p of parts) p.wp = p.wu = null;
  return surface;
}
