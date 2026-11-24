/**
 * Runtime settings. Everything comes from `VITE_*` variables at build time, so the same
 * static bundle works in the browser and, later, in the Tauri desktop shell.
 */

function baseUrl(value: string | undefined, fallback: string): string {
  return (value?.trim() || fallback).replace(/\/+$/, "");
}

export const env = {
  apiUrl: baseUrl(import.meta.env.VITE_API_URL, "http://localhost:4302"),
  storageUrl: baseUrl(import.meta.env.VITE_STORAGE_URL, "http://localhost:4303"),
  /** Where this front end serves storage's `/v1/downloads/` (drag a file out). Empty: `/_downloads` on the page's origin. */
  downloadsUrl: baseUrl(import.meta.env.VITE_DOWNLOADS_URL, ""),
} as const;
