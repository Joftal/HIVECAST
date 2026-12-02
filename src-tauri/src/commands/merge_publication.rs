use super::PendingMerge;
use crate::error::AppError;
use crate::postprocess;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub(super) enum Journal {
    Ready(Box<PendingMerge>),
    Encoding { work: String },
}

fn write_journal(receipt: &Path, value: &impl serde::Serialize) -> Result<(), AppError> {
    let mut tmp = tempfile::Builder::new()
        .prefix(".hivecast-merge-journal-")
        .tempfile_in(
            receipt
                .parent()
                .ok_or_else(|| AppError::Path(receipt.display().to_string()))?,
        )?;
    tmp.write_all(&serde_json::to_vec(value).map_err(std::io::Error::other)?)?;
    tmp.as_file().sync_all()?;
    tmp.persist(receipt).map_err(|e| e.error)?;
    #[cfg(unix)]
    std::fs::File::open(receipt.parent().unwrap())?.sync_all()?;
    Ok(())
}

pub(super) fn load(receipt: &Path) -> Result<Journal, AppError> {
    match std::fs::read(receipt) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|e| AppError::Internal(format!("读取合并登记单失败：{e}"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Journal::Encoding {
            work: begin(receipt)?,
        }),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn begin(receipt: &Path) -> Result<String, AppError> {
    let work = uuid::Uuid::new_v4().to_string();
    write_journal(receipt, &Journal::Encoding { work: work.clone() })?;
    Ok(work)
}

pub(super) fn checkpoint(dir: &Path, pending: &PendingMerge) -> Result<(), AppError> {
    for ext in std::iter::once("mp4").chain(pending.sidecars.iter().map(|s| s.ext.as_str())) {
        std::fs::OpenOptions::new()
            .write(true)
            .open(dir.join("out").with_extension(ext))?
            .sync_all()?;
    }
    write_journal(&dir.join("ready.json"), pending)
}

pub(super) fn staged_checkpoint(dir: &Path) -> Result<Option<PendingMerge>, AppError> {
    match std::fs::read(dir.join("ready.json")) {
        Ok(bytes) => Ok(Some(
            serde_json::from_slice(&bytes).map_err(std::io::Error::other)?,
        )),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn was_removed(parent: &Path, pending: &PendingMerge) -> Result<bool, AppError> {
    let dest = parent.join(basename(&pending.result.path)?);
    Ok(parent.is_dir()
        && matches!(dest.symlink_metadata(), Err(e) if e.kind()==std::io::ErrorKind::NotFound)
        && !work_dir(parent, &pending.session.id)?.try_exists()?)
}

pub(super) fn work_dir(parent: &Path, id: &str) -> Result<PathBuf, AppError> {
    let id = uuid::Uuid::parse_str(id).map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(parent.join(format!(".hivecast-merge-{id}")))
}

const EXTENSIONS: [&str; 5] = ["mp4", "concat.txt", "jsonl", "ass", "danmaku.profile.json"];

// A stopped process cannot run NamedTempFile's destructor. All four writers use
// tempfile's six random alphanumeric characters after these reserved prefixes.
fn clear_interrupted_writes(dir: &Path) -> std::io::Result<()> {
    match dir.symlink_metadata() {
        Ok(meta) if meta.is_dir() => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
        Ok(_) => {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                dir.display().to_string(),
            ))
        }
    }
    for entry in dir.read_dir()? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let reserved = [
            ".hivecast-merge-chat-",
            ".hivecast-merge-journal-",
            ".hivecast-copy-",
            ".hivecast-ass-",
        ]
        .iter()
        .any(|prefix| {
            name.strip_prefix(prefix)
                .is_some_and(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        });
        if reserved && entry.file_type()?.is_file() {
            std::fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

pub(super) fn prepare(dir: &Path) -> Result<PathBuf, AppError> {
    match std::fs::create_dir(dir) {
        Ok(()) => {}
        Err(e)
            if e.kind() == std::io::ErrorKind::AlreadyExists
                && dir.symlink_metadata()?.is_dir() =>
        {
            clear_interrupted_writes(dir)?;
            // Only clean the files named by this interrupted private workspace.
            for ext in EXTENSIONS {
                match std::fs::remove_file(dir.join("out").with_extension(ext)) {
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    result => result?,
                }
            }
        }
        Err(e) => return Err(e.into()),
    }
    Ok(dir.join("out.mp4"))
}

#[derive(serde::Serialize, serde::Deserialize)]
pub(super) struct Sidecar {
    ext: String,
    size: u64,
    modified: std::time::SystemTime,
}

pub(super) fn sidecars(staged: &Path) -> Result<Vec<Sidecar>, AppError> {
    let mut result = Vec::new();
    for ext in &EXTENSIONS[2..] {
        match staged.with_extension(ext).symlink_metadata() {
            Ok(meta) if meta.is_file() => result.push(Sidecar {
                ext: ext.to_string(),
                size: meta.len(),
                modified: meta.modified()?,
            }),
            Ok(_) => {
                return Err(AppError::Path(
                    staged.with_extension(ext).display().to_string(),
                ))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(result)
}

fn basename(path: &str) -> Result<&Path, AppError> {
    let path = Path::new(path);
    let mut c = path.components();
    if matches!(c.next(), Some(Component::Normal(_))) && c.next().is_none() {
        Ok(path)
    } else {
        Err(AppError::Path(path.display().to_string()))
    }
}

fn publish_one(
    staged: &Path,
    dest: &Path,
    size: u64,
    modified: std::time::SystemTime,
) -> Result<(), AppError> {
    match std::fs::symlink_metadata(staged) {
        Ok(meta) if meta.is_file() && meta.len() == size && meta.modified()? == modified => {
            // The checkpoint owns this file. It must survive *every* failed publication,
            // including Windows denying the attribute change used by TempPath::keep.
            let mut temp = tempfile::TempPath::try_from_path(staged)?;
            temp.disable_cleanup(true);
            temp.persist_noclobber(dest)
                .map_err(|e| AppError::from_io(e.error, dest))?;
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
        _ => {
            return Err(AppError::User(format!(
                "合并暂存文件已改变：{}",
                staged.display()
            )))
        }
    }
    let meta = std::fs::symlink_metadata(dest).map_err(|e| AppError::from_io(e, dest))?;
    if !meta.is_file() || meta.len() != size || meta.modified()? != modified {
        return Err(AppError::User(format!(
            "待登记成品已改变，请核对文件：{}",
            dest.display()
        )));
    }
    Ok(())
}

/// Commit the ready receipt before exposing any file. A retry can finish an interrupted rename
/// or register an already published video. All persisted paths are relative to the first clip.
pub(super) fn publish(
    receipt: &Path,
    parent: &Path,
    pending: &mut PendingMerge,
) -> Result<(), AppError> {
    let dir = work_dir(parent, &pending.session.id)?;
    let staged = dir.join("out.mp4");
    let _names = crate::filename::lock_recording_names();
    if staged.try_exists()? {
        let target = postprocess::available_merge_output(
            parent,
            &crate::clock::format_now_local("%Y%m%d-%H%M%S"),
        )?;
        pending.result.path = target
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| AppError::Path(target.display().to_string()))?
            .to_owned();
        write_journal(receipt, pending)?;
    }
    let target = parent.join(basename(&pending.result.path)?);
    publish_one(
        &staged,
        &target,
        pending.result.size as u64,
        pending.modified,
    )?;
    for asset in &pending.sidecars {
        if !EXTENSIONS[2..].contains(&asset.ext.as_str()) {
            return Err(AppError::Path(asset.ext.clone()));
        }
        publish_one(
            &staged.with_extension(&asset.ext),
            &target.with_extension(&asset.ext),
            asset.size,
            asset.modified,
        )?;
    }
    #[cfg(unix)]
    std::fs::File::open(parent)?.sync_all()?;
    clear_interrupted_writes(&dir)?;
    match std::fs::remove_file(dir.join("ready.json")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        result => result?,
    }
    if let Err(e) = std::fs::remove_dir(&dir) {
        if e.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!(%e,path=%dir.display(),"合并临时目录清理失败");
        }
    }
    if pending.session.danmaku_path.is_some() {
        pending.session.danmaku_path = Some(target.with_extension("jsonl").display().to_string());
    }
    pending.result.path = target.display().to_string();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_cleans_aborted_writes_only_inside_the_merge_workspace() {
        let root = tempfile::tempdir().unwrap();
        let dir = work_dir(root.path(), &uuid::Uuid::new_v4().to_string()).unwrap();
        prepare(&dir).unwrap();
        for prefix in [
            ".hivecast-merge-chat-",
            ".hivecast-copy-",
            ".hivecast-ass-",
            ".hivecast-merge-journal-",
        ] {
            let file = tempfile::Builder::new()
                .prefix(prefix)
                .tempfile_in(&dir)
                .unwrap();
            let (file, _) = file.keep().unwrap();
            drop(file);
        }
        let user_file = dir.join(".hivecast-ass-notes.txt");
        let user_dir = dir.join(".hivecast-copy-abcdef");
        let outside = root.path().join(".hivecast-ass-ABC123");
        std::fs::write(&user_file, b"keep").unwrap();
        std::fs::create_dir(&user_dir).unwrap();
        std::fs::write(&outside, b"keep").unwrap();
        prepare(&dir).unwrap();
        assert_eq!(dir.read_dir().unwrap().count(), 2);
        assert_eq!(std::fs::read(user_file).unwrap(), b"keep");
        assert!(user_dir.is_dir());
        assert_eq!(std::fs::read(outside).unwrap(), b"keep");
    }
}
