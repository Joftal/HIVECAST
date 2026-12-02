mod decode;

use crate::error::AppError;
use hivecast_ipc::EmoteFrames;
use std::sync::LazyLock;
use std::time::Duration;

const MAX_DOWNLOAD: usize = 4 * 1024 * 1024;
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
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        decode::decode(&bytes)
    })
    .await
    .map_err(|_| invalid())?
}
