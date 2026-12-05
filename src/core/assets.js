/*
 * 站点内静态资源（public/ 目录）的定位。
 * base 配成 './'，构建产物可以放在任意子目录下，所以不能写死根路径。
 */

/** public/ 下某个文件的绝对 URL，路径分段会被做 URL 编码 */
export function assetUrl(...segments) {
  const base = new URL(import.meta.env.BASE_URL, document.baseURI);
  return new URL(segments.map(encodeURIComponent).join('/'), base).href;
}

/**
 * 探测 model/ 里可用的模型，返回第一个（按文件名排序）的 URL，没有则返回 null。
 * 静态托管没有目录列表，清单 model/manifest.json 由 vite.config.js 里的插件在 dev/build 时生成。
 */
export async function detectModel() {
  try {
    const res = await fetch(assetUrl('model', 'manifest.json'), { cache: 'no-store' });
    if (!res.ok) return null;
    const files = await res.json();
    const name = Array.isArray(files) ? files.find(f => /\.(glb|gltf)$/i.test(f)) : null;
    return name ? assetUrl('model', name) : null;
  } catch (e) {
    return null;
  }
}
