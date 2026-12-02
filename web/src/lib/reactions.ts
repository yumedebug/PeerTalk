// クライアントが送れるリアクション。
// Go 版 (server/internal/signaling/messages.go) と
// Workers 版 (web/worker/index.ts) の許可リストと揃えること。
export const REACTIONS = ["👍", "🎉", "👏", "❤️", "😂", "😮", "🙌", "🔥"] as const;

export type ReactionEmoji = (typeof REACTIONS)[number];
