// Limits and fixed names from contracts/design.md.

/** A design is a folder whose name ends in `.design` (any case). */
export const DESIGN_SUFFIX = ".design";
/** The manifest, at the design folder's top. */
export const MANIFEST_FILE = "design.json";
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

/** Whether a name (or path) is a design folder's. */
export function isDesignName(name: string): boolean {
  return name.toLowerCase().endsWith(DESIGN_SUFFIX) && name.length > DESIGN_SUFFIX.length;
}

/** `artboards/<id>.html`'s file name. */
export const artboardFileName = (id: string) => `${id}.html`;

/** The artboard id in a file name (`k3f9x2ab.html`), or null for any other file. */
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
