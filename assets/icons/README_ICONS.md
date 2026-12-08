# OmniRec 跨平台完整自适应图标资源包 (Complete Responsive Icon Suite V3)

本资源包已完整包含 **品牌主视觉 (`brand`)**、**跨平台自适应主应用图标 (`app_icon`)**、**三态系统托盘/菜单栏图标 (`tray_and_menubar`)** 以及 **Web 控制台图标 (`web_favicon`)** 共 84 个标准切图文件。

## 核心设计架构：分尺寸自适应切换 (Responsive Icon)
* **大尺寸档位（`128px` ~ `1024px`）**：采用**完整多直播平台环绕版**（看板娘 + Twitch / B站 / 抖音 / 斗鱼 / 虎牙环绕，无底部文字丝带），适合桌面快捷方式、macOS Dock、安装包及“关于”页面。
* **中小尺寸档位（`16px` ~ `64px`）**：自动切换为**高可读性聚焦版**（纯猫耳看板娘 + 放大版红色 `● REC` 按钮，完全去除外圈平台与杂物），确保在 Windows 任务栏、窗口左上角标题栏、浏览器标签页下轮廓清晰利落。

---

## 完整目录结构与用途说明

### 1. `brand/` —— GitHub 仓库宣传与品牌主视觉（带 OmniRec 铭牌丝带）
* `omnirec-logo-full-2048.png` / `1024.png` / `512.png`：用于 **GitHub `README.md` 顶部 Banner**、Social Preview 卡片及“关于（About）”弹窗。

### 2. `app_icon/` —— 跨平台自适应主程序图标（32-bit RGBA 纯透明背景）
* `masters/`：
  * `omnirec-app-icon-large-orbiting-1024.png`：1024px 完整多平台环绕母版（无文字丝带）。
  * `omnirec-app-icon-compact-focused-1024.png`：1024px 纯看板娘 + 大号 REC 按钮聚焦母版。
* `windows/`：
  * `omnirec.ico`：**自适应混合分辨率复合图标**（`16/24/32/48/64px` 为纯看板娘聚焦版，`128/256px` 为完整多平台环绕版），推荐默认使用。
  * `omnirec-compact-only.ico`：全尺寸均采用纯看板娘聚焦版的独立 `.ico` 备选。
* `macos/OmniRec.iconset/`：苹果标准 10 档图标集（`16x16` ~ `32x32@2x` 为纯看板娘聚焦版，`128x128` ~ `512x512@2x` 为多平台环绕版）。终端执行 `iconutil -c icns app_icon/macos/OmniRec.iconset -o OmniRec.icns` 即可一键打包。
* `png/omnirec-app-icon-{16..1024}x{16..1024}.png`：9 个全尺寸独立透明 PNG（`16~64px` 为聚焦版，`128~1024px` 为环绕版），可直接配置到 **Electron** 或 **Tauri** 中。

### 3. `tray_and_menubar/` —— 系统托盘与菜单栏三态图标（猫耳监听耳机符号）
统一视觉语言，包含三种运行状态：`idle`（待机空心环）、`monitoring`（青色雷达波）、`recording`（红色 `● REC` 点）：
* `windows/omnirec-tray-{idle|monitoring|recording}-{dark|light}.ico`（及对应 `16/24/32/48px` PNG）：
  * `*-dark`（白色线条）：适配 **Windows 深色任务栏**（默认推荐）。
  * `*-light`（深灰线条）：适配 **Windows 浅色任务栏**。
* `macos/omnirec-menubar-{idle|monitoring|recording}-Template.png` & `@2x.png`：macOS 原生黑白自适应模板图标（开启 `isTemplate = true` 自动黑白反色）。
* `macos/omnirec-menubar-{idle|monitoring|recording}-{dark|light}.png` & `@2x.png`：macOS 彩色状态版（在录制时保留醒目红色 `● REC` 圆点）。
* `svg/omnirec-tray-{idle|monitoring|recording}.svg`：24×24 矢量源文件。

### 4. `web_favicon/` —— Web 控制台与 GitHub Pages 网页图标
* `favicon.ico`（内置 `16/32/48px` 纯看板娘聚焦版）、`favicon-16x16.png`、`favicon-32x32.png`、`apple-touch-icon.png`、`android-chrome-192x192.png`、`android-chrome-512x512.png`。
