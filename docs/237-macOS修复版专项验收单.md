# macOS 修复版专项验收单

在另一台 Mac 上用包含 [D01–D32 修复](236-全量审查缺陷汇总与修复清单.md) 的构建执行。下列编号用于回填本轮验收。[234 原 Mac 验收](234-macOS手工全功能验收单.md)和[双端执行台账](上线前全功能审查/09-995842c全量执行台账.md)保留 `995842c` 的历史结果。

## 1. 构建、工具与隔离

1. 在 Mac 的本地仓库执行 `git fetch origin main`，以交接中给出的完整 GitHub 提交 SHA 创建独立检出，例如 `git worktree add --detach ../OmniRec-mac-retest "$OMNIREC_SHA"`。进入该检出，确认 `git rev-parse HEAD` 等于目标 SHA、`git status --porcelain` 为空。记录完整 SHA、macOS 版本、Apple Silicon 或 Intel、实际运行架构及 FFmpeg/ffprobe 版本。
2. 安装项目锁定工具链，执行 `pnpm install --frozen-lockfile`、`pnpm tauri build --bundles app`。使用生成的 `OmniRec.app`，记录 `Contents/MacOS` 中主程序的 SHA-256。涉及安装或签名时，额外用实际发行渠道的 DMG 验证，记录 DMG 散列、`hdiutil verify`、`codesign --verify --deep --strict` 和 Gatekeeper 评估。Intel、Universal、公证或 Rosetta 只登记实际覆盖的组合。烧录要用能运行 `ass` 滤镜的 FFmpeg，封面兼容用例另用原问题对应的 FFmpeg 9。
3. 正常退出已有应用。先对 `~/Library/Application Support/com.omnirec.desktop/omnirec.db` 做 SQLite 一致性备份。涉及凭据恢复的测试另保留隔离档案对应密钥。备份留在本机。启动测试应用、退出登录、异常终止、只删源或故障注入均使用一次性测试用户或下列独立目录与合成素材。确认实际数据根和测试 PID 后再操作。

```sh
export OMNIREC_REPO="$PWD"
export OMNIREC_QA="$(mktemp -d "${TMPDIR:-/tmp}/omnirec-mac-retest.XXXXXX")"
export OMNIREC_DATA_DIR="$OMNIREC_QA/data"
export OMNIREC_CACHE_DIR="$OMNIREC_QA/cache"
export OMNIREC_LOG_DIR="$OMNIREC_QA/logs"
export OMNIREC_MEDIA_DIR="$OMNIREC_QA/media"
export OMNIREC_WEBVIEW_DIR="$OMNIREC_QA/webview"
mkdir -p "$OMNIREC_DATA_DIR" "$OMNIREC_CACHE_DIR" "$OMNIREC_LOG_DIR" \
  "$OMNIREC_MEDIA_DIR" "$OMNIREC_WEBVIEW_DIR" "$OMNIREC_QA/evidence"
OMNIREC_APP="$OMNIREC_REPO/src-tauri/target/release/bundle/macos/OmniRec.app"
bundle_exec=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$OMNIREC_APP/Contents/Info.plist")
export OMNIREC_EXE="$OMNIREC_APP/Contents/MacOS/$bundle_exec"
test -x "$OMNIREC_EXE" && shasum -a 256 "$OMNIREC_EXE"
sw_vers
uname -m
ffmpeg -version | head -n 1
ffprobe -version | head -n 1
ffmpeg -hide_banner -filters 2>/dev/null | grep -E ' (ass|drawtext) '
"$OMNIREC_EXE" >"$OMNIREC_QA/evidence/startup.log" 2>&1 &
OMNIREC_PID=$!
```

等待主窗出现，确认隔离根下生成 `omnirec.db`，先正常退出以便造数。每个破坏性分支从新 QA 根或一致性副本开始。复测 Dock、菜单栏图标及关窗时对同一测试 PID 操作。若从 Finder 或安装后的图标启动，使用一次性 macOS 用户，先核对实际数据根。自动化操作遵循项目的语义快照、动作、复核流程。[桌面操作约定](../AGENTS.md)

## 2. 准备媒体

使用已有样本包中的 `TH-ZERO-S.mp4` 和 `GEO-ROT.mp4`。长片用 25 fps、128 帧 GOP，画面显示源时间码。以下命令使用当前环境中具备 `drawtext` 的 FFmpeg。

```sh
unzip -n "$OMNIREC_REPO/docs/assets/233/macos-media-retest.zip" -d "$OMNIREC_MEDIA_DIR"
cp "$OMNIREC_MEDIA_DIR/TH-ZERO-S.mp4" "$OMNIREC_MEDIA_DIR/TH-KNOWN.mp4"
ffmpeg -nostdin -v error -f lavfi -i 'testsrc2=size=320x180:rate=25' \
  -f lavfi -i 'sine=frequency=800:sample_rate=48000' -t 210 \
  -vf "drawtext=fontfile=/System/Library/Fonts/Menlo.ttc:text='%{pts}':x=10:y=10:fontsize=24:fontcolor=white:box=1:boxcolor=black" \
  -c:v libx264 -preset ultrafast -g 128 -sc_threshold 0 -c:a aac \
  "$OMNIREC_MEDIA_DIR/LONG-210.mp4"
ffmpeg -nostdin -v error -f lavfi -i 'testsrc2=size=360x640:rate=25' \
  -frames:v 1 -c:v libx264 -f h264 "$OMNIREC_MEDIA_DIR/TH-SINGLE.h264"
ffmpeg -nostdin -v error -f lavfi -i 'testsrc2=size=320x180:rate=25' \
  -f lavfi -i 'sine=frequency=800:sample_rate=48000' -t 25 \
  -c:v libx264 -preset ultrafast -c:a aac "$OMNIREC_MEDIA_DIR/POST-25.flv"
shasum -a 256 "$OMNIREC_MEDIA_DIR/"* > "$OMNIREC_QA/evidence/media-before.txt"
```

用 `ffmpeg -ss 30 -i LONG-210.mp4 -c copy -t 12 pre-roll.mp4` 生成流拷贝对照，确认片头画面时间码早于 30 秒，再用原长片验收。该 GOP 下上一关键帧约在 25.6 秒。

下面仅向已停止的隔离库添加六个可从任务详情进入的测试房。每房一个卡片，以便明确定位入口。封面两个对照共享字节，登记时长不同。重复造数前重建隔离库。

```sh
python3 - <<'PY'
import os
from pathlib import Path
import sqlite3
import time

root = Path(os.environ["OMNIREC_QA"]).resolve()
db_path = root / "data" / "omnirec.db"
media = root / "media"
assert root.name.startswith("omnirec-mac-retest.") and db_path.is_file()
now = int(time.time())
samples = (
    ("TH-ZERO-S.mp4", 0, "aborted"),
    ("TH-KNOWN.mp4", 4000, "aborted"),
    ("TH-SINGLE.h264", 0, "aborted"),
    ("GEO-ROT.mp4", 0, "finished"),
    ("LONG-210.mp4", 210000, "finished"),
    ("POST-25.flv", 25000, "finished"),
)
with sqlite3.connect(db_path) as db:
    db.execute("PRAGMA foreign_keys=ON")
    for n, (name, duration, status) in enumerate(samples, 1):
        key = str(92000000 + n)
        fixture = f"macqa-{n}"
        path = media / name
        assert path.is_file() and path.stat().st_size > 0
        db.execute(
            """INSERT INTO room
               (id, platform, room_key, canonical_url, title, host_name,
                auto_record, monitor_paused, created_at, updated_at)
               VALUES (?, 'bilibili', ?, ?, ?, ?, 0, 1, ?, ?)""",
            (fixture, key, f"https://live.bilibili.com/{key}", name, name, now, now),
        )
        db.execute(
            """INSERT INTO record_session
               (id, room_id, started_at, ended_at, status, reason, file_path, file_size,
                duration_ms, group_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (fixture, fixture, now-n-240, now-n, status,
             "app_exit" if status == "aborted" else "stopped",
             str(path), path.stat().st_size, duration, fixture),
        )
    assert db.execute("PRAGMA quick_check").fetchone() == ("ok",)
PY
"$OMNIREC_EXE" >>"$OMNIREC_QA/evidence/startup.log" 2>&1 &
OMNIREC_PID=$!
```

对于带音轨的录像和恢复产物，检查整段两轨。故意无声的旋转或单帧素材删去音轨映射。

```sh
ffmpeg -nostdin -v error -xerror -err_detect explode -i "$FILE" \
  -map 0:V:0 -map 0:a:0 -fps_mode:v passthrough -enc_time_base:v demux -f null -
```

## 3. Mac 必跑验收

| 编号 | 操作 | 通过标准与证据 |
| --- | --- | --- |
| M01 · D01 / CLEAN-009 | 在独立媒体根创建已知字节的 `.omnirec-burn-macqa.ass`、`.omnirec-copy-macqa`、`.record.post-abcdef12.mp4`、普通近名样本和含有哨兵的 `.omnirec-merge-01234567-89ab-4def-8123-456789abcdef` 目录，用 `touch -t 202001010000` 回拨文件和目录 mtime。另在合并已发布、待登记时保留该组素材，正常启动两次。单独完成一次合并以核对本任务暂存清理。 | 样本和未完成任务材料仍在、散列一致。合并完成后只清理对应任务的临时产物。若使用外置卷，重复一次并记录文件系统与挂载点。[Windows 证据](236-全量审查缺陷汇总与修复清单.md#batch-1-verification) |
| M02 · D02 / BURN-006、MERGE-006、E2E-004 | 在隔离库为有 JSONL 弹幕的样本启动烧录。在 SQL 中仅对该场次设置 `BEFORE UPDATE OF burn_path` 故障触发器，条件为 `NEW.burn_path IS NOT NULL AND NEW.burn_state='done'`，用 `RAISE(ABORT,'macqa')` 阻止登记。再对有两段的另一合成场次，临时用 `BEFORE INSERT ON record_session` 中止合并登记。确认产物已写出且有回执后先移除触发器。对每个产物做等长改字节并保留 mtime，分别重启与从原位置重试；再放回原字节、改变 mtime 并重复。用各自独立的副本再试缺摘要旧回执与修改合并旁挂内容。 | 坏件拒绝自动登记，诊断明确，待登记证据保留。原件放回后只补登记一次，重启无重复，媒体能严格解码。烧录和合并的源片及旁挂散列一致，故障触发器已移除。[Windows 证据](236-全量审查缺陷汇总与修复清单.md#batch-1-verification) |
| M03 · D04、D05 / POST-002、POST-005、CLEAN-001、CR-004 | 用 `POST-25.flv` 在剧院跳到约 12 秒，分别在播放和暂停时点转 MP4。用仅作用于该场次的 `BEFORE UPDATE OF file_path` 触发器中止首次登记，清除触发器后从原入口重试。对已登记主片的两个独立备份分别测试源已移走、源仍在原路径。后一个分支在点击“仅删源文件”并确认前，核实合成源仍可读并记录 SHA-256，由 OmniRec 完成搬移。 | 转成后在原剧院、原位置和播放状态恢复。首次登记失败仍可看原片，重试只登记一份 MP4。仅删源后源封装按钮不可用，主片散列与可播放性保持。源仍在原路径的分支核对搬移日志、原路径消失、废纸篓文件散列与源一致。[Windows 证据](236-全量审查缺陷汇总与修复清单.md#batch-2-verification) |
| M04 · D25 / OS-005、OS-006 | 在录制或合并活动期间分别按 Cmd+Q、点 Dock 的退出、点菜单栏图标的退出和关窗。先用关闭即退出设置，各入口先取消，再确认。对菜单栏状态项用人工可见的菜单执行，记录实际入口。自动退出分支选择“任务完成后退出”，等待一次有限时长的合并或后处理自然完成，也可用正常停录收尾作对照。最后改为关窗到托盘，重跑关窗。 | 取消后同一场次及文件连续增长。自然收尾后检查应用 PID 与所属 FFmpeg 释放，成品可解码，并保留对应窗口、日志及 PID 证据。托盘模式关窗继续录制，恢复窗口后状态正确。 |
| M05 · D26 / OS-001 | 把一份独立数据根指定为普通哨兵文件，另测不可写目录，终端记录退出码并比较启动前后 `~/Library/Logs/DiagnosticReports`。之后恢复合法测试根启动，再运行同根第二实例。 | 两个路径错误均可诊断并退出 1，哨兵内容不变，无新增崩溃报告或随后启动恢复框。合法根打开主窗，重复实例提示占用、退出 0，首实例仍能正常操作。 |
| M06 · D27 / LIB-006 | 用 FFmpeg 9 打开 `TH-ZERO-S.mp4`、`TH-KNOWN.mp4`、`TH-SINGLE.h264` 对应录像库。首次生成后刷新、退出页面重进、关应用重启。 | 三个样本均有 968×548 可解码 JPEG，日志保留已知/未知时长与顺序抽帧分支的证据。缓存散列和 mtime 保持，原媒体保持字节一致。缓存目录中用 `ffprobe -v error -show_entries stream=width,height,pix_fmt` 检查 JPEG。 |
| M07 · Mac D-05 / PLAY-003、PLAY-005 | 用 WKWebView 原生 HLS 从头播放 `LONG-210.mp4`。录屏拍下 177–185 秒及片尾，记录进度、画面时间码和暂停时长。再在播放态和暂停态各拖至 181 秒，核对非零偏移与窗口日志。按下方方法覆盖迟到可定位区间及 8 秒超时。 | 自然切窗及非零起播后，画面时间码与显示进度偏差不超过 1 秒；播到最后一帧。若播放器等不到可定位区间，到 8 秒分支后基于实际画面校准，暂停态也更新；换源后旧等待不修改新片。保留正常实机耗时和受控分支结果。 |
| M08 · D21、D30 / PLAY-010、WATCH-010、DAN-019 | 用 `GEO-ROT.mp4` 从录像库进入剧院，以系统播放器对照色边方向。用带 libass 的工具另对照烧录输出。分别在直播和剧院检查画中画按钮，系统支持时进入再退出。 | 正式播放及烧录都呈 360×640 竖向，红绿边保持左右，弹幕位置一致；记录打开首帧所需时间及同帧截图。能力缺失时按钮禁用，具备能力时出现并可退出系统小窗。 |
| M09 · D32 与异常尾片 / REC-017、REC-018、TASK-004 | 对测试房设置短时间分段并验证先落首段。在隔离副本制造首段成品存在、后段材料暂时缺失的收尾，分别覆盖正常停录与崩溃中断。补回材料后在任务页重试。另用真实截断 TS 或带坏帧的尾片，放进崩溃恢复隔离库，并加一个完全不可解码对照。 | 缺料时任务页保留可重试状态及清单；补料后各段只登记一次，重启后保持。可恢复尾片成品双轨严格解码且可连播；保留的原片可用散列核对。完全不可恢复时仍保留原片、清单和错误。 |

M02 可给单独的 `macqa-6` 副本挂载 `POST-25.jsonl`，用 `{"t":1200,"c":"macqa-burn"}` 作为一条测试消息。更新隔离库对应行的 `danmaku_path` 和 `danmaku_count=1`。改变待登记产物前先用 `cp -p` 保留原件。用 Python 读取 `stat().st_mtime_ns`、在原长度内修改一个字节，再用 `os.utime(..., ns=(原 atime_ns, 原 mtime_ns))` 恢复时间戳，记录两份 SHA-256。

M09 可先用两条真实媒体测试生成损坏尾片和登记重试对照。界面重试用例从同一隔离场次的清单副本读取 `clips` 与 `rendered`。在测试进程停止时把后一段的材料移到独立保留目录，把清单设为 `completed=false` 并保留首段对应的 `rendered=1`。核对数据库的 `split_manifest` 指向该清单，启动后查看详情的实际重试按钮。恢复时只放回该编号的测试材料。

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml -p omnirec --lib \
  segment::tests::interrupted_range_preserves_raw_tail_and_publishes_decodable_media -- --ignored --exact
cargo test --locked --manifest-path src-tauri/Cargo.toml -p omnirec --lib \
  recorder::recovery_tests::real_media_registration_retry_keeps_inputs_and_reuses_the_playable_output -- --ignored --exact
```

### M07 的 8 秒原生分支

正式构建先跑自然定位。用同一源码执行 `pnpm tauri build --debug --features tauri/devtools --bundles app`，在调试 bundle 的剧院从头加载 `LONG-210.mp4`。保持首个 180 秒窗口，先在 Web Inspector 运行下段，再拖到 181 秒请求新窗口。脚本在新视频源的 `loadedmetadata` 到达时开始计时。用 4 秒与 12 秒各执行一次，并覆盖播放态与暂停态。换源清理分支在等待期间打开另一段录像，核对旧等待的到期时间过去后，进度仍属于当前录像。每次试验结束刷新页面。

核对后端返回了新窗口、有正的窗口内偏移，确认播放器走原生 HLS。在 `Player.tsx` 的 `onLoaded`、`tryStart` 成功处和 8 秒回调分别记录时间、目标偏移与 `video.currentTime`。可用 Web Inspector 的日志断点，或仅在本地调试构建加日志。4 秒恢复时应定位到目标才起播。超时应从媒体实际位置继续，回写 `窗口起点 + currentTime`。单凭 `seekable.length=0` 或画面是否从 0 起播无法判定超时分支。正式成品自然定位与调试构建注入结果各自回填。

```js
{
  const holdMs = 12000; // 另一轮改为 4000
  const holdNextVideo = ({ target: video }) => {
    if (!(video instanceof HTMLVideoElement)) return;
    document.removeEventListener("loadedmetadata", holdNextVideo, true);
    Object.defineProperty(video, "seekable", {
      configurable: true,
      get: () => ({ length: 0 }),
    });
    console.info("QA empty seekable", performance.now(), video.currentTime);
    setTimeout(() => {
      delete video.seekable;
      console.info("QA restored seekable", performance.now(), video.currentTime);
      video.dispatchEvent(new Event("progress"));
    }, holdMs);
  };
  document.addEventListener("loadedmetadata", holdNextVideo, true);
}
```

## 4. 共享场景与原候选条件

| 编号 | 操作与判据 |
| --- | --- |
| M10 · D03、D06、D09 | 用仍在播的测试房保存标题“不含”及“命中排除”规则，各验手动刷新、保存后开启自动录制及至少一次定时检测，新增自动场次为零。改为允许条件后恰开一场。另快速从房 A 切到 B 并在 B 换档，记录是否实际观察到 A 的旧请求迟回，最终状态须为 B 最新值。仅在检测到自动开录的取流请求尚在途中时长按移除合成测试房，确认旧请求未登记，恢复后只有新请求能开录。竞态未激发时保留受控回归证据并记“条件未出现”。 |
| M11 · D07、D08、D10 / 真实账号 | 用用户有权限的账号和两个隔离测试身份。关注导入时先在平台 A 发起加载或重试，再转平台 B，等待 A 返回后列表仍归 B，再实际导入选中的单个测试关注。B 站依次生成旧、新二维码，尝试让新票先登记或让旧票在取消后完成；最终只保留当前确认身份，重启一致。换号时同平台发起一次在途开录，并保持另一平台录制。确认新开录所用档位来自当前身份，另一平台场次与 FFmpeg 保持且录像可解码。账号昵称、二维码、Cookie 与流地址均脱敏；无账号或未出现竞态就在该行记录原因。 |
| M12 · DAN-005 / 抖音游客聊天 | 先确认房间在播，使用测试房主持人或已授权的独立官方端在 60 秒内发送易辨识测试消息。同时在无 Cookie 的 OmniRec 游客档案打开房间，观察浮层与录制弹幕，记录两端 UTC 时间和仅含测试消息的证据。收到协议帧但没有聊天时，另用同一时间段两个官方端核对测试消息是否公开可见。若测试消息在官方同权限游客端可见而 OmniRec 未收到，判失败并归档脱敏的协议方法、计数和时间。无对照消息时记“条件未出现”。 |
| M13 · D11–D21、D29 / 组件及设置 | 连续切页后确认无过期监听、无旧快照覆盖。对隔离任务库造 200 条后一次增 250 条、查到 A 后令全文索引不可查再切词 B。核对事件 450 条、旧结果退出、CSV 仅当前词、索引回退及恢复后回填。用 25 小时前失败与新的成功对照窗口内失败，全局、平台、房间及交集只统计范围内的失败。连续改文件名模板，用英文 `SC` 搜索定位。设错误 FFmpeg 后保留有效值，恢复后试成品开录。普通和紧凑三、四栏测等宽、拖拽、复位，默认相邻列宽差至多 1 px。 |
| M14 · D22、D23、D28 与 Mac D-06 | 本地运行 `node --test scripts/ci/release-regression.test.mjs`、`pnpm check:docs` 及真实 FFmpeg 的 `stream::demo::tests::demo_cache_recovers_missing_init_file`。候选包用 `prerelease=true`、`publish=false`、`sign_macos=false` 运行 GitHub Actions。下载同一运行的 arm64 DMG、Windows x64 Setup 和便携 ZIP，复算三份 SHA-256，记录运行编号与候选 SHA。 |
| M15 · D31 / WATCH-005 | 单看 A，再在监控勾选 A、B 的左右布局，两格播放后切任务再返回，期间两房均在录制。重复快速和普通折返。离页时两套观看资源释放，返回两个新槽按原顺序起播，并行录制保持原场次且严格解码。保存切页前、返回后和落盘记录。 |
| M16 · 发行与环境 | 对 [原 Mac 245 项记录](234-macOS手工全功能验收单.md)仍受条件限制的分支，使用实际提供的安装包、历史档案、APFS/外置卷、第二屏和真实账号。逐项补原编号，重点记录 DIST-008/009、OS-007/008、E2E-007/008；对不具备的架构、有效账号、签名渠道、外置卷及双屏写明当轮设备条件。 |

M13 运行期故障请在已确认只有合成事件的隔离库中验证。应用开着时先搜词 A，再只移除 `task_event_fts`，保留同步触发器。切到词 B 后应由 LIKE 返回当前结果，实际导出 CSV 核对命中范围。再触发一条新任务事件并确认可搜索。另用干净副本让写入先遇到索引故障。重启后检查新旧事件均已回填。基础事件表本身不可用时应报告错误。

M16 的正式产物验收使用 M14 下载的 arm64 DMG。在 Apple Silicon Mac 上核对 `hdiutil verify`、`lipo -archs`（应为 `arm64`）、包散列、安装及首次打开提示。按当前分发策略记录实际签名与 Gatekeeper 行为。

## 5. 结果回填

每个编号分别登记通过、失败、条件未出现或环境受阻。一次跑多个子分支时分别记实际结果。M01–M09 的任何失败都附复现、预期与实际；M10–M16 的环境阻塞附缺失前置和已覆盖的对照。每行关联原用例编号，保留脱敏的日志、画面时间码、媒体 SHA-256、统计、任务状态及所用包散列。

| 编号 / 子分支 | 时间 / 构建 SHA | 结果 / 实际读数 | 证据文件 / 关联缺陷 |
| --- | --- | --- | --- |
| M01–M16 分别填一行 |  |  |  |

将完成的表归档到本次测试记录，并在 [236 修复清单](236-全量审查缺陷汇总与修复清单.md#closeout-verification)和 [09 执行台账](上线前全功能审查/09-995842c全量执行台账.md#closeout-retest)追加 Mac 构建 SHA、日期、通过数、失败编号及证据路径。保留必要证据后，关闭测试进程，清理本轮临时根与测试废纸篓项目。
