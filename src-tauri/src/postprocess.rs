//! 本地后处理（D5）：转 mp4 / 弹幕转 ASS / 多段合并。
//!
//! 全部在本地 ffmpeg 上跑，不上传任何数据；产物默认落在源文件旁边，
//! 命名沿用录制文件名，方便在访达里直接对照。

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use hivecast_ipc::{PostProgress, PostResult};
use tauri::{AppHandle, Emitter};
#[cfg(test)]
use tokio::process::Command;

use crate::error::AppError;
use crate::ffmpeg;

/// 后处理进度事件：前端据此在按钮上显示百分比。
pub const EVENT_POST_PROGRESS: &str = "post://progress";

/// 单个产物最长容忍 10 分钟：4 小时录像的 remux 也只是 IO 时间。
const TASK_TIMEOUT: Duration = Duration::from_secs(600);

/// 估算弹幕滚动速度（像素/秒），1080p 下观感接近 B 站。
const SCROLL_SPEED: f64 = 190.0;
/// ASS 画布宽度：与常见 16:9 一致，播放器会按视频等比缩放。
const PLAY_RES_X: i64 = 1280;
const PLAY_RES_Y: i64 = 720;
const FONT_SIZE: u32 = 42;
const LANE_HEIGHT: i64 = 54;
const LANE_TOP: i64 = 20;
/// 公告（礼物/上舰）停留 5 秒，同一泳道至少隔 0.8 秒。
const ANNOUNCE_HOLD_MS: i64 = 5000;
const ANNOUNCE_GAP_MS: i64 = 800;
/// ASS 导出的 SC 卡片：1280×720 画布下的尺寸，按 B 站 276px 卡片等比放大。
const SC_CARD_W: i64 = 432;
const SC_TOP_H: i64 = 53;
const SC_BOTTOM_MIN_H: i64 = 59;
const SC_LINE_H: i64 = 31;
const SC_MAX_LINES: usize = 3;
/// 行首禁止出现的标点；换行时让它悬挂在上一行末尾。
const SC_CLOSING_PUNCT: &[char] = &[
    '，', '。', '、', '；', '：', '！', '？', '）', '》', '」', '』', '】', '…', '％', '‰',
];
/// 行尾禁止出现的标点。
const SC_OPENING_PUNCT: &[char] = &['（', '《', '「', '『', '【'];
const SC_MARGIN: i64 = 32;
const SC_SLOTS: usize = 3;

fn sibling(src: &Path, suffix: &str, ext: &str) -> PathBuf {
    let stem = src
        .file_stem()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "output".to_string());
    let name = if suffix.is_empty() {
        format!("{stem}.{ext}")
    } else {
        format!("{stem}{suffix}.{ext}")
    };
    src.with_file_name(name)
}

/// ffmpeg 的 out_time 是微秒；进度封顶 99，100 由「任务成功返回」表达。
fn percent_for(micros: i64, total_ms: i64) -> i64 {
    (micros / 1000 * 100 / total_ms.max(1)).clamp(0, 99)
}

fn describe_failure(label: &str, stderr: &str) -> String {
    let tail: String = stderr
        .lines()
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join(" | ");
    if tail.is_empty() {
        format!("{label} 失败（ffmpeg 无输出）")
    } else {
        format!("{label} 失败：{tail}")
    }
}

fn size_of(path: &Path) -> i64 {
    std::fs::metadata(path)
        .map(|meta| meta.len() as i64)
        .unwrap_or(0)
}

/// 进度上下文：有总时长才发进度（否则 ffmpeg 的 out_time 没有参照）。
pub struct Progress<'a> {
    pub app: &'a AppHandle,
    pub task: &'a str,
    pub total_ms: i64,
}

async fn report_progress(stdout: tokio::process::ChildStdout, progress: &Progress<'_>) {
    use tokio::io::{AsyncBufReadExt, BufReader};
    let mut lines = BufReader::new(stdout).lines();
    let mut last = 0;
    while let Ok(Some(line)) = lines.next_line().await {
        let Some(micros) = line
            .strip_prefix("out_time_us=")
            .and_then(|v| v.parse().ok())
        else {
            continue;
        };
        let percent = percent_for(micros, progress.total_ms);
        if percent > last {
            last = percent;
            let _ = progress.app.emit(
                EVENT_POST_PROGRESS,
                PostProgress {
                    task: progress.task.into(),
                    session_id: progress.task.into(),
                    percent,
                    stage: "converting".into(),
                    state: "running".into(),
                    message: None,
                },
            );
        }
    }
}

fn flv_packet_mismatch(line: &str) -> bool {
    let Some((address, fields)) = line
        .trim()
        .strip_prefix("[flv @ ")
        .and_then(|s| s.split_once("] Packet mismatch "))
    else {
        return false;
    };
    let address = address.strip_prefix("0x").unwrap_or(address);
    let mut values = fields.split_whitespace();
    !address.is_empty()
        && address.bytes().all(|b| b.is_ascii_hexdigit())
        && (0..3).all(|_| values.next().is_some_and(|v| v.parse::<i64>().is_ok()))
        && values.next().is_none()
}

async fn run_merge_ffmpeg(
    args: Vec<OsString>,
    progress: Option<&Progress<'_>>,
) -> Result<bool, AppError> {
    let mut command = crate::process::background_async(ffmpeg::binary());
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let progress = progress.filter(|p| p.total_ms > 0);
    if progress.is_some() {
        command
            .args(["-progress", "pipe:1", "-stats_period", "0.2", "-nostats"])
            .stdout(Stdio::piped());
    }
    let mut child = command.spawn()?;
    let stdout = child.stdout.take();
    let read_progress = async {
        if let (Some(stdout), Some(progress)) = (stdout, progress) {
            report_progress(stdout, progress).await;
        }
    };
    use tokio::io::AsyncReadExt;
    let mut stream = child.stderr.take().expect("stderr configured as piped");
    let mut stderr = Vec::new();
    let (status, read, ()) = match tokio::time::timeout(TASK_TIMEOUT, async {
        tokio::join!(child.wait(), stream.read_to_end(&mut stderr), read_progress)
    })
    .await
    {
        Ok(result) => result,
        Err(_) => {
            // Release the output handle before MergeArtifacts removes the file on Windows.
            child.kill().await?;
            return Err(AppError::Ffmpeg("合并超时".into()));
        }
    };
    read?;
    let diagnostics = String::from_utf8_lossy(&stderr);
    if !status?.success() || !diagnostics.lines().all(flv_packet_mismatch) {
        return Err(AppError::Ffmpeg(describe_failure("合并", &diagnostics)));
    }
    Ok(!diagnostics.is_empty())
}

// Only on a recoverable FLV diagnostic, independently read past incorrect previous-tag
// sizes and compare packet totals for each copied A/V track. Ambiguous layouts fail closed.
type PacketCounts = std::collections::BTreeMap<String, (String, u64)>;

async fn packet_counts(probe: &str, path: &Path, source: bool) -> Result<PacketCounts, AppError> {
    #[derive(serde::Deserialize)]
    struct Streams {
        streams: Vec<Stream>,
    }
    #[derive(serde::Deserialize)]
    struct Stream {
        codec_type: String,
        codec_name: Option<String>,
        nb_read_packets: Option<String>,
    }
    let invalid = || AppError::Ffmpeg(format!("无法验证音视频包数：{}", path.display()));
    let mut command = crate::process::background_async(probe);
    command.args(["-v", "error"]);
    if source {
        command.args(["-flv_ignore_prevtag", "1"]);
    }
    let output = command
        .args([
            "-count_packets",
            "-show_entries",
            "stream=codec_type,codec_name,nb_read_packets",
            "-of",
            "json",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output()
        .await?;
    if !output.status.success() || !output.stderr.is_empty() {
        return Err(invalid());
    }
    let parsed: Streams = serde_json::from_slice(&output.stdout).map_err(|_| invalid())?;
    let mut counts = PacketCounts::new();
    for stream in parsed.streams {
        if !matches!(stream.codec_type.as_str(), "audio" | "video") {
            continue;
        }
        let count = stream
            .nb_read_packets
            .and_then(|s| s.parse::<u64>().ok())
            .filter(|n| *n > 0)
            .ok_or_else(&invalid)?;
        let codec = stream.codec_name.ok_or_else(&invalid)?;
        if counts.insert(stream.codec_type, (codec, count)).is_some() {
            return Err(invalid());
        }
    }
    if counts.is_empty() {
        return Err(invalid());
    }
    Ok(counts)
}

async fn verify_merge_packets(sources: &[PathBuf], out: &Path) -> Result<(), AppError> {
    let probe = ffmpeg::probe_binary()
        .ok_or_else(|| AppError::Ffmpeg("需要 ffprobe 核对合并成品".into()))?;
    let mut remaining = packet_counts(&probe, out, false).await?;
    let mismatch = || AppError::Ffmpeg("合并成品与输入的音视频包不一致".into());
    for source in sources {
        let counts = packet_counts(&probe, source, true).await?;
        if counts.len() != remaining.len() {
            return Err(mismatch());
        }
        for (kind, (codec, count)) in counts {
            let (expected_codec, left) = remaining.get_mut(&kind).ok_or_else(&mismatch)?;
            if *expected_codec != codec {
                return Err(mismatch());
            }
            *left = left.checked_sub(count).ok_or_else(&mismatch)?;
        }
    }
    if remaining.values().any(|(_, left)| *left != 0) {
        return Err(mismatch());
    }
    Ok(())
}

fn reserve_merge_output(first: &Path, stamp: &str) -> Result<PathBuf, AppError> {
    for index in 0..1000u32 {
        let name = if index == 0 {
            format!("合并-{stamp}.mp4")
        } else {
            format!("合并-{stamp}-{index}.mp4")
        };
        let candidate = first.with_file_name(name);
        // These names also belong to the finished video. Skip stems already in use.
        let mut conflict = false;
        for ext in ["jsonl", "ass", "concat.txt"] {
            match candidate.with_extension(ext).symlink_metadata() {
                Ok(_) => {
                    conflict = true;
                    break;
                }
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(AppError::from_io(err, &candidate)),
            }
        }
        if conflict {
            continue;
        }
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(_) => return Ok(candidate),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(AppError::from_io(err, &candidate)),
        }
    }
    Err(AppError::User("同一秒合并次数过多，请稍后重试".into()))
}

/// 合并失败时清掉本次占位的成品和清单，别把 0 字节 MP4 留在录制目录。
struct MergeArtifacts {
    out: PathBuf,
    list: PathBuf,
    keep: bool,
}

impl Drop for MergeArtifacts {
    fn drop(&mut self) {
        if self.keep {
            return;
        }
        let _ = std::fs::remove_file(&self.out);
        let _ = std::fs::remove_file(&self.list);
    }
}

fn ensure_file(src: &Path) -> Result<(), AppError> {
    if !src.is_file() {
        return Err(AppError::Path(format!("源文件不存在：{}", src.display())));
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MergeDurationExpectation {
    pub total_ms: u64,
    pub min_clip_ms: Option<u64>,
}

/// 真实直播流拼接常见卡顿时间戳跳变与音视频轨尾差，容差只用来拦截“真正漏片/提前截断”，
/// 不应因为几秒正常漂移卡死用户：
/// - 宽松漂移预算：每段 300ms 或总时长的 2%，封顶 60 秒、下限 250ms；
/// - 最短段约束：不超过最短单段的 60%，但保留 `max(总时长 1% 封顶 60 秒, 250ms)` 下限，
///   避免多段长直播里混入 1 条极短片段就把整场几小时合并卡死。
fn merge_duration_tolerance_ms(clip_count: usize, expected: MergeDurationExpectation) -> u64 {
    let generous = (clip_count as u64)
        .saturating_mul(300)
        .max(expected.total_ms / 50)
        .clamp(250, 60_000);
    let ratio_floor = (expected.total_ms / 100).clamp(250, 60_000);
    match expected.min_clip_ms {
        Some(shortest) => generous.min((shortest * 6 / 10).max(ratio_floor)),
        None => generous,
    }
}

fn merge_duration_is_short(
    actual_ms: u64,
    clip_count: usize,
    expected: MergeDurationExpectation,
) -> bool {
    let tolerance = merge_duration_tolerance_ms(clip_count, expected);
    actual_ms.saturating_add(tolerance) < expected.total_ms
}

// 多段录制合并成一个 mp4：用 concat 解复用器直接拷流，不做二次编码。
pub async fn merge(
    sources: &[PathBuf],
    expected: Option<MergeDurationExpectation>,
    progress: Option<&Progress<'_>>,
) -> Result<PostResult, AppError> {
    if sources.len() < 2 {
        return Err(AppError::User("至少需要两段录像才能合并".into()));
    }
    for src in sources {
        ensure_file(src)?;
        if expected.is_none() {
            crate::post::validate_media(src).await.map_err(|err| {
                AppError::User(format!(
                    "录像无法读取，已停止合并：{}（{err}）",
                    src.display()
                ))
            })?;
        }
    }
    let first = &sources[0];
    let stamp = crate::clock::format_now_local("%Y%m%d-%H%M%S");
    // 同一秒可能点两次合并：原子占位唯一目标，避免互相覆盖清单与成品，
    // 再让 ffmpeg 的 -y 覆盖我们自己刚占的空文件（文档 196-18）。
    let out = reserve_merge_output(first, &stamp)?;
    let list_path = out.with_extension("concat.txt");
    let mut list_file = std::fs::File::create_new(&list_path).map_err(|err| {
        let _ = std::fs::remove_file(&out);
        AppError::from_io(err, &list_path)
    })?;
    let mut artifacts = MergeArtifacts {
        out: out.clone(),
        list: list_path.clone(),
        keep: false,
    };
    let mut list = String::new();
    for src in sources {
        // concat 清单按清单所在目录解析相对路径；源可能是旧版本留下的相对
        // 路径，直接写进去会把目录拼两次。统一转成绝对路径再写。
        let absolute = std::path::absolute(src).unwrap_or_else(|_| src.clone());
        let escaped = absolute.to_string_lossy().replace('\'', "'\\''");
        list.push_str(&format!("file '{escaped}'\n"));
    }
    std::io::Write::write_all(&mut list_file, list.as_bytes())?;
    drop(list_file);

    // Keep recoverable FLV previous-tag diagnostics for the independent packet check.
    // Other error-level diagnostics can mean an unreadable input even when ffmpeg exits 0.
    let args: Vec<OsString> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-loglevel".into(),
        "error".into(),
        "-y".into(),
        "-f".into(),
        "concat".into(),
        "-safe".into(),
        "0".into(),
        "-i".into(),
        list_path.as_os_str().to_os_string(),
        "-c".into(),
        "copy".into(),
        "-movflags".into(),
        "+faststart".into(),
        out.as_os_str().to_os_string(),
    ];
    let started = std::time::Instant::now();
    if run_merge_ffmpeg(args, progress).await? {
        tokio::time::timeout(TASK_TIMEOUT, verify_merge_packets(sources, &out))
            .await
            .map_err(|_| AppError::Ffmpeg("核对合并成品超时".into()))??;
    }
    let size = size_of(&out);
    if size == 0 {
        return Err(AppError::Ffmpeg("合并输出为空".into()));
    }
    let mut message = format!("共 {} 段", sources.len());
    let duration_ms = crate::post::media_duration_ms(&out).await;
    let mut shortfall_ms = None;
    if let Some(expected) = expected {
        let actual_ms =
            duration_ms.ok_or_else(|| AppError::Ffmpeg("无法验证合并产物时长".into()))?;
        if merge_duration_is_short(actual_ms, sources.len(), expected) {
            let tolerance = merge_duration_tolerance_ms(sources.len(), expected);
            return Err(AppError::Ffmpeg(format!(
                "合并产物时长不足：预期 {} 毫秒，实际 {} 毫秒（允许误差 {} 毫秒）",
                expected.total_ms, actual_ms, tolerance
            )));
        }
        let gap = expected.total_ms.saturating_sub(actual_ms);
        if gap >= 3_000 {
            shortfall_ms = Some(gap);
            let shortfall_sec = gap as f64 / 1000.0;
            tracing::warn!(
                target: "hivecast_lib::postprocess",
                task = "merge",
                out = %out.display(),
                sources = sources.len(),
                expected_ms = expected.total_ms,
                actual_ms,
                shortfall_ms = gap,
                "合并完成但成品略短于预期时长（多见于直播卡顿跳时间戳或音视频轨尾差）"
            );
            message = format!(
                "共 {} 段（比预期略短 {} 秒，建议核对后再清理原片）",
                sources.len(),
                shortfall_sec
            );
        }
    }
    let _ = std::fs::remove_file(&list_path);
    artifacts.keep = true;
    tracing::info!(
        target: "hivecast_lib::postprocess",
        task = "merge",
        sources = sources.len(),
        out = %out.display(),
        bytes = size,
        elapsed_ms = started.elapsed().as_millis() as u64,
        "多段合并完成"
    );
    Ok(PostResult {
        kind: "merge".into(),
        path: out.to_string_lossy().to_string(),
        size,
        duration_ms,
        shortfall_ms,
        message: Some(message),
    })
}

/// 合并录像时按顺序拼接各段弹幕；t 按前一段的时长整体后移。
///
/// 某段没有弹幕文件时仍然推进时间轴，保证后续弹幕不会错位。
pub struct DanmakuSource {
    pub jsonl: Option<PathBuf>,
    pub duration_ms: i64,
}

pub fn merge_danmaku(
    sources: &[DanmakuSource],
    out_video: &Path,
) -> std::io::Result<Option<PathBuf>> {
    use std::io::{BufRead, BufReader, Write};
    let out = out_video.with_extension("jsonl");
    let mut writer = std::io::BufWriter::new(std::fs::File::create_new(&out)?);
    let mut offset = 0i64;
    let mut count = 0u64;
    for source in sources {
        if let Some(jsonl) = source.jsonl.as_ref().filter(|path| path.is_file()) {
            // 长直播的 JSONL 可达几十 MB：逐行读，别整文件读进内存再切。
            if let Ok(file) = std::fs::File::open(jsonl) {
                for line in BufReader::new(file).lines() {
                    let Ok(line) = line else { continue };
                    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&line) else {
                        continue;
                    };
                    let Some(t) = value.get("t").and_then(serde_json::Value::as_i64) else {
                        continue;
                    };
                    value["t"] = serde_json::json!(t + offset);
                    writeln!(writer, "{value}")?;
                    count += 1;
                }
            }
        }
        offset += source.duration_ms.max(0);
    }
    writer.flush()?;
    drop(writer);
    if count == 0 {
        let _ = std::fs::remove_file(&out);
        return Ok(None);
    }
    tracing::info!(
        target: "hivecast_lib::postprocess",
        task = "merge-danmaku",
        out = %out.display(),
        count,
        "合并弹幕完成"
    );
    Ok(Some(out))
}

/// 按时间区间从整场 JSONL 切出单个片段，并把 t 归零到片段起点。
///
/// 分割录制只维护一条 RecordWriter；收尾时用它给每个片段生成独立 JSONL，
/// 这样每段 ASS 的时间轴都与自己的视频对齐，媒体库也能逐段显示弹幕数量。
/// 区间是 [start_ms, end_ms)，end 为 None 表示到文件末尾。
pub fn slice_danmaku(
    jsonl: &Path,
    out: &Path,
    start_ms: i64,
    end_ms: Option<i64>,
) -> std::io::Result<u64> {
    use std::io::{BufRead, BufReader, Write as _};

    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file = std::fs::File::create(out)?;
    let mut writer = std::io::BufWriter::new(file);
    let mut count = 0u64;
    for line in BufReader::new(std::fs::File::open(jsonl)?).lines() {
        let Ok(line) = line else { continue };
        let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&line) else {
            continue;
        };
        let Some(at) = value.get("t").and_then(serde_json::Value::as_i64) else {
            continue;
        };
        if at < start_ms || end_ms.is_some_and(|end| at >= end) {
            continue;
        }
        if let Some(object) = value.as_object_mut() {
            object.insert("t".into(), serde_json::Value::from((at - start_ms).max(0)));
        }
        writeln!(writer, "{value}")?;
        count += 1;
    }
    writer.flush()?;
    if count == 0 {
        let _ = std::fs::remove_file(out);
    }
    Ok(count)
}

/// 弹幕 JSONL → ASS 字幕：聊天从右向左滚动，礼物/上舰固定在图上方居中。
///
/// 直播里的礼物与上舰本来就是「悬停公告」，跟着聊天一起滚会看不清，
/// 所以给它们单独的 `\an8\pos` 定位和 5 秒停留时间。
/// ASS 只能声明一个字体。macOS 用苹方；Windows 必须换成雅黑，否则 libass
/// 找不到 PingFang SC 会退到无中文字形的字体。Linux 用发行版常见的 Noto。
fn danmaku_font() -> &'static str {
    if cfg!(target_os = "macos") {
        "PingFang SC"
    } else if cfg!(target_os = "windows") {
        "Microsoft YaHei"
    } else {
        "Noto Sans CJK SC"
    }
}

/// Count readable chat records even when a previous export already exists.
pub fn recovered_chat_count(jsonl: &Path) -> std::io::Result<i64> {
    use std::io::BufRead;
    let mut reader = std::io::BufReader::new(std::fs::File::open(jsonl)?);
    let mut line = Vec::new();
    let mut count = 0;
    loop {
        line.clear();
        if reader.read_until(b'\n', &mut line)? == 0 {
            return Ok(count);
        }
        if serde_json::from_slice::<serde_json::Value>(&line)
            .ok()
            .is_some_and(|v| v["c"].as_str().is_some_and(|c| !c.trim().is_empty()))
        {
            count += 1;
        }
    }
}

/// 录制里的一行，已归一化成 ASS 渲染需要的形式。
struct AssLine {
    at: i64,
    text: String,
    user: String,
    colour: u32,
    fixed: bool,
    position: String,
    sc: Option<hivecast_ipc::SuperChatInfo>,
}

fn css_colour(value: &str, fallback: u32) -> u32 {
    let hex = value.trim().trim_start_matches('#');
    let expanded = match hex.len() {
        3 => hex.chars().flat_map(|c| [c, c]).collect::<String>(),
        6 => hex.to_string(),
        _ => return fallback,
    };
    u32::from_str_radix(&expanded, 16).unwrap_or(fallback) & 0xFFFFFF
}

/// ASS 颜色不把 0x000000 当默认白色，SC 卡片里的纯黑文字要原样保留。
fn ass_css_colour(rgb: u32) -> String {
    let r = (rgb >> 16) & 0xFF;
    let g = (rgb >> 8) & 0xFF;
    let b = rgb & 0xFF;
    format!("&H00{b:02X}{g:02X}{r:02X}&")
}

fn ass_round_rect(w: i64, h: i64, r: i64) -> String {
    let r = r.min(w / 2).min(h / 2).max(0);
    format!(
        "m {r} 0 l {} 0 b {w} 0 {w} {r} {w} {r} l {w} {} b {w} {h} {} {h} {} {h} l {r} {h} b 0 {h} 0 {} 0 {} l 0 {r} b 0 0 {r} 0 {r} 0",
        w - r,
        h - r,
        w - r,
        w - r,
        h - r,
        h - r,
    )
}

/// 只有上方两角是圆角的矩形，用于 SC 顶栏：下缘必须平直，不能露出底卡颜色。
fn ass_round_rect_top(w: i64, h: i64, r: i64) -> String {
    let r = r.min(w / 2).min(h / 2).max(0);
    format!(
        "m {r} 0 l {} 0 b {w} 0 {w} {r} {w} {r} l {w} {h} l 0 {h} l 0 {r} b 0 0 {r} 0 {r} 0",
        w - r
    )
}

fn wrap_sc_text(text: &str, size: f64, max_width: f64) -> Vec<String> {
    let max_chars_width = |line: &str| -> f64 {
        line.chars()
            .map(|ch| {
                if (ch as u32) < 0x2E80 {
                    size * 0.55
                } else {
                    size
                }
            })
            .sum()
    };
    let mut lines: Vec<String> = Vec::new();
    let mut current = String::new();
    for ch in text.chars() {
        if ch == '\n' || ch == '\r' {
            continue;
        }
        let next = format!("{current}{ch}");
        if !current.is_empty() && max_chars_width(&next) > max_width {
            // 行首禁则：标点悬挂在上一行，不留到下一行开头。
            if SC_CLOSING_PUNCT.contains(&ch) {
                current.push(ch);
                continue;
            }
            // 行尾禁则：左括号/左引号不能留在行末。
            if let Some(last) = current.chars().last() {
                if SC_OPENING_PUNCT.contains(&last) && current.chars().count() > 1 {
                    current.pop();
                    lines.push(std::mem::take(&mut current));
                    if lines.len() == SC_MAX_LINES {
                        break;
                    }
                    current.push(last);
                    current.push(ch);
                    continue;
                }
            }
            lines.push(std::mem::take(&mut current));
            if lines.len() == SC_MAX_LINES {
                break;
            }
        }
        current.push(ch);
    }
    if lines.len() < SC_MAX_LINES && !current.is_empty() {
        lines.push(current);
    }
    if lines.is_empty() {
        lines.push(String::new());
    }
    // 超过两行时在最后一行补省略号，避免 STR 文本溢出卡片。
    let consumed: usize = lines.iter().map(|l| l.chars().count()).sum();
    if consumed < text.chars().filter(|c| *c != '\n' && *c != '\r').count() {
        if let Some(last) = lines.last_mut() {
            last.push('…');
        }
    }
    lines
}

/// 按估算宽度截断用户名，超宽时补省略号；B 站卡片用户名上限 125 CSS px。
fn fit_ass_text(text: &str, size: f64, max_width: f64) -> String {
    let width = |line: &str| -> f64 {
        line.chars()
            .map(|ch| {
                if (ch as u32) < 0x2E80 {
                    size * 0.55
                } else {
                    size
                }
            })
            .sum()
    };
    if width(text) <= max_width {
        return text.to_string();
    }
    let mut out = String::new();
    for ch in text.chars() {
        let next = format!("{out}{ch}");
        if width(&next) + size > max_width {
            break;
        }
        out.push(ch);
    }
    out.push('…');
    out
}

/// B 站价格徽标的圆角：0 5px 0 4px（右上、左下），不是四角同圆。
fn ass_price_badge(w: i64, h: i64) -> String {
    let top = 5.min(w / 2).min(h / 2);
    let bottom = 4.min(w / 2).min(h / 2);
    format!(
        "m 0 0 l {} 0 b {w} 0 {w} {top} {w} {top} l {w} {h} l {bottom} {h} b 0 {h} 0 {} 0 {} l 0 0",
        w - top,
        h - bottom,
        h - bottom
    )
}

fn render_sc_card(
    at: i64,
    end: i64,
    y: i64,
    line: &AssLine,
    card: &hivecast_ipc::SuperChatInfo,
) -> String {
    let text = if card.message.trim().is_empty() {
        line.text.as_str()
    } else {
        card.message.trim()
    };
    // 与 Canvas 一致：左右各 10 CSS px（432 宽时约 16），按 19px 字号折行。
    let lines = wrap_sc_text(text, 19.0, (SC_CARD_W - 32) as f64);
    let bottom_h = SC_BOTTOM_MIN_H + (lines.len() as i64 - 1) * SC_LINE_H;
    let card_h = SC_TOP_H + bottom_h;
    // B 站 .card-item-middle-top 用 backgroundColor 纯色；start/end 字段 Web 端不消费。
    let top_colour = css_colour(
        if card.background_color.is_empty() {
            if card.background_color_start.is_empty() {
                &card.background_bottom_color
            } else {
                &card.background_color_start
            }
        } else {
            &card.background_color
        },
        0x2EA7E0,
    );
    let bottom_colour = css_colour(&card.background_bottom_color, 0x1D7FBD);
    let price_colour = css_colour(&card.background_price_color, 0xFFFFFF);
    let name_colour = css_colour(&card.name_color, 0xFFFFFF);
    let message_colour = css_colour(&card.message_font_color, 0xFFFFFF);
    let user = if line.user.trim().is_empty() {
        "观众"
    } else {
        line.user.trim()
    };
    let mut out = String::new();
    let x = SC_MARGIN;
    // 底层整卡：底部正文区域。
    out.push_str(&format!(
        "Dialogue: 2,{},{},SuperChat,,0,0,0,,{{\\an7\\pos({x},{y})\\p1\\c{}\\bord0\\shad0}}{}\n",
        ass_time(at),
        ass_time(end),
        ass_css_colour(bottom_colour),
        ass_round_rect(SC_CARD_W, card_h, 6)
    ));
    // 顶栏：先用底栏色画整块，再内缩 2px 画纯色；露出的 2px 就是 B 站
    // .card-item-middle-top 的 1px backgroundBottomColor 边框（ASS 按 1.55× 放大）。
    out.push_str(&format!(
        "Dialogue: 2,{},{},SuperChat,,0,0,0,,{{\\an7\\pos({x},{y})\\p1\\c{}\\bord0\\shad0}}{}\n",
        ass_time(at),
        ass_time(end),
        ass_css_colour(bottom_colour),
        ass_round_rect_top(SC_CARD_W, SC_TOP_H, 6)
    ));
    out.push_str(&format!(
        "Dialogue: 2,{},{},SuperChat,,0,0,0,,{{\\an7\\pos({},{})\\p1\\c{}\\bord0\\shad0}}{}\n",
        ass_time(at),
        ass_time(end),
        x + 2,
        y + 2,
        ass_css_colour(top_colour),
        ass_round_rect_top(SC_CARD_W - 4, SC_TOP_H - 4, 4)
    ));
    // 价格徽标：B 站 absolute top 10/right 8、高 20，按 1.55× 为 16/13/31；
    // 圆角只加工右上和左下。
    let price_w = 64;
    let price_h = 31;
    out.push_str(&format!(
        "Dialogue: 2,{},{},SuperChat,,0,0,0,,{{\\an7\\pos({},{})\\p1\\c{}\\bord0\\shad0}}{}\n",
        ass_time(at),
        ass_time(end),
        x + SC_CARD_W - 13 - price_w,
        y + 16,
        ass_css_colour(price_colour),
        ass_price_badge(price_w, price_h)
    ));
    // 头像占位圆 + 首字：47px 圆，对应 30px 头像的 1.55×。
    out.push_str(&format!(
        "Dialogue: 2,{},{},SuperChat,,0,0,0,,{{\\an7\\pos({},{})\\p1\\c&HFFFFFF&\\alpha&H40&\\bord0\\shad0}}m 0 23 b 0 10 10 0 23 0 b 36 0 47 10 47 23 b 47 36 36 47 23 47 b 10 47 0 36 0 23\n",
        ass_time(at),
        ass_time(end),
        x + 8,
        y + 3
    ));
    out.push_str(&format!(
        "Dialogue: 3,{},{},SuperChat,,0,0,0,,{{\\an5\\pos({},{})\\fs22\\c{}\\bord0\\shad0}}{}\n",
        ass_time(at),
        ass_time(end),
        x + 32,
        y + 27,
        ass_css_colour(name_colour),
        escape_text(&user.chars().take(1).collect::<String>())
    ));
    // 用户名 + 价格：B 站 14px/700、上限 125 CSS px（ASS 按 1.55× 约 196）。
    let name = fit_ass_text(user, 22.0, 196.0);
    out.push_str(&format!(
        "Dialogue: 3,{},{},SuperChat,,0,0,0,,{{\\an4\\pos({},{})\\fs22\\c{}\\bord0\\shad0}}{}\n",
        ass_time(at),
        ass_time(end),
        x + 69,
        y + 27,
        ass_css_colour(name_colour),
        escape_text(&name)
    ));
    out.push_str(&format!(
        "Dialogue: 3,{},{},SuperChat,,0,0,0,,{{\\an5\\pos({},{})\\fs22\\c&H00333333&\\bord0\\shad0}}¥{}\n",
        ass_time(at),
        ass_time(end),
        x + SC_CARD_W - 13 - price_w / 2,
        y + 16 + price_h / 2,
        card.price
    ));
    // 正文 12px/20 → 19px/31，左内边距 10 CSS px（约 16）。
    for (index, line_text) in lines.iter().enumerate() {
        out.push_str(&format!(
            "Dialogue: 3,{},{},SuperChat,,0,0,0,,{{\\an7\\pos({},{})\\fs19\\c{}\\bord0\\shad0}}{}\n",
            ass_time(at),
            ass_time(end),
            x + 16,
            y + SC_TOP_H + 13 + index as i64 * SC_LINE_H,
            ass_css_colour(message_colour),
            escape_text(line_text)
        ));
    }
    out
}

pub fn danmaku_to_ass(jsonl: &Path) -> Result<PostResult, AppError> {
    write_danmaku_ass(jsonl, false)
}

fn render_danmaku_ass(jsonl: &Path) -> Result<String, AppError> {
    use std::io::{BufRead, BufReader};

    ensure_file(jsonl)?;
    // 仍需按时间排序，但读取逐行进行，避免 raw String 与解析结果双份占内存。
    let reader = BufReader::new(std::fs::File::open(jsonl)?);
    // fixed 表示「固定不滚动」：chat 之外的礼物按公告处理；SC 单独走卡片。
    // position 是聊天弹幕的位置（scroll/top/bottom），来自录制 JSONL 的 `p` 字段。
    let mut lines: Vec<AssLine> = Vec::new();
    for line in reader.split(b'\n') {
        let Ok(value) = serde_json::from_slice::<serde_json::Value>(&line?) else {
            continue;
        };
        let text = value["c"].as_str().unwrap_or("").trim().to_string();
        if text.is_empty() {
            continue;
        }
        let at = value["t"].as_i64().unwrap_or(0);
        let colour = value["col"].as_u64().unwrap_or(0) as u32;
        let kind = value["k"].as_str().unwrap_or("chat");
        let user = value["u"].as_str().unwrap_or("").trim().to_string();
        let sc = value.get("sc").and_then(|raw| {
            serde_json::from_value::<hivecast_ipc::SuperChatInfo>(raw.clone()).ok()
        });
        // 礼物/上舰在实时浮层里是「发送者：内容」，字幕也保持一致；
        // 聊天保持纯文本，避免每条滚动弹幕都顶一个名字。SC 由卡片自己排版。
        let text = if kind != "chat" && sc.is_none() {
            if user.is_empty() {
                text
            } else {
                format!("{user}：{text}")
            }
        } else {
            text
        };
        let position = value["p"].as_str().unwrap_or("scroll").to_string();
        lines.push(AssLine {
            at,
            text,
            user,
            colour,
            fixed: kind != "chat",
            position,
            sc,
        });
    }
    if lines.is_empty() {
        return Err(AppError::User("这场没有弹幕".into()));
    }
    lines.sort_by_key(|line| line.at);

    let mut ass = String::new();
    ass.push_str("[Script Info]\n");
    ass.push_str("ScriptType: v4.00+\n");
    ass.push_str(&format!("PlayResX: {PLAY_RES_X}\n"));
    ass.push_str(&format!("PlayResY: {PLAY_RES_Y}\n"));
    ass.push_str("WrapStyle: 2\n");
    ass.push_str("ScaledBorderAndShadow: yes\n\n");
    ass.push_str("[V4+ Styles]\n");
    ass.push_str("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n");
    ass.push_str(&format!(
        "Style: Danmaku,{},{FONT_SIZE},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,7,0,0,0,1\n",
        danmaku_font()
    ));
    ass.push_str(&format!(
        "Style: SuperChat,{},18,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n\n",
        danmaku_font()
    ));
    ass.push_str("[Events]\n");
    ass.push_str(
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n",
    );

    let lane_count = ((PLAY_RES_Y - LANE_TOP) / LANE_HEIGHT).max(1);
    let mut lane_free = vec![0i64; lane_count as usize];
    // 公告只占顶部三条泳道，避免盖住画面主体。
    let announce_lanes = 3usize.min(lane_count as usize);
    let mut announce_free = vec![0i64; announce_lanes];
    // 顶部/底部固定弹幕各占半屏，与 B 站 area=50 一致。
    let fixed_lane_count = (lane_count as usize / 2).max(1);
    let mut top_free = vec![0i64; fixed_lane_count];
    let mut bottom_free = vec![0i64; fixed_lane_count];
    let mut sc_free = [0i64; SC_SLOTS];
    for line in lines {
        let at = line.at;
        let body = escape_text(&line.text);
        let colour = ass_colour(line.colour);
        if let Some(card) = &line.sc {
            let slot = sc_free
                .iter()
                .position(|until| *until <= at)
                .unwrap_or_else(|| {
                    sc_free
                        .iter()
                        .enumerate()
                        .min_by_key(|(_, until)| **until)
                        .map(|(index, _)| index)
                        .unwrap_or(0)
                });
            let hold = (8000 + card.price * 20).clamp(8000, 20_000) as i64;
            let slot_bottom = PLAY_RES_Y
                - SC_MARGIN
                - slot as i64 * (SC_TOP_H + SC_BOTTOM_MIN_H + SC_LINE_H + SC_MARGIN / 2);
            let bottom_h = SC_BOTTOM_MIN_H
                + (wrap_sc_text(&line.text, 18.0, (SC_CARD_W - 24) as f64).len() as i64 - 1)
                    * SC_LINE_H;
            let y = slot_bottom - (SC_TOP_H + bottom_h);
            sc_free[slot] = at + hold;
            ass.push_str(&render_sc_card(at, at + hold, y, &line, card));
            continue;
        }
        if line.position == "top" || line.position == "bottom" {
            let bottom = line.position == "bottom";
            let lanes = if bottom {
                &mut bottom_free
            } else {
                &mut top_free
            };
            let lane = pick_lane(lanes, at);
            let y = if bottom {
                PLAY_RES_Y - LANE_TOP - (lane as i64 + 1) * LANE_HEIGHT
            } else {
                LANE_TOP + lane as i64 * LANE_HEIGHT
            };
            lanes[lane] = at + ANNOUNCE_GAP_MS;
            ass.push_str(&format!(
                "Dialogue: 0,{},{},Danmaku,,0,0,0,,{{\\an8\\pos({},{y})\\c{colour}}}{body}\n",
                ass_time(at),
                ass_time(at + ANNOUNCE_HOLD_MS),
                PLAY_RES_X / 2
            ));
            continue;
        }
        if line.fixed {
            let lane = pick_lane(&announce_free, at);
            let y = LANE_TOP + lane as i64 * LANE_HEIGHT;
            announce_free[lane] = at + ANNOUNCE_GAP_MS;
            ass.push_str(&format!(
                "Dialogue: 0,{},{},Danmaku,,0,0,0,,{{\\an8\\pos({},{y})\\c{colour}}}{body}\n",
                ass_time(at),
                ass_time(at + ANNOUNCE_HOLD_MS),
                PLAY_RES_X / 2
            ));
            continue;
        }
        let width = estimate_width(&line.text);
        let lane = pick_lane(&lane_free, at);
        let y = LANE_TOP + lane as i64 * LANE_HEIGHT;
        let duration = ((PLAY_RES_X as f64 + width as f64) / SCROLL_SPEED * 1000.0) as i64;
        // 下一条要等上一条的尾巴完全进入画面（再留 24px 间隙）才能复用轨道。
        // 固定 4 秒会让长弹幕还在屏幕右侧时就被下一条压住。
        let lane_ms = ((width as f64 + 24.0) / SCROLL_SPEED * 1000.0) as i64;
        lane_free[lane] = at + lane_ms.max(1);
        ass.push_str(&format!(
            "Dialogue: 0,{},{},Danmaku,,0,0,0,,{{\\move({PLAY_RES_X},{y},-{width},{y})\\c{colour}}}{body}\n",
            ass_time(at),
            ass_time(at + duration)
        ));
    }

    Ok(ass)
}

// New exports carry an ASS comment so routine startup can distinguish them from
// files written by the old direct-copy fallback without scanning their contents.
const ASS_INFO: &[u8] = b"[Script Info]\n";
const LEGACY_HEADER: &[u8] = b"[Script Info]\nScriptType: v4.00+\n";
const ATOMIC_EXPORT_COMMENT: &[u8] = b"; HIVECAST subtitle export\n";

pub fn write_danmaku_ass(jsonl: &Path, exclusive: bool) -> Result<PostResult, AppError> {
    use std::io::Write;
    let ass = render_danmaku_ass(jsonl)?;
    let out = sibling(jsonl, "", "ass");
    let mut file = tempfile::NamedTempFile::new_in(jsonl.parent().unwrap_or(Path::new(".")))?;
    file.write_all(ASS_INFO)?;
    file.write_all(ATOMIC_EXPORT_COMMENT)?;
    file.write_all(&ass.as_bytes()[ASS_INFO.len()..])?;
    file.as_file().sync_all()?;
    if exclusive {
        match file.persist_noclobber(&out) {
            Ok(_) => {}
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => {
                return Err(e.error.into());
            }
            Err(e) => {
                // 跨卷时在目标卷重新暂存并排他发布。
                crate::post::copy_no_clobber(e.file.path(), &out)?;
            }
        }
    } else {
        file.persist(&out).map_err(|e| e.error)?;
    }
    tracing::info!(
        target: "hivecast_lib::postprocess",
        task = "ass",
        src = %jsonl.display(),
        out = %out.display(),
        bytes = size_of(&out),
        "弹幕字幕导出完成"
    );
    Ok(PostResult {
        kind: "ass".into(),
        path: out.to_string_lossy().to_string(),
        size: size_of(&out),
        duration_ms: None,
        shortfall_ms: None,
        message: None,
    })
}

/// Missing or interrupted legacy export. A user-authored ASS must remain intact.
/// Compare suspected truncations against the actual JSONL, including partial UTF-8.
pub(crate) fn ass_needs_recovery(track: &Path, count: i64) -> Result<bool, AppError> {
    incomplete_ass_at(track, &track.with_extension("ass"), count)
}

fn incomplete_ass_at(track: &Path, path: &Path, count: i64) -> Result<bool, AppError> {
    use std::io::{BufRead, BufReader, Read, Seek};
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(true),
        Err(err) => return Err(err.into()),
    };
    let mut reader = BufReader::new(file);
    let mut bytes = Vec::new();
    (&mut reader)
        .take(LEGACY_HEADER.len() as u64)
        .read_to_end(&mut bytes)?;
    if !LEGACY_HEADER.starts_with(&bytes) {
        return Ok(false);
    }
    if bytes.is_empty() {
        return Ok(true);
    }
    // Old complete exports need only a line count, without loading either track into memory.
    let mut dialogues = 0;
    loop {
        bytes.clear();
        if reader.read_until(b'\n', &mut bytes)? == 0 {
            break;
        }
        if bytes.starts_with(b"Dialogue: ") && bytes.ends_with(b"\n") {
            dialogues += 1;
            if dialogues >= count && count > 0 {
                return Ok(false);
            }
        }
    }
    let expected = render_danmaku_ass(track)?;
    if reader.get_ref().metadata()?.len() >= expected.len() as u64 {
        return Ok(false);
    }
    reader.rewind()?;
    reader.read_to_end(&mut bytes)?;
    if !expected.as_bytes().starts_with(&bytes) {
        return Ok(false);
    }
    // An edited subtitle can legitimately end after any complete event. Older
    // exports have no ownership marker: preserve that ambiguous case in place.
    let last = bytes
        .strip_suffix(b"\n")
        .unwrap_or(&bytes)
        .rsplit(|b| *b == b'\n')
        .next()
        .unwrap_or_default();
    let complete_event = last.starts_with(b"Dialogue: ")
        && last.splitn(10, |b| *b == b',').nth(9).is_some_and(|text| {
            text.iter()
                .position(|b| *b == b'}')
                .is_some_and(|end| end + 1 < text.len())
                && std::str::from_utf8(text).is_ok()
        });
    Ok(!complete_event)
}

pub(crate) fn recover_danmaku_ass(track: &Path, count: i64) -> Result<(), AppError> {
    let path = track.with_extension("ass");
    if path.try_exists()? {
        if !incomplete_ass_at(track, &path, count)? {
            return Ok(());
        }
        // Pre-fix exports carried no ownership receipt. Preserve the original
        // bytes even if an edited subtitle happens to be a prefix of our export.
        let backup = tempfile::Builder::new()
            .prefix(".hivecast-ass-backup-")
            .tempdir_in(path.parent().unwrap_or(Path::new(".")))?;
        let saved = backup.path().join("original.ass");
        if !std::fs::symlink_metadata(&path)?.is_file() {
            return Err(AppError::Path(format!(
                "字幕路径不是普通文件：{}",
                path.display()
            )));
        }
        std::fs::rename(&path, &saved)?;
        let backup_dir = backup.keep();
        // A concurrent writer may have installed a different file before rename.
        // Restore it exclusively, and keep the backup if the name is taken again.
        if !incomplete_ass_at(track, &saved, count)? {
            crate::post::copy_no_clobber(&saved, &path)?;
            let _ = std::fs::remove_dir(backup_dir);
            return Ok(());
        }
        tracing::warn!(path = %saved.display(), "旧版不完整字幕已留存");
    }
    match write_danmaku_ass(track, true) {
        Ok(_) => Ok(()),
        Err(AppError::Io(err))
            if err.kind() == std::io::ErrorKind::AlreadyExists
                && !ass_needs_recovery(track, count)? =>
        {
            Ok(())
        }
        Err(err) => Err(err),
    }
}

fn pick_lane(free: &[i64], at: i64) -> usize {
    if let Some(index) = free.iter().position(|until| *until <= at) {
        return index;
    }
    free.iter()
        .enumerate()
        .min_by_key(|(_, until)| **until)
        .map(|(index, _)| index)
        .unwrap_or(0)
}

/// 粗略估宽：中日韩字符按字宽算，ASCII 折半。
fn estimate_width(text: &str) -> u32 {
    let mut width = 0.0f64;
    for ch in text.chars() {
        width += if (ch as u32) < 0x2e80 {
            FONT_SIZE as f64 * 0.55
        } else {
            FONT_SIZE as f64
        };
    }
    width.max(40.0) as u32
}

fn ass_time(ms: i64) -> String {
    let ms = ms.max(0);
    let hours = ms / 3_600_000;
    let minutes = (ms % 3_600_000) / 60_000;
    let seconds = (ms % 60_000) / 1000;
    let centis = (ms % 1000) / 10;
    format!("{hours}:{minutes:02}:{seconds:02}.{centis:02}")
}

/// ASS 用 BGR 顺序；0 表示默认白色（B 站把白色存成 0xFFFFFF，也有用 0 的）。
fn ass_colour(value: u32) -> String {
    let rgb = if value == 0 {
        0xFFFFFF
    } else {
        value & 0xFFFFFF
    };
    let r = (rgb >> 16) & 0xFF;
    let g = (rgb >> 8) & 0xFF;
    let b = rgb & 0xFF;
    format!("&H00{b:02X}{g:02X}{r:02X}&")
}

fn escape_text(text: &str) -> String {
    text.replace('\\', "＼")
        .replace('{', "｛")
        .replace('}', "｝")
        .replace(['\n', '\r'], " ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_reservation_preserves_existing_sidecars() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        for ext in ["concat.txt", "jsonl", "ass"] {
            let previous = dir.join("合并-test.mp4").with_extension(ext);
            std::fs::write(&previous, b"sentinel").unwrap();
            let out = reserve_merge_output(&dir.join("clip.mp4"), "test").unwrap();
            assert_eq!(out, dir.join("合并-test-1.mp4"));
            let list = out.with_extension("concat.txt");
            std::fs::File::create_new(&list).unwrap();
            drop(MergeArtifacts {
                out,
                list,
                keep: false,
            });
            assert_eq!(std::fs::read(&previous).unwrap(), b"sentinel");
            std::fs::remove_file(previous).unwrap();
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn failed_merge_cleanup_removes_output_and_list() {
        let dir =
            std::env::temp_dir().join(format!("hivecast-merge-guard-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join("merge.mp4");
        let list = dir.join("merge.concat.txt");
        std::fs::write(&out, b"").unwrap();
        std::fs::write(
            &list,
            b"file 'a.ts'
",
        )
        .unwrap();
        {
            let _guard = MergeArtifacts {
                out: out.clone(),
                list: list.clone(),
                keep: false,
            };
        }
        assert!(!out.exists(), "失败合并不能留下 0 字节成品");
        assert!(!list.exists(), "失败合并不能留下清单");

        std::fs::write(&out, b"ok").unwrap();
        {
            let mut guard = MergeArtifacts {
                out: out.clone(),
                list: list.clone(),
                keep: false,
            };
            guard.keep = true;
        }
        assert!(out.exists(), "成功的成品必须保留");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ass_time_pads_centiseconds() {
        assert_eq!(ass_time(0), "0:00:00.00");
        assert_eq!(ass_time(3_723_456), "1:02:03.45");
    }

    #[test]
    fn percent_clamps_between_zero_and_ninety_nine() {
        assert_eq!(percent_for(0, 60_000), 0);
        assert_eq!(percent_for(30_000_000, 60_000), 50);
        assert_eq!(percent_for(90_000_000, 60_000), 99);
        assert_eq!(percent_for(-1_000, 60_000), 0);
    }

    #[test]
    fn ass_colour_swaps_to_bgr() {
        assert_eq!(ass_colour(0), "&H00FFFFFF&");
        assert_eq!(ass_colour(0xFF0000), "&H000000FF&");
    }

    #[test]
    fn slices_jsonl_and_rebases_time() {
        let dir = std::env::temp_dir().join(format!("hivecast-slice-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("full.jsonl");
        std::fs::write(
            &src,
            concat!(
                "{\"t\":0,\"k\":\"chat\",\"c\":\"a\"}\n",
                "{\"t\":1500,\"k\":\"chat\",\"c\":\"b\"}\n",
                "{\"t\":3000,\"k\":\"gift\",\"c\":\"c\"}\n"
            ),
        )
        .unwrap();
        let out = dir.join("clip1.jsonl");
        let count = slice_danmaku(&src, &out, 1000, Some(2500)).unwrap();
        assert_eq!(count, 1);
        let text = std::fs::read_to_string(&out).unwrap();
        assert!(text.contains("\"t\":500"));
        assert!(text.contains("\"c\":\"b\""));
        assert_eq!(slice_danmaku(&src, &out, 9000, None).unwrap(), 0);
        assert!(!out.exists(), "空片段不留 0 字节 JSONL");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn merges_danmaku_with_cumulative_offsets() {
        let dir = std::env::temp_dir().join(format!("hivecast-merge-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = dir.join("a.jsonl");
        let third = dir.join("c.jsonl");
        std::fs::write(&first, "{\"t\":100,\"k\":\"chat\",\"c\":\"a\"}\n").unwrap();
        std::fs::write(&third, "{\"t\":50,\"k\":\"chat\",\"c\":\"c\"}\n").unwrap();
        let sources = vec![
            DanmakuSource {
                jsonl: Some(first),
                duration_ms: 1_000,
            },
            DanmakuSource {
                jsonl: None,
                duration_ms: 1_000,
            },
            DanmakuSource {
                jsonl: Some(third),
                duration_ms: 2_000,
            },
        ];
        let out = dir.join("merged.mp4");
        let jsonl = merge_danmaku(&sources, &out).unwrap().unwrap();
        let text = std::fs::read_to_string(&jsonl).unwrap();
        assert!(text.contains("\"t\":100"));
        assert!(text.contains("\"t\":2050"));
        let empty = dir.join("empty.mp4");
        assert!(merge_danmaku(&[], &empty).unwrap().is_none());
        assert!(!empty.with_extension("jsonl").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn lane_prefers_free_row_then_earliest() {
        let mut free = vec![0, 5_000, 0];
        assert_eq!(pick_lane(&free, 100), 0);
        free[0] = 9_000;
        free[2] = 9_000;
        assert_eq!(pick_lane(&free, 100), 1);
    }

    async fn make_clip(path: &Path, seconds: u32) {
        let mut command = Command::new(ffmpeg::binary());
        command
            .args([
                "-hide_banner",
                "-nostdin",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x180:rate=15",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440",
                "-t",
                &seconds.to_string(),
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-f",
                "flv",
            ])
            .arg(path);
        let status = command.status().await.unwrap();
        assert!(status.success(), "生成测试片失败");
    }

    /// 真跑 ffmpeg 的端到端冒烟：合并要产出可读文件。
    /// 依赖本机 ffmpeg，默认跳过；手动跑时加 --ignored。
    #[tokio::test]
    #[ignore = "需要本机 ffmpeg"]
    async fn ffmpeg_pipeline_on_synthetic_clips() {
        let dir = std::env::temp_dir().join(format!("hivecast-post-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = dir.join("a.flv");
        let second = dir.join("b.flv");
        make_clip(&first, 3).await;
        make_clip(&second, 3).await;

        // Reserve the unnumbered names across the next minute so both FFmpeg
        // runs collide with a pre-existing manifest even across a second boundary.
        let now = crate::clock::now_secs();
        let mut sentinels = Vec::new();
        for second in now..now + 60 {
            let stamp = crate::clock::format_local_opt(second, "%Y%m%d-%H%M%S").unwrap();
            let list = dir.join(format!("合并-{stamp}.concat.txt"));
            std::fs::write(&list, b"previous manifest").unwrap();
            sentinels.push(list);
        }
        let merged = merge(&[first.clone(), second.clone()], None, None)
            .await
            .unwrap();
        let source_total = size_of(&first) + size_of(&second);
        assert_eq!(merged.kind, "merge");
        assert!(
            merged.size as f64 > source_total as f64 * 0.6,
            "合并结果偏小：{} vs {}",
            merged.size,
            source_total
        );
        assert!(Path::new(&merged.path).is_file());

        assert!(Path::new(&merged.path)
            .file_stem()
            .unwrap()
            .to_string_lossy()
            .ends_with("-1"));
        let bad = dir.join("broken.flv");
        std::fs::write(&bad, b"invalid media").unwrap();
        assert!(merge(&[first.clone(), bad, second.clone()], None, None)
            .await
            .is_err());
        // A playable output still fails validation if it falls short of the input timeline.
        assert!(merge(
            &[first, second],
            Some(MergeDurationExpectation {
                total_ms: 10_000,
                min_clip_ms: Some(3_000),
            }),
            None,
        )
        .await
        .is_err());
        assert_eq!(
            std::fs::read_dir(&dir)
                .unwrap()
                .flatten()
                .filter(|e| e.path().extension().is_some_and(|ext| ext == "mp4"))
                .count(),
            1
        );
        for list in sentinels {
            assert_eq!(std::fs::read(list).unwrap(), b"previous manifest");
        }

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn merge_outputs_never_share_a_name_in_the_same_second() {
        let dir = std::env::temp_dir().join(format!("hivecast-merge-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = dir.join("a.flv");
        let one = reserve_merge_output(&first, "20261125-010203").unwrap();
        let two = reserve_merge_output(&first, "20261125-010203").unwrap();
        assert_ne!(one, two);
        assert_eq!(one.parent(), Some(dir.as_path()));
        assert_eq!(two.parent(), Some(dir.as_path()));
        assert!(one.is_file() && two.is_file(), "占位文件必须原子创建");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    #[ignore = "需要本机 FFmpeg 和 ffprobe"]
    async fn merge_packet_check_rejects_missing_clip_or_audio() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.flv");
        let status = crate::process::background_async(ffmpeg::binary())
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=s=80x60:r=5",
                "-f",
                "lavfi",
                "-i",
                "sine",
                "-t",
                "1",
                "-c:v",
                "libx264",
                "-bf",
                "0",
                "-c:a",
                "aac",
            ])
            .arg(&source)
            .status()
            .await
            .unwrap();
        assert!(status.success());
        let sources = vec![source.clone(), source.clone()];
        let merged = merge(&sources, None, None).await.unwrap();
        let out = Path::new(&merged.path);
        verify_merge_packets(&sources, out).await.unwrap();
        assert!(verify_merge_packets(&sources, &source).await.is_err());
        let silent = dir.path().join("silent.mp4");
        let status = crate::process::background_async(ffmpeg::binary())
            .args(["-v", "error", "-i"])
            .arg(out)
            .args(["-an", "-c", "copy"])
            .arg(&silent)
            .status()
            .await
            .unwrap();
        assert!(status.success());
        assert!(verify_merge_packets(&sources, &silent).await.is_err());
    }

    #[test]
    fn only_flv_previous_tag_size_diagnostics_are_recoverable() {
        for address in ["0xabc", "00001B92D7A0"] {
            assert!(flv_packet_mismatch(&format!(
                "[flv @ {address}] Packet mismatch 17 16 1794"
            )));
        }
        for text in [
            "",
            "[concat @ 123] Impossible to open",
            "[flv @ abc] Packet mismatch",
            "[flv @ abc] Packet mismatch 17 16 1794: read error",
        ] {
            assert!(!flv_packet_mismatch(text));
        }
    }

    #[test]
    fn merge_duration_tolerance_scales_without_hiding_dropped_clips() {
        // 2 段 1 秒录像：允许 600 ms 漂移，漏掉 1 段（少 1000 ms）仍会拦住。
        let two_clips = MergeDurationExpectation {
            total_ms: 2_000,
            min_clip_ms: Some(1_000),
        };
        assert_eq!(merge_duration_tolerance_ms(2, two_clips), 600);
        assert!(!merge_duration_is_short(1_800, 2, two_clips));
        assert!(merge_duration_is_short(1_000, 2, two_clips));

        // 2 段各 10 分钟直播：允许 24 秒卡顿/音视频尾差，漏掉 1 段（少 10 分钟）拦住。
        let two_long = MergeDurationExpectation {
            total_ms: 1_200_000,
            min_clip_ms: Some(600_000),
        };
        assert_eq!(merge_duration_tolerance_ms(2, two_long), 24_000);
        assert!(!merge_duration_is_short(1_195_000, 2, two_long));
        assert!(merge_duration_is_short(600_000, 2, two_long));

        // 30 段 10 分钟真实直播（5 小时）：容差封顶 60 秒；卡顿/音视频差 30 秒放行，漏掉 1 段（600 秒）拦住。
        let thirty_clips = MergeDurationExpectation {
            total_ms: 18_000_000,
            min_clip_ms: Some(600_000),
        };
        assert_eq!(merge_duration_tolerance_ms(30, thirty_clips), 60_000);
        assert!(!merge_duration_is_short(17_970_000, 30, thirty_clips));
        assert!(merge_duration_is_short(17_400_000, 30, thirty_clips));

        // 30 段 10 分钟 + 1 条 1 秒极短尾片：1% 下限保护整场不被 1 秒短片卡死，漏掉任意 10 分钟片段仍拦住。
        let mixed_long_and_tiny = MergeDurationExpectation {
            total_ms: 18_001_000,
            min_clip_ms: Some(1_000),
        };
        assert_eq!(merge_duration_tolerance_ms(31, mixed_long_and_tiny), 60_000);
        assert!(!merge_duration_is_short(
            17_993_000,
            31,
            mixed_long_and_tiny
        ));
        assert!(merge_duration_is_short(17_401_000, 31, mixed_long_and_tiny));

        // 61 段 1 秒短录像：容差受最短段 60% 与总时长 1% 共同约束（610 ms），漏掉 1 秒片段仍会拦住。
        let short_many = MergeDurationExpectation {
            total_ms: 61_000,
            min_clip_ms: Some(1_000),
        };
        assert_eq!(merge_duration_tolerance_ms(61, short_many), 610);
        assert!(!merge_duration_is_short(60_500, 61, short_many));
        assert!(merge_duration_is_short(60_000, 61, short_many));
    }

    #[test]
    fn writes_ass_for_sample_danmaku() {
        let dir = std::env::temp_dir().join(format!("hivecast-ass-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("demo.jsonl");
        std::fs::write(
            &file,
            r#"{"t":1200,"k":"chat","u":"小明","c":"哈哈哈","col":16711680}
{"t":9000,"k":"chat","u":"小红","c":"{\\move(0,0)} 注入","col":0}
{"t":2000,"k":"gift","u":"小刚","c":"赠送 辣条 ×3","col":16776960}
{"t":3000,"k":"super_chat","u":"小蓝","c":"[30 元] 加油","col":123456}
{"t":4000,"k":"guard","u":"小绿","c":"开通了 舰长 × 1","col":123456}
{"t":5000,"k":"chat","u":"小黄","c":"顶部固定","col":0,"p":"top"}
{"t":5200,"k":"chat","u":"小紫","c":"底部固定","col":0,"p":"bottom"}
"#,
        )
        .unwrap();
        let result = danmaku_to_ass(&file).unwrap();
        let text = std::fs::read_to_string(&result.path).unwrap();
        assert!(text.contains("Dialogue: 0,0:00:01.20"));
        assert!(
            text.contains(&format!("Style: Danmaku,{},", danmaku_font())),
            "ASS 必须声明当前平台可用的中文字体"
        );
        assert!(text.contains("&H000000FF&"));
        assert!(text.contains("｛"));
        assert!(!text.contains("{\\move(0,0)}"));
        // 礼物走固定公告：居中、an8 顶部对齐，不带 move。
        assert!(text.contains("\\an8\\pos(640,"));
        assert!(text.contains("小刚：赠送 辣条 ×3"));
        // 聊天固定弹幕：顶部 y=20、底部 y=646（720-20-54），同样居中并停留 5 秒。
        assert!(
            text.contains("\\an8\\pos(640,20)"),
            "顶部固定弹幕必须定位到顶部"
        );
        assert!(
            text.contains("\\an8\\pos(640,646)"),
            "底部固定弹幕必须定位到底部"
        );
        assert!(text.contains("[30 元] 加油"), "SC 不能丢");
        assert!(text.contains("开通了 舰长 × 1"), "舰长不能丢");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn sc_wrap_avoids_leading_punctuation() {
        // 宽度刚好把逗号推到行首，折行时必须让标点悬挂在上一行。
        let lines = wrap_sc_text(
            "从常规赛一路看到现在，今天这场真的值回票价，继续加油！",
            19.0,
            400.0,
        );
        assert!(lines.len() >= 2);
        for line in &lines {
            let first = line.chars().next().unwrap_or(' ');
            assert!(
                !SC_CLOSING_PUNCT.contains(&first),
                "行首不能出现标点：{line}"
            );
            let last = line.chars().last().unwrap_or(' ');
            assert!(
                !SC_OPENING_PUNCT.contains(&last),
                "行尾不能出现左括号/左引号：{line}"
            );
        }
    }

    #[test]
    fn writes_super_chat_card_with_platform_colours() {
        let dir = std::env::temp_dir().join(format!("hivecast-sc-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sc.jsonl");
        std::fs::write(
            &file,
            r##"{"t":1000,"k":"super_chat","u":"小蓝","c":"[30 元] 这波操作可以","col":0,"sc":{"price":30,"message":"这波操作可以","backgroundColor":"#2EA7E0","backgroundColorStart":"#FF0000","backgroundColorEnd":"#00FF00","backgroundBottomColor":"#1D7FBD","backgroundPriceColor":"#FFFFFF","messageFontColor":"#FFFFFF","nameColor":"#FFFFFF"}}"##,
        )
        .unwrap();
        let result = danmaku_to_ass(&file).unwrap();
        let text = std::fs::read_to_string(&result.path).unwrap();
        assert!(text.contains("Style: SuperChat,"), "必须声明 SC 样式");
        assert!(text.contains(r"\p1"), "卡片背景必须用矢量绘制");
        assert!(text.contains("这波操作可以"));
        assert!(text.contains("小蓝"));
        assert!(text.contains("¥30"));
        // #1D7FBD 在 ASS 里是 BGR 顺序。
        assert!(text.contains("&H00BD7F1D&"));
        // 顶栏只用 backgroundColor 纯色，Web 端不消费 start/end。
        assert!(
            text.contains("&H00E0A72E&"),
            "SC 顶栏必须使用 backgroundColor"
        );
        assert!(!text.contains("&H000000FF&"), "不能把红色 start 画到顶栏");
        assert!(!text.contains("&H0000FF00&"), "不能把绿色 end 画到顶栏");
        std::fs::remove_dir_all(&dir).ok();
    }
}
