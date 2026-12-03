mod account;
mod broker;
mod clock;
mod commands;
mod credential;
mod danmaku;
mod db;
mod disk;
mod douyin_auth;
mod douyin_ws;
mod douyu_auth;
mod emote_frames;
mod error;
mod ffmpeg;
mod filename;
mod fsutil;
mod huya_auth;
mod i18n;
#[cfg(windows)]
mod install_receipt;
mod instance;
mod jce;
mod jobs;
mod labels;
mod lifecycle;
mod local;
mod logging;
mod monitor;
mod orphan;
mod paths;
mod platform;
mod post;
mod postprocess;
mod power;
mod process;
mod recorder;
mod replay_index;
mod retention;
mod secret;
mod segment;
mod session_cache;
mod settings;
mod state;
mod stream;
mod task_center;
mod thumbs;
mod tray;
mod updater;
mod view;
mod window_state;

use state::AppState;
use std::sync::Arc;
use tauri::Manager;
use tauri_plugin_notification::NotificationExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logging::init();
    // 通知可能在设置读出来之前发出：先按系统语言初始化，AppState::init 会覆盖为设置值。
    i18n::set_preference("system");
    tracing::info!(version = env!("CARGO_PKG_VERSION"), "HIVECAST 进程启动");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let handle = app.handle().clone();

            let paths = paths::resolve(&handle).map_err(Box::<dyn std::error::Error>::from)?;

            // 单实例锁：两个进程同时录同一批房间会抢分片、抢缩略图缓存（A7）。
            // 锁跟着进程走，崩溃遗留的 lock 文件不会挡住下次启动。
            let lock = match crate::instance::acquire(&paths.data_dir) {
                Ok(lock) => lock,
                Err(err) if err.kind() != std::io::ErrorKind::WouldBlock => {
                    let message = if i18n::is_english() {
                        format!(
                            "Cannot access the HIVECAST data folder {}: {err}. Check the folder type and write permissions.",
                            paths.data_dir.display()
                        )
                    } else {
                        format!(
                            "无法访问 HIVECAST 数据目录 {}：{err}。请检查目录类型和写入权限。",
                            paths.data_dir.display()
                        )
                    };
                    tracing::error!("{message}");
                    let _ = handle
                        .notification()
                        .builder()
                        .title("HIVECAST")
                        .body(&message)
                        .show();
                    return Err(message.into());
                }
                Err(err) => {
                    tracing::warn!(%err, "已有实例在运行，本次启动退出");
                    eprintln!(
                        "{}",
                        i18n::text(
                            "HIVECAST 已在运行，本次启动退出",
                            "HIVECAST is already running. This launch will exit."
                        )
                    );
                    if let Err(err) = handle
                        .notification()
                        .builder()
                        .title("HIVECAST")
                        .body(i18n::text(
                            "HIVECAST 已在运行，本次启动已退出",
                            "HIVECAST is already running. This launch has exited.",
                        ))
                        .show()
                    {
                        tracing::warn!(%err, "系统通知发送失败");
                    }
                    // 给通知留出送达时间，再干净退出；文件日志也要落盘。
                    std::thread::sleep(std::time::Duration::from_millis(300));
                    logging::shutdown();
                    std::process::exit(0);
                }
            };
            app.manage(lock);

            // 启动阶段只做轻量初始化：建目录 + 打开数据库 + 绑定回环端口 + 起监控循环。
            let state = match tauri::async_runtime::block_on(AppState::init(&handle, &paths)) {
                Ok(state) => state,
                Err(err) => {
                    tracing::error!(error = %err, "应用状态初始化失败，启动中止");
                    return Err(Box::<dyn std::error::Error>::from(err));
                }
            };
            let media_fallback = state.media_fallback.clone();
            let log_fallback = state.log_fallback.clone();
            app.manage(state);
            // 媒体目录回落是「静默改了用户设置」，必须明确告诉用户（H2）。
            if let Some((configured, actual)) = media_fallback {
                if let Err(err) = handle
                    .notification()
                    .builder()
                    .title(i18n::text(
                        "HIVECAST 媒体目录已切换",
                        "HIVECAST media folder changed",
                    ))
                    .body(if i18n::is_english() {
                        format!(
                            "{configured} is unavailable. New recordings are now saved to {actual}; the setting has been updated to the latter."
                        )
                    } else {
                        format!(
                            "{configured} 当前不可用，新录像已改存到 {actual}；设置里已同步为后者"
                        )
                    })
                    .show()
                {
                    tracing::warn!(%err, "系统通知发送失败");
                }
            }
            // 日志目录与媒体目录不同：用户设置保留原值，只把实际写入目录降级。
            if let Some((configured, actual)) = log_fallback {
                if let Err(err) = handle
                    .notification()
                    .builder()
                    .title(i18n::text(
                        "HIVECAST 日志目录已切换",
                        "HIVECAST log folder changed",
                    ))
                    .body(if i18n::is_english() {
                        format!(
                            "{configured} is unavailable. Logs for this session are written to {actual}; the setting keeps the original path."
                        )
                    } else {
                        format!(
                            "{configured} 当前不可用，本次日志写入 {actual}；设置里仍保留原路径"
                        )
                    })
                    .show()
                {
                    tracing::warn!(%err, "系统通知发送失败");
                }
            }

            {
                let state = app.state::<AppState>();
                tracing::info!(
                    target: "hivecast_lib",
                    version = env!("CARGO_PKG_VERSION"),
                    portable_install_dir = paths.portable_install_dir,
                    data_dir = %paths.data_dir.display(),
                    cache_dir = %paths.cache_dir.display(),
                    media_root = %state.media_root.display(),
                    log_dir = %logging::status().dir,
                    "应用启动完成"
                );
            }

            // 运行中磁盘/权限变化也可能让日志目录失效：后台发现降级后补一条通知。
            let fallback_handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    if let Some((configured, actual)) = logging::take_fallback() {
                        if let Err(err) = fallback_handle
                            .notification()
                            .builder()
                            .title(i18n::text(
                                "HIVECAST 日志目录已切换",
                                "HIVECAST log folder changed",
                            ))
                            .body(if i18n::is_english() {
                                format!(
                                    "{configured} is not writable. Logs have been redirected to {actual}; the setting keeps the original path."
                                )
                            } else {
                                format!(
                                    "{configured} 当前不可写，日志已改写到 {actual}；设置里仍保留原路径"
                                )
                            })
                            .show()
                        {
                            tracing::warn!(%err, "系统通知发送失败");
                        }
                    }
                }
            });

            // 防休眠只在真正录制/观看时持有电源断言。2 秒轮询覆盖自动开录、手动开录、
            // 观看开关、后处理等所有入口，避免只改设置却忘了同步实际状态。
            let power_handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    let Some(state) = power_handle.try_state::<AppState>() else {
                        continue;
                    };
                    let wanted = state
                        .db
                        .get_setting(crate::settings::KEY_PREVENT_SLEEP)
                        .ok()
                        .flatten()
                        .as_deref()
                        == Some("true");
                    let busy = state.recorder.active_count() > 0
                        || state.recorder.starting_count() > 0
                        || !state.view.snapshot().is_empty()
                        || crate::post::active_count() > 0
                        || !state.jobs.list().is_empty();
                    if let Err(err) = crate::power::apply(wanted && busy) {
                        tracing::warn!(error = %err, "设置防休眠失败");
                    }
                }
            });

            // 托盘：关闭窗口只隐藏，录制与监控继续跑。托盘建不出来就退回「关窗即退出」。
            let tray_ready = match crate::tray::build(&handle) {
                Ok(()) => true,
                Err(err) => {
                    tracing::warn!("托盘创建失败：{err}");
                    false
                }
            };
            // 主窗口在 setup 内动态创建，便于 Windows 安装目录优先模式把 WebView2 用户数据放进 <install_dir>\webview。
            // 先隐藏创建，应用完历史窗口尺寸/位置后再显示，避免启动瞬间闪烁跳变。
            let mut win_builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("HIVECAST")
            .inner_size(1320.0, 860.0)
            .min_inner_size(
                crate::window_state::MIN_LOGICAL_WIDTH,
                crate::window_state::MIN_LOGICAL_HEIGHT,
            )
            .visible(false)
            .resizable(true);

            #[cfg(target_os = "macos")]
            {
                win_builder = win_builder
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true);
            }

            #[cfg(target_os = "windows")]
            {
                // Windows 没有 macOS 的 Overlay 标题栏：去掉原生边框，由前端顶栏统一画标题、导航与窗口按钮。
                win_builder = win_builder.decorations(false);
                if let Some(webview_dir) = &paths.webview_data_dir {
                    if let Err(err) = std::fs::create_dir_all(webview_dir) {
                        tracing::warn!(
                            dir = %webview_dir.display(),
                            error = %err,
                            "创建 WebView2 数据目录失败，回落到系统默认目录"
                        );
                    } else {
                        if paths::portable_root()
                            .is_some_and(|root| root.join("webview") == *webview_dir)
                            && std::fs::read_dir(webview_dir)
                                .is_ok_and(|mut entries| entries.next().is_none())
                        {
                            use std::io::Write;
                            if let Ok(mut marker) =
                                std::fs::File::create_new(webview_dir.join(".hivecast-webview"))
                            {
                                let _ = marker.write_all(b"HIVECAST WebView2 v1");
                            }
                        }
                        win_builder = win_builder.data_directory(webview_dir.clone());
                    }
                }
            }

            let window = win_builder
                .build()
                .map_err(|err| Box::<dyn std::error::Error>::from(err.to_string()))?;

            #[cfg(target_os = "windows")]
            {
                let theme = window.theme().unwrap_or(tauri::Theme::Light);
                crate::tray::sync_window_icon(&window, theme);
            }

            let window_tracker = Arc::new(crate::window_state::WindowStateTracker::default());
            app.manage(Arc::clone(&window_tracker));
            {
                let state = app.state::<AppState>();
                crate::window_state::restore_and_show(&window, &state.db, &window_tracker);
            }

            let target = window.clone();
            window.on_window_event(move |event| match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    // An external WM_CLOSE may also close Tauri's event window.
                    // Return from the native callback and drain our work before requesting exit.
                    #[cfg(target_os = "windows")]
                    {
                        let app = target.app_handle().clone();
                        tauri::async_runtime::spawn(async move {
                            if crate::lifecycle::should_quit_on_close(&app, tray_ready) {
                                drain_app_tasks(&app).await;
                                crate::lifecycle::quit_now(&app);
                            }
                        });
                    }
                    #[cfg(not(target_os = "windows"))]
                    if crate::lifecycle::should_quit_on_close(target.app_handle(), tray_ready) {
                        crate::lifecycle::quit_now(target.app_handle());
                    }
                }
                tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::ScaleFactorChanged { .. } => {
                    crate::window_state::schedule_save(target.app_handle());
                }
                #[cfg(target_os = "windows")]
                tauri::WindowEvent::ThemeChanged(theme) => {
                    crate::tray::sync_window_icon(&target, *theme);
                    crate::tray::refresh(target.app_handle());
                }
                _ => {}
            });

            // dev 服务器重启 / 系统注销发的是 SIGTERM，它不会触发 RunEvent::Exit；
            // 不接住就会留下一堆还在写文件的 ffmpeg。
            #[cfg(unix)]
            {
                let handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    use tokio::signal::unix::{signal, SignalKind};
                    let Ok(mut term) = signal(SignalKind::terminate()) else {
                        return;
                    };
                    term.recv().await;
                    tracing::info!("收到 SIGTERM，开始收尾");
                    drain_app_tasks(&handle).await;
                    // 走统一出口：置上 force 标记，避免 ExitRequested 再把退出拦下来。
                    crate::lifecycle::quit_now(&handle);
                });
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::ui_language_set,
            commands::app_open_data_dir,
            commands::app_check_update,
            commands::ffmpeg_status,
            commands::demo_stream,
            commands::rooms_list,
            commands::removed_rooms,
            commands::room_restore,
            commands::monitor_status,
            commands::room_add,
            commands::room_remove,
            commands::room_refresh,
            commands::room_set_auto_record,
            commands::room_set_rules,
            commands::room_set_quality,
            commands::room_lines,
            commands::room_stream_options,
            commands::room_set_line,
            commands::room_set_monitor,
            commands::record_start,
            commands::record_stop,
            commands::sessions_list,
            commands::session_summary,
            commands::recording_usage,
            commands::view_slots,
            commands::view_open,
            commands::view_close,
            commands::view_replace,
            commands::view_suspend,
            commands::view_set_quality,
            commands::view_set_line,
            commands::view_retry,
            commands::session_remux,
            commands::session_burn_preflight,
            commands::session_burn_danmaku,
            commands::session_burn_retry,
            commands::post_retry,
            commands::post_cancel,
            commands::finalize_retry,
            commands::session_export_danmaku,
            commands::media_danmaku,
            commands::room_merge_sessions,
            commands::sessions_merge,
            commands::settings_get,
            emote_frames::danmaku_emote_frames,
            commands::danmaku_profile_get,
            commands::danmaku_profile_save,
            commands::settings_update,
            commands::settings_preferences,
            commands::filename_preview,
            commands::layout_get,
            commands::layout_set,
            commands::credentials_list,
            commands::credential_save,
            commands::credential_delete,
            commands::bilibili_qr_start,
            commands::bilibili_qr_poll,
            commands::bilibili_refresh_now,
            commands::douyu_qr_start,
            commands::douyu_qr_poll,
            commands::douyu_refresh_now,
            commands::douyin_refresh_now,
            commands::huya_qr_start,
            commands::huya_qr_cancel,
            commands::huya_qr_poll,
            commands::huya_refresh_now,
            commands::bilibili_followings,
            commands::bilibili_follow_statuses,
            commands::douyin_follow_page,
            commands::douyin_pool_add,
            commands::douyu_follow_page,
            commands::huya_follow_page,
            commands::rooms_import,
            commands::media_list,
            commands::media_group_clips,
            commands::media_delete,
            commands::media_delete_group,
            commands::media_reveal,
            commands::media_reveal_source,
            commands::media_reveal_file,
            commands::media_delete_source,
            commands::media_play,
            commands::media_stop,
            commands::media_stop_variant,
            commands::active_tasks,
            commands::task_board,
            commands::task_center,
            commands::task_run_events,
            commands::task_event_search,
            commands::task_events_export,
            commands::media_files,
            commands::trash_info,
            commands::trash_open,
            commands::close_quit_now,
            commands::close_arm_quit,
            commands::close_cancel_quit,
            commands::logs_status,
            commands::logs_open,
            commands::open_url,
            commands::ui_log
        ])
        .build(tauri::generate_context!())
        .expect("failed to build HIVECAST");

    app.run(|handle, event| {
        // Cmd+Q / Dock 退出也走同一套任务检查；只有 quit_now 置过 force 才放行。
        if let tauri::RunEvent::ExitRequested { api, .. } = &event {
            if !crate::lifecycle::force_quit() {
                let tasks = handle
                    .try_state::<AppState>()
                    .map(|state| crate::lifecycle::active_tasks(&state))
                    .unwrap_or_default();
                if !tasks.is_empty() {
                    tracing::warn!(tasks = tasks.len(), "退出请求被拦下：仍有进行中的任务");
                    api.prevent_exit();
                    crate::lifecycle::on_quit_requested(handle);
                } else {
                    tracing::info!("退出请求放行：没有进行中的任务");
                    crate::window_state::flush_now(handle);
                }
            } else {
                tracing::info!("退出请求放行：已确认强制退出");
            }
        }
        // macOS：点 Dock 图标把藏起来的窗口拿回来。
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            tracing::info!("收到 macOS Reopen，重新显示主窗口");
            crate::lifecycle::show_main(handle);
        }
        if let tauri::RunEvent::Exit = event {
            tracing::info!("应用开始退出收尾");
            // macOS Dock 退出 / terminate() 等路径可能直接触发 RunEvent::Exit 而不经过 ExitRequested，
            // 在此再做一次幂等补写，确保防抖期内或临时写库失败后的窗口几何不丢失。
            crate::window_state::flush_now(handle);
            tauri::async_runtime::block_on(drain_app_tasks(handle));
            logging::shutdown();
            tracing::info!("应用退出收尾完成");
        }
    });
}

/// 退出收尾最多等多久；超过后主线程继续退出，避免一个卡死的 FFmpeg 让
/// 应用看起来“永远关不掉”。实际子进程会由上面的取消信号尽力杀掉。
const DRAIN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);
/// 等手动媒体命令释放读锁的上限。长合并/分片收尾会被 cancel 信号打断，
/// 但损坏的第三方 IO 仍可能卡住，所以不能无限期等写锁。
const MEDIA_QUIESCE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

async fn drain_app_tasks(app: &tauri::AppHandle) {
    static DRAINED: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();
    DRAINED
        .get_or_init(|| async {
            if let Some(state) = app.try_state::<AppState>() {
                // 先广播全局退出信号：合并/分片收尾/探测都会在下一个轮询点
                // 杀子进程；再按顺序收尾。
                crate::process::begin_shutdown();
                let drain = async {
                    state.recorder.begin_shutdown();
                    state.local.stop_all().await;
                    state.recorder.shutdown_all(app).await;
                    state.view.shutdown_all(app).await;
                    state.danmaku.shutdown_all();
                    crate::post::shutdown().await;
                    // A preflight can already have been admitted without a Jobs row yet.
                    // Once existing commands release their guards all media writes are finished.
                    if wait_media_idle(&state.media_commands, MEDIA_QUIESCE_TIMEOUT).await {
                        tracing::info!("退出前后台任务已收尾");
                    } else {
                        tracing::warn!(
                            timeout_secs = MEDIA_QUIESCE_TIMEOUT.as_secs(),
                            "退出时仍有媒体命令未释放读锁，继续退出"
                        );
                    }
                };
                if tokio::time::timeout(DRAIN_TIMEOUT, drain).await.is_err() {
                    tracing::warn!(
                        timeout_secs = DRAIN_TIMEOUT.as_secs(),
                        "退出收尾超时，剩余后台任务交由进程退出处理"
                    );
                }
            }
        })
        .await;
}

async fn wait_media_idle(lock: &tokio::sync::RwLock<()>, timeout: std::time::Duration) -> bool {
    tokio::time::timeout(timeout, lock.write()).await.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn media_quiesce_never_waits_forever_for_a_stuck_reader() {
        let lock = tokio::sync::RwLock::new(());
        let guard = lock.read().await;
        assert!(
            !wait_media_idle(&lock, std::time::Duration::from_millis(30)).await,
            "读者不释放时必须超时返回"
        );
        drop(guard);
        assert!(
            wait_media_idle(&lock, std::time::Duration::from_millis(30)).await,
            "读者释放后应立即拿到写锁"
        );
    }
}
