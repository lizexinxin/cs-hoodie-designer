import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const PUBLIC_DIR = fileURLToPath(new URL('./public', import.meta.url));

/* 仓库自带的模型。多个模型同时存在时先排自己放进来的（放进来就该生效，不用管文件名），
   自带的排在后面，其中白色卫衣优先——它才是设计器默认用的那一个 */
const BUNDLED_MODELS = ['classic_blank_hoodie.glb', 'classic_black_flame_hoodie.glb'];

/* model/ 的清单：只列 GLB/GLTF，顺序见 BUNDLED_MODELS，页面取第一个 */
const modelFiles = files => {
  const rank = f => Math.max(0, BUNDLED_MODELS.indexOf(f) + 1);
  return files.filter(f => /\.(glb|gltf)$/i.test(f)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
};

/* images/logo_team/ 的清单：每张图是一支战队，按文件名排序（文件名就是队名） */
const logoFiles = files => files.filter(f => /\.(png|webp|jpe?g)$/i.test(f)).sort((a, b) => a.localeCompare(b));

/**
 * 生成 public/ 下某个目录（dir）的文件清单：list 从目录里的文件名中挑出要列的并排好序。
 * 静态托管没有目录列表，清单不能靠页面运行时去扫目录：
 * - dev：中间件每次请求实时扫描，往目录里放好文件刷新页面即可生效
 * - build：把清单作为静态资源写进 dist/ 下的同一位置（<dir>/manifest.json）
 */
function dirManifest(dir, list) {
  const scan = () => {
    try {
      return list(readdirSync(PUBLIC_DIR + '/' + dir));
    } catch (e) {
      return [];
    }
  };
  const fileName = dir + '/manifest.json';
  return {
    name: 'hoodie:manifest-' + dir,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url.split('?')[0].endsWith('/' + fileName)) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(scan()));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source: JSON.stringify(scan()) });
    },
  };
}

export default defineConfig({
  // 相对路径引用资源：dist/ 放到任意目录（含 GitHub Pages 的 /<repo>/ 子路径）都能直接打开
  base: './',
  plugins: [react(), dirManifest('model', modelFiles), dirManifest('images/logo_team', logoFiles)],
  server: { port: 8636 },
  build: {
    // three.js 本身就有 500KB+，拆不开也不必拆
    chunkSizeWarningLimit: 700,
    // three.js 单独成块：改业务代码时不至于让这块第三方包的浏览器缓存失效
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }],
        },
      },
    },
  },
});
