// Limits and fixed names from contracts/design.md.

/**
 * The ending designs had before 2026-12-03: a folder named `<name>.design` without `design.json`
 * still reads as a design until the one-time rename (contracts/design.md, "Marked by design.json").
 */
export const DESIGN_SUFFIX = ".design";
/** The manifest, at the design folder's top: the file that makes a folder a design. */
export const MANIFEST_FILE = "design.json";
/** Every artboard side by side, at the design folder's top, kept current by Otterflo. Never an artboard. */
export const INDEX_FILE = "index.html";
export const ARTBOARDS_FOLDER = "artboards";
export const ASSETS_FOLDER = "assets";
/** The brand kit when a design names none. */
export const DEFAULT_BRAND_KIT = "/General/Company/brand";
/** The kit's own file, in the kit folder. */
export const TOKENS_FILE = "tokens.json";
/** The kit's voice, in the kit folder. */
export const VOICE_FILE = "brand.md";

export const MAX_ARTBOARDS = 100;
export const MAX_ARTBOARD_ELEMENTS = 5000;
/** One artboard file. */
export const MAX_ARTBOARD_BYTES = 1024 * 1024;
export const MAX_MANIFEST_BYTES = 256 * 1024;
export const MAX_ASSET_BYTES = 20 * 1024 * 1024;
/** Gap between artboards placed side by side, in canvas px. */
export const ARTBOARD_GAP = 120;

const lower = (name: string) => name.normalize("NFC").toLowerCase();

/** Whether a file name is the manifest's: `design.json`, in any case. */
export function isManifestName(name: string): boolean {
  return lower(name) === MANIFEST_FILE;
}

/** Whether a file name is the design's `index.html`, in any case. */
export function isIndexName(name: string): boolean {
  return lower(name) === INDEX_FILE;
}

/** Whether a folder's name ends in `.design` (any case): a design made before 2026-12-03. */
export function isLegacyDesignName(name: string): boolean {
  return name.toLowerCase().endsWith(DESIGN_SUFFIX) && name.length > DESIGN_SUFFIX.length;
}

/**
 * Whether a folder is a design (contracts/design.md, "Marked by design.json"): it holds a file
 * named `design.json` (any case), or it is still named `<name>.design`.
 */
export function isDesignFolder(name: string, childFileNames: Iterable<string>): boolean {
  for (const child of childFileNames) if (isManifestName(child)) return true;
  return isLegacyDesignName(name);
}

/** A design's name as people read it: the folder's name, without a `.design` ending it may still have. */
export function designDisplayName(name: string): string {
  const trimmed = name.trim();
  return isLegacyDesignName(trimmed) ? trimmed.slice(0, -DESIGN_SUFFIX.length).trimEnd() : trimmed;
}

/** A legacy artboard file's name, `<id>.html`: what artboards were called before they were named after themselves. */
export const legacyArtboardFileName = (id: string) => `${id}.html`;

/** The artboard id in a legacy file name (`k3f9x2ab.html`), or null for any other file. */
export function artboardIdOf(fileName: string): string | null {
  const match = /^([a-z0-9]{8})\.html$/.exec(fileName);
  return match ? match[1]! : null;
}

const ASSET_NAME = /^[\p{L}\p{N} ._-]{1,128}$/u;

/** Asset names: 1 to 128 letters, digits, spaces, `.`, `_` and `-`; never `/` or `..`. */
export function isAssetName(name: string): boolean {
  return ASSET_NAME.test(name) && !name.includes("..") && name.trim() === name && name !== ".";
}

export const ASSET_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

/** The media type of an asset, by its extension, or null when assets can't be of that type. */
export function assetMediaType(name: string): string | null {
  const extension = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return ASSET_TYPES[extension] ?? null;
}

/** How an artboard refers to an asset. */
export const assetSrc = (name: string) => `../assets/${name}`;
