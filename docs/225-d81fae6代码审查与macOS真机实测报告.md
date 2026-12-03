# 225 · 提交 `d81fae6` 全面代码审查、macOS 真机实测与文档复核报告

> **审查目标提交**：`d81fae642f245306460e29478ba6be890f7ca6c4`（`fix: 修复录制收尾、弹幕回放与媒体文件归属并整理审查报告`）  
> **变更规模**：68 个文件（44 个产品源码/配置/绑定文件 `+4555 / -1380`，15 份 Markdown/HTML 文档与索引，14 个 `docs/assets/220..224` 证据资产）  
> **审查日期**：2026-12-03  
> **实机环境**：macOS 27.2.1（Build 26B131，Apple Silicon arm64，Retina 2×）；Homebrew FFmpeg 9.0.2（无 libass）+ 独立 libass FFmpeg 4.4（无同目录 `ffprobe`）；隔离测试目录运行最新编译的 `HIVECAST.app` Release 包（二进制 SHA-256：`9a10b1cb99c28eea7be8abcf332eb20a0a91c026e1379fbe229d0fd49cbc6d87`）  
> **真实主播样本**：B 站公开直播间 `545068`（老实憨厚的笑笑 / 德云色，在线约 29.8 万，匿名公开连接，完成了单段关自动 ASS、多段 60s 切分 + 开录后反转自动 ASS 开关、真实弹幕与自然 SC 采集、实机烧录与加锁合并）  
> **数据安全**：实测前已备份并校验默认用户库 `hivecast.db`（`PRAGMA integrity_check = ok`），测后确认原库 SHA-256 逐字节不变（`0a5b27ae...`），无残留进程与电源断言。  
> **后续修复**：本报告 §3 的 10 项 P1 已在提交 `ad0751a` 中逐项修复并推送 `origin/main`，20 项 P2 已在后续 P2 修复提交中完成并推送，8 项 P3 已在后续 P3 修复提交中完成并推送（P3-8 按产品决定不做旧内测兼容）。P1/P2/P3 的复现夹具与验收证据分别见 [226](226-P1问题确认修复与双平台验收.md)、[227](227-P2问题确认修复与双平台验收.md)、[228](228-P3问题确认修复与双平台验收.md)；逐项摘要见 §3.1.1、§3.2.1 与 §3.3.1。

---

## 1. 总体审查结论

**综合结论：核心方向成立，但 `d81fae6` 存在若干新引入的高危缺陷（P1）与未闭环的设计/文档问题，建议修复下列 P1 项后再对外发布。**

`d81fae6` 在 `fd333b9` 基础上系统性地解决了 [220](220-fd333b9弹幕录制与媒体库全面审查及Windows实测.md) 与 [223](223-录制与弹幕修改独立复审.md) 暴露的跨场误删、Windows 停录尾帧损坏、长片自然续播跳 45 秒、多段弹幕恢复、合并暂存发布与任务历史跨页分组等关键问题。**macOS 真机实测验证了其主链路可用**（包括实录 B 站 545068 单段/双段严格解码、WKWebView 跨 3 个 HLS 窗口 10 分钟时码连贯、5 张 SC 自然起播、90° 旋转 1080p 烧录、IOKit 防休眠持有与释放、APFS 权限与手改 ASS 保全、锁轨合并警告与解锁重并）。

但全面审查源码与周边调用链后，发现了 **10 项 P1（其中 7 项为 `d81fae6` 新引入或未修完）、20 项 P2、8 项 P3/设计缺陷**，以及 **`docs/219`–`224` 与相关设计文档中的 8 类需要修正的不实/过时表述**：

| 维度 | 新增/恶化于 `d81fae6` | 既有/未完全修复 | 合计 | 核心风险摘要 |
| :--- | :---: | :---: | :---: | :--- |
| **P0（直接丢未删录像）** | 0 | 0 | **0** | 220/223 的两条直接跨场误删路径已封堵 |
| **P1（高危功能/并发/安全/状态缺陷）** | **7** | **3** | **10** | 退出无超时死等 `media_commands` 写锁；exFAT 外置盘 `persist_noclobber` 全线失败；GIF 子帧解压炸弹（~1MB→~8GB）；合并半发布后永久卡死；`owned_files` 删源后漏清分片/旁挂且保留策略会拆散多段组；烧录取消竞态丢补登记提示；并发转封装/重试破坏库状态；原生 HLS 未等 `seekable` 叠加 `seekFloorRef` 冻结；`<video key>` 重置音量/卡死静音；`waiting`+1ms 清屏重排与 `overlap=false` 损坏；`ViewManager` 重连泄漏与 `media_play`/删除竞态 |
| **P2（中危缺陷/竞态/性能/i18n）** | **12** | **8** | **20** | FFmpeg 配置/缓存仍有双竞态；任务中心 `history_has_more`/24h 复活/`partial` 误报/全表扫描+N+1；`danmakuPrefs` 去防抖写风暴与失败分叉；`burn` 英文进度消息与 7 条新增错误漏译；`douyin_ws` 200ms 超时非取消安全等 |
| **P3 / 架构与设计缺陷** | **5** | **3** | **8** | 跨盘复制严格 `mtime` 等值破坏补登记；手导 `.export-N.ass` 删录残留；3 分钟窗尾 1.25s 冻结重播；macOS/Windows 停录超时不对称；`create_clip` 漏拷 `auto_ass`；`burn_1080p_respects_display_matrix` 单测不兼容 FFmpeg 4.4；`ts-rs` 单测污染工作区等 |
| **文档与报告勘误** | — | — | **8 类** | `222`/`224`/`220速览` 对退出、FFmpeg 竞态、原生 HLS、任务 ID、英文提示与 `<video>` 重建副作用存在夸大或遗漏；`223` 63 处源码行号链接已漂移；`221` 需回填本次 Mac 实测 |

---

## 2. 自动化门禁与 macOS 真机实测结果

### 2.1 本机 macOS 自动化门禁（`d81fae6`）

| 检查项 | 命令 / 工具 | 结果 | 关键观察与发现 |
| :--- | :--- | :--- | :--- |
| 前端 i18n | `pnpm check:i18n` | 通过（1,207 键） | 仅检中英键对齐，无法检出后端直返中文 |
| 文档自检 | `pnpm check:docs` | 通过（225 份基线文档） | 仅检链接存在性，不检行号漂移 |
| TypeScript & Release 构建 | `pnpm exec tsc -b` + `pnpm tauri build --bundles app` | 通过（`HIVECAST.app` 36.53 MiB） | Vite 提醒 `index`（611.73 kB）与 `hls`（578.17 kB）偏大 |
| Rust 格式与 Clippy | `cargo fmt --check`（双 crate）+ `cargo clippy --all-targets --locked -- -D warnings` | 通过（0 警告） | — |
| Rust 默认单测 | `cargo test --locked`（主库 + `ipc-types`） | 主库 **597 通过 / 0 失败 / 31 忽略**；IPC **73 通过** | **发现**：直接运行 `cargo test` 会让 `ts-rs` 给 `src/lib/bindings/*.ts` 47 个文件加上行尾空格（`scripts/check-deps.sh` 执行后工作区会变脏，须补跑 `pnpm gen:bindings`） |
| 忽略的 FFmpeg/大数据专项 | 16 项本地忽略单测 | **15/16 通过** | `post::tests::burn_1080p_respects_display_matrix` 在 Homebrew FFmpeg 9.0.2 下因无 libass 失败；切至独立 libass FFmpeg 4.4 后因测试夹具硬编码 `-display_rotation:v:0`（FFmpeg 5.0+ 参数）报错 `Option not found` 而失败（见 §3.3 第 6 项） |
| `docs/224` 证据包一致性 | 校验 [windows-verification.zip](assets/224/windows-verification.zip) 与 `source-manifest.json` | 100% 匹配 | zip SHA-256 `507680ac...` 与 44 份 `git_blob_sha256` 均与 `d81fae6` 逐字节一致 |

### 2.2 macOS 真机实测记录（对照 [221 · Mac 专项清单](221-fd333b9弹幕与录制Mac专项测试报告.md) M01–M12）

| 组别 | 本次实机执行内容 | 实际结果与证据 | 结论 |
| :--- | :--- | :--- | :--- |
| **M01 · FFmpeg 选择** | 1) 默认 Homebrew FFmpeg 9.0.2（无 libass）打开烧录弹窗；2) 设置页改指独立 libass FFmpeg 4.4（同目录无 `ffprobe`）后重开烧录弹窗并实烧 | 1) 预检正确识别 `0:31 · 1280×720 · 4.3 MB`、`缺少 libass，无法烧录` 且禁用开始按钮；2) 切换后立刻回退到 `/opt/homebrew/bin/ffprobe` 并显示 `libass 可用`，8 秒完成实烧 | 通过（并发切换竞态另见 P2-01） |
| **M02 · 真实主播分段录制** | 公开直播间 B 站 `545068`（老实憨厚的笑笑）：<br>• 场次 1：`auto_ass=false` 录 31s 后手动停录<br>• 场次 2：`auto_ass=true` + `split_max_duration_sec=60`，开录后将全局 `auto_ass` 改为 `false`，录约 100s 后手动停录 | • 场次 1：录制中落盘 `.part0000.hivecast-ts`，收尾后生成 `4,518,011 B` FLV（`31.433s`，1280×720 H.264+AAC）、6 条 JSONL、219 B Profile、无自动 ASS，全片严格解码退出码 `0`。<br>• 场次 2：写入 `.part0000/0001.hivecast-ts`，切分为 2 段：`c91f88f7`（`60.133s`，`6,691,950 B`，15 条弹幕 `t=462..53698`，220 B Profile，2,424 B 自动 ASS）与 `d2ea4a5b`（`39.899s`，`3,460,818 B`，4 条弹幕含 **1 条自然 ¥2 SC**，`t=952..25467`，220 B Profile，1,944 B 自动 ASS），两段严格解码退出码均为 `0`。<br>• **实机发现缺陷**：第二段 `d2ea4a5b` 库内 `auto_ass=0`（首段为 `1`），证实 `db::create_clip` 漏拷 `auto_ass`。 | 主流程通过；检出 `create_clip` 漏拷 `auto_ass` |
| **M03 · WKWebView 回放** | 1) 26s 5 张 SC 素材（¥30–¥1000）自然起播至第 8 秒截屏；<br>2) 10 分钟 `testsrc2` 带画面时码录像自然跨 `3:00`（180s）、自然跨 `5:15`（315s）并直跳至 `8:22`（502s），对比进度条与画面时码 | 1) 第 8 秒自然起播在右侧完整显示 5 张 SC 卡片；<br>2) **确认 macOS 27 arm64 WKWebView 支持 MSE，实际走 `hls.js` 引擎**（非 Safari 原生 HLS 兜底）：<br>  • 跨 `3:00`（`start_ms=135000`）：控件 `198000ms`（3:18）vs 画面 **`00:03:17.200`**<br>  • 跨 `5:15`（`start_ms=270000`）：控件 `318000ms`（5:18）vs 画面 **`00:05:18.333`**<br>  • 直跳 `8:22`（`position_ms=459770`, `start_ms=414770`）：控件 `502000ms` vs 画面 **`00:08:22.133`**<br>  • 原生 HLS 兜底分支（无 MSE 环境）仍存在 P1-08 缺陷。 | WKWebView/`hls.js` 主链路通过；原生 HLS 分支仍有 P1 缺陷 |
| **M04 · 旋转与烧录** | 1) 实录 B 站 FLV 跟随源烧录；<br>2) `1920×1080` + 90° 显示矩阵素材选 `1080p` 实烧 | 1) 产出 `11,717,982 B`（`31.500s`，1280×720 H.264+AAC），全片严格解码通过；<br>2) 预检显示 `0:04 · 1080×1920 · 3.1 MB`，3 秒烧完，ffprobe 实测成品 **`1080×1920`** H.264+AAC（未退化为 608×1080） | 通过（浮点数 rotation 解析缺口见 P2-14） |
| **M06 · IOKit 与退出** | 开启 `prevent_sleep=true` 后监测 `pmset -g assertions`（烧录中/录制中/结束后）；录制中点红叉关窗并取消；空闲时从设置页点红叉退出 | • 烧录与录制中均观测到 `PreventUserIdleSystemSleep named: "HIVECAST is recording or watching"`，结束后约 3 秒释放；<br>• 录制中关窗被任务拦截弹窗挡住，点取消后录制完整无损；<br>• 空闲在设置页关窗约 0.5 秒干净退出，零残留进程与断言，SQLite `integrity_check = ok`。 | 常规退出通过；长合并/重试退出死等见 P1-01 |
| **M07 · APFS 权限与字幕保全** | 首次手动导出 ASS → `stat` 检查权限 → 追加编辑标记取 SHA-256 → 第二次手动导出 ASS | 首次导出生成 `0644`（`-rw-r--r--`）`1407 B` `.ass`；追加标记后 SHA-256 `2b378b40...`；再次导出另存为 `0644` `1407 B` `.export-1.ass`，原 `.ass` SHA-256 逐字节不变 | APFS 通过；exFAT 外置盘回归见 P1-04 |
| **M09 · 锁轨合并与重并** | 对实录双段的首段 JSONL 执行 `chmod 000`，界面点击「合并本场 2 段」；再 `chmod 644` 恢复权限后重并 | 锁轨合并弹窗警告 `已合并：9.7 MB · 部分弹幕或字幕未能合并`，成品 `10,139,613 B`（`99.922s`）保留第二段 4 条事件且时间轴正确偏移至 `61085ms`/`74196ms`；解锁重并得到完整 19 条弹幕 | 通过（合并半发布卡死边界见 P1-03） |
| **M11 / M12 · 英语、任务中心与暗色外观** | 切换深色模式验证设置内嵌弹幕面板；快速连点 `右侧→左侧→右侧` 验证落库；切英文进任务中心核查 | 暗色内嵌面板选中态清晰可读；快切最终落库 `"scSide":"right"`；英文任务中心正常列出 12 条历史与 `ffmpeg ready` / `Disk free 137 GB` | 基础项通过（任务中心/i18n/动图边界见 §3） |

**macOS 真机截图证据**：

- [M03 · WKWebView 5 张 SC 第 8 秒自然起播](assets/225/m03-5sc-8s.png)
- [M03 · WKWebView 跨 3:00 窗后画面时码 00:03:17.200](assets/225/m03-cross180-live-k4.png)
- [M03 · WKWebView 跨 5:15 窗后画面时码 00:05:18.333](assets/225/m03-jump5m-k5.png)
- [M03 · WKWebView 直跳 8:22 画面时码 00:08:22.133](assets/225/m03-jump8m.png)
- [M12 · 深色主题设置页内嵌弹幕面板](assets/225/settings-dark-mac.png)

---

## 3. 代码审查发现的缺陷清单

### 3.1 P1 · 高危缺陷（10 项：7 项 `d81fae6` 新增/恶化，3 项既有未修）

#### P1-01 · 退出收尾无超时死等 `media_commands.write().await`，可令程序卡死 10–20 分钟【`d81fae6` 新引入】
- **位置**：[lib.rs](../src-tauri/src/lib.rs#L532-L543)、[commands.rs](../src-tauri/src/commands.rs#L1921)、[commands.rs](../src-tauri/src/commands.rs#L2161)、[commands.rs](../src-tauri/src/commands.rs#L2204)、[commands.rs](../src-tauri/src/commands.rs#L4587)、[postprocess.rs](../src-tauri/src/postprocess.rs#L226-L264)、[segment.rs](../src-tauri/src/segment.rs#L220-L226)
- **根因**：`d81fae6` 为几乎所有手动媒体命令加入了 `state.admit_media_command().await?`（持 `media_commands` 读锁），并在 `drain_app_tasks` 末尾无超时等待 `state.media_commands.write().await`。但 `post::shutdown()` 只取消 `post::run` 且最多等 6 秒，而 `sessions_merge` / `room_merge_sessions`（`run_merge_ffmpeg` 600s + `packet_counts` 600s）、`finalize_retry`（`segment::merge_range` 无超时）、`session_export_danmaku`、`media_delete_source`（同步移回收站）均**不响应退出取消**；甚至卡住超过 6 秒的 `post::run` 也会因仍持读锁而完全击穿 6 秒退出上限。
- **触发**：合并数小时大录像或执行 `finalize_retry` 期间触发强退/`SIGTERM`，主线程在 `RunEvent::Exit` 阻塞 `drain_app_tasks` 长达 10–20 分钟或永久卡死。
- **修复建议**：将合并 FFmpeg、`packet_counts`、`merge_range` 接入退出取消令牌；`drain_app_tasks` 等待 `media_commands.write()` 设有限截止时间（仅强制等短写操作/删除落库，对可中断转码/合并主动终止子进程）。

#### P1-02 · GIF 子帧解压炸弹绕过像素预算（~1 MB 输入可触发 ~8 GB RGBA 分配）【`d81fae6` 新引入】
- **位置**：[emote_frames/decode.rs](../src-tauri/src/emote_frames/decode.rs#L17-L26)、[emote_frames/decode.rs](../src-tauri/src/emote_frames/decode.rs#L80-L88)
- **根因**：`decode.rs` 只按 GIF 逻辑画布 `(w, h)` 检查 `<= 2048` 与 `w * h * count <= 64_000_000`，但 GIF89a 单帧可自带远大于逻辑画布的子帧尺寸。`image 0.25.10` 的 `GifFrameIterator::next` 每帧克隆新 `Limits` 仅限单帧 32 MiB（允许 `2896×2896`），且 `for (index, frame) in decoder.into_frames().enumerate()` 在检查 `index >= MAX_FRAMES` 之前已先解码下一帧。一个 `< 1 MB` 的恶意 GIF（10×10 画布 + 256 帧 `2896×2896`）即可触发 `256 × 32 MiB ≈ 8 GiB` RGBA 分配（且允许 3 路并发）。
- **修复建议**：改用 `gif::Decoder` 直接逐帧读取前校验 `frame.width`/`frame.height` 与累计解压像素上限，并在调用 `.next()` 前先判断 `index >= MAX_FRAMES`。

#### P1-03 · 合并发布中途失败或清理未登记 MP4 后，同一组片段永久无法再合并【`d81fae6` 新引入】
- **位置**：[merge_publication.rs](../src-tauri/src/commands/merge_publication.rs#L67-L72)、[merge_publication.rs](../src-tauri/src/commands/merge_publication.rs#L212-L267)、[commands.rs](../src-tauri/src/commands.rs#L2380-L2395)
- **根因**：
  1. 若 `publish()` 已把 `out.mp4` 移出暂存目录，但在发布 `.jsonl`/`.ass` 时失败/中断（`work_dir` 仍非空），此后用户手动删掉未入库的 `合并-*.mp4` 再重试，则 `was_removed()` 因 `work_dir` 仍存在而返回 `false`，进入 `publish()` 后因 `staged` 与 `dest` 均不存在永久报 `NotFound`。
  2. 若 `dir/ready.json` 已落盘、但 `dir/out.mp4` 被外部移除，[commands.rs:2391](../src-tauri/src/commands.rs#L2391) 直接返回 `Err(AppError::Path(dir))`，同样永久锁死该组片段的合并。
- **修复建议**：当 `dest` 与 `staged`（`out.mp4`）均不存在时，视为该次暂存已失效，清理残余 `work_dir` 与旧 `receipt` 后重新开始合并。

#### P1-04 · 全线改用 `persist_noclobber` 在 macOS/Linux exFAT 外置硬盘上不可用【`d81fae6` 新引入回归】
- **位置**：[merge_publication.rs](../src-tauri/src/commands/merge_publication.rs#L188)、[burn_output.rs](../src-tauri/src/db/burn_output.rs#L59)、[post.rs](../src-tauri/src/post.rs#L1644)、[post.rs](../src-tauri/src/post.rs#L1670)、[postprocess.rs](../src-tauri/src/postprocess.rs#L674)、[postprocess.rs](../src-tauri/src/postprocess.rs#L1403)
- **根因**：`d81fae6` 把所有发布路径（转封装、转换、自定义后处理、烧录、合并、弹幕合并、Profile 复制、ASS 导出）统一改为 `tempfile::TempPath::persist_noclobber`。在 `tempfile 3.27.0` Unix 实现中，`persist_noclobber` 调用 `renamex_np(..., RENAME_EXCL)`，仅对 `ENOSYS`/`EINVAL` 回退 `hard_link`。在 macOS/Linux 常见的 **exFAT / FAT32 / 部分 SMB/FUSE 外置录制盘**上，`RENAME_EXCL` 返回 `ENOTSUP` 且文件系统不支持硬链接，导致上述所有功能在外置 exFAT 盘全部失败。
- **修复建议**：在 `ENOTSUP`/`EOPNOTSUPP`/`EPERM`（非目标存在）且已持有 `lock_recording_names()` 与预先 `path_entry_exists` 校验的情况下，提供安全的无覆盖回退策略。

#### P1-05 · `owned_files` 在 `source_deleted=true` 时漏清分片/旁挂，且保留策略会拆散多段录像组【部分新引入 / 既有未修完】
- **位置**：[retention.rs](../src-tauri/src/retention.rs#L105-L147)、[retention.rs](../src-tauri/src/retention.rs#L200-L228)、[db.rs](../src-tauri/src/db.rs#L2045-L2076)
- **根因**：
  1. `owned_files` 在 `source_deleted == true` 时将 `original` 置 `None`，跳过清理 `split.json`、`ffmpeg.pid`、`split-src`、`.partNNNN.hivecast-ts` 以及无 `danmaku_path` 时的旁挂，导致孤儿文件永久残留并占死 `recording_stem_in_use`。
  2. `retention::enforce_from_settings` 仍按单条 `record_session` 行计算过期/超额。当时间或容量红线落在多段录像的 Clip 0 与 Clip 1 之间时，会**单独删除 Clip 0**，留下 `group_id` 指向已删行的残缺分组（而手动删除在 [commands.rs:4691-4694](../src-tauri/src/commands.rs#L4691-L4694) 明确禁止拆散分组）。此外若 Clip 1 有 `burn_receipt` 或 `post_state='posting'`，`retention_rows` 也不会排除 Clip 0。
- **修复建议**：保留策略以整组（`COALESCE(group_id, id)`）为淘汰单位，并检查组内所有成员的活跃任务/`burn_receipt`；删源后仍从 `source_path` 仅追踪专属内部文件（`split.json`/`ffmpeg.pid`/`split-src`/`.hivecast-ts`）。

#### P1-06 · 烧录发布期取消竞态覆盖补登记诊断，且 `persist_noclobber` 失败遗留脏 `burn_receipt`【`d81fae6` 新引入】
- **位置**：[post.rs](../src-tauri/src/post.rs#L346-L350)、[post.rs](../src-tauri/src/post.rs#L1303-L1337)、[burn_output.rs](../src-tauri/src/db/burn_output.rs#L52-L72)、[commands.rs](../src-tauri/src/commands.rs#L1804-L1815)
- **根因**：
  1. `publish_burn_output` 在 `spawn_blocking` 中已把成品发布到磁盘、但 `finish_session_burn` 入库失败时，若期间恰好收到取消或退出信号，[post.rs:346](../src-tauri/src/post.rs#L346) 会无条件将结果覆写为 `STATE_CANCELLED / "后处理已取消"`，吞掉「成品已保存到某路径，重启可补登记」的提示，并留下 `burn_state='cancelled'` + 非空 `burn_receipt` 的矛盾状态。
  2. [burn_output.rs:52-63](../src-tauri/src/db/burn_output.rs#L52-L63) 先 `UPDATE record_session SET burn_receipt=...` 再调用 `persist_noclobber`；若发生非 `AlreadyExists` 错误（权限、空间、exFAT）或 1000 个候选名用尽，数据库不回滚 `burn_receipt`，下次重启会把真实错误改写成误导性的 `"待登记烧录文件已缺失或改变"`。

#### P1-07 · 并发 `session_remux` / `post_retry` 破坏数据库记录与 `file_path`【既有未修】
- **位置**：[commands.rs](../src-tauri/src/commands.rs#L1493-L1530)、[commands.rs](../src-tauri/src/commands.rs#L1977-L2039)、[post.rs](../src-tauri/src/post.rs#L294-L300)
- **根因**：`session_remux` 和 `post_retry` 只持共享读锁 `use_media`，未建立与 `BurnGuard` 同级的单会话互斥：双击同一命令时第二次立即拿到 `STATE_FAILED("同一后处理任务正在运行")` 并回写覆盖库内 `post_state`（甚至在第一次刚成功后把 `file_path` 回滚成旧 `.flv`）；而 `session_remux`（`manual:{id}`）与 `post_retry`（`manual:{id}:retry`）任务 ID 不同，可同时启动两个 FFmpeg 并发修改同一场录像。

#### P1-08 · 前端播放器三项高危缺陷：原生 HLS 未等 `seekable`、`<video key>` 重置音量/卡死静音、同窗复用丢定位【`d81fae6` 新引入/恶化 + 既有】
- **位置**：[Player.tsx](../src/features/watch/Player.tsx#L290-L295)、[Player.tsx](../src/features/watch/Player.tsx#L340-L367)、[Player.tsx](../src/features/watch/Player.tsx#L439-L444)、[Player.tsx](../src/features/watch/Player.tsx#L488-L510)、[Player.tsx](../src/features/watch/Player.tsx#L724)、[local.rs](../src-tauri/src/local.rs#L157-L175)
- **根因**：
  1. **原生 HLS 分支（无 MSE 时触发）**：`local.rs` 在首个 2s 分片落盘即返回就绪，而 [Player.tsx:439-443](../src/features/watch/Player.tsx#L439-L443) 仅在 `loadedmetadata` 时单次赋值 `video.currentTime = startAtRef.current`（未检查 `video.seekable` 或监听 `durationchange`/`progress`）。一旦被夹紧至 2s，新增的单调下限 `seekFloorRef` 会把进度条和弹幕冻结在 `startMs + 45s` 长达 43 秒（同样会波及慢盘/4K 下 `hls.js` 分片未就绪的场景）。
  2. **`<video key={url + ":" + reloadKey}>` 副作用**：新建 `<video>` 默认 `volume=1.0`，而音量同步 `useEffect` 仅依赖 `[volume]` 未依赖 `[url, reloadKey]`；`startPlayback` 自动播放失败 `.catch` 时未还原 `video.muted = volumeRef.current === 0` 且切源竞态会泄漏 `startingRef = true`，导致用户手动点播时静音卡死或 100% 音量爆音。
  3. **同窗复用丢定位（既有未修）**：开片初期 FFmpeg 尚未转满 180s（如只转到 40s），用户拖到 `1:30`，`withinWindow` 为假而请求 `mediaPlay`，但后端 `local.rs:158` 命中当前窗口返回相同 `url` + 新 `offsetMs`，而前端 `useEffect` 不监听 `startAtSec`，定位被静默丢弃。

#### P1-09 · `DanmakuCanvas` 回放两项高危缺陷：缓冲期微动清屏跳轨、`overlap=false` 损坏时间戳与 O(N²) 卡顿【`d81fae6` 新引入】
- **位置**：[DanmakuCanvas.tsx](../src/features/watch/DanmakuCanvas.tsx#L633-L643)、[DanmakuCanvas.tsx](../src/features/watch/DanmakuCanvas.tsx#L1005-L1041)
- **根因**：
  1. `waiting` 事件将 `paused` 置 `true`；若期间 `currentTime` 前进哪怕 1ms（或起播初帧 `videoPlaying` 尚为 `false`），`(pausedRef.current && pos !== replayLastPos)` 触发全屏清空重建，所有在屏滚动弹幕瞬间跳轨闪变。
  2. 回放循环每入队一条消息就立刻 `spawn(message.offsetMs)`；当关闭「允许重叠」（`overlap=false`）且轨道满时，队头消息 A 被 `unshift` 放回，下一轮消息 B 入队后 `spawn(t2)` 会以 B 的时间戳 `t2` 去尝试生成 A，既篡改 A 的 `bornAt`（与视频时钟错位），又触发队头阻塞与 O(N²) 重复排版。

#### P1-10 · 观看端重连泄漏 FFmpeg 进程/目录 + 回放与删除并发竞态【既有未修】
- **位置**：[view.rs](../src-tauri/src/view.rs#L631-L667)、[view.rs](../src-tauri/src/view.rs#L776-L834)、[commands.rs](../src-tauri/src/commands.rs#L4696-L4699)、[commands.rs](../src-tauri/src/commands.rs#L4829-L4842)
- **根因**：
  1. `ViewManager::supervise` 在 `start_once` 超时返回 `Err` 后直接重试并覆写 `state.child`/`session_id`/`dir`，未调用 `teardown` 且无 `kill_on_drop(true)`，每次超时均泄漏 `StreamServer` 路由、缓存目录甚至未退出的 FFmpeg。
  2. `media_play` 未获取 `db.use_media(&session_id)` 与 `admit_media_command()`，在 `media_delete` 执行 `local.stop` 之后、`remove_owned_files` 之前可并发重开同一视频，在 Windows 上直接引发文件句柄占用导致删录失败。

#### 3.1.1 P1 修复结果（2026-12-03 补记）

> 下列修复已在提交 `ad0751a`（`fix: 修复 P1 退出收尾、发布回退与回放删除缺陷`）落地并推送到 `origin/main`。上面的 P1 正文保留为 `d81fae6` 时点的审查记录，便于对照“审查发现 → 修复 → 验收”；完整复现夹具、命令输出和截图见 [226](226-P1问题确认修复与双平台验收.md)。

| 编号 | 修复落地 | 验证结果 |
| :--- | :--- | :--- |
| **P1-01** | [lib.rs](../src-tauri/src/lib.rs) 增加全局退出信号、15 秒整体收尾上限、3 秒媒体写锁等待上限；[process.rs](../src-tauri/src/process.rs) 的 `begin_shutdown` 同时停止探测；[postprocess.rs](../src-tauri/src/postprocess.rs) 合并 FFmpeg 每 100ms 检查退出；[segment.rs](../src-tauri/src/segment.rs) 分片合并改走可取消 `media_probe`；[commands.rs](../src-tauri/src/commands.rs) 合并入口检查退出信号。 | `media_quiesce_never_waits_forever_for_a_stuck_reader` 通过；`p1_01_shutdown_cancels_a_hanging_merge` 用挂起 300 秒的假 FFmpeg 验证，退出信号后 **0.4 秒**返回并杀掉子进程；Windows 回放中托盘退出 **0.779 秒**，无残留进程。 |
| **P1-02** | [emote_frames/decode.rs](../src-tauri/src/emote_frames/decode.rs) 在解码像素前用 `gif` 解码器 `skip_frame_decoding + check_frame_consistency` 逐帧校验子帧边界与 256 帧上限，并把 GIF 单帧分配上限收紧到逻辑画布 RGBA。 | 新增 `rejects_gif_subframe_larger_than_the_logical_canvas`：2×2 画布 + 64×64 子帧被拒绝；原有 GIF/APNG/WebP 动画测试通过。 |
| **P1-03** | [merge_publication.rs](../src-tauri/src/commands/merge_publication.rs) 增加 `Resume::{Publish,Restart}`、`resume()`、`discard()`；[commands.rs](../src-tauri/src/commands.rs) 在 Ready 和 `staged_checkpoint` 两条路径上，发现成品与 `out.mp4` 都不存在时清理失效暂存并重新合并。 | `stale_merge_checkpoint_restarts_instead_of_locking_the_group` 通过：旧逻辑永久返回 `Path(dir)`，新逻辑清理工作目录、登记单重开为 `Encoding`。 |
| **P1-04** | 新增 [fsutil.rs](../src-tauri/src/fsutil.rs)：保留“目标存在不覆盖”语义，仅在 `ENOTSUP/ENOSYS/EINVAL/EPERM` 且目标确实不存在时退回同目录普通 rename；合并、烧录、转封装、转换、弹幕合并、Profile 复制、ASS 导出全部改用该包装。 | 真实 exFAT 镜像回归：原始 `persist_noclobber` 返回 `ENOTSUP(45)`，包装函数发布成功；APFS 覆盖保护测试通过。 |
| **P1-05** | [retention.rs](../src-tauri/src/retention.rs) 改为按 `COALESCE(group_id,id)` 整组淘汰，组成员任一录制中、待登记烧录、后处理活跃或清单未完成即跳过；`owned_files` 在 `source_deleted=true` 时仍追踪 `split.json`、`ffmpeg.pid`、`split-src`、残留分片和弹幕旁挂。 | 新增整组合计/待登记烧录阻断整组测试、删源后分片清理测试；61 片段合并测试的保留候选由 61 行收窄为 1 行（合并产物登记后 2 行）。 |
| **P1-06** | [error.rs](../src-tauri/src/error.rs) 新增 `AppError::Published`；[db/burn_output.rs](../src-tauri/src/db/burn_output.rs) 发布失败回滚 `burn_receipt`，登记失败返回带成品路径的 `Published`；[post.rs](../src-tauri/src/post.rs) 增加 `PostOutcome.published` 与 `settle_outcome`，退出取消不再覆盖“成品已保存、重启可补登记”。 | `failed_burn_publication_clears_the_receipt`、`published_burn_failure_survives_exit_cancellation` 通过；既有“发布成功但登记失败、重启补登记”测试仍通过。 |
| **P1-07** | [commands.rs](../src-tauri/src/commands.rs) 的 `session_remux`、`post_retry` 从共享读锁改为会话级 `try_write_owned`，第二个请求在启动 FFmpeg 前返回“这场录像还有媒体任务”，不再回写 `post_state`/`file_path`。 | 与删除、回放共用同一把 `session_media_lock` 的路径测试通过；未做双窗口同时调用式 GUI 压测。 |
| **P1-08** | [Player.tsx](../src/features/watch/Player.tsx) 原生 HLS 等待 `seekable` 覆盖目标（8 秒兜底并从实际位置起播）；音量同步依赖 `url/reloadKey`，自动播放失败时还原 `muted/volume`；新增 `startAtSec` 变化监听，同窗复用也能定位。 | `tsc -b`、`vite build`、macOS/Windows Release 构建通过；macOS WKWebView 实测走 `hls.js`（MSE），无 MSE 的原生 HLS 分支仅代码级确认。 |
| **P1-09** | [DanmakuCanvas.tsx](../src/features/watch/DanmakuCanvas.tsx) 暂停时忽略 `currentTime` 微动，只认 `seekRevision` 与播放中的大跳；滚动队列保存入队时刻与已排版结果，延迟上屏按原始时刻计算位置，不再用后一条弹幕的时间戳覆盖队头。 | macOS 暂停 4 秒两张截图 SHA-256 完全一致；Windows 暂停 4 秒截图视觉一致，在屏弹幕未清空、未跳轨。 |
| **P1-10** | [view.rs](../src-tauri/src/view.rs) 在 `start_once` 失败重试前先 `teardown`，记录并等待 `detach` 的后台收尾任务，`shutdown_all` 并行收尾；[local.rs](../src-tauri/src/local.rs) 的 `Active` 持有会话读锁直到停止；[commands.rs](../src-tauri/src/commands.rs) 删除/删源先停回放再拿写锁。 | `active_replay_holds_the_session_read_lock` 通过；**Windows 实机播放 0:05 时删除整场，确认后视频文件与数据库行均删除、无占用错误**。 |

#### 3.1.2 P1 修复后的剩余验证边界

1. **P1-08 原生 HLS**：macOS WKWebView 实测支持 MSE，实际走 `hls.js`；无 MSE 的 Safari/旧 WebKit 环境仍需专项执行“2 秒分片先到、目标 90 秒”场景。
2. **P1-01 长合并**：已用挂起 300 秒的假 FFmpeg 覆盖退出取消与子进程回收；尚未生成真实多小时、几十 GB 的大文件做磁盘吞吐计时。
3. **P1-07 并发**：写锁已在命令入口生效；正常 UI 忙碌时会禁用按钮，未做双窗口/双客户端同时调用式压测。

---

### 3.2 P2 · 中危缺陷、竞态、性能与 i18n 问题（20 项）

| 编号 | 模块与位置 | 缺陷描述 | 来源 |
| :--- | :--- | :--- | :--- |
| **P2-01** | [ffmpeg.rs:45-68, 193-208](../src-tauri/src/ffmpeg.rs#L45-L68) | `set_configured_path` 在清缓存槽前先递增 `CONFIG_GENERATION`（并发 `cached_probe` 可把旧缓存当新代数返回），且 5s `is_runnable` 在锁外执行，慢调用 A 可覆写快调用 B | `d81fae6` 未修完 |
| **P2-02** | [task_center.rs:317-321, 383, 1242-1267](../src-tauri/src/task_center.rs#L317-L383) | `history_has_more` 仅比较 `closed_group_count > kept_sessions`，忽略被截断的独立任务（`merge` / 孤立任务），在 100 场录像 + 若干合并任务时合并历史彻底不可达且隐藏「加载更多」 | `d81fae6` 新引入 |
| **P2-03** | [task_center.rs:322-328, 456-461, 876-895, 1311-1352](../src-tauri/src/task_center.rs#L322-L328) | `run.ended_at` 取全组最新任务结束时间（含成功任务），而 `failed_24h` 与 `incidents` 按 `run.ended_at` 判定：5 天前的旧烧录失败只要今天导出一次成功的 ASS，就会复活进「24h 失败」与异常卡 | `d81fae6` 新引入 |
| **P2-04** | [task_center.rs:484-516, 740-746](../src-tauri/src/task_center.rs#L484-L516) | `superseded` 过滤只清退失败/中断/取消态而保留更早的 `done` 任务；单片录像首次烧录/导出成功、第二次失败时，整场显示「部分失败（`partial`）」而非「失败」 | `d81fae6` 新引入 |
| **P2-05** | [db.rs:2515-2563](../src-tauri/src/db.rs#L2515-L2563)、[task_center.rs:419-423](../src-tauri/src/task_center.rs#L419-L423)、[commands.rs:5047-5078](../src-tauri/src/commands.rs#L5047-L5078) | `task_center_page` 每次轮询持 DB 锁做 `record_session` + `task_history` 全表扫描，再对最多 300–1000 组做 N+1 `split_manifest_for` + 同步 `Path::is_file()`；5 万行 CSV 导出直接写无缓冲 `File` | `d81fae6` 新增 + 既有 |
| **P2-06** | [lib.rs:336-345, 521](../src-tauri/src/lib.rs#L336-L345)、[lifecycle.rs:65-72, 164-216](../src-tauri/src/lifecycle.rs#L65-L72)、[tray.rs:74](../src-tauri/src/tray.rs#L74) | 托盘退出、自动退出与「立即退出」未走异步预清理，仍在 `RunEvent::Exit` 主线程阻塞；关窗收尾中二次点关窗会误弹 `close-blocked` 并重新拉起主窗；打开烧录预检期间点关窗误报「正在处理录像」 | `d81fae6` 新引入 |
| **P2-07** | [local.rs:107-256](../src-tauri/src/local.rs#L107-L256)、[view.rs:276, 304-311, 467-469](../src-tauri/src/view.rs#L467-L469) | `LocalPlayer::open` 持 `closed` 锁跨越 12s+4s 等待且无退出取消，拖慢退出；`ViewManager::shutdown_all` 串行 teardown（最多 16s）且漏等 `detach`/`close` 脱离槽位的 FFmpeg | 部分新引入 |
| **P2-08** | [commands.rs:2166-2194](../src-tauri/src/commands.rs#L2166-L2194) | `room_merge_sessions` 在获取 `use_media` 读锁**之前**就读会话并跑 `ensure_merge_finalized`，加锁后查到新行却丢弃、继续传旧快照给 `run_merge`（TOCTOU） | `d81fae6` 新引入 |
| **P2-09** | [commands.rs:1505, 2007](../src-tauri/src/commands.rs#L1505)、[recorder.rs:4401](../src-tauri/src/recorder.rs#L4401) | `session_remux`（`manual:{id}`）、`post_retry`（`manual:{id}:retry`）与 `recover_split_manifest` 仍使用固定任务 ID，重试或跨重启会 `ON CONFLICT DO UPDATE` 覆写旧失败历史 | 未修完（漏于 222） |
| **P2-10** | [commands.rs:2080, 4682, 4728](../src-tauri/src/commands.rs#L4682) | `media_delete` / `media_delete_group` 即便 `delete_file=false`（仅删库记录）也会先跑 `recover_burn_output` 访问磁盘，外置盘离线且有待登记 `burn_receipt` 时无法删除失效记录；`media_delete_source` 在校验 `recording`/空闲前先改动烧录状态 | `d81fae6` 新引入 |
| **P2-11** | [post.rs:189-205, 266, 396-402](../src-tauri/src/post.rs#L189-L205)、[i18n.rs](../src-tauri/src/i18n.rs)、[error.rs:62](../src-tauri/src/error.rs#L62) | 英文界面仍漏译大量文案：`post::Ctx::emit` 烧录进度/失败消息未翻译；`"源文件不存在"` 缺失译文；`d81fae6` 新增 7 条中文错误（如 `录像正在清理，请稍后重试`、`这场录像还有媒体任务...`、`录像不存在或烧录成品仍待登记`、`合并暂存文件已改变`、`已补登记上次生成的烧录版`）及 `AppError::Path` 均未接入翻译 | `d81fae6` 新引入 + 未修完 |
| **P2-12** | [filename.rs:215-259](../src-tauri/src/filename.rs#L215-L259)、[postprocess.rs:1394-1416](../src-tauri/src/postprocess.rs#L1394-L1416)、[ffmpeg.rs:88-121](../src-tauri/src/ffmpeg.rs#L88-L121) | 全局 `NAMES` 锁内每轮候选做 2 次全目录 `read_dir` + 14 次 `lstat`；`write_danmaku_ass` 递增序号无上限；`ffmpeg::resolve_with_source` 与 `probe_binary` 无总扫描超时；多处同步磁盘/子进程 I/O 直接跑在 Tokio worker 上 | `d81fae6` 新引入 + 未修完 |
| **P2-13** | [postprocess.rs:277-306, 333, 527](../src-tauri/src/postprocess.rs#L277-L306) | `verify_merge_packets`（`packet_counts`）未迁移至 `process::media_probe`，超时后不等待回收 `ffprobe`（Windows 下会锁住待清理的 `out.mp4`），且在异步线程同步调 `probe_binary()` | 未修完（漏于 224 #13） |
| **P2-14** | [post.rs:825-833](../src-tauri/src/post.rs#L825-L833) | `probe_burn_source` 仅用 `as_i64()` 解析 `side_data_list[].rotation`，若 ffprobe 输出浮点旋转角（如 `-90.0`）会漏判竖屏导致重现 608×1080 过度缩图 | `d81fae6` 新引入 |
| **P2-15** | [emote_frames.rs:15-55](../src-tauri/src/emote_frames.rs#L15-L55)、[emote_frames/decode.rs:20, 42-57](../src-tauri/src/emote_frames/decode.rs#L20-L57)、[replayEmote.ts:23-65](../src/features/watch/replayEmote.ts#L23-L65)、[DanmakuCanvas.tsx:299-301, 1149-1163](../src/features/watch/DanmakuCanvas.tsx#L1149-L1163) | 后端无表情缓存/去重；`ApngDecoder` 32 MiB 内存上限会误拒合法 `>1448px` APNG；前端每次调弹幕滑块即销毁 `ReplayEmotes` 重下全部动图，且采用 FIFO 而非 LRU 淘汰、队列满 64 时永久退化静态 | `d81fae6` 新引入 |
| **P2-16** | [Player.tsx:512-528, 633-638, 724, 731-736](../src/features/watch/Player.tsx#L724-L736) | `<video key>` 每 3 分钟强制退出画中画（PiP）并闪黑屏/加载圈；`onSeeked` 未更新 `Player` 本地 `positionMs` 导致暂停拖动在 WebKit 上回弹；`seekFloorRef` 遇到关键帧回落会短暂卡表 | `d81fae6` 新引入 + 既有 |
| **P2-17** | [DanmakuCanvas.tsx:1030, 1046-1052](../src/features/watch/DanmakuCanvas.tsx#L1030-L1052) | 固定弹幕 `spawnFixed` 位于清理过期 `fixedItems` 之前，4 Hz 低帧率下过期未清的旧固定弹幕会挤占新弹幕轨道，破坏低/高帧率排版一致 | `d81fae6` 新引入 |
| **P2-18** | [RoomRecordingsPage.tsx:538-556, 768-832, 1553-1575](../src/features/media/RoomRecordingsPage.tsx#L1553-L1575) | 剧院切上/下一段先 `setPlaying(null)` 卸载整窗并清空 `theaterGroup` 触发二次拉库，且未禁用 `!hasFile` 片段（点到缺文件片段会关掉正常播放并报错）；快速切版本 `main→burn→source` 泄漏 HLS 播放槽 | 既有（受 `theaterGroup` 放大） |
| **P2-19** | [danmakuPrefs.ts:148-217](../src/lib/danmakuPrefs.ts#L148-L217)、[SettingsView.tsx:854](../src/features/settings/SettingsView.tsx#L854)、[TasksPage.tsx:1499-1507](../src/features/tasks/TasksPage.tsx#L1499-L1507) | 去掉 240ms 防抖导致拖滑块引发 SQLite 写入风暴；写库失败仍乐观写入 `localStorage` 且切走设置页无离开提醒，造成前端渲染与后台快照分叉；`TasksPage` 重试烧录缺防连点锁与卸载保护 | `d81fae6` 新引入 + 既有 |
| **P2-20** | [danmaku.rs:3915-3930](../src-tauri/src/danmaku.rs#L3915-L3930)、[douyin_ws.rs:57, 98, 231](../src-tauri/src/douyin_ws.rs#L57-L98)、[local.rs:146-147](../src-tauri/src/local.rs#L146-L147)、[recorder.rs:2056-2088](../src-tauri/src/recorder.rs#L2056-L2088) | 抖音 WS 生产循环用 200ms `timeout` 包裹非取消安全的 `ws.send`（ACK/心跳超时会静默丢弹幕批）且建连无超时；`duration_ms==0` 录像无法拖动或跨 3 分钟窗；`recorder::respawn_inner` 未持 `child_launches` 读锁与检查 `is_shutting_down()`，退出期续录可写出残留 `.ffmpeg.pid` | 既有 + `d81fae6` 遗漏 |

#### 3.2.1 P2 修复结果（2026-12-03 补记）

> 20 项 P2 已逐项确认；16 项完成修复与回归，4 项保留明确边界。完整复现、命令输出与 GUI 证据见 [227](227-P2问题确认修复与双平台验收.md)。

| 编号 | 状态 | 修复/验证摘要 |
| :--- | :--- | :--- |
| P2-01 | 已修复 | 先递增 ffmpeg 配置代际并清缓存，再执行慢探测；过期探测不覆盖新配置。 |
| P2-02 | 已修复 | `history_has_more` 同时比较录像场次与独立任务总数；新增截断测试。 |
| P2-03 | 已修复 | 新增 `run_failure_at`，24h 失败按失败任务自身时间过滤；旧失败不被新成功复活。 |
| P2-04 | 已修复 | 旧 done 保留审计但不参与状态聚合；post/remux 归一为同一尝试组。 |
| P2-05 | 已优化 | 收尾清单批量查询 + 复合索引 + CSV `BufWriter`；2,000 场模拟 74→51ms，普通库可接受。 |
| P2-06 | 已修复 | 启动时安装 `EXIT_HANDLE`，关窗/托盘/Cmd+Q 统一异步收尾；macOS Cmd+Q 0.33 秒、Windows 关窗 0.03 秒退出。 |
| P2-07 | 已修复 | `LocalPlayer` 的 `closed` 改原子量 + opening 门闩，在途 open 检查退出并杀 ffmpeg。 |
| P2-08 | 已修复 | `room_merge_sessions` 加锁后重新读取整场快照并校验，再合并。 |
| P2-09 | 已修复 | 手动转封装/重试/manifest 恢复任务 ID 加随机段，不再覆写旧失败历史。 |
| P2-10 | 已修复 | `delete_file=false` 不再访问待登记烧录；删源先校验 recording/空闲再动烧录状态。 |
| P2-11 | 已修复 | burn 进度事件本地化；补齐源文件不存在、媒体任务、清理中、合并暂存等中英对照。 |
| P2-12 | 已确认可接受 | ASS 导出序号封顶 1000；ffmpeg/ffprobe 扫描加 8 秒截止；10,000 文件目录模拟 9.5ms，暂不需要继续优化。 |
| P2-13 | 已修复 | `packet_counts` 改走可取消 `media_probe`，并异步探测 ffprobe。 |
| P2-14 | 已修复 | 旋转角支持数字/浮点/字符串与 `tags.rotate`；新增浮点旋转测试。 |
| P2-15 | 已修复 | 后端 64 项/32 MiB 帧图集缓存；APNG 预算 64 MiB；前端 `ReplayEmotes` 跨外观存活并改 LRU。 |
| P2-16 | 已修复 | `<video>` key 只保留 reloadKey；`onSeeked` 更新本地位置并修正关键帧回退。 |
| P2-17 | 已修复 | 先清理过期固定/滚动弹幕，再 `spawnFixed`/`spawn`。 |
| P2-18 | 已修复 | 剧院切段新增 `switchClip`，不卸载整窗；跳过缺文件片段；回收过期变体。 |
| P2-19 | 部分修复 | 弹幕外观写库加 240ms 防抖；写库失败回滚到最后确认值（localStorage 随状态回滚）；烧录重试防连点并加卸载保护。macOS 用外部 SQLite 写锁实测失败提示与回滚；设置页离开提醒仍未做。 |
| P2-20 | 已修复 | duration=0 回放前 ffprobe 探测；抖音 WS 建连 10 秒超时；respawn 持锁并检查退出。 |

---

### 3.3 P3 与架构/设计缺陷（8 项）

1. **跨盘便携复制下严格 `SystemTime` 等值校验破坏补登记设计**（[burn_output.rs:101](../src-tauri/src/db/burn_output.rs#L101)、[merge_publication.rs:183, 201](../src-tauri/src/commands/merge_publication.rs#L183)）：注释明确声明用于支持便携目录跨盘迁移，但跨盘复制（如 NTFS→exFAT 2 秒精度、APFS→SMB）会导致 `mtime` 截断或微变，严格 `==` 失败后会直接废弃待登记成品（`burn` 留下磁盘孤儿，`merge` 报错阻断）。建议放宽至 `size` + 内容采样哈希或容忍 ≥2s 精度误差。
2. **`windowEndMs` 名义封顶导致每 3 分钟窗口衔接出现 ~1.25 秒弹幕/时钟停顿并重播**（[Player.tsx:252-255, 294, 754](../src/features/watch/Player.tsx#L252-L255)）：FFmpeg `-c copy -t 180` 实际在 ~181.25s 闭合 GOP，前端把进度封顶在 `180_000` 导致 1.25 秒内时钟和弹幕冻结，随后 `onEnded` 从 `180_000` 开新窗重播这 1.25 秒；且 `-ss` 置于 `-i` 前配合 `-c copy` 在长 GOP（4–8s）直播源上会带来数秒级换窗时间轴偏移（[local.rs:377-393](../src-tauri/src/local.rs#L377-L393)）。
3. **macOS 与 Windows 停录策略不对称**（[recorder.rs:1649-1664, 1872-1896](../src-tauri/src/recorder.rs#L1649-L1664)）：Windows 删房兜底已改为优雅停录（4 秒超时强杀），但 macOS/Unix 删房兜底仍直接 `kill_and_wait`（`SIGKILL`）易损尾帧；反过来普通停录时 Windows 有 4 秒超时兜底，macOS/Unix 在 `poll_exit` 无超时（若 FFmpeg 卡 IO 忽略 `SIGINT`，须等 60 秒假死看门狗）。
4. **手动导出的 `.export-N.ass` 与删录/保留策略所有权边界未统一**（[retention.rs:220-228](../src-tauri/src/retention.rs#L220-L228)）：删除整场录像或过期清理不会删除 `.export-1.ass` 等手动副本，长期积累可能留下无宿主字幕；若为有意保留，应在产品文档与删除提示中明确告知。
5. **损坏的 `burn_receipt` 永久卡死单条录像的所有操作**（[burn_output.rs:85-90](../src-tauri/src/db/burn_output.rs#L85-L90)）：若 `burn_receipt` JSON 异常，`recover_burn_output` 报错但不清空该列，导致该录像的烧录、删除、删源和保留策略全部被阻断。
6. **数据库与测试工程卫生项**：
   - [db.rs:1125-1132](../src-tauri/src/db.rs#L1125-L1132) `create_clip` 未从首段拷贝 `auto_ass`（本次 macOS M02 真机实测已直接复现：`clip0.auto_ass=1`, `clip1.auto_ass=0`）；
   - [db.rs:50](../src-tauri/src/db.rs#L50) 初始建表 DDL 漏列 `burn_receipt`（仅靠 `migrate` 补列）；
   - [post.rs:2203](../src-tauri/src/post.rs#L2203) 忽略单测 `burn_1080p_respects_display_matrix` 使用 FFmpeg 5.0+ 的 `-display_rotation:v:0` 造夹具，在带 libass 的 FFmpeg 4.4 上无法执行；
   - [ipc.ts:448-455](../src/lib/ipc.ts#L448-L455) 新增 `danmakuEmoteFrames` 插在 `danmakuProfileGet` 的 JSDoc 注释下方导致注释错挂；
   - [commands.rs:2342-2350](../src-tauri/src/commands.rs#L2342-L2350) `pending-merges/<key>.lock` 永不清理，失败的 `.hivecast-merge-<uuid>/` 目录也不在 `cleanup_stale_temp_files` 清理范围内；
   - [scripts/check-deps.sh](../scripts/check-deps.sh#L57) 跑完 `ipc-types` 单测后未重跑 `pnpm gen:bindings`，会给 47 个 TS 绑定文件引入行尾空格脏 diff。
7. **筛选态卡片展示与长路径 Toast 细节**：[RoomRecordingsPage.tsx:1468-1472](../src/features/media/RoomRecordingsPage.tsx#L1468-L1472) 在「仅看有弹幕」筛选开启且禁用 `+N` 时仍显示 `已加载 X/Y 段`；[toast-stack.module.css:19, 36-39](../src/components/arc/toast-stack/toast-stack.module.css#L19-L39) 未设 `overflow-wrap: anywhere`，超长绝对路径导出提示与多行合并警告可能水平裁切。
8. **开发期旧分片格式切换说明**：内部录制分片由 `.partNNNN.ts` 改为 `.partNNNN.hivecast-ts` 后，升级前异常崩溃遗留的旧 `.partNNNN.ts` 分片将不再被 `collect_parts` 恢复或 `owned_files` 清理（[224](224-录制与弹幕剩余问题修复及Windows验证.md) 已注明按开发期新格式，面向老内测用户升级时需注意兼容性提示）。

#### 3.3.1 P3 修复结果（2026-12-03 补记）

> P3-1 至 P3-7 已修复/收口；P3-8 按产品决定不做旧内测格式兼容。完整验收见 [228](228-P3问题确认修复与双平台验收.md)。

| 编号 | 状态 | 修复/验证摘要 |
| :--- | :--- | :--- |
| P3-1 | 已修复 | mtime 比较改为 2 秒容差；新增“mtime +1s 后仍补登记”测试。 |
| P3-2 | 已修复 | 播放器按实际媒体 duration 计算窗口终点；macOS 6:40 实录从 3:00 起连续推进无冻结。 |
| P3-3 | 已修复 | Unix 停录/删房统一 SIGINT + 4 秒超时强杀；B 站 545068 双平台真实对比均全片解码通过：macOS 删房尾差 0.266s，Windows 删房尾差 0.366s。 |
| P3-4 | 已修复 | 删录/保留策略清理 `.export-N.ass`，新增测试。 |
| P3-5 | 已修复 | 损坏 `burn_receipt` 清空并置 failed，不再阻断删除/烧录。 |
| P3-6.1 | 已修复 | `create_clip` 继承首片段 `auto_ass`，新增测试。 |
| P3-6.2 | 已修复 | 初始 DDL 补 `burn_receipt`，新库结构测试通过。 |
| P3-6.3 | 已修复 | 5+ 用 `-display_rotation`，4.4 回退 rotate metadata；B 站自带 FFmpeg 4.4 实测旋转烧录通过，输出 1080×1920。 |
| P3-6.4 | 已修复 | `ipc.ts` JSDoc 移回正确函数。 |
| P3-6.5 | 已修复 | 合并结束删 lock、启动清理超龄 lock/暂存目录；新增清理测试。 |
| P3-6.6 | 已修复 | `check-deps.sh` 测试后重跑 `gen:bindings`。 |
| P3-7 | 已修复 | 筛选态隐藏“已加载 X/Y 段”；Toast 长路径加 `overflow-wrap`。 |
| P3-8 | 不修改 | 当前无对外老用户，不做旧 `.partNNNN.ts` 兼容；新分片测试通过。 |

---

## 4. `d81fae6` 内含审查报告与设计文档的核查与修改建议

逐篇核对本提交新增/修改的 `docs/219`–`224`、`docs/220-审查结果速览.html` 以及 `docs/09`、`27`、`78`、`84`、`214`、`215`、`218` 后，确认以下 **8 处需要修订**：

| 文档 | 位置 | 现状问题 | 修改建议 |
| :--- | :--- | :--- | :--- |
| [224](224-录制与弹幕剩余问题修复及Windows验证.md) & [220速览.html](220-审查结果速览.html) | `224:L3, L25-L43, L49`；`html:L62` | 1) 宣称「20 项必修问题已修复，第 10 项原生 HLS 已修复并通过组件测试」；实际上 **#05/#06** 引入了长合并/重试退出死等（P1-01），**#10** 未按 223 要求校验 `seekable`（P1-08），**#11** 引入了 `waiting` 清屏跳轨与 `overlap=false` 损坏（P1-09），**#18/#19** 仍有 `history_has_more` 漏独立任务/24h 复活/`partial` 误报（P2-02~04）；<br>2) `224:L49` 对 `<video>` 独立重建仅提收益，未记录其破坏 PiP、音量重置及 1.25s 窗尾冻结/重播副作用；<br>3) 文头仍写「基线 `fd333b9` 加工作区修改」，提交后应补充对应提交号 `d81fae6`。 | 收窄 #05/#06/#10/#11/#18/#19 的完成口径并指向本文新编号；在 `224` 文头与 `220速览.html` 补标 `d81fae6`，并补充列出新增回归与残余边界。 |
| [222](222-录制与弹幕问题修复及Windows验证.md) | `222:L22, L25, L32` | 表格宣称三项已完整修复，但源码仍存在明确缺口：<br>• `L22`「后到的探测改回旧 FFmpeg」→ 仍有代数/清槽顺序与锁外 `is_runnable` 双竞态（P2-01）；<br>• `L25`「重启复用普通任务号」→ `session_remux`/`post_retry`/`recover_split_manifest` 仍用固定任务 ID（P2-09）；<br>• `L32`「英文烧录错误返回中文」→ `post::Ctx::emit`、`"源文件不存在"` 及新增 7 条错误仍漏译（P2-11）。 | 在 222 对应行标注「部分修复」或加注本文复审发现的剩余路径。 |
| [221](221-fd333b9弹幕与录制Mac专项测试报告.md) | `221:L3, L23-L36` | 当前记录为 `0 / 12 组待执行`，且文件名仍带 `fd333b9` 而正文已改为 224 修复版验收清单；`M03` 尚未登记 macOS WKWebView 实际命中的播放引擎。 | 回填本次在 `d81fae6` 上的 macOS 真机实测结果（M01/M02/M03/M04/M06/M07/M09/M11/M12 已实测通过项与检出问题），并明确记下 **macOS 27 arm64 WKWebView 实际走 `hls.js`（MSE）**，尚余 M05/M08/M10 故障注入项及离线三色动图逐帧取样待补齐。 |
| [223](223-录制与弹幕修改独立复审.md) | 全文 63 处 `../src-...#L...` 链接 | 63 个可点击源码行号链接均指向 222 未提交工作区快照（非 Git 提交），在 `d81fae6` 上已明显漂移（如 `retention.rs#L217`、`post.rs#L580`、`recorder.rs#L3626` 均已落到无关行）。 | 为行号链接补充函数/符号名锚点描述，或去掉易误导的 `#Lxxx` 片段仅保留文件链接与快照说明。 |
| [215](215-弹幕全局外观与会话覆盖.md) | `215:L54-L58` | 写明「写入失败时设置页显示错误」，但未说明去除了 240ms 防抖、失败时仍乐观写入 `localStorage` 且离开设置页无拦截导致前后端分叉。 | 同步说明当前失败回退边界（或在修复 P2-19 后更新为真实行为）。 |
| [09](09-弹幕子系统.md) & [214](214-四平台弹幕功能说明.md) | `09:L3, L80-L82`；`214:L49, L174` | `09:L3` 称「当前回放以视频时钟计算弹幕年龄」，需注意 `overlap=false` 与 `fixedItems` 退场时序在 `d81fae6` 有回归；`09:L82` 未说明手导 `.export-N.ass` 在删录时不会被自动清理。 | 修复 P1-09 / P2-17 后口径即成立；另补明 `.export-N.ass` 的删除归属策略。 |
| [27](27-M7.1-录制健壮性.md) & [78](78-录制后处理实现与验收.md) | `27:L73`；`78:L3` | `27` 写「Windows 普通停录 4 秒无响应才强杀，Unix 继续使用 SIGINT」，未说明 Unix 删房兜底仍直接 SIGKILL 且普通停录无 4 秒兜底；`78` 未提 exFAT 外置盘 `persist_noclobber` 限制及旧 `.partNNNN.ts` 兼容边界。 | 补齐双平台停录行为差异说明，并在修复 exFAT 兼容前标明文件系统限制。 |
| [219](219-99644f3至8b81083审查报告-复核版.md) | `219:L19-L26` | 已正确撤回原「全部闭环」结论并导流至 220/221/224，修订方向正确；但第 0 节末尾仍写「后续工作区的 Windows 修复及复验见 224」，建议补记对应提交 `d81fae6` 及本文链接。 | 轻度润色即可，无需重写历史正文字段。 |

---

## 5. 建议修复优先级路线图

> **执行状态（2026-12-03 补记）**：第一批 P1-01/02/03/04/05/06/08/09 与第二批 P1-07/10 已在提交 `ad0751a` 中落地；P2 的 20 项也已在后续 P2 修复提交中完成/验收；P3-1 至 P3-7 已在后续 P3 修复提交中完成/推送，P3-8 按产品决定不做旧内测兼容。逐项结果见 §3.1.1、§3.2.1、§3.3.1 以及 [226](226-P1问题确认修复与双平台验收.md)、[227](227-P2问题确认修复与双平台验收.md)、[228](228-P3问题确认修复与双平台验收.md)。

1. **第一批（发布前必修 · 数据安全、退出卡死与核心播放）**：
   - **P1-01**：让 `sessions_merge` / `room_merge_sessions` / `finalize_retry` / `packet_counts` 响应关闭取消，并给 `drain_app_tasks` 等待 `media_commands.write()` 设有限超时；
   - **P1-04**：为 `persist_noclobber` 增加 exFAT/FAT32（`ENOTSUP`）安全发布回退；
   - **P1-03 & P1-05 & P1-06**：修复合并半发布永久卡死、保留策略按整组淘汰 + 删源后清理专属分片/清单、`burn_receipt` 失败回滚与取消竞态保护；
   - **P1-02**：用 `gif::Decoder` 严格限制单帧与总解压像素，消除 GIF 子帧解压炸弹；
   - **P1-08 & P1-09**：修复原生 HLS `seekable` 等待、`<video key>` 音量/静音同步、同窗复用 `startAtSec` 响应、`waiting` 误清屏跳轨与 `overlap=false` 回放排队。
2. **第二批（并发健壮性与核心体验）**：
   - **P1-07 & P1-10**：为 `session_remux` / `post_retry` 增加单会话互斥；`ViewManager` 超时重试前先 `teardown`；`media_play` 接入 `db.use_media`；
   - **P2-01 ~ P2-04 & P2-08 ~ P2-11**：修 FFmpeg 缓存代数竞态、任务中心 `history_has_more` / 24h 复活 / `partial` 误报、`room_merge_sessions` TOCTOU、剩余固定任务 ID、`delete_file=false` 离线删记录、以及补齐英文烧录进度与新增报错翻译。
3. **第三批（性能、细节与文档收口）**：
   - 优化 `task_center_page` 查询与 `NAMES` 锁内 `read_dir`、`danmakuPrefs` 适度防抖与失败不落 `localStorage`、`ReplayEmotes` 移出样式 effect + LRU、`douyin_ws` 取消安全重构、跨盘补登记放宽 `mtime` 校验、修复 `create_clip` 漏拷 `auto_ass` 与 FFmpeg 4.4 单测兼容，并同步修订 `docs/221`、`222`、`223`、`224` 与 `220-审查结果速览.html`。
