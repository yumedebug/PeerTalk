/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 例: wss://peertalk.example.com/ws */
  readonly VITE_SIGNALING_URL?: string;
  /** 例: https://peertalk.example.com (未指定なら同一オリジン) */
  readonly VITE_API_BASE_URL?: string;
  /** Vite の base。GitHub Pages ではビルド時に /PeerTalk/ を指定。 */
  readonly VITE_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
