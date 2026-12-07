//! 文件发布小工具。
//!
//! `tempfile` 的 `persist_noclobber` 在 macOS/Linux 上依赖
//! `RENAME_NOREPLACE`（macOS 为 `renamex_np(RENAME_EXCL)`）。exFAT/FAT32
//! 以及部分 SMB/FUSE 外置盘会直接返回 `ENOTSUP`，而 `tempfile` 只在
//! `ENOSYS`/`EINVAL` 时回退到硬链接；这些文件系统通常也不支持硬链接，
//! 于是转封装、烧录、合并、ASS 导出会在外置盘上全线失败。
//!
//! 这里保留「目标已存在绝不覆盖」的语义：只有调用方已经持有
//! `filename::lock_recording_names()` 且目标确实不存在时，才在
//! `ENOTSUP` 等不支持原子无覆盖改名的文件系统上退化为普通同目录改名。
//! 同目录改名仍然是原子的，不会暴露半个文件；并发创建目标的窗口由调用方
//! 的命名锁收紧，最坏情况也只是返回 `AlreadyExists` 让上层换名重试。

use std::io::{self, Read};
use std::path::Path;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use sha2::{Digest, Sha256};
use tempfile::{NamedTempFile, PathPersistError, TempPath};

/// 只接受普通文件，流式计算摘要，避免将整段录像载入内存。
pub(crate) fn file_sha256(path: &Path) -> io::Result<String> {
    if !path.symlink_metadata()?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "expected a regular file",
        ));
    }
    let mut file = std::fs::File::open(path)?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
    }
    Ok(STANDARD.encode(digest.finalize()))
}

/// `persist_noclobber` 是否因为文件系统不支持原子无覆盖改名而失败。
#[cfg(unix)]
fn noreplace_unsupported(err: &io::Error) -> bool {
    err.kind() == io::ErrorKind::Unsupported
        || matches!(
            err.raw_os_error(),
            Some(code)
                if code == libc::ENOTSUP
                    || code == libc::ENOSYS
                    || code == libc::EINVAL
                    || code == libc::EPERM
        )
}

#[cfg(not(unix))]
fn noreplace_unsupported(err: &io::Error) -> bool {
    err.kind() == io::ErrorKind::Unsupported
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DestState {
    Absent,
    Exists,
    Unknown,
}

/// 用 `symlink_metadata` 检查目标本身是否存在（不跟随符号链接）：
/// 悬空符号链接也属于已占用的路径，绝不能被回退 rename 覆盖。
fn destination_state(dest: &Path) -> DestState {
    match std::fs::symlink_metadata(dest) {
        Ok(_) => DestState::Exists,
        Err(err) if err.kind() == io::ErrorKind::NotFound => DestState::Absent,
        Err(_) => DestState::Unknown,
    }
}

fn persist_path_fallback(err: PathPersistError, dest: &Path) -> Result<(), PathPersistError> {
    if !noreplace_unsupported(&err.error) {
        return Err(err);
    }
    match destination_state(dest) {
        // 普通 rename 允许覆盖；上面的目标存在检查与调用方的命名锁共同
        // 保证这里不会静默替换另一个成品。
        DestState::Absent => err.path.persist(dest),
        // exFAT/FAT32/SMB 目标已存在时，RENAME_EXCL 也会直接返回 ENOTSUP：
        // 必须还原成 AlreadyExists，调用方的换名重试（如 .export-1.ass）才能继续。
        DestState::Exists => Err(PathPersistError {
            error: io::Error::from(io::ErrorKind::AlreadyExists),
            path: err.path,
        }),
        DestState::Unknown => Err(err),
    }
}

fn persist_named_fallback(
    err: tempfile::PersistError,
    dest: &Path,
) -> Result<std::fs::File, tempfile::PersistError> {
    if !noreplace_unsupported(&err.error) {
        return Err(err);
    }
    match destination_state(dest) {
        DestState::Absent => err.file.persist(dest),
        DestState::Exists => Err(tempfile::PersistError {
            error: io::Error::from(io::ErrorKind::AlreadyExists),
            file: err.file,
        }),
        DestState::Unknown => Err(err),
    }
}

/// 发布一个 `TempPath`，目标存在时返回 `AlreadyExists`，绝不覆盖。
///
/// 返回值与 `TempPath::persist_noclobber` 一致，失败时仍带可重试的临时路径。
pub(crate) fn persist_noclobber(temp: TempPath, dest: &Path) -> Result<(), PathPersistError> {
    match temp.persist_noclobber(dest) {
        Ok(()) => Ok(()),
        Err(err) => persist_path_fallback(err, dest),
    }
}

/// `NamedTempFile` 版本；失败时把临时文件还给调用方以便换名重试。
pub(crate) fn persist_named_noclobber(
    file: NamedTempFile,
    dest: &Path,
) -> Result<std::fs::File, tempfile::PersistError> {
    match file.persist_noclobber(dest) {
        Ok(file) => Ok(file),
        Err(err) => persist_named_fallback(err, dest),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrapper_still_refuses_to_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let staged = tempfile::Builder::new()
            .prefix(".hivecast-test-")
            .tempfile_in(dir.path())
            .unwrap();
        std::fs::write(staged.path(), b"new").unwrap();
        let temp = staged.into_temp_path();
        let dest = dir.path().join("final.bin");
        std::fs::write(&dest, b"old").unwrap();
        assert_eq!(
            persist_noclobber(temp, &dest).unwrap_err().error.kind(),
            io::ErrorKind::AlreadyExists
        );
        assert_eq!(std::fs::read(&dest).unwrap(), b"old");
    }

    #[test]
    fn wrapper_publishes_a_new_name() {
        let dir = tempfile::tempdir().unwrap();
        let staged = tempfile::Builder::new()
            .prefix(".hivecast-test-")
            .tempfile_in(dir.path())
            .unwrap();
        std::fs::write(staged.path(), b"new").unwrap();
        let temp = staged.into_temp_path();
        let dest = dir.path().join("final.bin");
        persist_noclobber(temp, &dest).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"new");
    }

    /// 在挂载的 exFAT/FAT32 目录上运行：
    /// `HIVECAST_EXFAT_DIR=/Volumes/... cargo test exfat -- --ignored --nocapture`
    #[test]
    #[ignore = "需要一块可写的 exFAT/FAT32 测试盘"]
    fn exfat_noclobber_regression() {
        let dir = std::env::var_os("HIVECAST_EXFAT_DIR")
            .map(std::path::PathBuf::from)
            .expect("设置 HIVECAST_EXFAT_DIR");
        let staged = tempfile::Builder::new()
            .prefix(".hivecast-exfat-")
            .tempfile_in(&dir)
            .unwrap();
        std::fs::write(staged.path(), b"exfat").unwrap();
        let raw = staged.into_temp_path();
        let dest = dir.join(format!("hivecast-exfat-{}.bin", uuid::Uuid::new_v4()));

        #[cfg(unix)]
        {
            let raw_error = raw.persist_noclobber(&dest).unwrap_err().error;
            eprintln!("raw persist_noclobber: {raw_error:?}");
            assert!(
                noreplace_unsupported(&raw_error),
                "该文件系统支持 RENAME_NOREPLACE，无需回退"
            );

            let staged = tempfile::Builder::new()
                .prefix(".hivecast-exfat-")
                .tempfile_in(&dir)
                .unwrap();
            std::fs::write(staged.path(), b"exfat").unwrap();
            persist_noclobber(staged.into_temp_path(), &dest).unwrap();
            assert_eq!(std::fs::read(&dest).unwrap(), b"exfat");
        }

        #[cfg(windows)]
        {
            // Windows ExFAT 原生支持无覆盖 MoveFileExW：首次发布成功。
            raw.persist_noclobber(&dest).unwrap();
            assert_eq!(std::fs::read(&dest).unwrap(), b"exfat");
        }

        // 双端均验证目标已存在时绝不覆盖且返回 AlreadyExists。
        let second = tempfile::Builder::new()
            .prefix(".hivecast-exfat-")
            .tempfile_in(&dir)
            .unwrap();
        std::fs::write(second.path(), b"overwrite").unwrap();
        let err = persist_noclobber(second.into_temp_path(), &dest)
            .unwrap_err()
            .error;
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(&dest).unwrap(), b"exfat");
        std::fs::remove_file(dest).unwrap();
    }

    #[test]
    fn fallback_translates_existing_target_to_already_exists() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("existing.ass");
        std::fs::write(&dest, b"old").unwrap();

        let staged = tempfile::Builder::new()
            .prefix(".hivecast-test-")
            .tempfile_in(dir.path())
            .unwrap();
        let err = persist_named_fallback(
            tempfile::PersistError {
                error: io::Error::from(io::ErrorKind::Unsupported),
                file: staged,
            },
            &dest,
        )
        .unwrap_err();
        assert_eq!(err.error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(&dest).unwrap(), b"old");

        let staged_path = tempfile::Builder::new()
            .prefix(".hivecast-test-")
            .tempfile_in(dir.path())
            .unwrap()
            .into_temp_path();
        let err = persist_path_fallback(
            PathPersistError {
                error: io::Error::from(io::ErrorKind::Unsupported),
                path: staged_path,
            },
            &dest,
        )
        .unwrap_err();
        assert_eq!(err.error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(&dest).unwrap(), b"old");
    }

    #[cfg(unix)]
    #[test]
    fn fallback_never_overwrites_dangling_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("dangling.mp4");
        std::os::unix::fs::symlink(dir.path().join("missing-target"), &dest).unwrap();
        assert_eq!(destination_state(&dest), DestState::Exists);

        let staged = tempfile::Builder::new()
            .prefix(".hivecast-test-")
            .tempfile_in(dir.path())
            .unwrap()
            .into_temp_path();
        let err = persist_path_fallback(
            PathPersistError {
                error: io::Error::from(io::ErrorKind::Unsupported),
                path: staged,
            },
            &dest,
        )
        .unwrap_err();
        assert_eq!(err.error.kind(), io::ErrorKind::AlreadyExists);
        assert!(
            std::fs::symlink_metadata(&dest)
                .unwrap()
                .file_type()
                .is_symlink(),
            "悬空符号链接不能被覆盖"
        );
    }
}
