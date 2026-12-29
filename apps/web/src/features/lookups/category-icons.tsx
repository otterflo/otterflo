import type { CSSProperties, ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { pageInk } from "@/lib/page-ink";

/*
 * Each lookup category's own two-tone icon on its own tint: drawn on the 24 grid with a light fill and a darker line of one hue. An inactive category is
 * drawn in grays. A category the screens don't know yet gets a plain one.
 */

interface Tone {
  /** The tile behind the icon. */
  tint: string;
  /** The icon's light fill. */
  fill: string;
  /** Its line. */
  ink: string;
}

const TONES: Record<string, Tone> = {
  search_seo: { tint: "#EAF1FE", fill: "#C9DBFC", ink: "#1559E8" },
  social: { tint: "#F1EDFF", fill: "#DCD2FF", ink: "#6D4AE8" },
  lead_gen: { tint: "#E3F5F3", fill: "#BFE8E2", ink: "#0F766E" },
  news: { tint: "#EEF1F5", fill: "#D5DCE6", ink: "#334155" },
  ecommerce: { tint: "#FFF4E0", fill: "#FDDFAE", ink: "#B45309" },
  travel: { tint: "#E5F4FB", fill: "#C2E5F6", ink: "#0369A1" },
  finance: { tint: "#E8F6EE", fill: "#BFE6CD", ink: "#15803D" },
  jobs: { tint: "#F7EFE8", fill: "#EBD7C3", ink: "#8A5A2B" },
  government: { tint: "#FDECEF", fill: "#F8CCD5", ink: "#BE123C" },
};

const OFF: Tone = { tint: "var(--subtle)", fill: "var(--meter-track)", ink: "var(--line-number)" };
const PLAIN: Tone = TONES.news!;

/** A category's colors. In dark its line is lighter, on a fill and a tile that are washes of it. */
export function categoryTone(id: string, off = false): Tone {
  if (off) return OFF;
  const { tint, fill, ink } = TONES[id] ?? PLAIN;
  const line = pageInk(ink);
  const wash = (light: string, share: number) => `light-dark(${light}, color-mix(in srgb, ${line} ${share}%, transparent))`;
  return { tint: wash(tint, 16), fill: wash(fill, 32), ink: line };
}

type Draw = (tone: Tone, stroke: number) => ReactNode;

const DRAWINGS: Record<string, Draw> = {
  search_seo: ({ fill, ink }, w) => (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" fill={fill} stroke={ink} strokeWidth={w} />
      <path d="M15.5 15.5L20 20" fill="none" stroke={ink} strokeWidth={w + 0.3} strokeLinecap="round" />
      <path d="M8 12.5v-1.5M10.5 12.5v-4M13 12.5V10" fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" />
    </>
  ),
  social: ({ fill, ink }, w) => (
    <>
      <path d="M9 7V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1v3l-3-3" fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 10a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H8l-3 3v-3a2 2 0 0 1-2-2z" fill={fill} stroke={ink} strokeWidth={w} strokeLinejoin="round" />
      <path d="M9 16l-2-2a1.3 1.3 0 0 1 2-1.6 1.3 1.3 0 0 1 2 1.6z" fill={ink} />
    </>
  ),
  lead_gen: ({ fill, ink }, w) => (
    <>
      <rect x="2.5" y="5" width="14" height="14" rx="2.5" fill={fill} stroke={ink} strokeWidth={w} />
      <circle cx="9.5" cy="10.5" r="2.3" fill="none" stroke={ink} strokeWidth={w} />
      <path d="M6 16.5a3.5 3.5 0 0 1 7 0M20 8v6M17 11h6" fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" />
    </>
  ),
  news: ({ fill, ink }, w) => (
    <>
      <path d="M3 5h13v14H5a2 2 0 0 1-2-2z" fill={fill} stroke={ink} strokeWidth={w} strokeLinejoin="round" />
      <path d="M16 9h4v8a2 2 0 0 1-2 2h-2" fill="none" stroke={ink} strokeWidth={w} strokeLinejoin="round" />
      <rect x="6" y="8" width="7" height="3.5" rx="1" fill={ink} />
      <path d="M6 14.5h7M6 17h4.5" fill="none" stroke={ink} strokeWidth={w - 0.2} strokeLinecap="round" />
    </>
  ),
  ecommerce: ({ fill, ink }, w) => (
    <>
      <path d="M4.5 8h15l-1.2 12H5.7z" fill={fill} stroke={ink} strokeWidth={w} strokeLinejoin="round" />
      <path d="M9 10V6.5a3 3 0 0 1 6 0V10" fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" />
      <circle cx="9" cy="10.5" r="1" fill={ink} />
      <circle cx="15" cy="10.5" r="1" fill={ink} />
    </>
  ),
  travel: ({ fill, ink }, w) => (
    <>
      <path d="M3 10.5L21 3l-6 17-3.5-6.5z" fill={fill} stroke={ink} strokeWidth={w} strokeLinejoin="round" />
      <path d="M11.5 13.5L21 3" fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" />
      <path d="M3 20c1.5-1 3-1 4.5 0" fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" strokeDasharray="1 2.5" />
    </>
  ),
  finance: ({ fill, ink }, w) => (
    <>
      <path d="M7 4v16M12 6v13M17 3v14" fill="none" stroke={ink} strokeWidth={w - 0.2} strokeLinecap="round" />
      <rect x="5" y="8" width="4" height="7" rx="1" fill={fill} stroke={ink} strokeWidth={w - 0.2} />
      <rect x="10" y="10" width="4" height="5" rx="1" fill={ink} />
      <rect x="15" y="6" width="4" height="7" rx="1" fill={fill} stroke={ink} strokeWidth={w - 0.2} />
    </>
  ),
  jobs: ({ fill, ink }, w) => (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2.5" fill={fill} stroke={ink} strokeWidth={w} />
      <path d="M9 7V5h6v2" fill="none" stroke={ink} strokeWidth={w} strokeLinejoin="round" />
      <path d="M9 13.5l2 2 4-4" fill="none" stroke={ink} strokeWidth={w + 0.1} strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  government: ({ fill, ink }, w) => (
    <>
      <path d="M7 11a5 5 0 0 1 10 0z" fill={fill} stroke={ink} strokeWidth={w} strokeLinejoin="round" />
      <path d="M12 6V3M4 13h16M6 18v-5M10 18v-5M14 18v-5M18 18v-5M3 20.5h18" fill="none" stroke={ink} strokeWidth={w} strokeLinecap="round" />
    </>
  ),
};

const plain: Draw = ({ fill, ink }, w) => (
  <>
    <rect x="4" y="4" width="7" height="7" rx="1.5" fill={fill} stroke={ink} strokeWidth={w} />
    <rect x="13" y="4" width="7" height="7" rx="1.5" fill="none" stroke={ink} strokeWidth={w} />
    <rect x="4" y="13" width="7" height="7" rx="1.5" fill="none" stroke={ink} strokeWidth={w} />
    <rect x="13" y="13" width="7" height="7" rx="1.5" fill={fill} stroke={ink} strokeWidth={w} />
  </>
);

export function hasCategoryIcon(id: string): boolean {
  return id in DRAWINGS;
}

/** The icon alone, `size` px. */
export function CategoryIcon({ category, off = false, size = 26, strokeWidth = 1.7 }: { category: string; off?: boolean; size?: number; strokeWidth?: number }) {
  const draw = DRAWINGS[category] ?? plain;
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
      {draw(categoryTone(category, off), strokeWidth)}
    </svg>
  );
}

/** The icon on its tint, as round as an app's logo of the same size. */
export function CategoryTile({ category, off = false, size = 34, className }: { category: string; off?: boolean; size?: number; className?: string }) {
  const style: CSSProperties = { width: size, height: size, borderRadius: size / 4, backgroundColor: categoryTone(category, off).tint };
  return (
    <span aria-hidden data-slot="category-tile" data-category={category} className={cn("inline-flex shrink-0 items-center justify-center", className)} style={style}>
      <CategoryIcon category={category} off={off} size={Math.round(size * 0.64)} strokeWidth={size > 40 ? 1.6 : 1.7} />
    </span>
  );
}
