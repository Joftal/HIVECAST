# Windows 登录与 Cookie 离线补测

2026-12-05 12:10:06–12:10:11（UTC+8），在 ERICPC 的 Windows 11 专业版 x64（10.0.26300）重新运行了登录与凭据相关的 Rust 测试。8 组选中 84 项，**81 项实际运行且通过，0 项失败，3 项按原测试声明忽略**。本次使用合成字段、平台响应样本、临时 SQLite 数据库和专用密钥。下表以测试程序的输出为计数单位，同一用例编号可涉及多组。

## 候选与执行方式

干净的隔离源码副本执行 `git fetch origin` 和 `git pull --ff-only origin main` 后，HEAD 与 origin/main 同为 `f31062e74d0693f7ac7565cd5c8c10a26d4201d8`。它与候选 `995842c3d7fce3f04b4aa5f855438ac46cfc7b19` 的差异仅为文档。使用项目指定的 Rust 1.100.0 编译库测试程序，SHA-256 为 `4baf9f1f533ed74684dd3e2ee8d318bdae44c385a8533ca6cb755749b447e575`。源码副本在执行后仍干净。

构建使用 `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --lib --no-run` 并以 `--target-dir` 指定已有编译缓存。对生成的测试程序分别传入下列测试名或模块前缀，并设置 `--test-threads=1`。临时目录和 HIVECAST 的数据、缓存、日志、媒体、WebView 路径均指向单独的本次目录。两个请求错误脱敏测试使用本机回环地址，在线用例遵循默认忽略设置。桌面界面和真实账号不在本次离线范围内。

本次隔离目录为 `%TEMP%\hivecast-win-login-offline-9otq7jvd`。收尾时自动审批拒绝递归删除临时夹具，返回 `blocked by policy`。复查目录共 24 个文件（1,097,012 字节），含 6 个合成数据库、9 个测试密钥文件、8 份运行日志和 1 份结果清单。

## 已运行的分支

| 测试组 | 通过 | 忽略 | 已跑到的行为 | 对应用例 |
| --- | ---: | ---: | --- | --- |
| B 站与通用账号处理 | 18 | 1 | 轮询响应、票据参数编码、Cookie 去重与合并、扫码返回的身份字段、续期材料及其替换、续期状态持久化、未知平台输入。 | AUTH-001/002/003 |
| 斗鱼 | 13 | 0 | 扫码状态映射、确认票去重、回调协议与域名、必需字段、设备保留、资料解码、失效与临时错误分类、三天续期及退避时间计算。 | AUTH-001/002/004 |
| 虎牙 | 13 | 1 | 取消扫码释放会话及重复取消、登录及设备字段、换票返回字段、合并和删除 Cookie、轮换条件与错误日志脱敏。 | AUTH-001/002/005/008 |
| 抖音 | 7 | 1 | 必需会话字段、资料字段和空状态消息、轮换响应条件与增量合并、既有登录字段保护。 | AUTH-001/006 |
| 凭据规范化与域名选择 | 13 | 0 | 浏览器与平台前缀、多行输入、空名和重复字段、无效输入、域名与 CDN 选择、过期凭据停用及画质访问判定。 | AUTH-001/008 |
| SQLite 与密钥 | 8 | 0 | 临时库密文落盘与解密、附属长期材料保存与清理、旧明文一次迁移、更新资料保留原 Cookie、同一密钥重开与无效密文拒绝。密钥文件测试在 Windows 验证 32 字节长度，Unix 文件模式断言仅在 Unix 编译。 | AUTH-001/004/007/008 |
| HTTP 错误与 URL 脱敏 | 8 | 0 | 请求失败、URL 查询、路径、多参数及无效 URL 中的测试标记从展示日志移除。 | AUTH-002/008 |
| 换号后流地址缓存 | 1 | 0 | 清理后账号代次递增，组和房间信息缓存清空，原有失败冷却保留。 | AUTH-007 |
| **合计** | **81** | **3** | **8 组均执行了至少 1 项测试。** | |

## 对验收单的影响

本轮离线程序默认忽略 B 站在线申请二维码、虎牙在线申请二维码和抖音持有效 Cookie 在线轮换三项。另一次 Windows 成品验收完成了 B 站、斗鱼、虎牙扫码登录和抖音手动粘贴 Cookie 登录。B 站单独检查返回 `fresh`。批量检查后，B 站和抖音的最终状态为 `fresh`，斗鱼和虎牙为 `refreshed`。四个平台都拒绝用无效 Cookie 覆盖已登录账号，重开应用后均保持登录。[Windows 成品验证](登录与Cookie-Windows实测.md)

过期扫码票回写、换号时在途请求与开录并发仍按原缺陷跟踪。抖音实际轮换仍待验证。通知及筛选交互的覆盖范围按对应成品记录核对。[登录用例与判据](../../上线前全功能审查/02-直播源与录制.md#auth-001) · [Windows 首轮无效凭据记录](windows-account-negative.txt) · [候选双端台账](../../上线前全功能审查/09-995842c全量执行台账.md)

## 逐项运行输出

下列摘录仅保留实际测试名称、状态和各组汇总。每个名称均来自本次运行。

<details>
<summary>B 站与通用账号处理（18 通过，1 忽略）</summary>

```text
test account::tests::correspond_key_stale_only_matches_404_or_412 ... ok
test account::tests::correspond_path_encrypts_refresh_timestamp ... ok
test account::tests::extracts_cookie_pairs_from_set_cookie ... ok
test account::tests::keeps_raw_percent_encoding_from_poll_url ... ok
test account::tests::merges_set_cookie_into_existing ... ok
test account::tests::parses_poll_expires_in ... ok
test account::tests::parses_poll_refresh_fields ... ok
test account::tests::parses_refresh_csrf_from_correspond_page ... ok
test account::tests::poll_cookie_keeps_last_duplicate ... ok
test account::tests::qr_generate_returns_svg ... ignored, 需要访问 B 站 passport 接口
test account::tests::qr_landing_needs_its_own_identity_fields ... ok
test account::tests::qr_poll_url_encodes_qrcode_key ... ok
test account::tests::refresh_response_must_carry_its_own_login_cookies ... ok
test account::tests::refresh_status_defaults_to_never ... ok
test account::tests::refresh_status_records_results_and_keeps_last_rotation ... ok
test account::tests::refresh_token_is_replaced_not_appended ... ok
test account::tests::refreshable_flag_needs_bilibili_and_both_tokens ... ok
test account::tests::rejects_unknown_platform ... ok
test account::tests::short_error_truncates_and_flattens_newlines ... ok
test result: ok. 18 passed; 0 failed; 1 ignored; 0 measured; 650 filtered out; finished in 0.08s
```

</details>

<details>
<summary>斗鱼（13 通过，0 忽略）</summary>

```text
test douyu_auth::tests::callback_must_stay_on_douyu_https ... ok
test douyu_auth::tests::confirmed_code_is_processed_only_once ... ok
test douyu_auth::tests::device_cookie_detection_covers_three_names ... ok
test douyu_auth::tests::douyu_poll_codes_map_to_states ... ok
test douyu_auth::tests::expired_credential_refreshes_before_the_three_day_cycle ... ok
test douyu_auth::tests::failed_refresh_keeps_backoff_even_when_expired ... ok
test douyu_auth::tests::merge_refresh_keeps_existing_device_when_requested ... ok
test douyu_auth::tests::probe_classification_does_not_treat_risk_pages_as_expired ... ok
test douyu_auth::tests::profile_uses_nickname_and_decodes_it ... ok
test douyu_auth::tests::qr_code_validation_rejects_unsafe_input ... ok
test douyu_auth::tests::refresh_schedule_starts_three_days_after_login_and_retries_six_hours ... ok
test douyu_auth::tests::required_cookie_fields_are_enforced ... ok
test douyu_auth::tests::set_cookie_parsing_skips_attributes_and_empty_values ... ok
test result: ok. 13 passed; 0 failed; 0 ignored; 0 measured; 656 filtered out; finished in 0.00s
```

</details>

<details>
<summary>虎牙（13 通过，1 忽略）</summary>

```text
test huya_auth::tests::callback_url_encodes_ticket ... ok
test huya_auth::tests::check_login_cookie_merge_reports_real_changes ... ok
test huya_auth::tests::cookie_headers_absorb_set_cookie_and_deletion ... ok
test huya_auth::tests::cookie_merge_keeps_unrelated_values_and_drops_deletions ... ok
test huya_auth::tests::device_jar_has_required_binding_cookies ... ok
test huya_auth::tests::jsonp_body_is_unwrapped ... ok
test huya_auth::tests::live_qr_start_returns_png_svg ... ignored, 访问虎牙真实接口，手动运行
test huya_auth::tests::login_cookie_requires_uid_and_biztoken ... ok
test huya_auth::tests::parse_cookie_ignores_malformed_parts ... ok
test huya_auth::tests::qr_cancel_drops_the_session_and_is_idempotent ... ok
test huya_auth::tests::qr_error_log_value_omits_url_and_ticket ... ok
test huya_auth::tests::quick_login_ticket_fills_device_cookie ... ok
test huya_auth::tests::quick_login_ticket_requires_uid_and_token ... ok
test huya_auth::tests::refresh_due_uses_exchange_window_and_backoff ... ok
test result: ok. 13 passed; 0 failed; 1 ignored; 0 measured; 655 filtered out; finished in 2.03s
```

</details>

<details>
<summary>抖音（7 通过，1 忽略）</summary>

```text
test douyin_auth::tests::live_rotation_probe ... ignored, 需要真实抖音 Cookie
test douyin_auth::tests::normalize_rejects_cookies_without_session ... ok
test douyin_auth::tests::profile_accepts_null_status_message ... ok
test douyin_auth::tests::profile_parses_uid_and_avatar ... ok
test douyin_auth::tests::rotation_merges_only_changed_cookies ... ok
test douyin_auth::tests::rotation_never_overwrites_login_cookies ... ok
test douyin_auth::tests::rotation_requires_ok_status_and_session ... ok
test douyin_auth::tests::session_cookie_detection_requires_a_value ... ok
test result: ok. 7 passed; 0 failed; 1 ignored; 0 measured; 661 filtered out; finished in 0.00s
```

</details>

<details>
<summary>凭据规范化与域名选择（13 通过，0 忽略）</summary>

```text
test credential::tests::cookie_only_goes_to_platform_hosts ... ok
test credential::tests::credential_status_gates_quality_access ... ok
test credential::tests::expired_cookie_is_not_injected ... ok
test credential::tests::host_mapping_ignores_cdn ... ok
test credential::tests::ignores_nameless_cookie_tokens ... ok
test credential::tests::keeps_last_duplicate ... ok
test credential::tests::merge_overrides_by_name ... ok
test credential::tests::names_are_sorted_and_unique ... ok
test credential::tests::normalizes_devtools_line ... ok
test credential::tests::rejects_garbage ... ok
test credential::tests::strips_cookie_file_platform_prefix ... ok
test credential::tests::strips_platform_label_prefix ... ok
test credential::tests::strips_prefix_and_multiline ... ok
test result: ok. 13 passed; 0 failed; 0 ignored; 0 measured; 656 filtered out; finished in 0.00s
```

</details>

<details>
<summary>SQLite 与密钥（8 通过，0 忽略）</summary>

```text
test db::tests::credential_is_sealed_at_rest_and_decrypted_on_read ... ok
test db::tests::credential_secret_is_sealed_and_deleted_with_the_credential ... ok
test db::tests::profile_update_keeps_the_existing_cookie ... ok
test db::tests::reseals_legacy_plaintext_once ... ok
test secret::tests::key_file_is_private_on_unix ... ok
test secret::tests::rejects_unsealed_and_tampered_ciphertext ... ok
test secret::tests::roundtrips_and_hides_plaintext ... ok
test secret::tests::same_key_survives_reload ... ok
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 661 filtered out; finished in 0.10s
```

</details>

<details>
<summary>HTTP 错误与 URL 脱敏（8 通过，0 忽略）</summary>

```text
test platform::http::tests::multiple_path_parameters_are_all_redacted ... ok
test platform::http::tests::path_tokens_and_long_hashes_are_redacted ... ok
test platform::http::tests::path_uuids_and_prefixed_tokens_are_redacted ... ok
test platform::http::tests::request_errors_drop_the_url_so_qrcode_key_never_reaches_logs ... ok
test platform::http::tests::unparsable_urls_do_not_keep_userinfo_or_query_values ... ok
test platform::http::tests::unparsable_urls_redact_path_after_an_at_sign ... ok
test platform::http::tests::urls_in_logs_keep_keys_but_drop_secrets ... ok
test platform::http::tests::urls_with_credentials_and_fragments_are_fully_redacted ... ok
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 661 filtered out; finished in 2.02s
```

</details>

<details>
<summary>换号后流地址缓存（1 通过，0 忽略）</summary>

```text
test broker::tests::credential_change_advances_epoch_and_keeps_cooldown ... ok
test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 668 filtered out; finished in 0.00s
```

</details>
