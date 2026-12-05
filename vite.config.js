import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const MODEL_DIR = fileURLToPath(new URL('./public/model', import.meta.url));

/* 仓库自带的模型。多个模型同时存在时先排自己放进来的（放进来就该生效，不用管文件名），
   自带的排在后面，其中白色卫衣优先——它才是设计器默认用的那一个 */
const BUNDLED_MODELS = ['classic_blank_hoodie.glb', 'classic_black_flame_hoodie.glb'];

/**
 * 生成 model/ 的文件清单（只列 GLB/GLTF，顺序见 BUNDLED_MODELS，取第一个）。
 * 静态托管没有目录列表，清单不能靠页面运行时去扫目录：
 * - dev：中间件每次请求实时扫描，往 model/ 放好文件刷新页面即可切换模型
 * - build：把清单作为静态资源写进 dist/model/manifest.json
 */
function modelManifest() {
  const scan = () => {
    try {
      const rank = f => Math.max(0, BUNDLED_MODELS.indexOf(f) + 1);
      return readdirSync(MODEL_DIR)
        .filter(f => /\.(glb|gltf)$/i.test(f))
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    } catch (e) {
      return [];
    }
  };
  return {
    name: 'hoodie:model-manifest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url.split('?')[0].endsWith('/model/manifest.json')) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(scan()));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'model/manifest.json', source: JSON.stringify(scan()) });
    },
  };
}

export default defineConfig({
  // 相对路径引用资源：dist/ 放到任意目录（含 GitHub Pages 的 /<repo>/ 子路径）都能直接打开
  base: './',
  plugins: [react(), modelManifest()],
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
