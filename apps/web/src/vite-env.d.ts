/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Product API base URL (Better Auth, /v1, MCP). */
  readonly VITE_API_URL?: string;
  /** Storage service base URL, used when a storage token arrives without one. */
  readonly VITE_STORAGE_URL?: string;
  /** Where storage's `/v1/downloads/` is served on the front end's origin. Default: `/_downloads` on the page's origin. */
  readonly VITE_DOWNLOADS_URL?: string;
  /** The live view: `on` (default), `off`, or `fake` for an in-tab live server in development. */
  readonly VITE_LIVE?: string;
  /** Where "Get the Mac app" goes. Default: the latest release's DMG (features/desktop/mac-app.ts). Windows and Linux use the release addresses. */
  readonly VITE_MAC_APP_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** package.json's version (vite.config.ts `define`); undefined in unit tests. */
declare const __OTTERFLO_VERSION__: string | undefined;
