use objc2::{
    ffi::class_addMethod,
    runtime::{AnyClass, AnyObject, Imp, Sel},
    sel, MainThreadMarker,
};
use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};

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
    let handler: extern "C-unwind" fn(
        &AnyObject,
        Sel,
        &NSApplication,
    ) -> NSApplicationTerminateReply = should_terminate;
    // Tao 只安装了 applicationWillTerminate:。保留原代理的其他回调，
    // 增加 AppKit 在同意终止前调用的可选方法。Q@:@ 对应 64 位 NSUInteger、self、_cmd、sender。
    let added = unsafe {
        class_addMethod(
            (class as *const AnyClass).cast_mut(),
            selector,
            std::mem::transmute::<_, Imp>(handler),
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
    // quit_now 收尾后通过 Tauri 的消息退出事件循环。AppKit 的这次请求
    // 先取消，保留录制和 WebView，让用户在原窗口决定是否退出。
    super::on_quit_requested(handle);
    NSApplicationTerminateReply::TerminateCancel
}
