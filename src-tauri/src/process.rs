//! 子进程小工具：优雅停止与等待退出。
//!
//! 录制（recorder）与观看转封装（view）都要「先 SIGINT 让 ffmpeg flush 再兜底强杀」，
//! 所以把这套逻辑收在一处，避免两处各写一遍、行为漂移。

use std::io::{self, Read, Seek};
use std::process::{ExitStatus, Output, Stdio};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use tokio::io::AsyncReadExt;
use tokio::process::Child;
use tokio::sync::watch;

static PROBE_STOP: LazyLock<watch::Sender<bool>> = LazyLock::new(|| watch::channel(false).0);
/// 全应用退出信号：合并、分片收尾等长任务用它尽快杀子进程。
static SHUTDOWN: LazyLock<watch::Sender<bool>> = LazyLock::new(|| watch::channel(false).0);

pub(crate) fn begin_shutdown() {
    SHUTDOWN.send_replace(true);
    // 探测类子进程同样必须在退出时限内停止。
    stop_probes();
}

pub(crate) fn shutting_down() -> bool {
    *SHUTDOWN.borrow()
}

pub(crate) fn stop_probes() {
    PROBE_STOP.send_replace(true);
}

pub(crate) fn probes_stopped() -> bool {
    *PROBE_STOP.borrow()
}

/// Keep console applications invisible when launched from the Windows GUI.
pub(crate) fn background(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new(program);
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        command
    }
    #[cfg(not(windows))]
    std::process::Command::new(program)
}

pub(crate) fn background_async(program: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    background(program).into()
}

/// Capture a synchronous capability check without blocking on a full output pipe.
pub(crate) fn tool_probe(cmd: &mut std::process::Command, timeout: Duration) -> io::Result<Output> {
    let mut stdout = tempfile::tempfile()?;
    let mut stderr = tempfile::tempfile()?;
    cmd.stdout(stdout.try_clone()?).stderr(stderr.try_clone()?);
    let status = wait_for_tool(cmd, timeout, probes_stopped)?;
    let mut out = Output {
        status,
        stdout: Vec::new(),
        stderr: Vec::new(),
    };
    stdout.rewind()?;
    stdout.read_to_end(&mut out.stdout)?;
    stderr.rewind()?;
    stderr.read_to_end(&mut out.stderr)?;
    Ok(out)
}

pub(crate) fn tool_status(
    cmd: &mut std::process::Command,
    timeout: Duration,
) -> io::Result<ExitStatus> {
    cmd.stdout(Stdio::null()).stderr(Stdio::null());
    wait_for_tool(cmd, timeout, probes_stopped)
}

fn wait_for_tool(
    cmd: &mut std::process::Command,
    timeout: Duration,
    cancelled: impl Fn() -> bool,
) -> io::Result<ExitStatus> {
    if cancelled() {
        return Err(io::ErrorKind::Interrupted.into());
    }
    let mut child = cmd.stdin(Stdio::null()).spawn()?;
    let started = Instant::now();
    let error = loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Err(err) => break err,
            Ok(None) if cancelled() => break io::ErrorKind::Interrupted.into(),
            Ok(None) if started.elapsed() >= timeout => break io::ErrorKind::TimedOut.into(),
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
        }
    };
    let _ = child.kill();
    child.wait()?;
    Err(error)
}

pub(crate) async fn media_probe(
    cmd: &mut tokio::process::Command,
    timeout: Duration,
) -> io::Result<Output> {
    media_probe_until(cmd, timeout, PROBE_STOP.subscribe()).await
}

async fn media_probe_until(
    cmd: &mut tokio::process::Command,
    timeout: Duration,
    mut stop: watch::Receiver<bool>,
) -> io::Result<Output> {
    if *stop.borrow() {
        return Err(io::ErrorKind::Interrupted.into());
    }
    let mut child = cmd.kill_on_drop(true).spawn()?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    async fn read_pipe(pipe: Option<impl tokio::io::AsyncRead + Unpin>) -> io::Result<Vec<u8>> {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            pipe.read_to_end(&mut bytes).await?;
        }
        Ok(bytes)
    }
    let result = tokio::select! {
        _ = stop.wait_for(|stopped| *stopped) => Err(io::ErrorKind::Interrupted.into()),
        _ = tokio::time::sleep(timeout) => Err(io::ErrorKind::TimedOut.into()),
        result = async { tokio::try_join!(child.wait(), read_pipe(stdout), read_pipe(stderr)) } => result,
    };
    match result {
        Ok((status, stdout, stderr)) => Ok(Output {
            status,
            stdout,
            stderr,
        }),
        Err(error) => {
            let _ = child.start_kill();
            child.wait().await?;
            Err(error)
        }
    }
}

/// 优先 SIGINT：ffmpeg 会写完文件尾 / 分片索引再退出；拿不到 pid 才退化为 kill。
pub fn send_graceful(child: &mut Child) {
    #[cfg(unix)]
    {
        if let Some(pid) = child.id() {
            if unsafe { libc::kill(pid as i32, libc::SIGINT) } == 0 {
                return;
            }
            tracing::warn!(pid, error = %std::io::Error::last_os_error(), "发送 SIGINT 失败，改为强制结束");
            let _ = child.start_kill();
            return;
        }
    }
    tracing::debug!("子进程没有 pid，直接强制结束");
    let _ = child.start_kill();
}

/// 轮询等待退出，超时后强杀再等一次。
///
/// 返回 `Some(status)` 表示拿到了真实退出码；`None` 表示超时被强杀。
pub async fn wait_exit(child: &mut Child, timeout: Duration) -> Option<std::process::ExitStatus> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) => {}
            Err(err) => {
                tracing::warn!(error = %err, "等待子进程退出失败");
                return None;
            }
        }
        if Instant::now() >= deadline {
            let _ = child.start_kill();
            let _ = child.wait().await;
            return None;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::path::Path;

    const FIXTURE_DIR: &str = "HIVECAST_HANGING_PROBE_FIXTURE_DIR";

    #[test]
    fn child_holds_file_until_exit() {
        let Some(dir) = std::env::var_os(FIXTURE_DIR) else {
            return;
        };
        let dir = Path::new(&dir);
        let held = File::create(dir.join("held")).unwrap();
        held.lock().unwrap();
        std::fs::write(dir.join("started"), std::process::id().to_string()).unwrap();
        std::thread::sleep(Duration::from_secs(10));
        std::fs::write(dir.join("late"), []).unwrap();
        drop(held);
    }

    fn fixture(dir: &Path) -> std::process::Command {
        let mut cmd = background(std::env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "process::tests::child_holds_file_until_exit",
            "--nocapture",
        ])
        .env(FIXTURE_DIR, dir);
        cmd
    }

    fn assert_reaped(dir: &Path) {
        assert!(dir.join("started").exists());
        assert!(!dir.join("late").exists());
        File::options()
            .read(true)
            .write(true)
            .open(dir.join("held"))
            .unwrap()
            .try_lock()
            .expect("the child must have released its OS file lock");
    }

    #[test]
    fn capability_probe_reaps_child_on_shutdown() {
        let dir = tempfile::tempdir().unwrap();
        let err = wait_for_tool(&mut fixture(dir.path()), Duration::from_secs(5), || {
            dir.path().join("started").exists()
        })
        .unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::Interrupted);
        assert_reaped(dir.path());
    }

    #[tokio::test]
    async fn media_probe_reaps_child_before_reporting_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let (_stop, signal) = watch::channel(false);
        let mut cmd: tokio::process::Command = fixture(dir.path()).into();
        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let err = media_probe_until(&mut cmd, Duration::from_secs(2), signal)
            .await
            .unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::TimedOut);
        assert_reaped(dir.path());
    }
}
