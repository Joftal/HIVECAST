//! 托盘图标：菜单、点击唤回窗口、按监控和录制状态换图标。
//!
//! 关闭主窗口不退出应用（录制要继续跑），只把窗口藏起来；真正退出走托盘菜单或 Cmd+Q。

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Runtime};

pub const TRAY_ID: &str = "hivecast-tray";

const MENU_SHOW: &str = "tray:show";
const MENU_QUIT: &str = "tray:quit";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum TrayStatus {
    Idle,
    Monitoring,
    Recording,
}

impl TrayStatus {
    pub(crate) fn from_activity(recording: bool, monitoring: bool) -> Self {
        if recording {
            Self::Recording
        } else if monitoring {
            Self::Monitoring
        } else {
            Self::Idle
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct TrayAppearance {
    status: TrayStatus,
    #[cfg(windows)]
    light_taskbar: bool,
    #[cfg(windows)]
    icon_size: u32,
}

impl TrayAppearance {
    pub(crate) fn current(status: TrayStatus) -> Self {
        Self {
            status,
            #[cfg(windows)]
            light_taskbar: windows::light_taskbar(),
            #[cfg(windows)]
            icon_size: windows::small_icon_size(),
        }
    }

    #[cfg(windows)]
    fn image(self) -> tauri::Result<Image<'static>> {
        windows::image(self)
    }

    #[cfg(not(windows))]
    fn image(self) -> tauri::Result<Image<'static>> {
        #[cfg(target_os = "macos")]
        let bytes: &[u8] = match self.status {
            TrayStatus::Idle => include_bytes!("../../assets/icons/tray_and_menubar/macos/omnirec-menubar-idle-Template@2x.png"),
            TrayStatus::Monitoring => include_bytes!("../../assets/icons/tray_and_menubar/macos/omnirec-menubar-monitoring-Template@2x.png"),
            TrayStatus::Recording => include_bytes!("../../assets/icons/tray_and_menubar/macos/omnirec-menubar-recording-Template@2x.png"),
        };
        #[cfg(not(target_os = "macos"))]
        let bytes: &[u8] = match self.status {
            TrayStatus::Idle => include_bytes!("../../assets/icons/tray_and_menubar/windows/omnirec-tray-idle-dark-24x24.png"),
            TrayStatus::Monitoring => include_bytes!("../../assets/icons/tray_and_menubar/windows/omnirec-tray-monitoring-dark-24x24.png"),
            TrayStatus::Recording => include_bytes!("../../assets/icons/tray_and_menubar/windows/omnirec-tray-recording-dark-24x24.png"),
        };
        Image::from_bytes(bytes)
    }

    pub(crate) fn sync<R: Runtime>(self, app: &AppHandle<R>, applied: &mut Option<Self>) {
        if *applied == Some(self) {
            return;
        }
        let Some(tray) = app.tray_by_id(TRAY_ID) else {
            return;
        };
        match self
            .image()
            .and_then(|icon| tray.set_icon_with_as_template(Some(icon), cfg!(target_os = "macos")))
        {
            Ok(()) => *applied = Some(self),
            Err(err) => tracing::warn!(error = %err, "更新托盘图标失败"),
        }
    }
}

pub(crate) fn labels() -> (&'static str, &'static str) {
    (
        crate::i18n::text("显示 HIVECAST", "Show HIVECAST"),
        crate::i18n::text("退出 HIVECAST", "Quit HIVECAST"),
    )
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let (show, quit) = labels();
    let show_item = MenuItem::with_id(app, MENU_SHOW, show, true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, quit, true, None::<&str>)?;
    Menu::with_items(app, &[&show_item, &quit_item])
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let menu = build_menu(app)?;
    let builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("HIVECAST")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .icon(TrayAppearance::current(TrayStatus::Idle).image()?)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_SHOW => crate::lifecycle::show_main(app),
            MENU_QUIT => crate::lifecycle::on_quit_requested(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::lifecycle::show_main(tray.app_handle());
            }
        });
    // 模板图让 macOS 按菜单栏明暗自动反色，深色菜单栏下才不会看不见。
    #[cfg(target_os = "macos")]
    let builder = builder.icon_as_template(true);
    builder.build(app)?;
    tracing::info!("系统托盘已创建");
    Ok(())
}

/// 界面语言变化后刷新托盘菜单。
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        tracing::debug!("托盘尚未创建，跳过刷新");
        return;
    };
    match build_menu(app) {
        Ok(menu) => {
            if let Err(err) = tray.set_menu(Some(menu)) {
                tracing::warn!(error = %err, "更新托盘菜单失败");
            }
        }
        Err(err) => tracing::warn!(error = %err, "重建托盘菜单失败"),
    }
}

#[cfg(windows)]
mod windows {
    use std::io::{Cursor, Error, ErrorKind};
    use std::ptr::{null, null_mut};
    use windows_sys::core::w;
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    use windows_sys::Win32::UI::HiDpi::{GetDpiForSystem, GetDpiForWindow, GetSystemMetricsForDpi};
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, SM_CXSMICON};

    use super::{Image, TrayAppearance, TrayStatus};

    pub(super) fn light_taskbar() -> bool {
        let mut value = 0u32;
        let mut size = std::mem::size_of_val(&value) as u32;
        // Windows 的系统配色和应用配色可以独立设置。
        let result = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
                w!("SystemUsesLightTheme"),
                RRF_RT_REG_DWORD,
                null_mut(),
                (&mut value as *mut u32).cast(),
                &mut size,
            )
        };
        result == ERROR_SUCCESS && value != 0
    }

    pub(super) fn small_icon_size() -> u32 {
        // 通知区域随主任务栏所在的屏幕缩放，窗口可以放在另一块屏幕。
        unsafe {
            let taskbar = FindWindowW(w!("Shell_TrayWnd"), null());
            let dpi = GetDpiForWindow(taskbar);
            let dpi = if dpi == 0 { GetDpiForSystem() } else { dpi };
            let size = GetSystemMetricsForDpi(SM_CXSMICON, dpi);
            if size > 0 {
                size as u32
            } else {
                16
            }
        }
    }

    pub(super) fn image(appearance: TrayAppearance) -> tauri::Result<Image<'static>> {
        let bytes: &[u8] = match (appearance.status, appearance.light_taskbar) {
            (TrayStatus::Idle, false) => include_bytes!(
                "../../assets/icons/tray_and_menubar/windows/omnirec-tray-idle-dark.ico"
            ),
            (TrayStatus::Idle, true) => include_bytes!(
                "../../assets/icons/tray_and_menubar/windows/omnirec-tray-idle-light.ico"
            ),
            (TrayStatus::Monitoring, false) => include_bytes!(
                "../../assets/icons/tray_and_menubar/windows/omnirec-tray-monitoring-dark.ico"
            ),
            (TrayStatus::Monitoring, true) => include_bytes!(
                "../../assets/icons/tray_and_menubar/windows/omnirec-tray-monitoring-light.ico"
            ),
            (TrayStatus::Recording, false) => include_bytes!(
                "../../assets/icons/tray_and_menubar/windows/omnirec-tray-recording-dark.ico"
            ),
            (TrayStatus::Recording, true) => include_bytes!(
                "../../assets/icons/tray_and_menubar/windows/omnirec-tray-recording-light.ico"
            ),
        };
        let icon = ico::IconDir::read(Cursor::new(bytes))?;
        let size = appearance.icon_size;
        // 先找足够大的最小切图，超出最大档时才放大。
        let frame = icon
            .entries()
            .iter()
            .min_by_key(|entry| (entry.width() < size, entry.width().abs_diff(size)))
            .ok_or_else(|| Error::new(ErrorKind::InvalidData, "托盘 ICO 缺少切图"))?
            .decode()?;
        let (width, height) = (frame.width(), frame.height());
        Ok(Image::new_owned(frame.into_rgba_data(), width, height))
    }

    #[cfg(test)]
    #[test]
    fn decodes_each_variant_at_taskbar_dpi() {
        let states = [
            TrayStatus::Idle,
            TrayStatus::Monitoring,
            TrayStatus::Recording,
        ];
        let sizes = [
            (16, 16),
            (20, 24),
            (24, 24),
            (32, 32),
            (40, 48),
            (48, 48),
            (64, 48),
        ];
        for status in states {
            for light_taskbar in [false, true] {
                for (icon_size, expected) in sizes {
                    let icon = image(TrayAppearance {
                        status,
                        light_taskbar,
                        icon_size,
                    })
                    .unwrap();
                    assert_eq!((icon.width(), icon.height()), (expected, expected));
                }
            }
        }
    }
}
