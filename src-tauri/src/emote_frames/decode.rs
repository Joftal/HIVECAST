use super::invalid;
use crate::error::AppError;
use base64::Engine;
use hivecast_ipc::EmoteFrames;
use image::codecs::{gif::GifDecoder, png::PngDecoder, webp::WebPDecoder};
use image::{AnimationDecoder, ImageDecoder, ImageFormat, ImageReader, RgbaImage};
use std::io::Cursor;

const MAX_SIDE: u32 = 2048;
const MAX_FRAME_SIDE: u32 = 192;
const MAX_FRAMES: usize = 256;
const MAX_ATLAS_PIXELS: u64 = 3_000_000;

pub(super) fn decode(bytes: &[u8]) -> Result<EmoteFrames, AppError> {
    let reader = Cursor::new(bytes);
    let format = image::guess_format(bytes).map_err(|_| invalid())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(32 * 1024 * 1024);
    let mut header = ImageReader::with_format(reader.clone(), format);
    header.limits(limits.clone());
    let dimensions = header.into_dimensions().map_err(|_| invalid())?;
    limits
        .check_dimensions(dimensions.0, dimensions.1)
        .map_err(|_| invalid())?;
    match format {
        ImageFormat::Gif => {
            // GIF 缺省为零次重复。image 的 LoopCount 会把它折成无限循环。
            let repeat = gif::DecodeOptions::new()
                .read_info(reader.clone())
                .map_err(|_| invalid())?
                .repeat();
            let loops = match repeat {
                gif::Repeat::Finite(extra) => Some(u32::from(extra) + 1),
                gif::Repeat::Infinite => None,
            };
            let mut gif = GifDecoder::new(reader).map_err(|_| invalid())?;
            gif.set_limits(limits).map_err(|_| invalid())?;
            collect_frames(gif, dimensions, loops)
        }
        ImageFormat::Png => {
            let png = PngDecoder::with_limits(reader, limits).map_err(|_| invalid())?;
            let apng = png.apng().map_err(|_| invalid())?;
            let loops = total_plays(apng.loop_count());
            collect_frames(apng, dimensions, loops)
        }
        ImageFormat::WebP => {
            let mut webp = WebPDecoder::new(reader).map_err(|_| invalid())?;
            webp.set_limits(limits).map_err(|_| invalid())?;
            if webp.has_animation() {
                webp.set_background_color(image::Rgba([0, 0, 0, 0]))
                    .map_err(|_| invalid())?;
            }
            let loops = total_plays(webp.loop_count());
            collect_frames(webp, dimensions, loops)
        }
        _ => Err(invalid()),
    }
}

fn total_plays(count: image::metadata::LoopCount) -> Option<u32> {
    match count {
        image::metadata::LoopCount::Infinite => None,
        image::metadata::LoopCount::Finite(n) => Some(n.get()),
    }
}

fn collect_frames<'a>(
    decoder: impl AnimationDecoder<'a>,
    dimensions: (u32, u32),
    loops: Option<u32>,
) -> Result<EmoteFrames, AppError> {
    let (w, h) = dimensions;
    let max_dim = w.max(h).max(MAX_FRAME_SIDE);
    let width = (w * MAX_FRAME_SIDE / max_dim).max(1);
    let height = (h * MAX_FRAME_SIDE / max_dim).max(1);
    let mut durations = Vec::new();
    let mut images = Vec::new();
    for (index, frame) in decoder.into_frames().enumerate() {
        let count = index as u64 + 1;
        if index >= MAX_FRAMES
            || u64::from(w) * u64::from(h) * count > 64_000_000
            || u64::from(width) * u64::from(height) * count > MAX_ATLAS_PIXELS
        {
            return Err(invalid());
        }
        let frame = frame.map_err(|_| invalid())?;
        let (numer, denom) = frame.delay().numer_denom_ms();
        let duration = numer / denom.max(1);
        durations.push(if duration < 10 { 100 } else { duration });
        let raw = frame.into_buffer();
        let pixels = if raw.dimensions() == (width, height) {
            raw
        } else {
            image::imageops::resize(&raw, width, height, image::imageops::FilterType::Triangle)
        };
        images.push(pixels);
    }
    if images.is_empty() {
        return Err(invalid());
    }
    let columns = (images.len() as u32).isqrt().max(1);
    let rows = (images.len() as u32).div_ceil(columns);
    let mut sheet = RgbaImage::new(columns * width, rows * height);
    for (n, frame) in images.into_iter().enumerate() {
        let n = n as u32;
        image::imageops::replace(
            &mut sheet,
            &frame,
            i64::from((n % columns) * width),
            i64::from((n / columns) * height),
        );
    }
    let mut out = Cursor::new(Vec::new());
    sheet
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|_| invalid())?;
    let image = format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(out.into_inner())
    );
    Ok(EmoteFrames {
        image,
        width,
        height,
        columns,
        durations,
        loops,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use image::codecs::gif::{GifEncoder, Repeat};
    use image::{Delay, Frame, Rgba};

    #[test]
    fn gif_keeps_composited_frames_and_individual_durations() {
        let mut bytes = Vec::new();
        {
            let mut gif = GifEncoder::new(&mut bytes);
            gif.set_repeat(Repeat::Infinite).unwrap();
            for (color, ms) in [([255, 0, 0, 255], 40), ([0, 255, 0, 255], 130)] {
                let pixels = RgbaImage::from_pixel(8, 8, Rgba(color));
                gif.encode_frame(Frame::from_parts(
                    pixels,
                    0,
                    0,
                    Delay::from_numer_denom_ms(ms, 1),
                ))
                .unwrap();
            }
        }
        let frames = decode(&bytes).unwrap();
        assert_eq!(frames.durations, [40, 130]);
        assert!(frames.loops.is_none());
        let png = base64::engine::general_purpose::STANDARD
            .decode(frames.image.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        let atlas = image::load_from_memory(&png).unwrap().into_rgba8();
        assert_eq!(atlas.get_pixel(0, 0).0, [255, 0, 0, 255]);
        assert_eq!(atlas.get_pixel(0, 8).0, [0, 255, 0, 255]);
    }

    #[test]
    fn gif_without_loop_extension_plays_once() {
        for (repeat, plays) in [(None, Some(1)), (Some(Repeat::Finite(1)), Some(2))] {
            let mut bytes = Vec::new();
            let mut encoder = GifEncoder::new(&mut bytes);
            if let Some(repeat) = repeat {
                encoder.set_repeat(repeat).unwrap();
            }
            for value in [0, 255] {
                let pixels = RgbaImage::from_pixel(2, 2, Rgba([value, 0, 0, 255]));
                encoder.encode_frame(Frame::new(pixels)).unwrap();
            }
            drop(encoder);
            assert_eq!(decode(&bytes).unwrap().loops, plays);
        }
    }

    #[test]
    fn animated_webp_clears_previous_frame_to_transparent() {
        // 三个不相交的色块逐帧向右移动，前两帧均指定 dispose-to-background。
        let sheet = decode(include_bytes!("testdata/dispose.webp")).unwrap();
        let png = base64::engine::general_purpose::STANDARD
            .decode(sheet.image.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        let atlas = image::load_from_memory(&png).unwrap().into_rgba8();
        for frame in 0..3 {
            let x = frame % sheet.columns * sheet.width;
            let y = frame / sheet.columns * sheet.height + 5;
            for column in 0..3 {
                let alpha = atlas.get_pixel(x + column * 5, y).0[3];
                assert_eq!(alpha, if column == frame { 255 } else { 0 });
            }
        }
    }

    #[test]
    fn rejects_oversize_frames_and_invalid_input() {
        assert!(decode(b"not an image").is_err());
        let mut bytes = Vec::new();
        let pixels = RgbaImage::new(MAX_SIDE + 1, 1);
        GifEncoder::new(&mut bytes)
            .encode_frame(Frame::new(pixels))
            .unwrap();
        assert!(decode(&bytes).is_err());
    }
}
