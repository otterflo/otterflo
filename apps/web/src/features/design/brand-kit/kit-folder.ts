/*
 * Which folders are brand kits (contracts/design.md, "The brand kit"): the workspace's own,
 * `/General/Company/brand` (onboarding writes its logo and `colors.md` there), and any folder
 * that holds a `tokens.json`. Files shows those with a Kit view toggle (W107).
 */

/** The brand kit a design uses when its manifest names none. */
export const DEFAULT_KIT_PATH = "/General/Company/brand";

export const TOKENS_FILE = "tokens.json";
export const VOICE_FILE = "brand.md";
export const COLORS_FILE = "colors.md";

const samePath = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

/** Whether a folder is a brand kit, from its path and the names of what it holds. */
export function isBrandKitFolder(path: string, childNames: readonly string[]): boolean {
  if (samePath(path, DEFAULT_KIT_PATH)) return true;
  return childNames.some((name) => name.toLowerCase() === TOKENS_FILE);
}

/**
 * The kit a new design made in `folderPath` takes, as the API picks it (apps/api design
 * brand-kit-place.ts): the nearest `brand` folder holding tokens.json from there up to its team
 * folder (a project's own, else its teamspace's), else the workspace's own. `hasTokens` says
 * whether a folder path holds tokens.json.
 */
export function nearestKitPath(folderPath: string, hasTokens: (kitPath: string) => boolean): string {
  const segments = folderPath.split("/").filter(Boolean);
  for (let depth = segments.length; depth >= 1; depth--) {
    if (segments[depth - 1]!.toLowerCase() === "brand") continue;
    const candidate = `/${segments.slice(0, depth).join("/")}/brand`;
    if (hasTokens(candidate)) return candidate;
  }
  return DEFAULT_KIT_PATH;
}

/** The kit folder a design's manifest points at. */
export function kitPathOf(manifest: { brandKit?: string | null } | null | undefined): string {
  const named = manifest?.brandKit?.trim();
  return named ? named : DEFAULT_KIT_PATH;
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;

/**
 * The logos a kit shows: `tokens.json`'s list when it has one, else the images named like a logo
 * at the kit's top (`logo.png`) and every image in its `logos/` folder. Paths inside the kit.
 */
export function kitLogos(listed: readonly string[] | undefined, files: readonly string[]): string[] {
  if (listed && listed.length > 0) return [...listed];
  const top = files.filter((file) => !file.includes("/") && IMAGE.test(file) && /logo|mark|wordmark/i.test(file));
  const folder = files.filter((file) => /^logos\/[^/]+$/i.test(file) && IMAGE.test(file));
  return [...top, ...folder];
}

/** A path inside the kit, joined to the kit folder: `logos/mark.svg` → `/General/Company/brand/logos/mark.svg`. */
export function kitFilePath(kitPath: string, file: string): string | null {
  const parts = file.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((part) => part === "." || part === "..")) return null;
  return `${kitPath.replace(/\/+$/, "")}/${parts.join("/")}`;
}
