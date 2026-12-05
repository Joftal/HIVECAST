use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::error::AppError;

/// M0 演示流：用本机 ffmpeg 造一段 720p 的 HLS（fMP4），
/// 走「ffmpeg 转封装 → 本地 HTTP → hls.js」这条真实管道，
/// 避免用假数据把整条链路的问题藏起来。
pub async fn ensure_demo(cache_root: &Path) -> Result<PathBuf, AppError> {
    let dir = cache_root.join("demo-hls");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|err| AppError::from_io(err, &dir))?;

    let playlist = dir.join("index.m3u8");
    if complete_demo(&dir).await {
        return Ok(dir);
    }

    let ffmpeg = crate::ffmpeg::resolve().ok_or(AppError::FfmpegMissing)?;
    // FFmpeg 各版本对 init.mp4 的相对路径解析不同。工作目录与清单目录一致，
    // 清单写入可由本地 HTTP 读取的相对引用。
    let mut command = crate::process::background_async(std::path::absolute(ffmpeg)?);
    command.current_dir(&dir);

    command.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=1280x720:rate=30",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000",
        "-t",
        "24",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-g",
        "60",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-f",
        "hls",
        "-hls_time",
        "2",
        "-hls_list_size",
        "0",
        "-hls_playlist_type",
        "event",
        "-hls_segment_type",
        "fmp4",
        "-hls_fmp4_init_filename",
        "init.mp4",
        "-hls_segment_filename",
        "seg_%05d.m4s",
        "index.m3u8",
    ]);

    let output = crate::process::media_probe(&mut command, Duration::from_secs(120))
        .await
        .map_err(|err| AppError::from_io(err, "ffmpeg"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let tail: String = stderr
            .chars()
            .rev()
            .take(600)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        return Err(AppError::Ffmpeg(tail));
    }

    if !complete_demo(&dir).await {
        return Err(AppError::Ffmpeg(format!(
            "演示流分片不完整：{}",
            playlist.display()
        )));
    }
    Ok(dir)
}

async fn complete_demo(dir: &Path) -> bool {
    let Ok(playlist) = tokio::fs::read_to_string(dir.join("index.m3u8")).await else {
        return false;
    };
    if !playlist.starts_with("#EXTM3U")
        || !playlist.lines().any(|line| line.trim() == "#EXT-X-ENDLIST")
        || !playlist
            .lines()
            .any(|line| line.trim() == "#EXT-X-MAP:URI=\"init.mp4\"")
    {
        return false;
    }
    let segments: Vec<_> = playlist
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect();
    if segments.is_empty() {
        return false;
    }
    for segment in std::iter::once("init.mp4").chain(segments) {
        if segment != "init.mp4"
            && !segment
                .strip_prefix("seg_")
                .and_then(|name| name.strip_suffix(".m4s"))
                .is_some_and(|number| {
                    number.len() == 5 && number.bytes().all(|b| b.is_ascii_digit())
                })
        {
            return false;
        }
        let Ok(file) = tokio::fs::File::open(dir.join(segment)).await else {
            return false;
        };
        if !file
            .metadata()
            .await
            .is_ok_and(|meta| meta.is_file() && meta.len() > 0)
        {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "需要本机 FFmpeg"]
    async fn demo_cache_recovers_missing_init_file() {
        let isolated = tempfile::tempdir().unwrap();
        let dir = ensure_demo(isolated.path()).await.unwrap();
        let init = dir.join("init.mp4");
        let previous = init.metadata().unwrap().modified().unwrap();
        assert_eq!(ensure_demo(isolated.path()).await.unwrap(), dir);
        assert_eq!(init.metadata().unwrap().modified().unwrap(), previous);
        std::fs::remove_file(&init).unwrap();
        assert_eq!(ensure_demo(isolated.path()).await.unwrap(), dir);
        assert!(complete_demo(&dir).await);
        let output = crate::process::background_async(crate::ffmpeg::binary())
            .args(["-v", "error", "-xerror", "-i"])
            .arg(dir.join("index.m3u8"))
            .args(["-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"])
            .output()
            .await
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}
