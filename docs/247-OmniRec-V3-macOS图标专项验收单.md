# OmniRec V3 macOS 图标专项验收单

当前状态为待真机执行。验收覆盖 79 个旧图标文件的删除复验，以及 `.app`、Finder、Dock、应用切换器、DMG 和菜单栏托盘的 V3 图标。资源路径和状态定义见 [图标与托盘](44-图标与托盘.md)。

## 测试批次

| 记录项 | 执行时填写 |
| --- | --- |
| 候选 Git 提交（含 V3 集成和旧图标删除） | |
| macOS 版本、芯片及参与测试的屏幕 | |
| `.app` 主二进制和 DMG 的 SHA-256 | |
| Node、pnpm、Rust、Xcode、FFmpeg 版本 | |
| 执行人、时间和证据目录 | |

### 构建与隔离

1. 在 macOS 测试账号下，从仓库根目录用 Bash 运行下面的命令。把 `CANDIDATE_SHA` 换成包含 V3 集成和旧图标删除的实际提交。`git rev-parse HEAD` 应与候选提交一致，`git status --short` 应为空。后续构建和启动都使用这份独立检出。
2. 测试用户的 `~/Library/Application Support/com.hivecast.desktop/hivecast.db` 若已存在，先用 SQLite `.backup` 备份到 `HIVECAST_QA_ROOT`。选择一至两间可控测试直播间，准备连续至少两分钟的公开测试信号。用已有可用 FFmpeg，介质放进测试目录。

```bash
CANDIDATE_SHA='<候选 Git SHA>'
export HIVECAST_QA_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/hivecast-omnirec.XXXXXX")"
git worktree add --detach "$HIVECAST_QA_ROOT/checkout" "$CANDIDATE_SHA"
cd "$HIVECAST_QA_ROOT/checkout"
git rev-parse HEAD
git status --short

export CARGO_TARGET_DIR="$PWD/src-tauri/target"
export HIVECAST_DATA_DIR="$HIVECAST_QA_ROOT/data"
export HIVECAST_CACHE_DIR="$HIVECAST_QA_ROOT/cache"
export HIVECAST_LOG_DIR="$HIVECAST_QA_ROOT/logs"
export HIVECAST_MEDIA_DIR="$HIVECAST_QA_ROOT/media"
mkdir -p "$HIVECAST_QA_ROOT/evidence"
```

### MAC-00 旧图标删除复验

| 已删除范围 | 数量 |
| --- | ---: |
| `assets/icon.png`、`assets/icon.svg` | 2 |
| `src/assets/app-icon.png`、`src/assets/app-mark.png` | 2 |
| `app-icons-v2/` | 43 |
| `src-tauri/icons/`，包括原托盘、任务栏、MSIX 和应用切图 | 32 |

在同一个 Bash 会话里定义并运行以下检查。检查同时读取 Git 索引和实际检出目录。忽略的旧文件、空目录或旧路径上的符号链接都会使检查失败。检查也确认 V3 ICNS 及 Vite 公共图标路径存在。

```bash
check_removed_icons() (
  set -eu
  old_paths=(
    assets/icon.png assets/icon.svg
    src/assets/app-icon.png src/assets/app-mark.png
    app-icons-v2 src-tauri/icons
  )
  tracked="$(git ls-files -- "${old_paths[@]}")"
  if [ -n "$tracked" ]; then
    printf 'Git 索引中仍有旧图标\n%s\n' "$tracked" >&2
    exit 1
  fi
  for path in "${old_paths[@]}"; do
    if [ -e "$path" ] || [ -L "$path" ]; then
      printf '检出目录仍有旧路径 %s\n' "$path" >&2
      exit 1
    fi
  done
  for path in assets/icons/app_icon/macos/OmniRec.icns public/favicon.png public/icon.png; do
    if [ ! -f "$path" ]; then
      printf '缺少当前 V3 图标 %s\n' "$path" >&2
      exit 1
    fi
  done
  printf '候选提交 %s\n' "$(git rev-parse HEAD)"
  printf '六处旧路径均已从 Git 索引和检出目录移除，当前 V3 图标检查通过\n'
)

(set -o pipefail; check_removed_icons 2>&1 | tee "$HIVECAST_QA_ROOT/evidence/legacy-icons-before-build.txt")
```

### 全新构建与包内资源检查

MAC-00 的构建前检查通过后再运行下列命令。若发行目标含 Intel 或 Universal，按目标架构另跑一轮包体检查。构建 `.app` 和 DMG 后会重复 MAC-00 检查，确认打包流程没有重新生成旧路径。

```bash
agent-desktop status
agent-desktop skills get desktop
agent-desktop skills get platform

pnpm install --frozen-lockfile
pnpm exec tauri build --bundles app -- --locked
scripts/build-dmg.sh --no-build
(set -o pipefail; check_removed_icons 2>&1 | tee "$HIVECAST_QA_ROOT/evidence/legacy-icons-after-build.txt")

APP="$PWD/src-tauri/target/release/bundle/macos/HIVECAST.app"
PLIST="$APP/Contents/Info.plist"
APP_EXE="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$PLIST")"
APP_ICON="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$PLIST")"
case "$APP_ICON" in *.icns) ;; *) APP_ICON="$APP_ICON.icns" ;; esac
SOURCE_ICON="$PWD/assets/icons/app_icon/macos/OmniRec.icns"
cmp "$SOURCE_ICON" "$APP/Contents/Resources/$APP_ICON"
iconutil -c iconset "$APP/Contents/Resources/$APP_ICON" \
  -o "$HIVECAST_QA_ROOT/evidence/packaged.iconset"
shasum -a 256 "$APP/Contents/MacOS/$APP_EXE" "$APP/Contents/Resources/$APP_ICON"

# 从隔离环境启动构建出的程序，使其继承测试路径。
"$APP/Contents/MacOS/$APP_EXE" > "$HIVECAST_QA_ROOT/evidence/app-output.log" 2>&1 &
agent-desktop wait --window HIVECAST
```

命令失败时先定位并修复，再继续。首次启动从日志确认数据、缓存、录像和日志目录均落到 `HIVECAST_QA_ROOT`。验收应用时优先用 `agent-desktop snapshot` 和 qualified ref 执行语义操作，拍图时裁到对应系统区域。

执行 MAC-03 时，将打包日志输出的 DMG 路径赋给 `DMG`，再运行以下命令。识别 `.app` 资源时，以 `CFBundleIconFile` 中声明的文件为准，并以字节比对确认它来自 V3。完成检查后运行 `hdiutil detach "$MOUNT"`。

```bash
MOUNT="$HIVECAST_QA_ROOT/dmg-mount"
mkdir -p "$MOUNT"
shasum -a 256 "$DMG"
hdiutil verify "$DMG"
hdiutil attach "$DMG" -readonly -mountpoint "$MOUNT"
cmp "$SOURCE_ICON" "$MOUNT/.VolumeIcon.icns"
DMG_APP="$MOUNT/HIVECAST.app"
DMG_APP_ICON="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$DMG_APP/Contents/Info.plist")"
case "$DMG_APP_ICON" in *.icns) ;; *) DMG_APP_ICON="$DMG_APP_ICON.icns" ;; esac
cmp "$SOURCE_ICON" "$DMG_APP/Contents/Resources/$DMG_APP_ICON"
shasum -a 256 "$SOURCE_ICON" "$MOUNT/.VolumeIcon.icns" "$DMG_APP/Contents/Resources/$DMG_APP_ICON"
codesign --verify --deep --strict "$DMG_APP"
```

### 验收用例

| 编号 | 操作 | 通过标准和证据 | 结果 |
| --- | --- | --- | --- |
| MAC-00 | 在候选提交的独立检出中执行旧图标检查，构建 `.app` 和 DMG 后再运行一次。 | 79 个旧文件所属的六处路径在 Git 索引和工作目录均已移除。前后两份 `legacy-icons-*.txt` 都通过，构建成功。用 MAC-01 和 MAC-03 的包内比对确认 V3 图标。 | 待执行 |
| MAC-01 | 核对 `.app` 的 `CFBundleIconFile` 和资源。查看 `iconutil` 导出的 iconset，小档和大档各打开一张。 | `cmp` 通过，导出的 16/32px 保持聚焦版，128px 以上使用环绕版，透明边正确。记录命令输出、ICNS 哈希和两个尺寸的对照。 | 待执行 |
| MAC-02 | 在 Finder 看本轮 `.app` 的小图和大图，再启动应用，依次查看 Dock、应用切换器及主窗口顶栏和关于页。 | Finder 小档是聚焦版，大档可辨认环绕元素。Dock 与应用切换器使用 V3 应用图标。顶栏和关于页使用小档 V3 图标。各入口保存裁图。 | 待执行 |
| MAC-03 | 对本轮 DMG 运行 `hdiutil verify` 并只读挂载。在 Finder 查看卷和卷内 `.app`，按上面的命令分别比对卷图标和卷内应用图标。 | 镜像校验、两份图标字节比对通过，卷和卷内应用均显示 V3 图标。记录 DMG 哈希、两份 ICNS 哈希、挂载路径和 Finder 裁图。 | 待执行 |
| MAC-04 | 空白资料启动。添加一间测试房，开启监控，保持自动录制关闭。手动开录，确认文件增长，再停录。随后暂停唯一房间。 | 菜单栏依次出现待机空心环、监控雷达波、录制实心点、监控雷达波、待机空心环。每次以业务状态和菜单栏裁图交叉取证。 | 待执行 |
| MAC-05 | 开启一间房的监控后将全局检测间隔设为 0，再恢复；在有监控房间时开录并暂停监控。若有第二路测试信号，测试两路同时录制后逐路停止。 | 全局检测关闭时回到待机，恢复后显示监控。暂停监控时正在运行的录制保持录制图标。多路录制时，停掉最后一路后才根据剩余监控状态回落。 | 待执行 |
| MAC-06 | 让真实菜单栏分别处于浅底和深底。每种底色下覆盖待机、监控和录制，并在录制期间切一次底色。 | 六种组合都清晰可辨，图标随菜单栏自动反色。录制用实心点表达，点的颜色跟随模板着色。记录切换前后裁图和业务状态。 | 待执行 |
| MAC-07 | 在 Retina 屏幕重复三态；有标准像素密度外接屏时也重复，并把菜单栏移到参与测试的屏幕。 | 图标逻辑尺寸一致，三态无裁切、拉伸或明显模糊。记录显示参数和未经缩放的菜单栏裁图，缺少的屏幕档位填未覆盖。 | 待执行 |
| MAC-08 | 录制期间关闭主窗口，经菜单栏或 Dock 唤回；更改应用语言，再从菜单栏选择退出。 | 关窗后录制和实心点继续，唤回后状态一致，换语言只改变菜单文案。正常退出后菜单栏图标消失，录像正常收尾。 | 待执行 |

## 复核与收尾

- 状态切换按监控循环观测。录制以活动会话已开始或结束为计时起点，房间和监控开关允许经过现有缓存。若业务状态稳定超过 5 秒仍显示错误图标，记录实际耗时、前后截图和日志。
- 检查深浅底色时以菜单栏实际背景为准。切换系统外观后背景未变化时，换用能改变菜单栏明暗的测试壁纸，并记录测试前后的设置。
- 按用例记录通过、失败或未覆盖，附上实际证据路径。凭空白记录、资源存在或应用启动均不能判定视觉项目通过。
- 用 `agent-desktop close-app HIVECAST` 正常退出测试实例，确认无测试进程占用录像后推出 DMG，恢复测试前的外观和显示设置。保留证据及测试时间戳。
