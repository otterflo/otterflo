// A design's checks before it is approved (contracts/design.md, "Design requests", "Checks"): the
// brand kit's warnings and the preset sizes. They warn and never block. Framework-free.
import { type BrandKit, type BrandWarning, checkBrand, type ParsedArtboard, PRESETS } from '@otterflo/design';

export interface Size {
  width: number | null;
  height: number | null;
}

export interface SizeMismatch {
  artboard: string;
  name: string | null;
  preset: string;
  expected: Size;
  actual: Size;
}

export interface ArtboardChecks {
  brand: { warnings: number; byArtboard: Array<{ artboard: string; name: string | null; warnings: BrandWarning[] }> };
  sizes: { ok: number; total: number; mismatches: SizeMismatch[] };
}

/**
 * The brand warnings of each artboard (none without a kit), and how many artboards made from a
 * preset still have its size. An artboard without a preset, or with one `PRESETS` doesn't know,
 * isn't counted; a height that hugs its content (`auto`) matches any.
 */
export function designChecks(artboards: ReadonlyArray<{ id: string; tree: ParsedArtboard }>, kit: BrandKit | null): ArtboardChecks {
  const byArtboard = artboards.map(({ id, tree }) => ({ artboard: id, name: tree.name, warnings: kit ? checkBrand(tree, kit) : [] }));
  const mismatches: SizeMismatch[] = [];
  let total = 0;
  for (const { id, tree } of artboards) {
    const preset = tree.preset && Object.hasOwn(PRESETS, tree.preset) ? PRESETS[tree.preset] : undefined;
    if (!preset) continue;
    total += 1;
    if (tree.width !== preset.width || (tree.height !== null && tree.height !== preset.height)) {
      mismatches.push({
        artboard: id,
        name: tree.name,
        preset: preset.id,
        expected: { width: preset.width, height: preset.height },
        actual: { width: tree.width, height: tree.height },
      });
    }
  }
  return {
    brand: { warnings: byArtboard.reduce((sum, item) => sum + item.warnings.length, 0), byArtboard },
    sizes: { ok: total - mismatches.length, total, mismatches },
  };
}
