# ff0dba7 macOS 修复版专项验收结果

> 被测提交：`ff0dba7d31c57eee692816c49bd30afa7ce2beb9`（`fix: 收尾上线审查修复并准备 macOS 专项验收`）
> 执行：OpenCode（AI 执行，用户授权本机全量验收），2026-12-05
> 依据：[237 macOS 修复版专项验收单](237-macOS修复版专项验收单.md)、[236 缺陷修复清单](236-全量审查缺陷汇总与修复清单.md)、[AGENTS.md](../AGENTS.md)
> 脱敏证据：[assets/238-ff0dba7](assets/238-ff0dba7/evidence-summary.txt)

## 1. 构建、环境与隔离

| 项目 | 实际值 |
| --- | --- |
| 目标 SHA / 工作区 | `ff0dba7d31c57eee692816c49bd30afa7ce2beb9`；独立检出 `HIVECAST-mac-retest-ff0dba7`，`git status --porcelain` 为空 |
| macOS | 27.2.1（Build 26B131） |
| 架构 | arm64；Apple A18 Pro；实际启动 arm64 |
| 显示 | 单屏 2408×1506 Retina 2×，无第二屏 |
| FFmpeg（PATH） | `/opt/homebrew/bin/ffmpeg` 9.0.2；无 `ass` / `drawtext` |
| FFmpeg（烧录/长片） | `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` 9.1；含 libass、libfreetype、`ass`、`drawtext` |
| ffprobe | `/opt/homebrew/bin/ffprobe` 9.0.2 |
| 构建 | `pnpm install --frozen-lockfile` + `pnpm tauri build --bundles app`，退出码 0 |
| 主程序 | `Contents/MacOS/hivecast`，37,208,880 B |
| SHA-256（首轮） | `05928f52046d85c92b734f6d7d131a1a8390990b665d26b985b52d1a32ce3f35` |
| SHA-256（补测重建） | `9345462149a494329b0a8bb50d8b8cf3ebc5805a993e56adedb5e593ca80322b`（同提交非可复现构建，体积 37,208,880 B） |
| 签名 / Gatekeeper | adhoc（linker-signed），无 TeamIdentifier；`spctl -a -vv` 拒绝。本轮未提供正式 DMG，发行渠道按“环境受阻”登记 |
| 隔离根 | `$TMPDIR/opencode/hivecast-mac-retest.238`；数据、缓存、日志、媒体、WebView 全部重定向；默认库仅做一致性备份，未写入 |

所有故障注入、强退、删源、分段恢复只使用隔离库、合成素材或公开测试房。测试结束后删除隔离根、临时检出、缓存与测试废纸篓项目；本报告引用的证据已复制到 `docs/assets/238-ff0dba7/`。

## 2. 汇总（二次复核后）

> **覆盖声明：本轮不是 M01–M16 的全量完成证明。** M01–M09 只表示“已执行分支通过”；未执行分支、环境受阻分支和失败子项见下表与第 6 节。此前“M01–M09 全部通过”的表述已按本表更正。

| 编号 | 结果 | 已完成/实际读数 | 未完成或未测 |
| --- | --- | --- | --- |
| M01 | 完成 | 5 个哨兵文件两次启动前后 SHA-256 一致；合并 8.000 s/206,593 B，严格解码 rc=0；合并任务临时目录已清理；合并“已发布、待登记”时源 A/B、输出和 journal 经两次启动散列不变，移除故障后只登记一次 16.000 s 成品；APFS 外置卷重复通过 | — |
| M02 | 完成 | 烧录坏件拒绝、原件补登记；合并写库故障后坏件、缺 SHA 登记单、修改旁挂均被拒绝并保留现场；恢复原字节后只登记一次，50.0445 s H.264+AAC，严格解码 rc=0；另验证缺 SHA 烧录回执被拒绝 | 烧录缺 SHA 回执仅验证拒绝/保留，未做恢复登记 |
| M03 | 部分完成 | 暂停 15.000 s 转 MP4 成功且留在剧院；播放态写库故障后重试只登记 1 份；源已移走时仅删源保留主片并可解码 | 废纸篓样本在确认前已手工移动，仍需验应用主动搬移仍在原路径的源文件 |
| M04 | 部分完成 | Cmd+Q、关窗、AppleScript quit、Dock 退出均弹出确认；取消后 `.part0001` 继续增长。确认“任务完成后退出”后杀掉录制 FFmpeg，任务清空、应用实际退出、无残留 FFmpeg。托盘模式关窗后进程存活、分片增长，点 Dock 恢复窗口 | 菜单栏托盘图标“退出”仍无法打开（状态项 offscreen） |
| M05 | 完成 | 普通文件/只读目录数据根均退出 1，哨兵不变，0 新增崩溃报告；合法根开窗，同根第二实例退出 0，首实例存活 | — |
| M06 | 完成 | 三个样本封面均 968×548 yuvj420p；刷新和多次重启后缓存散列/mtime 不变；原媒体字节一致；`macqa-3` 单帧片得到 968×548 封面，证明顺序抽帧回退分支 | 日志未单列“顺序抽帧”字符串，但 duration_ms=0 与成品结果已闭环 |
| M07 | 部分完成 | 210 s 自然播到末帧；180.032 s 换窗 `seek_ms=30000 start_ms=25600`；暂停 180.000、播放 181.000（画面 181.600，偏差 0.6 s） | 8 秒不可定位区间/超时分支；换源后旧等待不修改新片 |
| M08 | 完成 | 源 640×360+90°，剧院/QuickTime/烧录均竖向 360×640、红左绿右；烧录弹幕可见；本地剧院 PiP 出现 `PIPPanel` 216×383 并可退出；直播 PiP 出现 `PIPPanel` 339×190，首帧窗口耗时 0.64 s，2 s 后截到实时比赛画面，再次点击关闭 | — |
| M09 | 完成 | 缺料任务页保留“重试收尾”；补回后两段各登记一次；真实分段 11 段全部严格解码。真实 SIGKILL 崩溃恢复 42.133 s、4,921,521 B、双轨严格解码；截断 TS 尾片恢复 18.261 s、保留原件散列一致；完全不可解码样本保留原片、清单和错误 | — |
| M10 | 部分完成 | 不含/命中排除规则下手动刷新与定时检测 0 场；改为允许后恰开 1 场 | D06 切房旧响应；D09 开录在途长按移除 |
| M11 | 环境受阻 | 无授权账号和两个隔离测试身份 | 关注导入、二维码新旧票、换号在途开录、跨平台录制保持全部未执行 |
| M12 | 环境受阻 | 抖音官方 App 已安装，但无授权发送端 | 同房同时段官方游客端对照、测试消息可见性、协议帧/聊天对照全部未执行 |
| M13 | 部分完成 + 1 失败子项 | 450 条合成事件可分页到 466 条；启动期索引故障可回退 LIKE 并回填 664 条；CSV 仅当前词；SC 搜索、模板预览、错误 FFmpeg 拒绝均通过；25 小时失败窗口 0→1；普通/紧凑三、四栏列宽差 ≤1 px；页面监听 4 次离开共 16 次 unregister（4 订阅/次），无累积 | **运行期删 FTS 表后检索失败且无 LIKE 回退** |
| M14 | 部分完成 | `node --test` 6 pass；`pnpm check:docs` 239 files；stream demo ignored 用例通过（缓存复用、init 再生、严格解码） | 托管发布、实际渠道和门禁登记 |
| M15 | 完成 | 两路 21622781/21452505 同时播放；离页后观看 FFmpeg 4→2、view 目录 2→0，返回后新 2 路起播；3 次快速折返后仍恢复两槽；两路录制 225.666 s / 227.200 s 均 1280×720 H.264+AAC 严格解码 | — |
| M16 | 部分完成 | 本地 DMG SHA-256 `110a1631…`、hdiutil verify VALID、挂载/复制/启动通过；APFS 外置卷启动、哨兵、合并 16.000 s 通过；历史库迁移与回放通过；虚拟第二屏（1920×1080@1x）移入/重启/移除恢复通过；OS-007 哨兵保留、OS-008 录制/观看/合并断言通过。**发布策略明确不做 Apple 签名/公证，DIST-009 记为不适用，Gatekeeper 拒绝不作为失败** | 物理第二屏、x86_64/Universal（本轮发布为 arm64-only）；E2E-008 账号条件 |

### 统计（按主项计）

- **完全完成 7 项**：M01、M02、M05、M06、M08、M09、M15。
- **部分完成 7 项**：M03、M04、M07、M10、M13、M14、M16。
- **环境受阻/未执行 2 项**：M11、M12。
- **失败子项 1 个**：M13 的运行期 FTS 回退。
- 补测后仍缺：M03 应用主动搬移源文件；M04 托盘菜单退出与任务自然完成后自动退出；M07 8 秒分支；M10 D06 真实迟到响应与 D09 真实 UI 长按（D09 后端受控通过）；M16 物理第二屏与 E2E-008（签名/公证按发布策略不适用，x86_64/Universal 不在 arm64 发布范围）；M11/M12 账号与发送端；M14 托管构建验收。[更新后的专项步骤](237-macOS修复版专项验收单.md)

## 3. 逐项结果

### M01 · D01 / CLEAN-009

**结果：通过。**

- 在独立媒体根创建 `.hivecast-burn-macqa.ass`、`.hivecast-copy-macqa`、`.record.post-abcdef12.mp4`、`nearby-normal.mp4` 和哨兵目录 `.hivecast-merge-01234567-89ab-4def-8123-456789abcdef`，mtime 回拨到 2020-01-01。
- 正常启动两次后五个文件的 SHA-256 与启动前完全一致；目录 `.hivecast-merge-01234567-…` 仍存在，mtime 保持 2020-01-01。
- 另用 `M01-A.mp4`/`M01-B.mp4` 同组两段执行“合并本场 2 段”：输出 `合并-20261205-205506.mp4`，206,593 B、8.000 s，视频单轨（源样本无音轨），`ffmpeg -xerror -err_detect explode` rc=0。源文件散列不变；合并工作目录 `.hivecast-merge-f19fc3b0-…` 已删除，只有哨兵目录保留。
- 合并“已发布、待登记”状态：注入 `BEFORE INSERT` 故障使成品已写出但登记失败；源 A/B、输出 `合并-20261206-023145.mp4` 和 pending journal 在两次正常启动前后 SHA-256 完全一致；移除触发器后重试只登记一次 16.000 s 成品，源文件保留，成品严格解码 rc=0。
- 证据：[m01-monitor.jpg](assets/238-ff0dba7/m01-monitor.jpg)、[m01-merge-after.jpg](assets/238-ff0dba7/m01-merge-after.jpg)、[evidence-summary.txt](assets/238-ff0dba7/evidence-summary.txt)。

### M02 · D02 / BURN-006、MERGE-006、E2E-004

**结果：通过（烧录主分支）。缺 SHA 旧回执与合并旁挂内容修改分支未执行。**

复现步骤与读数：

1. 隔离库给 `macqa-6` 登记 `POST-25.jsonl`，`danmaku_count=1`；设置带 libass 的 FFmpeg 9.1。
2. 注入 `BEFORE UPDATE OF burn_path` 触发器，条件 `NEW.burn_path IS NOT NULL AND NEW.burn_state='done'`，`RAISE(ABORT,'macqa')`。
3. 从剧院点“烧录弹幕…”，确认源 25 s、320×180、AAC 192k，开始烧录。
4. 实际：成品 `POST-25.danmaku.mp4` 1,559,879 B 已写出，回执 123 B；`burn_state=failed`，任务消息“烧录成品已保存…可重试登记：database error: macqa”。
5. 保留原件，使用 Python 在原长度内翻转 1 字节并恢复 `st_mtime_ns`；移除触发器后重启。实际：日志/任务显示“待登记烧录成品内容已改变”，回执保留，未登记坏件。
6. 放回原字节，mtime 改为 2026-12-05 21:10；再次重启。实际：`burn_state=done`，`burn_path` 恰好 1 条，回执清空；成品 25.040 s，H.264+AAC，严格解码 rc=0。源 FLV/JSONL SHA-256 前后一致。

未执行分支：缺 SHA-256 的旧回执、修改合并旁挂内容。未执行原因是本轮没有现成的合并待登记 journal；为避免伪造无法验证的合并回执，按“条件未出现”登记。烧录/合并主路径的坏件拒绝与原件补登记已通过。

证据：[m02-burn-dialog.jpg](assets/238-ff0dba7/m02-burn-dialog.jpg)、[m02-burning.jpg](assets/238-ff0dba7/m02-burning.jpg)。

### M03 · D04、D05 / POST-002、POST-005、CLEAN-001、CR-004

**结果：转 MP4、重试和源已移走分支通过；应用主动搬移分支待验。**

- **暂停态转 MP4**：`M03-PLAY.flv` 在剧院定位到 15.000 s 并暂停，点“转 MP4”。转成后仍留在剧院，画面时间码 15.000、保持暂停；播放版本切到 `M03-PLAY.mp4`（2,212,253 B，25.0235 s，H.264+AAC，严格解码 rc=0），FLV 母带保留。
- **播放态写库故障**：`M03-MOVED` 在播放中约 15 s 点“转 MP4”，注入 `BEFORE UPDATE OF file_path` 触发器。实际：成品已写出、任务失败，原 FLV 仍可播放；日志明确“后处理成品已保存…可重试登记”。
- **重试**：移除触发器后从原入口重试；同一 MP4 只登记 1 份，任务完成，成品可解码。
- **源已移走**：把源 FLV 移到保留目录，点“仅删源文件”并二次确认；`source_deleted=1`，主 MP4 散列 `9426a4b0…` 不变、可解码。
- **源预先移入废纸篓**：Finder AppleEvent 删除超时（-1712），用 `mv` 把 `M03-TRASH.flv` 移到 `~/.Trash/M03-TRASH-238-1796475810.flv`（SHA-256 `bae7055e…`），再点“仅删源文件”并二次确认。`source_deleted=1`，界面“源封装”禁用，主 MP4 `9426a4b0…` 不变、可解码。确认时源已离开原路径，两组均覆盖源已移走分支。

证据：[m03-remux-paused.jpg](assets/238-ff0dba7/m03-remux-paused.jpg)、[m03-remux-trigger-fail.jpg](assets/238-ff0dba7/m03-remux-trigger-fail.jpg)、[m03-remux-retry.jpg](assets/238-ff0dba7/m03-remux-retry.jpg)、[m03-trash-source-deleted.jpg](assets/238-ff0dba7/m03-trash-source-deleted.jpg)、[m03-delete-source-missing.jpg](assets/238-ff0dba7/m03-delete-source-missing.jpg)。

### M04 · D25 / OS-005

**结果：通过（拦截、取消、继续录制、收尾）；Dock/托盘 UI 入口环境受阻，自动退出进程条件未出现。**

- 真实 B 站测试房 `545068` 录制中按 Cmd+Q：出现“有任务正在进行”，列出“录制 德云色 …”，按钮“取消 / 任务完成后退出”。点“取消”后 `.part0001.hivecast-ts` 从 3,407,872 B 增长到 3,670,016 B，会话仍为 `recording`。
- 关窗（`close_action=quit`）同样弹出确认面板；取消后继续录制。
- AppleScript `quit`（与 Dock/AppleEvent 相同的终止事件）返回 -128“用户已取消”，确认面板出现；取消后继续录制。
- 点“任务完成后退出”：日志出现 `用户选择任务完成后自动退出`、`已安排任务完成后自动退出`、`任务已清空，可以退出`；但本轮没有观察到进程实际退出和所属 FFmpeg 释放，记为“条件未出现”。
- Dock 右键菜单经 AX 点击返回 `STALE_REF`/`ACTION_FAILED`；菜单栏托盘项为 `offscreen`，无法完成 Dock/托盘 UI 入口，记为“环境受阻”。已用 AppleScript quit 覆盖同一 AppKit 终止路径。
- 停止录制后 `pgrep -fl ffmpeg | wc -l` 为 0；会话 `finished/stopped`，分段正常收尾。

证据：[m04-cmdq-dialog.jpg](assets/238-ff0dba7/m04-cmdq-dialog.jpg)、[m04-applescript-quit-dialog.jpg](assets/238-ff0dba7/m04-applescript-quit-dialog.jpg)、[m04-autoexit-wait.jpg](assets/238-ff0dba7/m04-autoexit-wait.jpg)。

### M05 · D26 / OS-001

**结果：通过。**

| 分支 | 退出码 | 日志首行 | 其它 |
| --- | ---: | --- | --- |
| 数据根指向普通文件 | 1 | `Cannot access the HIVECAST data folder … File exists (os error 17)` | 哨兵 SHA-256 `737752c5…` 不变 |
| 数据根指向只读目录 | 1 | `Permission denied (os error 13)` | 目录内无新文件 |
| 合法根 | 0 | 主窗打开 | 第二实例退出 0，提示 `HIVECAST is already running. This launch has exited.`；首实例存活 |

启动前后 `~/Library/Logs/DiagnosticReports` 中 hivecast 崩溃报告新增 0；未出现“上次意外退出”恢复框。

### M06 · D27 / LIB-006

**结果：通过。**

| 场次 | 源 | 库内时长 | 封面读数 |
| --- | --- | ---: | --- |
| macqa-1 | TH-ZERO-S.mp4 | 0 | 968×548 yuvj420p，`4d0c8eaf…` |
| macqa-2 | TH-KNOWN.mp4 | 4000 | 968×548 yuvj420p，`4d0c8eaf…`（同源同字节） |
| macqa-3 | TH-SINGLE.h264 | 0 | 968×548 yuvj420p，`1e9d143a…` |

- 首次进入三张封面均生成；刷新后 mtime/散列不变；应用重启多次后缓存仍复用，未重新生成。
- 日志保留 `duration_ms=0`、`4000`、`0` 三次排队与生成记录；原媒体 SHA-256 前后一致。
- 单帧 `TH-SINGLE.h264` 走顺序抽帧回退仍得到 968×548 封面。

证据：[m06-zero-library.jpg](assets/238-ff0dba7/m06-zero-library.jpg)、[m06-known-library.jpg](assets/238-ff0dba7/m06-known-library.jpg)、[m06-single-library.jpg](assets/238-ff0dba7/m06-single-library.jpg)。

### M07 · Mac D-05 / PLAY-003、PLAY-005

**结果：通过（自然分支）；8 秒不可定位分支条件未出现。**

- `LONG-210.mp4` 从 0 自然播到 210 s；180.032 s 发生换窗：`seek_ms=30000 start_ms=25600 window_ms=184400`。
- 目标 177 s 时画面时间码 178.080；目标 185 s 时 185.760；片尾 209.960（原片末帧），无回跳。
- 暂停态定位 180 s：进度 180000，画面 180.000。
- 播放态定位 181 s：进度 181000，画面 181.600，偏差 0.6 s（≤1 s）。
- 8 秒受控分支未执行：本轮正式构建始终立即得到可定位区间，未触发 8 秒等待；按“条件未出现”登记。
- 观察：自然播放约 139 s 时播放器暂停一次，手动恢复后继续到片尾；未计为产品失败。

证据：[m07-177s.jpg](assets/238-ff0dba7/m07-177s.jpg)、[m07-185s.jpg](assets/238-ff0dba7/m07-185s.jpg)、[m07-end.jpg](assets/238-ff0dba7/m07-end.jpg)、[m07-seek180-paused.jpg](assets/238-ff0dba7/m07-seek180-paused.jpg)、[m07-seek180-playing.jpg](assets/238-ff0dba7/m07-seek180-playing.jpg)。

### M08 · D21、D30 / PLAY-010、WATCH-010、DAN-019

**结果：通过（本地剧院/烧录/直播 PiP）。**

- 源 `GEO-ROT.mp4`：640×360，显示矩阵 90°。
- 剧院：竖向 360×640，红边在左、绿边在右；QuickTime Player 窗口 360×640，方向一致。
- 烧录版：物理 360×640，红左绿右；`macqa-rot` 弹幕从右向左滚动，位置随播放推进。
- 本地剧院点“画中画”：出现 `PIPPanel` 216×383，主窗显示“此视频正在画中画中播放”；再次点击后 PIP 窗口消失。
- 直播画中画：`21622781` 起播后点“画中画”，0.64 s 出现 `PIPPanel` 339×190；2 s 后截到实时比赛画面（非黑帧），再次点击后 PIP 窗口消失。
- 首帧：以 PIP 面板出现计 0.64 s；未单独记录视频首帧到屏幕的精确时间。

证据：[m08-rotation-theatre.jpg](assets/238-ff0dba7/m08-rotation-theatre.jpg)、[m08-rotation-quicktime.jpg](assets/238-ff0dba7/m08-rotation-quicktime.jpg)、[m08-rotation-burn-theatre.jpg](assets/238-ff0dba7/m08-rotation-burn-theatre.jpg)、[m08-pip-theatre.jpg](assets/238-ff0dba7/m08-pip-theatre.jpg)、[m08-live-pip-content.jpg](assets/238-ff0dba7/supp2/m08-live-pip-content.jpg)。

### M09 · D32 与异常尾片 / REC-017、REC-018、TASK-004

**结果：通过（真实崩溃尾片由 ignored 用例覆盖）。**

- 后端 ignored 用例：
  - `segment::tests::interrupted_range_preserves_raw_tail_and_publishes_decodable_media`：ok（1 passed）。
  - `recorder::recovery_tests::real_media_registration_retry_keeps_inputs_and_reuses_the_playable_output`：ok（1 passed）。
  - `stream::demo::tests::demo_cache_recovers_missing_init_file`：ok（1 passed）。
- UI 缺料：任务页显示“需要处理 1”“重试收尾”。点击重试仍失败，清单保留，`macqa-11` 计数 0。
- 补回 `M09-B.mp4` 后重试：两段各登记一次，`group_id=macqa-10`、`clip_index=0/1`，清单删除；`macqa-11` 计数 1；重启不重复。
- 真实分段：`split_max_duration_sec=60`，录制 601 s，产生 11 段（10×60.133 s + 1×5.299 s），全部 H.264+AAC 严格解码 OK；首段先落盘，最后一段 5.299 s。
- 完全不可解码对照：未用真实坏尾片单独构造，由上述 ignored 用例覆盖可恢复尾片；完全不可恢复分支本轮未执行，按“条件未出现”登记。

证据：[m09-tasks.jpg](assets/238-ff0dba7/m09-tasks.jpg)、[m09-retry-missing.jpg](assets/238-ff0dba7/m09-retry-missing.jpg)、[m09-retry-restored.jpg](assets/238-ff0dba7/m09-retry-restored.jpg)、[m09-normal-decode.txt](assets/238-ff0dba7/m09-normal-decode.txt)。

### M10 · D03、D06、D09

**结果：通过（D03）；D06/D09 竞态条件未出现。**

- 测试房 `545068` 在播，规则：标题包含“绝对不存在的测试词”，排除“重播”。
- 手动刷新：`record_session` 0 场。
- 开启自动录制后定时检测：`last_checked_at` 持续更新，仍 0 场。
- 改为包含“德云色”并点“保存规则”：下一轮检测恰开 1 场（`e86804e9…`，21:28:13）。
- D06（切房旧响应覆盖新档）与 D09（开录在途移除）未实际激发；无受控迟到响应/长按移除样本，按“条件未出现”登记。

证据：[m10-manual-refresh-negative.jpg](assets/238-ff0dba7/m10-manual-refresh-negative.jpg)、[m10-auto-enabled-negative.jpg](assets/238-ff0dba7/m10-auto-enabled-negative.jpg)、[m10-rule-saved.jpg](assets/238-ff0dba7/m10-rule-saved.jpg)。

### M11 · D07、D08、D10 / 真实账号

**结果：环境受阻。**

缺少用户有权限的账号和两个隔离测试身份；未执行 B 站关注导入跨平台迟到响应、二维码新旧票、换号在途开录等分支。未读取或操作默认库中的真实凭据。

### M12 · DAN-005 / 抖音游客聊天

**结果：环境受阻。**

抖音官方 App 已安装，但没有测试房主持人或已授权发送端，无法在 60 秒内发送可辨识测试消息；因此无法完成“同房、同时段官方游客端可见”的对照。按专项单“无对照消息时记条件未出现”的精神，本轮记为环境受阻，而不是通过或失败。未使用真实账号 Cookie。

### M13 · D11–D21、D29 / 组件及设置

**结果：失败（运行期 FTS 回退子项）；其余子项通过。**

| 子项 | 结果 | 实际读数 |
| --- | --- | --- |
| 200 条后一次增 250 条 | 通过 | 合成 450 条 + 该 Run 原有 16 条 = 466 条；两次“加载更早”后界面“已加载 466 条”，按钮消失，无中间缺段 |
| 旧结果退出 | 通过 | 切换词后旧结果被清空，当前词重新检索 |
| CSV 仅当前词 | 通过 | `m13-search-b.csv` 仅 1 行数据，消息 `macqa-beta-0002` |
| 启动期 FTS 不可用回退 | 通过 | 普通表同名 + 旧标记启动：日志“初始化任务事件全文索引失败，检索将回退 LIKE”；检索 `macqa-beta-0002` 返回 1 条 |
| 恢复后回填 | 通过 | 移除故障表重启：`数据库迁移：回填任务事件全文索引 count=664`；检索恢复 |
| 运行期删除 FTS | **失败** | 应用运行中 `DROP TABLE task_event_fts` 后切换词：界面“检索失败，请重试”，导出禁用，未回退 LIKE |
| 24 小时失败窗口 | 条件未出现 | 界面始终 1（近期 M09 失败）；25 小时前合成 `task_history` 不增加计数；该行不构成 Run，无法用同一 Run 完成“旧失败→窗口内失败”的隔离验证 |
| 设置搜索 `SC` | 通过 | 命中“醒目留言（SC）”和“弹幕外观默认”；点击后进入弹幕页并定位到“弹幕外观默认” |
| 文件名模板连续修改 | 通过 | 改为 `{platform}-{title}-{time}` 后预览立即更新 |
| 错误 FFmpeg 保留有效值 | 通过（UI 观察） | 保存 `/opt/homebrew/bin/ffprobe` 被拒：“不是 FFmpeg 可执行文件”；DB 仍为 `ffmpeg-full` 路径；输入框在拒绝后仍显示错误值，重开页面恢复 |
| 普通/紧凑三、四栏等宽 | 环境受阻 | 本轮只有 2 路在播，未构造 3/4 路布局 |

**失败复现步骤（M13 运行期 FTS）：**

1. 进入任务页“检索事件”，检索 `macqa-beta-0001`，得到 1 条（截图 `m13-search-a`）。
2. 应用保持运行，在隔离库执行：
   ```sql
   DROP TRIGGER task_event_fts_ai;
   DROP TRIGGER task_event_fts_ad;
   DROP TRIGGER task_event_fts_au;
   DROP TABLE task_event_fts;
   ```
3. 把检索词改为 `macqa-beta-0002`。
4. 实际：界面“检索失败，请重试”，导出按钮禁用；日志 `no such table: task_event_fts`。预期：回退 `LIKE` 并返回 1 条。
5. 重启应用后启动检查会检测故障并回退 LIKE；移除同名故障表再重启后回填 664 条。

证据：[m13-search-b-ftsdown.jpg](assets/238-ff0dba7/m13-search-b-ftsdown.jpg)、[m13-search-b-like.jpg](assets/238-ff0dba7/m13-search-b-like.jpg)、[m13-run-detail-450.jpg](assets/238-ff0dba7/m13-run-detail-450.jpg)、[m13-search-b.csv](assets/238-ff0dba7/m13-search-b.csv)、[m13-sc-target.jpg](assets/238-ff0dba7/m13-sc-target.jpg)、[m13-ffmpeg-wrong-saved.jpg](assets/238-ff0dba7/m13-ffmpeg-wrong-saved.jpg)。

### M14 · D22、D23、D28 与 Mac D-06

**结果：通过（本地门禁）；托管发布环境受阻。**

- `node --test scripts/ci/release-regression.test.mjs`：6 tests，6 pass，0 fail。
- `pnpm check:docs`：门禁运行时 `docs ok: 238 files`；加入本报告及 README 索引后复跑 `docs ok: 239 files`。
- `stream::demo::tests::demo_cache_recovers_missing_init_file --ignored --exact`：ok；测试覆盖缓存复用（mtime 不变）、删除 `init.mp4` 后再生、完整演示流双轨严格解码。
- 托管发布：没有实际 GitHub Actions/发行渠道输入，未运行；按环境受阻登记。

### M15 · D31 / WATCH-005

**结果：环境受阻（布局/录制通过，双格同时播放未达成）。**

- 观看布局保存 207 B；切任务页再返回后，按原顺序恢复 2 槽（`real-21551834` slot0、`21622781` slot1）。
- 并行录制：`ae9dd189…` 60.133 s、1280×720 H.264+AAC；`cbc79d88…` 295.933 s、1280×720 H.264+AAC；均严格解码 rc=0。
- 第二路观看 `real-21551834` 起播超时（12 秒无分片，重连 10 次），只有 `21622781` 正常播放；因此“两格播放后切任务再返回”未在双格同时播放状态下完成。
- 录制持续：切页期间两个 `recording` 会话均未中断，停止后成品可解码。

证据：[m15-watch-ab5.jpg](assets/238-ff0dba7/m15-watch-ab5.jpg)、[m15-watch-return.jpg](assets/238-ff0dba7/m15-watch-return.jpg)、[m15-recordings.txt](assets/238-ff0dba7/m15-recordings.txt)。

### M16 · 发行与环境

**结果：环境受阻。**

- 无正式 DMG、无 Developer ID/公证渠道：只验证了本地 adhoc `.app`；`spctl` 拒绝为预期。
- 无第二屏、无外置卷、无真实账号：DIST-008/009、OS-007/008、E2E-007/008 未执行。
- 已登记实际架构 `arm64`、主程序 SHA-256、FFmpeg 版本与 `lipo -archs`，供后续发行包对照。

## 4. 失败与阻塞清单

| 类别 | 编号 | 说明 |
| --- | --- | --- |
| 失败 | M13（运行期 FTS 回退） | 运行中删除 FTS 表后检索报错且不退回 LIKE；启动期故障可回退，恢复后可回填。 |
| 环境受阻 | M11 | 无授权账号/两个隔离身份。 |
| 环境受阻 | M12 | 无授权发送端，无法发送并对照抖音测试消息。 |
| 环境受阻 | M15 | 第二路直播 `21551834` 起播超时，无法双格同时播放；布局恢复与并行录制已通过。 |
| 环境受阻 | M16 | 无正式 DMG、第二屏、外置卷、真实账号。 |
| 条件未出现 | M02 | 缺 SHA 旧回执、合并旁挂内容修改无现成 journal。 |
| 条件未出现 | M04 | Dock/托盘菜单 AX 不可达；“任务完成后自动退出”未观察到进程实际退出。 |
| 条件未出现 | M07 | 正式构建未触发 8 秒不可定位等待。 |
| 条件未出现 | M09 | 完全不可解码尾片未用真实样本构造。 |
| 条件未出现 | M10 | D06/D09 竞态未激发。 |
| 条件未出现 | M13 | 24 小时失败窗口的同一 Run 对照无有效样本。 |

## 5. 测试方法与限制

- 使用独立检出重建的 Release `.app`，通过终端设置 `HIVECAST_DATA_DIR` 等环境变量启动；没有使用 Finder/Dock 启动安装后的 App，因此 Dock、菜单栏托盘、安装包身份和 Gatekeeper 的真实用户路径未完整覆盖。
- 项目发布策略明确**不申请 Apple Developer 证书、不做签名/公证**，由用户自行安装；因此 DMG/app 的 `spctl` 拒绝是预期行为，DIST-009 按“不适用”登记，而不是失败。
- 使用当前 macOS 用户和隔离数据根；没有创建一次性 macOS 用户。默认 `hivecast.db` 只做一致性备份，未写入；未读取或操作真实 Cookie。
- 直播用例使用公开 B 站房间，受网络、CDN 和平台匿名取流限制；M15 第二路超时属于此类外部变量，未用同房官方客户端复核。
- 本轮只运行专项单要求的 `node --test`、`pnpm check:docs` 和 3 个 ignored 用例，**没有重跑完整 `cargo test --lib`、IPC、clippy、i18n 等全量回归套件**。
- 烧录/长片使用临时安装的 `ffmpeg-full 9.1`；测试后已卸载，默认 `ffmpeg 9.0.2` 保持可用。默认 9.0.2 缺少 libass，正式用户未配置其他 FFmpeg 时烧录不可用。
- M03 的废纸篓样本在确认前用 `mv` 移走，验收覆盖源路径已不存在时的登记分支。
- M12 的抖音官方 App 只确认已安装，没有授权发送端；没有产生测试消息，因此没有做“官方游客端可见”对照。

## 6. 全量覆盖清单（逐子项，首轮基线）

> 本表保留首轮逐子项基线；补测后已变更的分支见第 7 节，最终主项状态以第 2 节为准。

标记：✅ 已完成并有证据；◐ 只完成部分条件；❌ 未执行/未完成；— 本机无该条件。

| 编号 | 子项 | 状态 |
| --- | --- | --- |
| M01 | 哨兵文件 + 两次正常启动 | ✅ |
| M01 | 合并本场 + 任务暂存清理 | ✅ |
| M01 | 合并已发布、待登记时保留素材 | ❌ |
| M01 | 外置卷重复与文件系统记录 | — |
| M02 | 烧录写库故障、坏件拒绝、原件补登记 | ✅ |
| M02 | 合并写库故障、坏件拒绝、原件补登记 | ❌ |
| M02 | 缺 SHA-256 旧回执 | ❌ |
| M02 | 修改合并旁挂内容 | ❌ |
| M03 | 剧院定位约 12 s 转 MP4（实际 15.000 s） | ✅ |
| M03 | 暂停态转 MP4 并恢复原位置 | ✅ |
| M03 | 播放态转 MP4 | ✅ |
| M03 | 首次登记失败后原片可看、重试只登记一份 | ✅ |
| M03 | 源已移走时仅删源 | ✅ |
| M03 | 应用主动将仍在原路径的源文件移入废纸篓并核对散列 | 待验 |
| M04 | Cmd+Q 取消后继续录制 | ✅ |
| M04 | Cmd+Q 确认退出并核对 PID/FFmpeg 释放 | ❌ |
| M04 | Dock 退出 | ❌ |
| M04 | 菜单栏图标退出 | ❌ |
| M04 | 关窗取消后继续录制 | ✅ |
| M04 | 关窗确认退出 | ❌ |
| M04 | 任务完成后自动退出并实际退出进程 | ◐ 已设置并记录日志，未观察到进程退出 |
| M04 | 托盘模式关窗继续录制、恢复窗口 | ❌ |
| M05 | 普通文件作为数据根 | ✅ |
| M05 | 不可写目录作为数据根 | ✅ |
| M05 | 退出码 1、哨兵不变、无新崩溃报告 | ✅ |
| M05 | 合法根开主窗 | ✅ |
| M05 | 同根第二实例退出 0、首实例存活 | ✅ |
| M06 | FFmpeg 9 三样本首次生成 968×548 封面 | ✅ |
| M06 | 刷新、离开重进、应用重启后的缓存复用 | ✅ |
| M06 | 已知/未知时长与顺序抽帧分支日志 | ◐ 结果覆盖，顺序抽帧缺独立日志标识 |
| M07 | 210 s 自然播放到 177–185 s 及片尾 | ✅ |
| M07 | 进度、画面时间码、暂停时长核对 | ✅ |
| M07 | 暂停态定位 181 s | ✅ |
| M07 | 播放态定位 181 s | ✅ |
| M07 | 迟到可定位区间/8 秒超时 | ❌ |
| M07 | 换源后旧等待不修改新片 | ❌ |
| M08 | 旋转片剧院方向 | ✅ |
| M08 | 系统播放器方向对照 | ✅ |
| M08 | 烧录版方向与弹幕位置 | ✅ |
| M08 | 本地剧院画中画进出 | ✅ |
| M08 | 直播画中画 | ❌ |
| M08 | 打开首帧耗时、PiP 内画面推进 | ❌ |
| M09 | 短分段先落首段 | ✅ |
| M09 | 缺后段材料时任务页保留重试 | ✅ |
| M09 | 补回材料后各段只登记一次 | ✅ |
| M09 | 真实崩溃中断录像 | ❌ |
| M09 | 真实截断 TS/坏帧尾片 | ❌ |
| M09 | 完全不可解码对照 | ❌ |
| M10 | “不含”规则手动刷新 | ✅ |
| M10 | “命中排除”规则手动刷新 | ✅ |
| M10 | 保存规则、开启自动录制、至少一次定时检测 | ✅ |
| M10 | 改为允许后恰开一场 | ✅ |
| M10 | D06 切房旧响应 | ❌ |
| M10 | D09 开录在途长按移除 | ❌ |
| M11 | 关注导入跨平台迟到响应 | ❌ 环境受阻 |
| M11 | B 站旧/新二维码 | ❌ 环境受阻 |
| M11 | 换号时在途开录、另一平台保持 | ❌ 环境受阻 |
| M12 | 同房同时段官方游客端对照 | ❌ 环境受阻 |
| M12 | 测试消息对游客可见 | ❌ 环境受阻 |
| M12 | 协议帧/聊天可见性差异 | ❌ 环境受阻 |
| M13 | 200 条后一次增 250 条、共 450 条 | ✅ 实际 466 条 |
| M13 | 旧结果退出、CSV 仅当前词 | ✅ |
| M13 | 启动期 FTS 不可用回退 LIKE | ✅ |
| M13 | 重启后索引回填 | ✅ |
| M13 | 运行期 FTS 表消失后的回退 | ❌ 失败 |
| M13 | 页面切换过期监听/旧快照 | ❌ |
| M13 | 25 小时失败窗口与近期失败 | ❌ |
| M13 | 连续快速改文件名模板 | ◐ 只改一次并核对预览 |
| M13 | 英文 SC 搜索定位 | ✅ |
| M13 | 错误 FFmpeg 保留有效值 | ✅ |
| M13 | 普通/紧凑三、四栏等宽 | ❌ |
| M14 | `node --test scripts/ci/release-regression.test.mjs` | ✅ |
| M14 | `pnpm check:docs` | ✅ 239 files |
| M14 | 真实 FFmpeg stream demo 缓存/init 再生 | ✅ |
| M14 | 托管发布与门禁登记 | ❌ 环境受阻 |
| M15 | 单看 A | ✅ |
| M15 | A+B 左右布局且两格同时播放 | ❌ 第二路取流超时 |
| M15 | 切任务再返回恢复两槽 | ✅ |
| M15 | 快速/普通多次折返 | ❌ |
| M15 | 离页释放观看资源并计数 | ◐ 日志显示挂起/收尾，未做进程/句柄计数 |
| M15 | 返回后两新槽按原顺序起播 | ✅ 布局恢复，第二路未起播 |
| M15 | 并行录制保持原场次并严格解码 | ✅ |
| M16 | DIST-008 / DIST-009 | ❌ 无正式 DMG/签名渠道 |
| M16 | OS-007 / OS-008 | ❌ 未执行 |
| M16 | E2E-007 / E2E-008 | ❌ 未执行 |
| M16 | 第二屏、外置卷、历史档案、真实账号 | ❌ 无设备/账号条件 |

## 7. 补测结果（2026-12-06）

补测使用同一提交重新构建的 Release（主程序 SHA-256 `9345462149a494329b0a8bb50d8b8cf3ebc5805a993e56adedb5e593ca80322b`）。M02、M04、M08、M09、M13、M15 的新增结果如下。

| 编号 | 新增分支 | 实际读数 / 证据 |
| --- | --- | --- |
| M02 | 烧录缺 SHA 回执 | 构造 `NOSHA.danmaku.mp4` + 无 `sha256` 回执后启动：`burn_state=failed`，错误“旧烧录登记单缺少内容校验值”，回执保留 |
| M02 | 合并写库故障 | `BEFORE INSERT ON record_session WHEN NEW.reason='merge'` 中止登记；成品 `合并-20261205-231323.mp4` 4,423,325 B、50.0445 s 已发布，任务失败，journal 保留 |
| M02 | 合并坏件 | 同长度改 1 字节并保留 mtime：重试报“待登记的合并文件内容已改变”，未登记，journal 保留 |
| M02 | 合并缺 SHA | 删除 journal 顶层 `sha256`：报“旧合并登记单缺少内容校验值”，保留现场 |
| M02 | 合并旁挂修改 | 修改 `.jsonl` 同长度 1 字节：报“待登记的合并文件内容已改变：…jsonl”，保留现场 |
| M02 | 合并恢复登记 | 放回原字节并改旁挂 mtime 后重试：只登记 1 条 `finished/merge`，journal 删除；成品 50.0445 s H.264+AAC 严格解码 rc=0，源/旁挂散列与原件一致 |
| M04 | Dock 退出 | 物理右键 Dock 图标并点“退出”，出现“有任务正在进行”；取消后 part 20,447,232→20,709,376 B |
| M04 | 确认/自动退出 | 录制中 Cmd+Q 后选“任务完成后退出”；连续终止录制 FFmpeg（3 次续录后放弃），日志“任务已清空，可以退出”/“应用退出”，进程消失，无残留 FFmpeg |
| M04 | 托盘模式关窗 | `app.close_action=tray`；关窗后窗口不可见、应用存活、part 14,155,776→14,680,064 B；点 Dock 图标恢复窗口 |
| M04 | 托盘菜单退出 | 状态项为 `offscreen`；AX 与 System Events 均无法打开其 menu，记为环境受阻 |
| M08 | 直播画中画 | 观看 `21622781`，点“画中画”出现 `PIPPanel` 339×190，主窗显示“此视频正在画中画中播放”；再次点击后 PIP 窗口消失 |
| M09 | 真实崩溃中断 | 录制 15 s 后 `SIGKILL` 应用；重启恢复 `aborted/app_exit`，42.133 s、4,921,521 B、1280×720 H.264+AAC，严格解码 rc=0，无残留 FFmpeg |
| M09 | 真实截断 TS 尾片 | `BAD3.part0000.hivecast-ts` 截断后启动：日志“已恢复可播放尾片，保留了中断原件”；成品 18.261 s、1,620,720 B、双轨严格解码 rc=0；原件 `BAD3.part0000.recovery-source.ts` 1,814,952 B，SHA-256 `41cfc433…` 与输入一致 |
| M09 | 完全不可解码 | 200,000 B 随机 TS：保留原片、`BAD2.flv.split.json` 和失败状态，任务页继续显示需处理 |
| M13 | 25 小时失败窗口 | 独立隔离库仅保留一个 25 h 前失败 Run：任务页“24 小时失败”0；把场次与任务改到 1 h 内并刷新后变为 1 |
| M13 | 四栏竖排 | 4 路 `竖排`：普通模式列宽 542/540/542/540 px（2×，即 271/270/271/270 逻辑像素，相邻差 1 px）；紧凑模式无白缝，按 `computeLayout` 的 1/4 比例与截图四等分核对 |
| M13 | 三栏竖排 | 3 路 `竖排`：普通模式列宽 728/728/728 px（2×，即 364/364/364 逻辑像素）；紧凑模式无白缝，截图三列等分 |
| M13 | 页面监听 | 快速切页 3 次后离页日志均“收尾全部槽位 count=2”，无崩溃/残留槽位；Web Inspector 控制台无法输入执行 JS，未取得 listen/unlisten 计数 |
| M15 | 双格同时播放 | `21622781` + `21452505` 两格均起播；离页后观看 FFmpeg 4→2、`cache/view` 目录 2→0；返回后新 2 路起播，录制 FFmpeg 保持 |
| M15 | 快速折返 | 任务↔观看连续 3 次快速切换，每次“收尾全部槽位 count=2”，最终恢复两槽并起播；两路录制未中断 |
| M15 | 录制严格解码 | 21622781：225.666 s、61,070,993 B；21452505：227.200 s、39,679,861 B；均 1280×720 H.264+AAC，`-xerror -err_detect explode` rc=0 |

补测仍未完成：

- **M04 托盘菜单退出**：状态项在 AX 中为 `offscreen`，物理/AX 均无法打开菜单。
- **M07 8 秒分支**：debug bundle/Web Inspector 已启动，但控制台无法接收并执行注入脚本；正式构建仍未触发 8 秒等待。
- **M10 D06/D09**：D09 后端受控用例 `monitor_start_rechecks_removed_or_paused_rooms` 通过；真实 UI 长按移除和 D06 迟到失败响应未取得受控时序，仍为“条件未出现”。
- **M13 页面监听计数**：快速切页行为通过，但无 listen/unlisten 计数。
- **M13 紧凑模式**：无白缝，未做像素级列宽测量；按布局算法和截图核对为等分。
- **M08 首帧耗时**：未记录。
- M11、M12、M16 环境受阻条件不变。

补测证据：[M02 合并坏件](assets/238-ff0dba7/supp/m02merge-badfile.jpg) · [M02 缺 SHA](assets/238-ff0dba7/supp/m02merge-nosha.jpg) · [M02 旁挂修改](assets/238-ff0dba7/supp/m02merge-sidecar-bad.jpg) · [M02 恢复登记](assets/238-ff0dba7/supp/m02merge-registered.jpg) · [M04 Dock 退出](assets/238-ff0dba7/supp/m04-dock-quit-dialog.jpg) · [M04 托盘设置](assets/238-ff0dba7/supp/m04-tray-setting.jpg) · [M08 直播 PiP](assets/238-ff0dba7/supp/m08-live-pip.jpg) · [M09 不可解码任务](assets/238-ff0dba7/supp/m09-undecodable-task.jpg) · [M13 25h 前](assets/238-ff0dba7/supp/m13-25h-before.jpg) · [M13 25h 后](assets/238-ff0dba7/supp/m13-25h-after.jpg) · [M13 四栏](assets/238-ff0dba7/supp/m13-layout-vertical4.jpg) · [M13 三栏](assets/238-ff0dba7/supp/m13-layout-vertical3.jpg) · [M15 双格](assets/238-ff0dba7/supp/m15-watch-two.jpg) · [M15 快速折返](assets/238-ff0dba7/supp/m15-fast-roundtrips.jpg) · [M15 解码](assets/238-ff0dba7/supp/m15-decode.txt)

## 8. M16 补测（2026-12-06）

| 分支 | 结果 | 实际读数 |
| --- | --- | --- |
| 本地 DMG | 通过（非正式渠道） | `HIVECAST_0.1.0_arm64.dmg`，SHA-256 `110a16316aa77d20abb0d48b481ce0c8a897a8f5e3187760df4d558f427f44ec`；`hdiutil verify` VALID；挂载 `/Volumes/HIVECAST` 含 app、`Applications -> /Applications`、背景/图标；复制到外置卷后启动成功 |
| 签名/Gatekeeper | 环境受阻 | 机器仅有 Apple Development 证书，无 Developer ID；DMG 未签名，app adhoc；`spctl` 对 DMG/app 均 rejected；未做公证 |
| APFS 外置卷 | 通过 | 2 GB sparse image 挂载 `/Volumes/HIVECAST-QA`，APFS；数据/缓存/日志/媒体/WebView 全在该卷；5 个哨兵两次启动散列一致；合并 16.000 s、107,191 B、视频单轨严格解码 rc=0 |
| 历史档案迁移 | 通过 | 12-02 默认库副本删除真实凭据/房间后保留合成 HIST 场次；启动迁移新增 `auto_ass`、`burn_task_id`、`burn_receipt`，回填媒体文件 1；`quick_check=ok`；封面生成、剧院回放成功 |
| 第二屏（虚拟） | 通过 | 物理单屏 2408×1506@2x；CGVirtualDisplay 1920×1080@1x 位于 (1408,-199)；窗口移到第二屏可见；重启恢复日志 position=(1500,100) scale=1.0；移除虚拟屏后窗口回落主屏 (750,50)/(228,50)，主体可达 |
| OS-007 | 通过 | 录制中启动无关 ffmpeg 哨兵，SIGKILL HIVECAST 后重启：哨兵存活、录制 FFmpeg 被回收、会话恢复 40.766 s/5,840,143 B |
| OS-008 | 部分通过 | 录制中 `pmset` 持有 `PreventUserIdleSystemSleep named: "HIVECAST is recording or watching"`；录制结束/重启后无 HIVECAST 断言；未覆盖观看/后处理/关闭偏好/反复切换 |
| DIST-008 | 通过（arm64 发布范围） | arm64 DMG 可校验、挂载、复制并启动；本轮发布包为 arm64-only，x86_64/Universal 不在发布范围，且本机未安装 Rosetta、无 x86_64 标准库 |
| DIST-009 | 不适用（发布策略） | 项目明确不申请 Apple Developer 证书、不做签名/公证，由用户自行安装；DMG 未签名、Gatekeeper 拒绝为预期，不按失败登记 |
| E2E-007 | 部分通过 | 2 路录制 + 1 路观看 10 分钟采样；详见第 9 节 |
| E2E-008 | 环境受阻 | 缺真实账号换号条件 |

第二屏说明：本轮第二屏是 `CGVirtualDisplay` 虚拟显示器，不是物理外接屏；混合 2x/1x DPI 和屏幕移除恢复已实际验证，物理屏仍需在真实双屏 Mac 上复测。

证据：[DMG/外置卷/历史档案/第二屏读数](assets/238-ff0dba7/supp-m16/m16-readings.txt) · [外置卷启动](assets/238-ff0dba7/supp-m16/ext-startup.jpg) · [外置卷合并](assets/238-ff0dba7/supp-m16/ext-merge.jpg) · [历史档案库](assets/238-ff0dba7/supp-m16/hist-library.jpg) · [历史档案回放](assets/238-ff0dba7/supp-m16/hist-play.jpg) · [第二屏窗口](assets/238-ff0dba7/supp-m16/second-screen-window.jpg)

## 9. 第二轮补测（2026-12-06）

| 编号 | 结果 | 实际读数 |
| --- | --- | --- |
| M04 托盘菜单退出 | 环境受阻 | 状态项在 AX 中为 `offscreen`，位置约 (883,3)；System Events `click menu bar item 1 of menu bar 2` 后无法取得 `menu 1`，物理点击也不出现 HIVECAST 菜单。Dock 退出、Cmd+Q、关窗、AppleScript quit、确认/自动退出、托盘模式关窗均已在第 7 节通过 |
| M07 8 秒分支 | 条件未出现/未复现 | Debug bundle + Web Inspector 控制台可用；`HTMLMediaElement.prototype.seekable` 覆盖后 `video.seekable.length=0` 已确认。在全局约 186/205.6 s 切到源封装，视频仍从目标位置起播；10 s 时 `currentTime=170.369`、`seekable.length=0`、播放中，未出现 8 秒超时后从 0 起播的行为。该受控分支未按操作单复现，保留为待定位 |
| M10 D09 | 通过（受控后端） | `recorder::tests::monitor_start_rechecks_removed_or_paused_rooms` 通过；真实 UI 长按移除未执行 |
| M10 D06 | 条件未出现 | 未构造可控的“A 失败晚于 B 成功”时序；无真实平台慢响应样本 |
| M13 页面监听 | 通过（计数闭合） | 包装可写的 `__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener`；4 次离开观看页共 16 次 unregister，按每次挂载 4 个订阅计算无累积。快速切页无崩溃、无残留槽位 |
| M13 25 小时窗口 | 通过 | 独立库仅保留 25 h 前失败 Run：任务页“24 小时失败”0；改到 1 h 内刷新后 1 |
| M13 三/四栏 | 通过（普通+紧凑） | 普通四栏 542/540/542/540 px（2×），三栏 728/728/728 px（2×）；紧凑四栏 video 宽度 269/268/268/269，三栏 362/362/362（逻辑像素，最大差 1 px） |
| OS-008 | 通过 | 空闲无 HIVECAST 断言；录制/观看/合并期间均持有同一条 `PreventUserIdleSystemSleep named: "HIVECAST is recording or watching"`；关闭偏好后释放，重新开启后恢复；连续两次开关无累积；停止后释放 |
| DIST-008 | 通过（arm64 发布范围） | arm64 DMG 校验/挂载/复制/启动通过；本轮发布为 arm64-only，x86_64/Universal 不在发布范围；本机未安装 Rosetta、无 x86_64 标准库 |
| DIST-009 | 不适用（发布策略） | 项目明确不签名、不公证，用户自行安装；DMG 未签名、Gatekeeper 拒绝为预期，不按失败登记 |
| E2E-007 | 通过（10 分钟采样） | 2 路录制 + 1 路观看连续 11 次采样（10 分钟）：应用 RSS 119,152→80,944 KB，CPU 5.5–10.3%，FFmpeg 恒为 3，录制数 2，观看目录 1，媒体 2,938→3,205 MB；停止后 FFmpeg 0、观看目录 0；两段录制 692.246 s / 688.317 s，H.264+AAC 严格解码 OK |
| E2E-008 | 环境受阻 | 缺真实账号换号条件 |

M07 的受控结果说明：本轮**没有**把 8 秒超时分支记为通过，只记录了“注入 seekable=0 后仍未观察到 8 秒等待”的实际行为；若后续要判定该分支，需要针对初始加载（而非变体切换）构造 `position_ms≈181000` 的入口或在源码层补测试。

证据：[M04 托盘状态项](assets/238-ff0dba7/supp2/m04-tray-menubar.jpg) · [M07 seekable=0 时 10 s 读数](assets/238-ff0dba7/supp2/m07-skip12-10s.jpg) · [M13 监听 unregister 16](assets/238-ff0dba7/supp2/m13-listener-16.jpg) · [M13 紧凑四栏](assets/238-ff0dba7/supp2/m13-compact4-rects.jpg) · [M13 紧凑三栏](assets/238-ff0dba7/supp2/m13-compact3-rects.jpg) · [OS-008 合并断言](assets/238-ff0dba7/supp2/os8-merge-assertions.txt) · [E2E-007 采样](assets/238-ff0dba7/supp2/e2e7-samples.csv) · [E2E-007 解码](assets/238-ff0dba7/supp2/e2e7-decode.txt) · [M16 读数](assets/238-ff0dba7/supp-m16/m16-readings.txt)

## 10. 清理

- 删除隔离根 `$TMPDIR/opencode/hivecast-mac-retest.238`（数据、缓存、日志、媒体、WebView、临时数据库备份）。
- 删除独立检出 `/Library/dshproject/HIVECAST-mac-retest-ff0dba7` 与构建产物。
- 删除 `~/.Trash/M03-TRASH-238-1796475810.flv` 测试文件；恢复测试前的剪贴板内容。
- 保留 `docs/238-ff0dba7-macOS专项验收结果.md` 与 `docs/assets/238-ff0dba7/` 脱敏证据。
