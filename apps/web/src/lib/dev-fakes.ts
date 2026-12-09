/**
 * Local fakes for API routes that haven't landed yet, in development only: the screens talk to a
 * fake behind their typed client while the API is being built. Switched on per feature with
 * `localStorage["otterflo.dev.fakes"] = "memory,skills"` (any separator), or `?fakes=memory,skills`
 * once, which stores it. Production builds never read this: every caller checks
 * `import.meta.env.DEV` first, so the fakes are left out of the bundle.
 */

const KEY = "otterflo.dev.fakes";

export type DevFake = "memory" | "skills";

function stored(): string {
  try {
    const fromUrl = new URLSearchParams(globalThis.location?.search ?? "").get("fakes");
    if (fromUrl !== null) globalThis.localStorage?.setItem(KEY, fromUrl);
    return globalThis.localStorage?.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

/** Whether the fake for `feature` is on. */
export function devFake(feature: DevFake): boolean {
  return stored()
    .split(/[\s,;]+/)
    .includes(feature);
}
