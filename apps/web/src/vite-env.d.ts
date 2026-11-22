/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Product API base URL (Better Auth, /v1, MCP). */
  readonly VITE_API_URL?: string;
  /** Storage service base URL, used when a storage token arrives without one. */
  readonly VITE_STORAGE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
