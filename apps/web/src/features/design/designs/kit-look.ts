import type { BrandKit } from "@otterflo/design";
import { normalizeColor } from "../brand-kit/colors";
import { isLightColor, takesDarkText, weightName } from "../brand-kit/labels";

/*
 * What a brand kit's picture shows of it (./kit-tile.tsx), from its tokens. Plain, for the tests.
 */

export interface KitSwatch {
  name: string;
  color: string;
  /** Dark letters read better on it. */
  darkText: boolean;
  /** So light that it needs a line around it on white. */
  light: boolean;
}

export interface KitLook {
  name: string;
  main: KitSwatch;
  /** What its text is written in, and the dark ground a logo can stand on. */
  ink: string;
  swatches: KitSwatch[];
  /** The family of its headings; null for a kit without fonts. */
  family: string | null;
  /** The words beside "Aa": the family, then the other family it has, or the weights of the one. */
  letters: string[];
}

const MOST_SWATCHES = 5;
const MOST_LETTERS = 3;
const NO_COLOR = "#6B7280";
const DARK = "#14142B";

const swatch = (name: string, color: string): KitSwatch => ({ name, color, darkText: takesDarkText(color), light: isLightColor(color) });

export function kitLook(kit: BrandKit): KitLook {
  // A color written in a way the app can't read is left out: a wrong one would be worse.
  const colors = kit.colors.flatMap((each) => {
    const color = normalizeColor(each.value);
    return color ? [{ ...each, color }] : [];
  });
  const role = (name: string) => colors.find((each) => each.role === name);
  const main = role("primary") ?? colors[0];
  const text = role("text")?.color;
  const heading = kit.fonts.find((font) => font.id === "display") ?? kit.fonts[0];
  const others = [...new Set(kit.fonts.map((font) => font.family).filter((family) => family !== heading?.family))];
  const weights = [...new Set(kit.fonts.map((font) => font.weight ?? 400))].sort((a, b) => b - a).map(weightName);
  return {
    name: kit.name,
    main: swatch(main?.name ?? "", main?.color ?? NO_COLOR),
    ink: text && !takesDarkText(text) ? text : DARK,
    swatches: colors.slice(0, MOST_SWATCHES).map((each) => swatch(each.name, each.color)),
    family: heading?.family ?? null,
    letters: heading ? [heading.family, ...(others.length ? others : weights)].slice(0, MOST_LETTERS) : [],
  };
}

/** The room for the name, and about how wide a bold letter is for its size. */
const NAME_ROOM = 166;
const LETTER = 0.58;

/** The size the name is set in, so a long one shows whole: on one line while that is large enough, then on two. */
export function nameSize(name: string): number {
  const oneLine = NAME_ROOM / (LETTER * Math.max(1, name.length));
  return Math.min(38, oneLine >= 22 ? Math.floor(oneLine) : Math.max(12, Math.min(22, Math.floor(1.6 * oneLine))));
}

const isMark = (path: string): boolean => {
  const name = path.split("/").at(-1) ?? "";
  return /mark|icon|symbol/i.test(name) && !/wordmark/i.test(name);
};

/** The logo it shows: its mark when it has one, else its first. Null without any. */
export const kitLogo = (paths: readonly string[]): string | null => paths.find(isMark) ?? paths[0] ?? null;
