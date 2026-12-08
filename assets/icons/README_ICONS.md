# OmniRec 跨平台完整高清图标资源包 (Responsive Icon Suite V4.3 Final)

本资源包已按最高几何精度与高分屏标准重新构建，包含 **主应用图标 (`app_icon`)**、**重构版猫耳圆角框四态系统托盘/菜单栏图标 (`tray_and_menubar`)**、**品牌宣传主视觉 (`brand`)** 以及 **Web 控制台图标 (`web_favicon`)** 共 **93 个标准切图与矢量源文件**。

---

## 核心规范与质量保证 (V4.3)
1. **标准正方、直线边框、无边框干扰**：
   * 主应用图标采用精确几何绘制的**标准圆角矩形（Squircle）深空赛博渐变底座**（`#0B1224` -> `#1B1744`），四边线条笔直规整，去除了厚重金属描边干扰，与 macOS Dock / Windows 11 任务栏原生视觉无缝融合。
   * 彻底解决透明背景在 macOS 上被系统强行套灰白底框、缩水变糊的问题。
2. **四侧等距安全边距 & 饱满构图**：
   * 主应用图标外缘留白严格控制为 **四侧等距 `2.5%`（1024px 下四边均为 25px）**，图标主体占满 95% 画面；内部看板娘、红色 `● REC` 按钮与环绕直播平台图标均严格收敛在安全边距内，**零破框、零裁切**。
   * 托盘与菜单栏图标四侧留白严格保持上下左右对称一致，边缘锐利、零噪点。
3. **分尺寸智能自适应（Responsive Icon）**：
   * **大尺寸档位（`128px` ~ `1024px`）**：使用**多直播平台环绕版**（看板娘 + Twitch / B站 / 抖音 / 斗鱼 / 虎牙紧凑环绕 + 立体红色 `● REC` 按钮），在 macOS Dock 与桌面大图标下细节饱满。
   * **中小尺寸档位（`16px` ~ `64px`）**：自动切换为**高可读性聚焦版**（纯猫耳看板娘 + 放大版红色 `● REC` 按钮，去除外圈小图标），确保在任务栏与极小列表中清晰锐利。

---

## 目录结构与文件用途说明

### 1. `app_icon/` —— 跨平台主程序图标（高清 RGBA 透明圆角外边）
* `masters/`：
  * `omnirec-app-icon-v4.3-large-orbiting-2048.png` / `1024.png`：2048px 与 1024px 完整多平台环绕母版。
  * `omnirec-app-icon-v4.3-compact-focused-1024.png`：1024px 纯看板娘 + 大号 REC 按钮聚焦母版。
* `windows/`：
  * `omnirec.ico`：**默认推荐自适应复合图标**（`16/24/32/48/64px` 为纯看板娘聚焦版，`128/256px` 为完整多平台环绕版）。
  * `omnirec-orbiting-all.ico`：全尺寸均采用多平台环绕版的 `.ico` 备选。
  * `omnirec-compact-only.ico`：全尺寸均采用纯看板娘聚焦版的 `.ico` 备选（100% 无第三方平台元素）。
* `macos/OmniRec.iconset/`：苹果标准 10 档视网膜图标集（`16x16` ~ `32x32@2x` 为聚焦版，`128x128` ~ `512x512@2x` 为多平台环绕版）。终端执行 `iconutil -c icns app_icon/macos/OmniRec.iconset -o OmniRec.icns` 即可一键生成 `.icns`。
* `png/omnirec-app-icon-{16..1024}x{16..1024}.png`：9 个全尺寸独立 PNG，可直接用于 **Electron / Tauri / PyQt / Wails**。

### 2. `tray_and_menubar/` —— 重构版极简猫耳录制框四态图标
统一采用直边猫耳圆角框几何符号，支持 **4 种运行状态**：
* `idle`（待机：中心空心圆环 `○`）
* `monitoring`（监控中：中心青色雷达波 `((●))`）
* `recording`（录制中：中心醒目正红实心圆点 `●`）
* `paused`（已暂停：中心双竖杠 `‖`）

包含以下子目录：
* `windows/omnirec-tray-{idle|monitoring|recording|paused}-{dark|light}.ico`（及 `16/24/32/48/64px` PNG）：`-dark`（白框）适配深色任务栏，`-light`（深灰框）适配浅色任务栏。
* `macos/omnirec-menubar-{idle|monitoring|recording|paused}-Template.png`（及 `@2x.png`、`@3x.png`）：苹果原生黑白自适应模板图标（开启 `isTemplate = true`）。
* `macos/omnirec-menubar-{idle|monitoring|recording|paused}-{dark|light}.png`（及 `@2x.png`）：保留红点/青波色彩的视网膜菜单栏图标。
* `svg/omnirec-tray-{idle|monitoring|recording|paused}.svg`：24×24 纯矢量源文件。

### 3. `brand/` —— GitHub 仓库主视觉 Logo（带 OmniRec 铭牌丝带）
* `omnirec-logo-full-2048.png` / `1024.png` / `512.png`

### 4. `web_favicon/` —— Web 控制台与文档站图标
* `favicon.ico`（内置 `16/32/48px`）、`favicon-16x16.png`、`favicon-32x32.png`、`apple-touch-icon.png`、`android-chrome-192x192.png`、`android-chrome-512x512.png`。
