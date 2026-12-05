import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/**
 * 摄影棚：渲染器、相机、灯光、地面和背景。画布挂到 container 上。
 */
export function createStudio(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  /* 着色器编译失败时 three.js 默认只往控制台报错，画面上表现为整个材质消失。写进标题，一眼能发现 */
  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    const log = gl.getShaderInfoLog(vs) || gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program) || '';
    console.error('着色器编译失败', log);
    document.title = 'SHADER ERR ' + log.slice(0, 160);
  };
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.35, 32);

  /* 柔和棚拍环境光 + 主投影灯 */
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const key = new THREE.DirectionalLight(0xffffff, 1.22);
  key.position.set(2.6, 4.6, 3.4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -2.2; key.shadow.camera.right = 2.2;
  key.shadow.camera.top = 2.2; key.shadow.camera.bottom = -2.2;
  key.shadow.camera.near = 0.5; key.shadow.camera.far = 14;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.03;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.32); fill.position.set(-3.2, 2, 1.5); scene.add(fill);
  const rim = new THREE.DirectionalLight(0xdfe8ff, 1.05); rim.position.set(0, 3, -4.5); scene.add(rim);

  /* 地面（接影） */
  {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(2.4, 48),
      new THREE.ShadowMaterial({ opacity: 0.30 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1.098;
    ground.receiveShadow = true;
    scene.add(ground);
  }
  /* 摄影棚背景：渐变墙 + 地台（参考图风格） */
  {
    const bc = document.createElement('canvas'); bc.width = 8; bc.height = 256;
    const bg = bc.getContext('2d');
    const grd = bg.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#8f8a9c'); grd.addColorStop(0.55, '#7b7688'); grd.addColorStop(1, '#494552');
    bg.fillStyle = grd; bg.fillRect(0, 0, 8, 256);
    const wallTex = new THREE.CanvasTexture(bc);
    wallTex.colorSpace = THREE.SRGBColorSpace;
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(18, 11),
      new THREE.MeshBasicMaterial({ map: wallTex }));
    wall.position.set(0, 1.8, -6.5);
    scene.add(wall);
    const fc = document.createElement('canvas'); fc.width = fc.height = 256;
    const fg = fc.getContext('2d');
    const grd2 = fg.createRadialGradient(128, 118, 30, 128, 128, 130);
    grd2.addColorStop(0, '#8a8596'); grd2.addColorStop(1, '#39363f');
    fg.fillStyle = grd2; fg.fillRect(0, 0, 256, 256);
    const floorTex = new THREE.CanvasTexture(fc);
    floorTex.colorSpace = THREE.SRGBColorSpace;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(7.5, 48),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.10;
    floor.receiveShadow = true;
    scene.add(floor);
  }

  return { renderer, scene, camera, pmrem };
}
