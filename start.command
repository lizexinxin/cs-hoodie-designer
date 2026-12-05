#!/bin/bash
# 双击启动 CS2 战队卫衣 3D 设计器（Vite 开发服务器 + 自动打开浏览器）
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
npm run dev -- --open
