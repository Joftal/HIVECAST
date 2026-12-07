use objc2::{
    ffi::class_addMethod,
    runtime::{AnyClass, AnyObject, Imp, Sel},
    sel, MainThreadMarker,
};
use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};

type ShouldTerminate =
    extern "C-unwind" fn(&AnyObject, Sel, &NSApplication) -> NSApplicationTerminateReply;

pub(crate) fn install() -> Result<(), &'static str> {
    let main = MainThreadMarker::new().ok_or("AppKit 必须在主线程初始化")?;
    let application = NSApplication::sharedApplication(main);
    let delegate = application.delegate().ok_or("找不到 AppKit 应用代理")?;
    let object: &AnyObject = (*delegate).as_ref();
    let class = object.class();
    let selector = sel!(applicationShouldTerminate:);
    if class.instance_method(selector).is_some() {
        return Err("AppKit 应用代理已经提供退出处理");
    }
    // Tao 只安装了 applicationWillTerminate:。保留原代理的其他回调，
    // 增加 AppKit 在同意终止前调用的可选方法。Q@:@ 对应 64 位 NSUInteger、self、_cmd、sender。
    let added = unsafe {
        class_addMethod(
            (class as *const AnyClass).cast_mut(),
            selector,
            std::mem::transmute::<ShouldTerminate, Imp>(should_terminate),
            c"Q@:@".as_ptr(),
        )
    };
    if !added.as_bool() {
        return Err("无法注册 AppKit 退出回调");
    }
    // 重新设置代理，让 AppKit 重新读取代理实现的可选方法。
    application.setDelegate(None);
    application.setDelegate(Some(&delegate));
    Ok(())
}

extern "C-unwind" fn should_terminate(
    _: &AnyObject,
    _: Sel,
    _: &NSApplication,
) -> NSApplicationTerminateReply {
    let Some(handle) = super::EXIT_HANDLE.get() else {
        return NSApplicationTerminateReply::TerminateNow;
    };
    use std::sync::atomic::Ordering;
    use tauri::Manager;

    if super::force_quit() {
        return NSApplicationTerminateReply::TerminateNow;
    }
    if super::QUITTING.load(Ordering::SeqCst) || super::EXIT_STARTED.load(Ordering::SeqCst) {
        return NSApplicationTerminateReply::TerminateLater;
    }
    let state = handle.state::<crate::state::AppState>();
    let committed =
        super::commit_idle_quit(&state, || !super::EXIT_STARTED.swap(true, Ordering::SeqCst));
    if !committed {
        let tasks = super::active_tasks(&state);
        if tasks.is_empty()
            && super::commit_idle_quit(&state, || !super::EXIT_STARTED.swap(true, Ordering::SeqCst))
        {
            return finish_macos_terminate(handle);
        }
        if !super::QUITTING.load(Ordering::SeqCst) {
            super::warn_before_quit(handle, &tasks);
        }
        return NSApplicationTerminateReply::TerminateCancel;
    }
    finish_macos_terminate(handle)
}

fn finish_macos_terminate(handle: &'static tauri::AppHandle) -> NSApplicationTerminateReply {
    use std::sync::atomic::Ordering;

    super::QUITTING.store(true, Ordering::SeqCst);
    crate::window_state::flush_now(handle);
    tauri::async_runtime::spawn(async move {
        crate::drain_app_tasks(handle).await;
        super::FORCE_QUIT.store(true, Ordering::SeqCst);
        if let Err(err) = handle.run_on_main_thread(|| {
            let main = MainThreadMarker::new().expect("AppKit 主线程");
            NSApplication::sharedApplication(main).replyToApplicationShouldTerminate(true);
        }) {
            tracing::error!(%err, "回复系统退出请求失败");
            handle.exit(0);
        }
    });
    native_reply(0)
}

fn native_reply(tasks: usize) -> NSApplicationTerminateReply {
    if tasks == 0 {
        NSApplicationTerminateReply::TerminateLater
    } else {
        NSApplicationTerminateReply::TerminateCancel
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_requests_wait_for_drain_and_busy_requests_cancel() {
        assert_eq!(native_reply(0), NSApplicationTerminateReply::TerminateLater);
        assert_eq!(
            native_reply(1),
            NSApplicationTerminateReply::TerminateCancel
        );
    }
}
