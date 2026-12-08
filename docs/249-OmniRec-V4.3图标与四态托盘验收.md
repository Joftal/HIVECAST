# 249 OmniRec V4.3 图标与四态托盘双端验收

本轮把 `assets/icons/` 的 V4.3 图标包接入 Tauri 打包、安装器、macOS 菜单栏、Windows 托盘、README 与 Vite/Pages 网页图标，并在 macOS 27.2.1 arm64 与 Windows 11 x64 真机上完成四态与深浅任务栏复验。

- 应用代码候选：`b50e942`（`feat: integrate OmniRec V4.3 icons and four-state tray` + Windows 编译修正）
- 文档提交：`b5cc5d6`；macOS 与 Windows 测试机最终 HEAD 均为 `b5cc5d6`，工作区干净
- 结论：主图标、四态托盘、深浅主题、Dock/Finder、Windows 安装器与资源管理器图标均通过；无阻断项

## 1 配置落点

| 场景 | 文件 | 接入方式 |
| --- | --- | --- |
| Windows `.exe` / 安装器 / 卸载器 | `assets/icons/app_icon/windows/omnirec.ico` | `src-tauri/tauri.conf.json` 的 `bundle.icon` 由 tauri-build 嵌入主程序；`src-tauri/installer-win/build.rs` 单独嵌入安装器；卸载器复用安装器可执行文件 |
| Windows 安装界面 | `assets/icons/app_icon/png/omnirec-app-icon-128x128.png` | `src-tauri/installer-win/src/gui.rs` 以 data URI 注入 `ui.html` |
| macOS `.app` / Dock | `assets/icons/app_icon/macos/OmniRec.icns` | 由 `OmniRec.iconset` 经 `iconutil` 生成；`bundle.icon` 声明；包内落为 `Contents/Resources/OmniRec.icns` |
| macOS DMG 卷 | 同一 `OmniRec.icns` | `scripts/build-dmg.sh` 复制为 `.VolumeIcon.icns` 并设置卷属性 |
| Tauri 全尺寸 PNG | `assets/icons/app_icon/png/omnirec-app-icon-{16..1024}x{16..1024}.png` | 九档全部列入 `bundle.icon` |
| Windows 四态托盘 | `assets/icons/tray_and_menubar/windows/omnirec-tray-{idle,monitoring,recording,paused}-{dark,light}.ico` | 每个 ICO 内置 16/24/32/48/64px；按 `SystemUsesLightTheme` 与通知区域 DPI 选帧 |
| macOS 四态菜单栏 | `assets/icons/tray_and_menubar/macos/omnirec-menubar-{idle,monitoring,recording,paused}-{dark,light}@2x.png` | 彩色视网膜图；按 `NSStatusBarWindow.effectiveAppearance` 选 `VibrantDark`/`VibrantLight` |
| macOS 模板回退 | `omnirec-menubar-*-Template@2x.png` | 菜单栏窗口未就绪或读取失败时使用，并设置 `isTemplate = true` |
| 界面顶栏 / 关于 | `app_icon/png/omnirec-app-icon-24x24.png`、`48x48.png`、`64x64.png` | `src/App.tsx`、`src/features/settings/AboutSection.tsx` 现有引用 |
| README | `assets/icons/brand/omnirec-logo-full-1024.png` | 顶部 `<img width="360">` |
| Vite / GitHub Pages | `assets/icons/web_favicon/` | `python3 scripts/gen-icons.py` 同步到 `public/`；`index.html` 与更新日志生成器使用相对路径 |

`python3 scripts/gen-icons.py` 已重新生成 `OmniRec.icns` 并把 `favicon.ico`、16/32px PNG、Apple Touch Icon 与 192/512px Android 图标同步到 `public/`；`public/favicon.ico` 与 `assets/icons/web_favicon/favicon.ico` 的 SHA-256 均为 `df266352…`。

## 2 四态状态机

优先级从高到低：录制中 > 监控中 > 已暂停 > 待机。实现位于 `src-tauri/src/tray.rs`，由 `src-tauri/src/monitor.rs` 每秒同步。

| 状态 | 触发条件 | Windows 图标 | macOS 图标 |
| --- | --- | --- | --- |
| `idle` 待机 | 没有活动录制，也没有需要轮询的房间 | `omnirec-tray-idle-*.ico`，中心空心圆环 | `omnirec-menubar-idle-*.png`，中心空心圆环 |
| `monitoring` 监控中 | 自动检测开启且至少一个可见房间未暂停 | `omnirec-tray-monitoring-*.ico`，青色雷达波 | `omnirec-menubar-monitoring-*.png`，青色雷达波 |
| `recording` 录制中 | `Recorder::active_count() > 0`，优先于其他状态 | `omnirec-tray-recording-*.ico`，正红实心点 | `omnirec-menubar-recording-*.png`，正红实心点 |
| `paused` 已暂停 | 有可见房间，但自动检测关闭或所有房间都被手动暂停 | `omnirec-tray-paused-*.ico`，双竖杠 | `omnirec-menubar-paused-*.png`，双竖杠 |

Windows 每秒读取 `HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize\SystemUsesLightTheme`，并用 `GetSystemMetricsForDpi(SM_CXSMICON)` 读取通知区域 DPI；ICO 解码时选择「不小于目标尺寸的最小切图」，最大 64px 档不足时才放大。macOS 每秒在主线程读取 `NSStatusBarWindow` 的 `effectiveAppearance`，因此 wallpaper 染色导致「系统浅色但菜单栏深色」时仍能选对白框；主题未知才回退 Template。

## 3 macOS 验收

环境：macOS 27.2.1（26B131），arm64，Release `.app` 与 ad-hoc DMG。

### 3.1 包内主图标

```text
CFBundleIconFile = OmniRec.icns
cmp assets/icons/app_icon/macos/OmniRec.icns \
    src-tauri/target/release/bundle/macos/OmniRec.app/Contents/Resources/OmniRec.icns
→ 字节一致
SHA-256 = 986131c0bc2f642e04a3ea1309245e7184b2f1ee9968e41b22ac13f0942f511c
```

`iconutil -c iconset` 回读得到完整 10 档；`512x512@2x` 为 1024×1024。DMG 内核验通过，`.VolumeIcon.icns` 与源 ICNS 字节一致。DMG SHA-256 为 `9705539e3c89c5250e83479b92cc44c9179818a337271a07affd50104ab3b09e`。

### 3.2 菜单栏四态

运行时 `NSStatusBarWindow` 返回 `NSAppearanceNameVibrantDark`，应用选择 `-dark@2x` 彩色图，保留录制红点、监控青波与暂停黄杠。

![macOS 菜单栏四态放大](assets/249/macos-tray-icons-4states.png)

完整菜单栏（左侧第一个状态项为 OmniRec，含系统时间与相邻图标）：

| 状态 | 菜单栏截图 |
| --- | --- |
| 待机 | ![macOS 待机](assets/249/macos-menubar-idle.png) |
| 监控中 | ![macOS 监控](assets/249/macos-menubar-monitoring.png) |
| 录制中 | ![macOS 录制](assets/249/macos-menubar-recording.png) |
| 已暂停 | ![macOS 暂停](assets/249/macos-menubar-paused.png) |

资源层的三套菜单栏变体（dark / light / Template）与四态组合：

![macOS 菜单栏三套变体](assets/249/macos-tray-variants.png)

`-light@2x` 深灰框版本由四态资源与像素检查覆盖；本轮测试机菜单栏为 VibrantDark，运行时未触发 VibrantLight 分支。Template 回退分支由 `tray::macos::decodes_all_status_variants` 覆盖四态 × 三主题的 32×32 解码。

### 3.3 Dock、Finder、标题栏与关于

Dock 中出现 V4.3 多平台环绕图标，运行指示点在图标下方；Finder 大图标与窗口标题栏左侧均显示同一套图标。

| 位置 | 截图 |
| --- | --- |
| Dock | ![macOS Dock](assets/249/macos-dock.png) |
| Finder | ![macOS Finder](assets/249/macos-finder.png) |
| 录制中主窗口（标题栏图标） | ![macOS 主窗口](assets/249/macos-window-recording.png) |
| 关于页（48/64px 图标） | ![macOS 关于](assets/249/macos-about.png) |

## 4 Windows 验收

环境：Windows 11 x64，1920×1080 桌面，125% DPI；Release `omnirec.exe` 与 `OmniRec-v0.1.0-Windows-x64-setup.exe`。测试使用 `C:\Temp\omnirec-icon-qa` 隔离数据目录，未操作真实账号与录像。为缩短状态切换等待，测试库把 `monitor.interval_sec` 临时设为 5 秒；产品默认值仍为 30 秒。

### 4.1 编译、测试与打包

```text
cargo fmt --check                         ok
cargo clippy --all-targets --locked -D warnings  ok
cargo test --locked --lib                 ok（720 passed / 0 failed / 49 ignored）
cargo test --manifest-path installer-win/Cargo.toml --locked  ok（22 passed）
tsc -b && vite build                      ok
cargo build --release --features tauri/custom-protocol  ok
installer-win --pack                      ok
```

Windows 端 `omnirec.exe`（SHA-256 `A95E19F0…A604`，35,325 KB）与 setup（`23FA3B95…C5`，16,344 KB）均使用 `omnirec.ico`；安装器界面读取 128px PNG。安装器窗口与资源管理器中的 `.exe` / setup 图标如下：

| 场景 | 截图 |
| --- | --- |
| 安装器界面（128px PNG） | ![Windows 安装器](assets/249/windows-installer.png) |
| 资源管理器实际渲染（16px，3× 放大） | ![Windows 资源管理器图标](assets/249/windows-explorer.png) |
| 资源管理器窗口上下文 | ![Windows 资源管理器窗口](assets/249/windows-explorer-window.png) |

### 4.2 深色任务栏四态

系统 `SystemUsesLightTheme=0` 时，托盘按状态显示白色框 + 彩色中心；图标通过 `IsPromoted=1` 固定在任务栏通知区域。

![Windows 深色任务栏四态](assets/249/windows-dark-tray-4states.png)

### 4.3 浅色任务栏四态

系统 `SystemUsesLightTheme=1` 时，托盘切换到深灰框 + 彩色中心；红点与黄杠仍保留。

![Windows 浅色任务栏四态](assets/249/windows-light-tray-4states.png)

### 4.4 录制中的窗口与任务栏

录制 B 站测试房时，主窗口行内显示「录制中」，任务栏应用图标与通知区域托盘图标同时变为录制态。

![Windows 录制主窗口](assets/249/windows-window-recording.png)

## 5 自动化与回归

| 检查 | 结果 |
| --- | --- |
| macOS `cargo fmt --check` / `cargo clippy --all-targets --locked -D warnings` | 通过 |
| macOS `cargo test --locked --lib` | 726 passed / 0 failed / 46 ignored |
| 新增托盘单测 | 四态优先级、macOS 四态 × 三主题 32×32 解码、Windows 四态 × 深浅 × 多 DPI 选帧均通过 |
| `pnpm build` | 通过（Vite chunk 体积警告为既有项） |
| `pnpm check:docs` / `pnpm check:i18n` | 通过 |
| macOS Release `tauri build --bundles app` | 通过 |
| macOS DMG + `.VolumeIcon.icns` | 字节一致，`hdiutil verify` 通过 |
| Windows `cargo fmt` / `clippy` / 主程序测试 / 安装器测试 | 通过 |
| Windows Release 主程序 + setup 打包 | 通过 |
| Windows 深色/浅色任务栏四态与录制窗口 | 真机截图通过 |

## 6 边界与未覆盖

- macOS 本轮测试机菜单栏为 `VibrantDark`；`VibrantLight` 分支由资源检查与主题选择代码覆盖，未在浅色菜单栏真机上截图。
- Windows 任务栏截图使用 125% DPI 的 1920×1080 桌面；32/48/64px 选帧由单元测试覆盖，未逐一枚举 150%/200% 显示器。
- 安装器截图只停留在安装向导首页，未执行安装、升级、卸载；安装包哈希与资源已由构建产物验证。
- 本轮不涉及 Linux 托盘；非 Windows/macOS 分支仅保留 `-dark-24x24.png` 编译兜底。
