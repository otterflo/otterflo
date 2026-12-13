// @otterflo/design: the shared core of Design (contracts/design.md, "@otterflo/design"). The
// product API runs it on Node and the web app in the browser; both parse with parse5.

export type {
  ApplyOpsResult,
  Binding,
  BindingFormat,
  BindingRefresh,
  BindingResult,
  BindingShape,
  BrandColor,
  BrandColorRole,
  BrandFont,
  BrandKit,
  BrandRadius,
  BrandWarning,
  DesignKindName,
  DesignManifest,
  DesignOp,
  LayerKind,
  MadeTemplate,
  ParsedArtboard,
  ParsedChild,
  ParsedNode,
  ParsedText,
  Preset,
  Removal,
  Template,
  TemplateArtboard,
} from "./types.js";

export { ARTBOARD_ID_PATTERN, BINDING_ID_PATTERN, ELEMENT_ID_PATTERN, isArtboardId, isBindingId, isElementId, newId } from "./ids.js";
export {
  ARTBOARD_GAP,
  ARTBOARDS_FOLDER,
  ASSET_TYPES,
  ASSETS_FOLDER,
  DEFAULT_BRAND_KIT,
  DESIGN_SUFFIX,
  INDEX_FILE,
  MANIFEST_FILE,
  MAX_ARTBOARD_BYTES,
  MAX_ARTBOARD_ELEMENTS,
  MAX_ARTBOARDS,
  MAX_ASSET_BYTES,
  MAX_MANIFEST_BYTES,
  TOKENS_FILE,
  VOICE_FILE,
  artboardIdOf,
  assetMediaType,
  assetSrc,
  designDisplayName,
  isAssetName,
  isDesignFolder,
  isIndexName,
  isLegacyDesignName,
  isManifestName,
  legacyArtboardFileName,
} from "./limits.js";
export {
  type ArtboardFileRef,
  type ArtboardFilesPlan,
  type ArtboardNaming,
  artboardFileNameOf,
  artboardSlug,
  derivedArtboardId,
  freeArtboardFileName,
  isArtboardFileName,
  planArtboardFiles,
  type ResolvedArtboardFile,
  type ResolveOptions,
  resolveArtboardFiles,
  rootIdOf,
} from "./files.js";
export { assetsFromTop, designIndexHtml, INDEX_NOTE, type IndexArtboard, type IndexPageInput } from "./index-page.js";
export { ALLOWED_PROPERTIES, assetUrl, checkDeclaration, propertyName } from "./css.js";
export { parseArtboard, sanitizeArtboard, type SanitizeOptions } from "./sanitize.js";
export { serializeArtboard, serializeNode } from "./serialize.js";
export { applyOps, applyOpsToTree, DesignOpError } from "./ops.js";
export { DESIGN_KINDS, emptyManifest, kindManifest, manifestKind, mergeManifest, parseManifest, serializeManifest } from "./manifest.js";
export { brandCss, type BrandCssOptions, checkBrand, colorsIn, fontStack, normalizeColor, parseTokens, roleColors } from "./brand.js";
export { kitLogo, makeArtboard, makeTemplate, PRESETS, TEMPLATES } from "./templates.js";
// Live data as HTML (contracts/design.md, "Live data"), from src/bindings (the renderer's builder's).
export { fillBindings } from "./bindings/fill-bindings.js";
export { escapeHtml, formatValue, MASK_DOTS, numberOf, renderBinding } from "./bindings/render-binding.js";
