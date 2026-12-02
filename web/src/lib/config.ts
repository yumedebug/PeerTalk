// シグナリング URL / ICE サーバー設定の解決。
//
// 優先順位:
//   1. VITE_SIGNALING_URL (フル URL。Pages から別ホストのバックエンドへ繋ぐ場合)
//   2. VITE_API_BASE_URL (http(s) のベース URL から ws(s)://<host>/ws を組み立て)
//   3. 同一オリジン (Vite dev server の proxy / Go サーバーが SPA を配信する場合)

export interface AppConfig {
  iceServers: RTCIceServer[];
  maxPeersPerRoom: number;
  chatMaxLength: number;
  topology: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  maxPeersPerRoom: 6,
  chatMaxLength: 2000,
  topology: "mesh",
};

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

export function getSignalingUrl(room?: string): string {
  let base: string;

  const explicit = import.meta.env.VITE_SIGNALING_URL?.trim();
  if (explicit) {
    base = explicit;
  } else {
    const apiBase = import.meta.env.VITE_API_BASE_URL?.trim();
    if (apiBase) {
      const url = new URL(apiBase);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.pathname = "/ws";
      url.search = "";
      url.hash = "";
      base = url.toString();
    } else {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      base = `${protocol}//${window.location.host}/ws`;
    }
  }

  if (room) {
    // Cloudflare Workers など、WebSocket の URL から部屋を特定する
    // シグナリング実装向けのヒント。Go サーバーは無視します。
    const url = new URL(base);
    url.searchParams.set("room", room);
    base = url.toString();
  }

  return base;
}

export function getApiBase(): string {
  const explicit = import.meta.env.VITE_API_BASE_URL?.trim();
  if (explicit) {
    return trimTrailingSlash(explicit);
  }

  const signaling = import.meta.env.VITE_SIGNALING_URL?.trim();
  if (signaling) {
    // wss://host/ws -> https://host
    const url = new URL(signaling);
    url.protocol = url.protocol === "wss:" ? "https:" : "http:";
    url.pathname = "";
    url.search = "";
    url.hash = "";
    return trimTrailingSlash(url.toString());
  }

  // 同一オリジン (Vite proxy または Go の静的配信)
  return "";
}

let cached: Promise<AppConfig> | null = null;

async function fetchConfig(): Promise<AppConfig> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${getApiBase()}/api/config`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`config request failed: ${response.status}`);
    }
    const body = (await response.json()) as Partial<AppConfig>;
    return {
      iceServers:
        Array.isArray(body.iceServers) && body.iceServers.length > 0
          ? body.iceServers
          : DEFAULT_CONFIG.iceServers,
      maxPeersPerRoom: body.maxPeersPerRoom ?? DEFAULT_CONFIG.maxPeersPerRoom,
      chatMaxLength: body.chatMaxLength ?? DEFAULT_CONFIG.chatMaxLength,
      topology: body.topology ?? DEFAULT_CONFIG.topology,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * /api/config を取得します。失敗しても STUN の既定値で動き続けるため、
 * ここでは例外を投げません (TURN 未設定のネットワークでは接続できない場合があります)。
 */
export function loadConfig(): Promise<AppConfig> {
  if (!cached) {
    cached = fetchConfig().catch((error) => {
      console.warn("PeerTalk: failed to load /api/config, using defaults", error);
      return DEFAULT_CONFIG;
    });
  }
  return cached;
}
