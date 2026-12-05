# 模型插槽

把卫衣 3D 模型文件放进本文件夹，文件名不限，目录下的 GLB / GLTF 都会被自动探测
（GLTF 需带同名的 .bin 和贴图文件；Sketchfab 下载解压后把整个压缩包内容都放进来）。
多个模型同时存在时按文件名排序，取第一个。

放好后刷新页面，设计器会自动切换到**真实模型模式**（贴花印花系统）；
删掉模型文件则回到内置程序化模型。

## 仓库自带的模型

- `classic_blank_hoodie.glb`
- `classic_black_flame_hoodie.glb`

`classic_blank_hoodie.glb` 的多角度效果图在 `public/images/`（正面 / 背面 / 左 45 度 / 左侧）。

这两个文件随仓库提交，在 `.gitignore` 中单独放行；其他模型文件默认不入库，
需要提交时在 `.gitignore` 末尾追加一行 `!public/model/<文件名>`。

## 哪里找免费模型

- Sketchfab（推荐）：注册免费账号 → 搜索 "hoodie" → 筛选 Downloadable → 下载 GLTF/GLB 格式
- 注意选择 **T 恤/卫衣单品模型**（不是穿着衣服的全身角色），白灰底色最佳
- 各战队 logo 为其商标，仅供个人定制自穿参考，请勿商用
