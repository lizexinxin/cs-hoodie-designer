import * as THREE from 'three';

function lumOf(hex) {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/** 在给定衣色上最清晰的前景色（深色衣用白，浅色衣用深灰） */
export function contrastFor(hex) {
  return lumOf(hex) > 0.30 ? '#141414' : '#FFFFFF';
}
