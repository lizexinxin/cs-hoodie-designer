import * as THREE from 'three';

function makeCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

/** 面料细噪点：以极低透明度铺在印花区底色上（见 paint.js） */
export function createNoiseCanvas() {
  const c = makeCanvas(180);
  const g = c.getContext('2d');
  const id = g.createImageData(180, 180);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = 190 + (Math.random() * 65 | 0);
    id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  return c;
}

/* 针织线圈凹凸（bumpMap） */
function createKnitCanvas() {
  const c = makeCanvas(96);
  const g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, 96, 96);
  for (let y = 0; y < 96; y += 8) {
    for (let x = 0; x < 96; x += 8) {
      const ph = ((x / 8 + y / 8) % 2) ? 1 : -1;
      g.strokeStyle = ph > 0 ? '#b0b0b0' : '#505050';
      g.lineWidth = 3;
      g.beginPath();
      g.ellipse(x + 4, y + 4, 3.4, 2.2, ph * 0.55, 0, Math.PI * 2);
      g.stroke();
    }
  }
  return c;
}

/* 罗纹竖条（bumpMap） */
function createRibCanvas() {
  const c = makeCanvas(64);
  const g = c.getContext('2d');
  for (let x = 0; x < 64; x++) {
    const v = 128 + Math.round(72 * Math.sin(x * Math.PI / 4));
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(x, 0, 1, 64);
  }
  return c;
}

/**
 * 布料材质套件。
 * plainMat() 创建的素布材质都登记在册，applyColor() 按各自登记的 darken（压暗比例）统一换色。
 */
export function createFabric() {
  const knitC = createKnitCanvas(), ribC = createRibCanvas();
  const plainMats = [];

  function repeatTex(canvas, rx, ry) {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    return t;
  }

  /* 布料材质（双面 + sheen 织物光泽 + 凹凸） */
  function plainMat(darken = 0, bump = null, bumpScale = 0.5) {
    const m = new THREE.MeshPhysicalMaterial({
      roughness: 0.94, metalness: 0,
      sheen: 0.55, sheenRoughness: 0.85,
      envMapIntensity: 0.72,
      side: THREE.DoubleSide,
    });
    if (bump) { m.bumpMap = bump; m.bumpScale = bumpScale; }
    m.userData.darken = darken;
    plainMats.push(m);
    return m;
  }

  function applyColor(color) {
    const base = new THREE.Color(color);
    const black = new THREE.Color('#000000');
    for (const m of plainMats) {
      const c = base.clone();
      if (m.userData.darken) c.lerp(black, m.userData.darken);
      m.color.copy(c);
    }
  }

  return {
    /* 针织 / 罗纹贴图，参数是两个方向的重复份数 */
    knit: (rx, ry) => repeatTex(knitC, rx, ry),
    rib: (rx, ry) => repeatTex(ribC, rx, ry),
    plainMat,
    applyColor,
  };
}
