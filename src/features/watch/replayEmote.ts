import { danmakuEmoteFrames } from "../../lib/ipc";
import type { EmoteFrames } from "../../lib/bindings/EmoteFrames";

export type ReplayEmote = {
  sheet?: {
    image: HTMLImageElement;
    metadata: Omit<EmoteFrames, "image">;
    totalMs: number;
  };
};

// 当前画布共享同一 URL 的解码结果；在飞片段单独持有引用，淘汰缓存不会中断播放。
export class ReplayEmotes {
  private entries = new Map<string, ReplayEmote>();
  private pending = 0;
  private queue: Array<[string, ReplayEmote]> = [];
  private loading = new Set<string>();
  private pixels = 0;
  private disposed = false;

  constructor(private readonly onReady: () => void) {}

  get(url: string): ReplayEmote | undefined {
    const existing = this.entries.get(url);
    if (existing) {
      // Map 的插入顺序就是 LRU 顺序；命中后移到末尾，淘汰时先删最久未用。
      this.entries.delete(url);
      this.entries.set(url, existing);
      return existing;
    }
    if (this.queue.length >= 64 || this.disposed) return;
    const entry: ReplayEmote = {};
    this.entries.set(url, entry);
    this.queue.push([url, entry]);
    this.loading.add(url);
    this.startNext();
    return entry;
  }

  private startNext() {
    if (this.pending >= 3 || this.disposed) return;
    const next = this.queue.shift();
    if (next) {
      this.pending++;
      void this.load(...next);
    }
  }

  private async load(url: string, entry: ReplayEmote) {
    try {
      const { image: src, ...metadata } = await danmakuEmoteFrames(url);
      if (this.disposed) return;
      const image = new Image();
      image.src = src;
      await image.decode();
      if (this.disposed) return;
      entry.sheet = { image, metadata, totalMs: metadata.durations.reduce((sum, ms) => sum + ms, 0) };
      this.pixels += image.naturalWidth * image.naturalHeight;
      this.onReady();
    } catch {
      // 无法下载/识别或资源超过解码预算时使用静态图片、再回退文字。
    } finally {
      this.pending--;
      this.loading.delete(url);
      this.startNext();
      for (const [key, value] of this.entries) {
        if (this.entries.size <= 64 && this.pixels <= 6_000_000) break;
        if (key === url || this.loading.has(key)) continue;
        this.entries.delete(key);
        if (value.sheet) this.pixels -= value.sheet.image.naturalWidth * value.sheet.image.naturalHeight;
      }
    }
  }

  dispose() {
    this.disposed = true;
    this.entries.clear();
    this.queue.length = 0;
    this.loading.clear();
  }
}

export function paintReplayEmote(
  ctx: CanvasRenderingContext2D, sheet: NonNullable<ReplayEmote["sheet"]>,
  age: number, x: number, y: number, width: number, height: number,
) {
  const { metadata, totalMs } = sheet;
  let time = Math.max(0, age) % totalMs;
  const last = metadata.durations.length - 1;
  let frame = 0;
  if (metadata.loops !== null && age >= totalMs * metadata.loops) {
    frame = last;
  } else {
    while (frame < last && time >= metadata.durations[frame]) {
      time -= metadata.durations[frame++];
    }
  }
  const sx = (frame % metadata.columns) * metadata.width;
  const sy = Math.floor(frame / metadata.columns) * metadata.height;
  ctx.drawImage(sheet.image, sx, sy, metadata.width, metadata.height, x, y, width, height);
}
