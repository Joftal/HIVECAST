# OmniRec 重命名 macOS 专项验收

本验收单覆盖改名后的原生应用身份、DMG 安装体验、空白档案、系统界面和真实录制链路。图标三态、反色和显示缩放按 [V3 图标专项验收单](247-OmniRec-V3-macOS图标专项验收单.md) 执行。当前状态为待 macOS 真机执行。

## 1. 锁定候选和隔离环境

使用可操作 Finder、Dock、菜单栏和通知中心的 macOS 测试账号。记录候选提交完整 SHA、macOS 版本、芯片与屏幕、Node、pnpm、Rust、Xcode、FFmpeg 和 ffprobe 版本。准备一间可控测试直播间及至少两分钟的稳定公开信号。

在仓库根目录打开 Bash。把 `expected_sha` 换成任务给出的提交。下列命令创建独立 worktree，并在测试账号的新档案位置已有数据库时先做 SQLite 备份。测试使用隔离目录和测试账号。

```bash
set -euo pipefail
expected_sha='<候选 Git SHA>'
repo_root="$(git rev-parse --show-toplevel)"
git fetch origin main
git merge-base --is-ancestor "$expected_sha" origin/main

qa_root="$(mktemp -d "${TMPDIR:-/tmp}/omnirec-macos.XXXXXX")"
git worktree add --detach "$qa_root/checkout" "$expected_sha"
cd "$qa_root/checkout"
test "$(git rev-parse HEAD)" = "$expected_sha"
test -z "$(git status --porcelain)"
printf '候选 %s\n目录 %s\n' "$expected_sha" "$qa_root"

mkdir -p "$qa_root"/{data,cache,logs,media,evidence,install,dmg-mount}
profile_db="$HOME/Library/Application Support/com.omnirec.desktop/omnirec.db"
if [[ -f "$profile_db" ]]; then
  sqlite3 -readonly "$profile_db" ".backup '$qa_root/evidence/pre-test-omnirec.db'"
fi

export CARGO_TARGET_DIR="$PWD/src-tauri/target"
export OMNIREC_DATA_DIR="$qa_root/data"
export OMNIREC_CACHE_DIR="$qa_root/cache"
export OMNIREC_LOG_DIR="$qa_root/logs"
export OMNIREC_MEDIA_DIR="$qa_root/media"

legacy_brand=hive
legacy_brand+=cast
legacy_db="$OMNIREC_DATA_DIR/$legacy_brand.db"
sqlite3 "$legacy_db" 'CREATE TABLE rename_fixture (id INTEGER PRIMARY KEY); INSERT INTO rename_fixture VALUES (1);'
shasum -a 256 "$legacy_db" > "$qa_root/evidence/legacy-fixture.sha256"

if git grep -I -i -n -F "$legacy_brand" -- .; then
  echo '跟踪文本存在旧产品名' >&2
  exit 1
else
  test "$?" -eq 1
fi
if git ls-files | grep -iF "$legacy_brand"; then
  echo '跟踪路径存在旧产品名' >&2
  exit 1
fi
```

## 2. 构建与镜像验收

上一步的旧名数据库用于验证新档案隔离。核对产物时还要解开归档，检查文件名、应用元数据以及可执行文件中的 UTF-8 和 UTF-16 字符串。编译器可能把检出目录写入二进制，因此建议沿用上面的隔离构建目录。

按 [.node-version](../.node-version) 和 [Rust 工具链配置](../rust-toolchain.toml) 使用工具链。继续在同一 Bash 会话执行。以下流程构建当前 Mac 原生架构的本地验收包。验收正式签名和公证时使用 [发布工作流](../.github/workflows/build-release.yml) 生成的包，另记签名身份、公证结果和包哈希。

```bash
pnpm install --frozen-lockfile
pnpm check:docs
pnpm check:i18n
node --test scripts/ci/release-regression.test.mjs scripts/watch-layout.test.mjs scripts/ui-regression.test.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib \
  2>&1 | tee "$qa_root/evidence/mac-rust-tests.log"
pnpm exec tauri build --bundles app -- --locked \
  2>&1 | tee "$qa_root/evidence/mac-tauri-build.log"
OMNIREC_PUBLIC_MACOS=false bash scripts/build-dmg.sh --no-build \
  2>&1 | tee "$qa_root/evidence/mac-dmg-build.log"

bundle_root="$CARGO_TARGET_DIR/release/bundle"
app="$bundle_root/macos/OmniRec.app"
version="$(node -p "require('./src-tauri/tauri.conf.json').version")"
dmg="$bundle_root/dmg/OmniRec_${version}_$(uname -m).dmg"
plist="$app/Contents/Info.plist"
test -d "$app"
test -f "$dmg"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")" = 'com.omnirec.desktop'
app_exe="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$plist")"
test "$app_exe" = 'omnirec'
test -x "$app/Contents/MacOS/$app_exe"
file "$app/Contents/MacOS/$app_exe"
codesign --verify --deep --strict "$app"
hdiutil verify "$dmg"
shasum -a 256 "$app/Contents/MacOS/$app_exe" "$dmg" | tee "$qa_root/evidence/build.sha256"

mount="$qa_root/dmg-mount"
hdiutil attach "$dmg" -readonly -mountpoint "$mount"
test -d "$mount/OmniRec.app"
test -L "$mount/Applications"
cmp src-tauri/installer/macos/dmg-bg.tiff "$mount/.background/bg.tiff"
codesign --verify --deep --strict "$mount/OmniRec.app"
ditto "$mount/OmniRec.app" "$qa_root/install/OmniRec.app"
codesign --verify --deep --strict "$qa_root/install/OmniRec.app"
```

在 Finder 打开测试挂载点，查看卷名、背景标题、安装说明与应用图标定位。使用上一步的隔离安装副本启动，避免覆盖真实的 `/Applications/OmniRec.app`。

## 3. 原生界面与业务检查

先按 [协作说明](../AGENTS.md) 执行 `agent-desktop status`、`agent-desktop skills get desktop` 和 `agent-desktop skills get platform`。确认测试账号下没有其他 OmniRec 实例，再启动本轮副本，让进程继承本轮的 `OMNIREC_*` 路径。

```bash
"$qa_root/install/OmniRec.app/Contents/MacOS/$app_exe" \
  > "$qa_root/evidence/installed-app-output.log" 2>&1 &
test_app_pid=$!
printf '%s\n' "$test_app_pid" > "$qa_root/evidence/test-app.pid"
agent-desktop wait --window OmniRec
```

通过 `snapshot` 或 `find` 获取 qualified ref，再执行语义操作。每次操作后刷新快照或用 `get` / `is` 验证。遇到 `STALE_REF` 或 `AMBIGUOUS_TARGET` 先重取快照，按工具返回的 disposition 决定是否重试。需要物理输入时遵照协作说明取得授权。

| 用例 | 操作 | 通过标准与证据 |
| --- | --- | --- |
| NAME-01 构建身份 | 从候选提交全新构建并检查 plist、主二进制、架构和签名。 | `OmniRec.app`、`com.omnirec.desktop`、`omnirec` 对应一致。记录候选、机型、哈希和命令结果。 |
| NAME-02 DMG 安装 | 挂载镜像，从 Finder 查看卷名、背景、应用和 Applications 链接。启动隔离安装副本。 | Finder 可见名称和安装说明为 OmniRec，图标位置正确，隔离副本签名验证成功并正常启动。 |
| NAME-03 原生品牌 | 查看 Finder、Dock、应用切换器、主窗口、关于页和菜单栏。切换中英文，查看版本与环境信息。 | 各处使用 OmniRec。采集实际可观察入口的截图或快照。 |
| NAME-04 新档案与重启 | 首次启动，修改一项测试设置并重启。运行 `sqlite3 "$OMNIREC_DATA_DIR/omnirec.db" 'PRAGMA quick_check;'` 和 `shasum -a 256 -c "$qa_root/evidence/legacy-fixture.sha256"`。 | 新库完整、设置重启留存，旧名模拟库哈希一致。检查日志文件名 `omnirec-YYYY-MM-DD.log` 以及测试数据、缓存、日志与媒体目录。 |
| NAME-05 监控与录制 | 测试房间离线时开启监控和自动录制，再让可控信号上线。确认自动开录，记录至少 60 秒，停录并用 `ffprobe` 与应用回放检查。 | 有监控、自动开录、文件实际增长、正常收尾和回放证据。只能手动开录时，自动触发项标为未覆盖。 |
| NAME-06 窗口与后台 | 录制期间关窗，从菜单栏或 Dock 唤回。停止录制并从菜单栏退出。 | 关窗后文件继续增长，唤回状态一致，退出后本轮进程与录制子进程结束，成品可回放。 |
| NAME-07 系统通知 | 在测试设置中把媒体或日志目录设为隔离目录内的可写子目录。退出后把该子目录移到同级备用名，在原位置创建普通文件，再启动。 | 确认回退日志、实际写入路径和 OmniRec 通知标题。若受权限影响，记录日志与权限状态，通知视觉项标为未覆盖。检查后恢复测试目录。 |
| NAME-08 版本检查 | 查看关于页的仓库与更新日志链接，触发检查更新并记录实际结果。 | 仓库和 Pages 指向 OmniRec。没有发布版本时记录空结果，网络失败时记录来源与报错。 |

使用干净测试账号时可补测默认目录。先正常退出，在这个账号的独立会话里取消本轮四项路径覆盖，再从同一安装副本启动，核对 `~/Library/Application Support/com.omnirec.desktop/omnirec.db`、`~/Library/Logs/com.omnirec.desktop` 和 `~/Movies/omnirec`。默认路径和环境覆盖各记录一轮。

## 4. 证据和收尾

- 每条记录通过、失败、阻塞或未覆盖，并附候选提交、实际操作、实际结果及证据路径。失败附最短复现步骤和影响。
- 归档脱敏截图、命令输出、日志摘录和哈希清单。数据库备份、凭据、完整鉴权链接及录像留在受控本地目录。
- 用 `agent-desktop close-app OmniRec` 正常退出测试实例。确认本轮进程与录制子进程结束，运行 `hdiutil detach "$mount"`。保留证据，确认独立检出里有价值的修改已另存，核对 `$qa_root/checkout` 属于本轮临时目录后，从 `$repo_root` 运行 `git worktree remove --force "$qa_root/checkout"` 清理检出。

## 可直接交给 macOS 上的 AI

```text
在 macOS 真机验收 Joftal/OmniRec 重命名，候选 SHA 为 <候选 Git SHA>。先读 AGENTS.md，再执行 docs/248-OmniRec-重命名macOS专项验收.md。原生图标的详细项目按 docs/247-OmniRec-V3-macOS图标专项验收单.md。

从 origin/main 验证候选并创建干净的独立 worktree。使用测试账号、隔离档案和可控直播间，全新构建 OmniRec.app 和 DMG。确认应用身份、架构、签名、SHA-256、Finder 布局和隔离安装副本，实测原生品牌、新库与重启、旧名模拟库隔离、监控、自动录制、文件增长、收尾回放、通知与更新链接。

先读取 agent-desktop 的 desktop 和 platform 技能，优先使用 qualified ref 每次操作后核对真实结果。按 AGENTS.md 保护既有数据并获取必要的物理输入授权。用例逐条报告通过、失败、阻塞或未覆盖，附脱敏证据，失败附最短复现与影响。权限或信号缺失时继续可以独立执行的用例。正常退出，推出测试镜像，清理本轮独立检出并保留证据。提交和推送另按我明确的指示执行。
```
