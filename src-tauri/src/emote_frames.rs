mod decode;

use crate::error::AppError;
use hivecast_ipc::EmoteFrames;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

const MAX_DOWNLOAD: usize = 4 * 1024 * 1024;
const CACHE_ENTRIES: usize = 64;
const CACHE_BYTES: usize = 32 * 1024 * 1024;

/// 同一表情在回放里会被反复请求。缓存的是最终帧图集（已解码），
/// 避免每次弹幕滑块变化/重绘都重新下载和解码。
static CACHE: LazyLock<Mutex<Vec<(String, EmoteFrames)>>> =
    LazyLock::new(|| Mutex::new(Vec::new()));

fn cache_get(url: &str) -> Option<EmoteFrames> {
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let index = cache.iter().position(|(key, _)| key == url)?;
    let entry = cache.remove(index);
    let frames = entry.1.clone();
    cache.push(entry);
    Some(frames)
}

fn cache_put(url: String, frames: &EmoteFrames) {
    if frames.image.len() > CACHE_BYTES {
        return;
    }
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    cache.retain(|(key, _)| key != &url);
    cache.push((url, frames.clone()));
    let mut total: usize = cache.iter().map(|(_, frames)| frames.image.len()).sum();
    while cache.len() > CACHE_ENTRIES || total > CACHE_BYTES {
        let (_, removed) = cache.remove(0);
        total = total.saturating_sub(removed.image.len());
    }
}
fn invalid() -> AppError {
    AppError::User("表情动画不可用".into())
}

/// 只读取弹幕协议允许的 B 站表情 CDN。禁止重定向，不带账号凭据。
#[tauri::command]
pub async fn danmaku_emote_frames(url: String) -> Result<EmoteFrames, AppError> {
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
    static CLIENT: LazyLock<Result<reqwest::Client, reqwest::Error>> = LazyLock::new(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(8))
            .build()
    });
    let url = crate::danmaku::bilibili_emote_url(&url).ok_or_else(invalid)?;
    let url = url::Url::parse(&url).map_err(|_| invalid())?;
    if url.port().is_some() {
        return Err(invalid());
    }
    let cache_key = url.to_string();
    if let Some(frames) = cache_get(&cache_key) {
        return Ok(frames);
    }
    let permit = SLOTS.acquire().await.map_err(|_| invalid())?;
    let mut response = CLIENT
        .as_ref()
        .map_err(|_| invalid())?
        .get(url)
        .send()
        .await
        .map_err(|_| invalid())?;
    if !response.status().is_success()
        || response
            .content_length()
            .is_some_and(|n| n > MAX_DOWNLOAD as u64)
    {
        return Err(invalid());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| invalid())? {
        if bytes.len().saturating_add(chunk.len()) > MAX_DOWNLOAD {
            return Err(invalid());
        }
        bytes.extend_from_slice(&chunk);
    }
    let frames = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        decode::decode(&bytes)
    })
    .await
    .map_err(|_| invalid())??;
    cache_put(cache_key, &frames);
    Ok(frames)
}
