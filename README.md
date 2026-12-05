# CS2 战队卫衣 3D 设计器

用 three.js + React 做的卫衣定制预览工具：10 支战队（MOUZ / FURIA / Vitality / Spirit / BetBoom / Falcons / NAVI / The MongolZ / G2 / TYLOO）的简化队徽 + 实时 3D 试穿效果。

## 启动

需要 Node.js 22.12+（20.19+ 的 20.x 也可以）和 npm。

```sh
npm install
npm run dev     # 打开终端里打印的地址，默认 http://localhost:8636
```

> 必须通过 http 访问（ES Module 限制）。依赖装进 `node_modules/` 之后，运行和构建都不需要外网。
> 想在启动时自动打开浏览器，用 `npm run dev -- --open`。

## 构建 / 部署

```sh
npm run build     # 产物在 dist/，纯静态站点
npm run preview   # 本地起服务验证 dist/
```

`dist/` 用相对路径引用资源，放到任意目录都能直接打开，包括 GitHub Pages 的 `/<仓库名>/` 子路径。

## 功能

- 正面 / 背面 / 左右袖 4 个印花区，logo 可拖拽、缩放、旋转、镜像、调整图层
- 8 种成衣配色 + 自定义取色
- 4 种一键排版预设：A 前胸荣誉墙 / B 背面环绕 / C 前小后大 / D 斜向色带
- 自定义文字（自动对比色）
- 上传官方 logo PNG 替换简化徽章（「传图」按钮或直接拖图进窗口）
- 设计自动保存在浏览器 localStorage；导出 1400×1750 高清 PNG

## 使用真实 3D 模型

仓库自带两个卫衣模型，**默认使用白色的 `public/model/classic_blank_hoodie.glb`**，克隆后直接处于**真实模型模式**；
也可以在 `public/model/` 文件夹放入自己的 GLB/GLTF 模型（见 `public/model/README.md`），刷新后自动切换，
自己放的模型优先于自带的。删除模型文件即回到内置程序化模型。

真实模型模式下，队徽 / 文字不是悬浮在衣服外面的贴片，而是由**纹理画笔**（`src/engine/painter.js`）
沿着表面法线做正交投影、直接画进模型自己的 UV 贴图：印花跟着布面起伏和褶皱走，
换衣色也不会把队徽染掉，拖拽 / 缩放 / 旋转 / 预设 / 导出都与内置模型一致。

对模型的要求：站立、Y 朝上、正面朝 +Z；带底色贴图和互不重叠的 UV（贴图 4096 最佳，印花清晰度取决于它）；
底色越接近纯白，换衣色越准（贴图自带深色花纹的模型换色不明显）。没有 UV 的模型无法印花，会自动退回内置卫衣。
Sketchfab（免费注册）搜索 "hoodie" 并筛选 Downloadable 可下到高质量模型。

## 项目结构

```
.
├── index.html              入口页面
├── vite.config.js          Vite 配置（含 model/ 清单插件）
├── public/                 原样拷贝进产物的静态资源
│   ├── model/              卫衣 GLB / GLTF 模型，放进来即生效
│   ├── draco/              Draco 解码器（压缩过的 GLTF 要用），来自 three.js
│   └── images/             模型多角度效果图（说明用，页面不引用）
└── src/
    ├── core/               与渲染无关的纯逻辑：战队数据、预设、设计数据、存档
    ├── engine/             three.js 引擎 HoodieDesigner：场景、程序化卫衣、表面索引、纹理画笔、拾取、导出
    ├── state/store.js      zustand：把引擎的状态投影给 React
    └── components/         React 界面：侧栏面板 + 视口浮层
```

引擎（`src/engine/designer.js`）不依赖 React，只管场景和设计数据；React 只渲染面板和浮层，
用户操作经 store 转给引擎的方法，引擎变化后通过订阅把可见状态投影回 React。

印花有两套画法，设计数据和操作方式相同：内置模型画在各印花区的画布贴图上（`engine/paint.js`）；
真实模型先建表面索引（`engine/surface.js`：网格分桶，射线拾取和区域查询不用遍历上百万个面），
再由纹理画笔（`engine/painter.js`）把元素光栅化到与模型底色贴图对齐的叠加层上，按 tile 增量更新。

静态托管没有目录列表，所以页面不靠扫目录找模型：`vite.config.js` 里的插件在开发时按请求生成
`model/manifest.json`，构建时把它写进 `dist/model/`。

## 注意

- 各战队 logo 为其商标，仅供个人定制自穿参考，请勿商用。
- three.js 以 npm 依赖引入，当前锁定 `0.160.0`；`public/draco/` 里的 Draco 解码器同样来自
  [three.js](https://github.com/mrdoob/three.js)（MIT License）。
