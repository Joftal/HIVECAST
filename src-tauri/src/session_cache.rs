//! Shared cleanup for the app and Windows uninstaller. Only remove files that the
//! viewing and local playback pipelines generate in their per-session directories.
use std::{fs, io, path::Path};

fn ordinary(path: &Path, directory: bool) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| {
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return false;
            }
        }
        if directory {
            meta.is_dir()
        } else {
            meta.is_file()
        }
    })
}

pub fn session_id(id: &str) -> bool {
    (id.len() == 32 || id.len() == 36)
        && id.bytes().enumerate().all(|(i, b)| {
            if id.len() == 36 && [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

pub fn clean(root: &Path) -> io::Result<()> {
    if !ordinary(root, true) {
        return Ok(());
    }
    let mut first_err: Option<io::Error> = None;
    let mut note_err = |err: io::Error| {
        if err.kind() != io::ErrorKind::NotFound && first_err.is_none() {
            first_err = Some(err);
        }
    };
    for entry in fs::read_dir(root)? {
        let entry = match entry {
            Ok(e) => e,
            Err(err) => {
                note_err(err);
                continue;
            }
        };
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let dir = entry.path();
        if root.ends_with("view") && name == "ffmpeg.log" && ordinary(&dir, false) {
            if let Err(err) = fs::remove_file(&dir) {
                note_err(err);
            }
            continue;
        }
        let id = if root.ends_with("play") {
            let Some((id, stamp)) = name.rsplit_once('-') else {
                continue;
            };
            if stamp.parse::<u64>().is_err() {
                continue;
            }
            id
        } else {
            &name
        };
        // Session IDs are generated with UUID::simple() or the UUID hyphenated representation.
        if !session_id(id) || !ordinary(&dir, true) {
            continue;
        }
        let children = match fs::read_dir(&dir) {
            Ok(iter) => iter,
            Err(err) => {
                note_err(err);
                continue;
            }
        };
        for file in children {
            let file = match file {
                Ok(f) => f,
                Err(err) => {
                    note_err(err);
                    continue;
                }
            };
            let name = file.file_name();
            let name = name.to_string_lossy();
            let published = name.strip_suffix(".tmp").unwrap_or(&name);
            let segment = published
                .strip_prefix("seg_")
                .and_then(|s| s.split_once('.'))
                .is_some_and(|(number, ext)| {
                    number.len() >= 5
                        && number.bytes().all(|b| b.is_ascii_digit())
                        && matches!(ext, "ts" | "m4s")
                });
            if (segment || matches!(published, "index.m3u8" | "init.mp4") || name == "ffmpeg.log")
                && ordinary(&file.path(), false)
            {
                if let Err(err) = fs::remove_file(file.path()) {
                    note_err(err);
                }
            }
        }
        if let Ok(mut remaining) = fs::read_dir(&dir) {
            if remaining.next().is_none() {
                if let Err(err) = fs::remove_dir(&dir) {
                    note_err(err);
                }
            }
        }
    }
    match first_err {
        Some(err) => Err(err),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn view_cleanup_removes_session_and_legacy_logs_only() {
        let root = tempfile::tempdir().unwrap();
        let view = root.path().join("view");
        let session = view.join("a".repeat(32));
        fs::create_dir_all(&session).unwrap();
        for name in ["ffmpeg.log", "seg_00001.m4s.tmp", "index.m3u8.tmp"] {
            fs::write(session.join(name), b"sample").unwrap();
        }
        fs::write(view.join("ffmpeg.log"), b"old").unwrap();
        fs::write(view.join("other.log"), b"keep").unwrap();
        clean(&view).unwrap();
        assert!(!session.exists() && !view.join("ffmpeg.log").exists());
        assert_eq!(fs::read(view.join("other.log")).unwrap(), b"keep");
    }
}
