# 995842c macOS 全功能验收证据摘要

本目录归档了 8 张截图及[脱敏日志摘录](defect-log-excerpts.txt)。逐项结果见 [234 macOS 验收单](../../234-macOS手工全功能验收单.md)，双端发布结论见 [233 最终测试报告](../../233-候选版本全功能测试结果与缺陷.md)。原始日志与截图位于 Mac 测试机的临时 QA 根。

```text
/private/var/folders/0g/ts3ggjj159s53c2mt4wfxfvm0000gn/T/opencode/hivecast-234/
├── build-phase.log
├── rust-tests.log
├── ignored-tests.log
├── network-probes.log
├── network-probes2.log
├── release-build.log
├── dmg.log
└── qa/
    ├── data/ cache/ logs/ media/ webview/
    └── evidence/
```

QA 根只使用公开测试房间和合成录像，未读取或修改默认档案。默认库
`~/Library/Application Support/com.hivecast.desktop/hivecast.db` 在测试前后 SHA-256 均为
`0a5b27aed491e2fa435fbac922f55ac5826ad25f8a0a333f4422dd59fe02c85f`。

## 1. 工具链与产物

| 项目 | 实际值 |
| --- | --- |
| 提交 | `995842c3d7fce3f04b4aa5f855438ac46cfc7b19`（`main`） |
| 系统 | macOS 27.2.1（26B131），arm64，Apple A18 Pro，单屏 2408×1506 Retina（2×） |
| Node / pnpm / Rust | v24.22.3 / 12.23.0 / rustc 1.100.0 |
| FFmpeg / ffprobe | 9.0.2 / 9.0.2；未编译 libass |
| app | `src-tauri/target/release/bundle/macos/HIVECAST.app`，36.52 MiB，Mach-O thin arm64，adhoc 签名 |
| DMG | `HIVECAST_0.1.0_arm64.dmg`，16 MiB，SHA-256 `e62bf9e1fb9e9fe93306cac91b37bc5eaa9e07fc5c8ada6ff0fc655db87dfcac` |
| DMG 校验 | `hdiutil verify` 通过；`codesign --verify --deep --strict` 通过；`spctl --assess` 为 rejected（adhoc，非 Developer ID） |

清理后重构建：删除 `dist` 与约 17 GiB 的 `src-tauri/target`（含四个 crate 的旧 target），冻结安装后重新生成前端 8.8 MiB 产物并完成 Release 构建。`pnpm check:i18n` 通过（1207 键）；`pnpm check:docs` 因验收单引用的 233/09 文档和 README 索引缺失而失败，已在本轮补齐（见缺陷 D-06）。

## 2. 自动化门禁

```text
cargo test --lib --locked                 630 passed, 0 failed, 40 ignored
cargo test -p hivecast-ipc --locked        73 passed, 0 failed
cargo test -p hivecast-installer-win       14 passed, 0 failed
cargo fmt --check                          通过
cargo clippy --all-targets -D warnings     通过（app / ipc-types / installer-win）
node --test scripts/ci/release-regression.test.mjs  6 passed
```

另执行 21 组 `--ignored` 专项，20 组通过（部分过滤器命中 2 个用例），1 组 4 个 libass 烧录用例失败：

- 通过：`flv_merge`、`merge_61_clips`、`room_merge`、5 万行 CSV、本地 HLS 生命周期、活动回放读锁、时长校准（R-01）、
  `real_custom_transcode`、`real_ffmpeg_source`、合成片段管线、合并包数、私有分片音视频、孤儿回收、恢复登记、
  4:3 ASS 画布、真实分片切割、可播放合并、万文件命名性能、2000 场任务页、百万行弹幕索引。
- 失败：4 个 `post::tests::burn_*`，失败信息均为 `libass FFmpeg`；本机 FFmpeg 没有 libass，烧录专项受阻。

联网探针：B 站 `545068` 在播且返回 8 个线路组；斗鱼 `5526219`、虎牙 `825290/353322/13579/312520`、抖音 `59288147052` 房间信息可解析；斗鱼/虎牙弹幕 WS 探针通过；B 站弹幕 15 秒零消息、抖音匿名 WS 未取得消息，均按无登录态取证。B 站/虎牙扫码二维码生成接口可用。

## 3. 真机录制与回放

| 场景 | 结果 |
| --- | --- |
| B 站 `545068` 手动录制 142.766 s | 会话 `cc37e4a8…`；H.264 1280×720 + AAC 48 kHz 双声道；11,604,142 B；库内 `duration_ms=142766` 与 ffprobe 一致；`ffmpeg -xerror -f null` rc=0；9 条真实弹幕 |
| 同房边看边录 64.233 s | 会话 `47d42127…`；私有分片 1.5 MiB→2.3 MiB/10 s 持续增长；H.264+AAC；库内时长 64233 ms；停止后 4,886,141 B 可解码 |
| 录制中发 Cmd+Q | 应用直接退出，未弹活动任务确认；会话标 `aborted/app_exit`、`file_size=0`；重启后按 `split.json` 恢复为 700,607 B / 7,799 ms 的失败场次（缺陷 D-01） |
| 210 s 合成片（`duration_ms=0`） | 首次回放自动校准为 `210000`；窗口 `start_ms=0/window_ms=180000`；11:05:47 切到 `start_ms=30000/window_ms=180000`；进度 167→210 s 单调，无回跳；片尾可见 T=03:29，弹幕 `t=208s` 可见 |
| 播放中“转 MP4” | 返回 `这场录像还有媒体任务，先结束任务再操作`，未生成任务（缺陷 D-02） |

回放证据：`03-playback-179s.jpg`、`04-playback-190s.jpg`、`05-playback-end.jpg`。180 s 切窗时画面在 T=02:59 停留约 5 s，进度继续推进，随后在 T=03:04 恢复（观察项 D-05）。

## 4. 桌面与生命周期

- 单实例：同数据根第二进程 0.98 s 内退出并输出 `HIVECAST is already running`；第一实例保持运行。
- 不可访问数据根：日志先给出 `Cannot access … File exists`，随后 Tauri setup 触发 panic/SIGABRT，退出码 134；macOS 生成崩溃报告并在下次启动弹出“上次意外退出”对话框（缺陷 D-03）。
- 关窗到托盘：原生关闭后窗口消失、进程 PID 18677 保留；重新激活恢复同一窗口。
- 防休眠：开启后录制期间 `pmset -g assertions` 出现 `pid 18677(hivecast) … PreventUserIdleSystemSleep named: "HIVECAST is recording or watching"`；停录后释放。
- 回环服务：只监听 `127.0.0.1:<随机端口>`；错误令牌请求返回 404、空 body；离开观看并关闭槽位后无 `ffmpeg`、无 `cache/view` 目录。
- 正常 Cmd+Q（仅回放、无录制）退出干净：回放会话注销、无 ffmpeg、无残留缓存目录。

## 5. 安装包

- `hdiutil verify` 通过；挂载后可见 `HIVECAST.app`、`Applications -> /Applications`、`.background` 与 `.VolumeIcon.icns`。
- 复制到隔离目录后独立启动成功，版本 0.1.0，实际执行 arm64。
- 本机没有 rustup 与 x86_64 标准库，无法在本机构建 Universal 切片，也无法在 x86_64 真机运行；DIST-008 的 x86_64 分支按受阻记录。

## 6. 截图索引

| 文件 | 内容 |
| --- | --- |
| `01-monitor.jpg` | 四平台 8 房间监控列表（含 B 站/斗鱼/虎牙在播与抖音离线） |
| `02-watch-grid.jpg` | 四路四宫格，其中一路 `ffmpeg failed` 可重试 |
| `03-playback-179s.jpg` | 210 s 片跨 180 s 前，T=02:59，弹幕 175 s |
| `04-playback-190s.jpg` | 切窗后 T=03:10，进度继续 |
| `05-playback-end.jpg` | 片尾 T=03:29，播放结束 |
| `06-settings-storage.jpg` | 存储页实际隔离目录、FFmpeg 9.0.2 与缺少 libass 警告 |
| `07-burn-missing-libass.jpg` | 烧录预检 `缺少 libass，无法烧录`，开始按钮禁用 |
| `08-record-and-watch.jpg` | 同一房间边录边看 |
