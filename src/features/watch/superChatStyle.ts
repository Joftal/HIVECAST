/**
 * B 站醒目留言（SC）的经典价格档配色。
 *
 * 设计语言对齐 blivechat / blive.chat/stylegen 的 classic（YouTube 式）价格档：
 * 顶栏用深一档的颜色，正文用浅一档的颜色；浅色档配深色字，深色档配白字。
 * 这里不读取平台下发的 background_color / face 等字段：平台样式只保留在
 * JSONL 里做数据兼容，Canvas 与 ASS 统一使用这套可预测的经典配色。
 */
export type SuperChatTier = {
  /** 进入该档的最低价格（元）。 */
  min: number;
  /** 顶栏背景。 */
  headerBg: string;
  /** 正文背景。 */
  contentBg: string;
  /** 顶栏用户名/金额颜色。 */
  headerFg: string;
  /** 顶栏用户名颜色（通常比金额淡）。 */
  authorFg: string;
  /** 正文颜色。 */
  contentFg: string;
  /** 滚动弹幕正文颜色；比正文背景更亮，保证叠在视频上可读。 */
  scrollFg: string;
  /** 滚动弹幕金额徽标背景。 */
  badgeBg: string;
  /** 滚动弹幕金额徽标文字。 */
  badgeFg: string;
};

/**
 * 价格档与 blivechat 的 classic 配置一致：
 * 0 / 0.01 / 14 / 35 / 70 / 140 / 350 / 700 元。
 *
 * B 站 SC 最低 30 元，因此 30 元落在青色档、50 元青绿档、100 元琥珀档、
 * 500 元玫红档、1000 元及以上红色档；与 B 站平台配色无关，但金额越高越醒目。
 */
export const SUPER_CHAT_TIERS: readonly SuperChatTier[] = [
  {
    min: 0,
    headerBg: "#99ECFF",
    contentBg: "#99ECFF",
    headerFg: "#000000",
    authorFg: "rgba(0,0,0,.70)",
    contentFg: "#000000",
    scrollFg: "#B3F4FF",
    badgeBg: "#99ECFF",
    badgeFg: "#000000",
  },
  {
    min: 0.01,
    headerBg: "#1565C0",
    contentBg: "#1E88E5",
    headerFg: "#FFFFFF",
    authorFg: "rgba(255,255,255,.70)",
    contentFg: "#FFFFFF",
    scrollFg: "#64B5F6",
    badgeBg: "#1565C0",
    badgeFg: "#FFFFFF",
  },
  {
    min: 14,
    headerBg: "#00B8D4",
    contentBg: "#00E5FF",
    headerFg: "#000000",
    authorFg: "rgba(0,0,0,.70)",
    contentFg: "#000000",
    scrollFg: "#18FFFF",
    badgeBg: "#00B8D4",
    badgeFg: "#000000",
  },
  {
    min: 35,
    headerBg: "#00BFA5",
    contentBg: "#1DE9B6",
    headerFg: "#000000",
    authorFg: "rgba(0,0,0,.54)",
    contentFg: "#000000",
    scrollFg: "#64FFDA",
    badgeBg: "#00BFA5",
    badgeFg: "#000000",
  },
  {
    min: 70,
    headerBg: "#FFB300",
    contentBg: "#FFCA28",
    headerFg: "rgba(0,0,0,.87)",
    authorFg: "rgba(0,0,0,.54)",
    contentFg: "rgba(0,0,0,.87)",
    scrollFg: "#FFD54F",
    badgeBg: "#FFB300",
    badgeFg: "rgba(0,0,0,.87)",
  },
  {
    min: 140,
    headerBg: "#E65100",
    contentBg: "#F57C00",
    headerFg: "rgba(255,255,255,.87)",
    authorFg: "rgba(255,255,255,.70)",
    contentFg: "rgba(255,255,255,.87)",
    scrollFg: "#FFB74D",
    badgeBg: "#E65100",
    badgeFg: "rgba(255,255,255,.87)",
  },
  {
    min: 350,
    headerBg: "#C2185B",
    contentBg: "#E91E63",
    headerFg: "#FFFFFF",
    authorFg: "rgba(255,255,255,.70)",
    contentFg: "#FFFFFF",
    scrollFg: "#F06292",
    badgeBg: "#C2185B",
    badgeFg: "#FFFFFF",
  },
  {
    min: 700,
    headerBg: "#D00000",
    contentBg: "#E62117",
    headerFg: "#FFFFFF",
    authorFg: "rgba(255,255,255,.70)",
    contentFg: "#FFFFFF",
    scrollFg: "#EF5350",
    badgeBg: "#D00000",
    badgeFg: "#FFFFFF",
  },
];

/** 按金额取价格档；非法/负数按 0 处理，保证总有可绘制的颜色。 */
export function superChatTier(price: number): SuperChatTier {
  const value = Number.isFinite(price) ? Math.max(0, price) : 0;
  let tier = SUPER_CHAT_TIERS[0];
  for (const candidate of SUPER_CHAT_TIERS) {
    if (value + Number.EPSILON >= candidate.min) tier = candidate;
    else break;
  }
  return tier;
}
