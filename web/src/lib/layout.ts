// 会議画面のレイアウト。Google Meet の「自動 / タイル / スポットライト /
// サイドバー」に相当するクライアント側の表示モードです。

export type LayoutMode = "auto" | "tile" | "spotlight" | "sidebar";

export interface LayoutOption {
  id: LayoutMode;
  label: string;
  description: string;
}

export const LAYOUT_OPTIONS: LayoutOption[] = [
  {
    id: "auto",
    label: "自動",
    description: "画面共有や固定した参加者を大きく表示します",
  },
  {
    id: "tile",
    label: "タイル",
    description: "全員を同じ大きさのグリッドで表示します",
  },
  {
    id: "spotlight",
    label: "スポットライト",
    description: "1 人を大きく、ほかの参加者を下に並べます",
  },
  {
    id: "sidebar",
    label: "サイドバー",
    description: "1 人を大きく、ほかの参加者を右側に並べます",
  },
];

export const DEFAULT_LAYOUT: LayoutMode = "auto";

export function isLayoutMode(value: string | null): value is LayoutMode {
  return LAYOUT_OPTIONS.some((option) => option.id === value);
}
