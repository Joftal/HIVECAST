# D08 扫码过期、关窗和账号资料保护复核

**D08 仍待复现。** 2026-12-05 在 ERICPC 运行 3 组 B 站账号页场景和 4 项 Rust 回归，全部通过。账号页在关窗、重开和本地到期后均丢弃了旧显示状态。B 站后端收到扫码确认后是否仍可能写入旧账号，本轮没有直接观测。[D08 原始发现](../../../233-候选版本全功能测试结果与缺陷.md#d08)

## B 站账号页的三个对照

实际挂载候选 `AccountSection` 和 `useSecondsLeft`，使用 React 19.3.1 和 happy-dom 21.0.4。时钟、基础控件外壳和 IPC 使用本地测试替身，后者仅返回展示状态，没有确认响应或凭据写入接口。[组件](../../../../src/features/settings/AccountSection.tsx) · [倒计时](../../../../src/lib/countdown.ts)

| 场景 | 实际观察 |
| --- | --- |
| 正常轮询 | 同一请求未结束时触发两次轮询，只调用一次 IPC。返回“已扫描”后，当前弹窗展示对应消息。 |
| 关窗并重开 | 关窗后轮询计时器数为 0。重开后先展示新状态，再返回上一弹窗的“已扫描”提示，界面仍展示新状态。 |
| 等待中本地到期并刷新 | 推进时钟 181 秒后显示“已过期”，轮询计时器归零。迟到的“已扫描”提示没有改变该状态。点击刷新后过期提示消失，轮询计时器恢复为 1。 |

复跑时在已安装候选依赖的仓库执行下列命令。`$domRoot` 指向单独安装了 happy-dom 21.0.4 的目录，本轮复用了此前组件测试的依赖。三个场景的断言、输入及运行结果可逐项核对。[复核脚本](ui-lifecycle.cjs) · [本轮输出](ui-lifecycle.txt)

```powershell
node docs/assets/233/p1-recheck-d08/ui-lifecycle.cjs $domRoot
```

## 候选和执行命令

执行时主库 HEAD 与 GitHub `refs/heads/main` 均为 `f31062e74d0693f7ac7565cd5c8c10a26d4201d8`。候选 `995842c` 到该提交之间，以及该提交到本地工作树之间，`src`、`src-tauri` 和 `scripts/ci` 均无差异。

复用了上一轮从候选同版产品源码编译的 Windows 测试程序。将可执行文件复制到独立的 `%TEMP%\HIVECAST-D08-d8f56f2af53d` 并校验 SHA-256 为 `4baf9f1f533ed74684dd3e2ee8d318bdae44c385a8533ca6cb755749b447e575`，与上一轮记录一致。在本轮目录中运行，每项各起一个进程。数据、媒体、缓存、日志、WebView、TEMP 与 TMP 均指向该目录内的独立子目录。唯一的数据库测试由源码创建临时 SQLite 数据库与合成凭据。[此前构建与哈希记录](../登录与Cookie离线补测.md)

以下为实际运行的测试名与参数。`$bin` 为本轮目录中的 `hivecast-lib-test.exe`。

```powershell
& $bin --exact account::tests::parses_poll_expires_in --test-threads=1
& $bin --exact douyu_auth::tests::douyu_poll_codes_map_to_states --test-threads=1
& $bin --exact huya_auth::tests::qr_cancel_drops_the_session_and_is_idempotent --test-threads=1
& $bin --exact db::tests::profile_update_keeps_the_existing_cookie --test-threads=1
```

## 逐项断言和输出

| 测试 | 源码中的实际断言 | 本次结果 |
| --- | --- | --- |
| B 站扫码期限 | 响应内剩余 145 秒按 145 读取，缺该字段时为 0，默认票据期限常量为 180 秒。覆盖期限字段解析。 | 通过 |
| 斗鱼扫码状态 | 五种响应码分别映射到等待、已扫描、已确认、过期和错误。仅调用状态转换函数。 | 通过 |
| 虎牙扫码取消 | 建立内存测试会话，第一次取消后查不到该会话，再次取消后仍为空。 | 通过 |
| SQLite 账号资料更新 | 更新状态、昵称、头像与时间后，数据库内加密凭据和读回的合成值均与原值一致。更新不存在的平台行返回否。 | 通过 |

```text
test account::tests::parses_poll_expires_in ... ok
test douyu_auth::tests::douyu_poll_codes_map_to_states ... ok
test huya_auth::tests::qr_cancel_drops_the_session_and_is_idempotent ... ok
test db::tests::profile_update_keeps_the_existing_cookie ... ok
```

四个进程均退出 0，均报告 `1 passed; 0 failed; 0 ignored; 0 measured; 668 filtered out`。运行时间为 13:32:09.561 至 13:32:09.872。

收尾时自动审批拒绝递归删除本轮临时目录，返回 `blocked by policy`。只读复核该目录仍有 3 个文件，分别为测试程序、合成数据库和测试密钥。

## 缺陷状态

B 站账号页的显示取消、后端期限字段、虎牙的显式取消和 SQLite 的资料更新分别有执行记录。B 站扫码确认提交时的操作归属和一次性处理仍缺后端证据。四项 Rust 用例均在离线进程内完成。[B 站扫码处理与现有单元测试](../../../../src-tauri/src/account.rs) · [D08 审查记录](../02-直播与录制.md)
