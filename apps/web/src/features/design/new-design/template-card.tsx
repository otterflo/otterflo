import type { BrandKit, Preset, Template } from "@otterflo/design";
import { Add01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useMemo } from "react";
import { templateSizes, thumbnailLayout, type ThumbnailRect } from "./thumbnails";

/*
 * A template card (W111): a drawing of the template's artboards at their presets' proportions,
 * in the kit's colors, then its name and what it holds. The selected card has a line in the main color
 * and a check.
 */

/** The thumbnail's drawing area: the 189px card's 100px preview, less 14px around. */
const BOX = { width: 161, height: 72 };

export interface SketchColors {
  primary: string;
  accent: string;
  text: string;
  background: string;
}

const FALLBACK: SketchColors = { primary: "#4338CA", accent: "#34D399", text: "#14142B", background: "#FFFFFF" };

/** The kit's role colors for drawing, Acme-like ones where the kit has none. */
export function sketchColors(kit: BrandKit | null): SketchColors {
  const role = (name: keyof SketchColors) => kit?.colors.find((color) => color.role === name)?.value;
  return {
    primary: role("primary") ?? kit?.colors[0]?.value ?? FALLBACK.primary,
    accent: role("accent") ?? kit?.colors.find((color) => !color.role)?.value ?? FALLBACK.accent,
    text: role("text") ?? FALLBACK.text,
    background: role("background") ?? FALLBACK.background,
  };
}

const tint = (color: string) => `color-mix(in oklab, ${color} 10%, #FFFFFF)`;

/** One artboard, sketched: a filled post, a light page with a title bar, a tinted story. */
function Sketch({ rect, colors, variant }: { rect: ThumbnailRect; colors: SketchColors; variant: number }) {
  const detailed = Math.min(rect.width, rect.height) >= 10;
  const bar = Math.max(2, Math.round(Math.min(rect.width, rect.height) * 0.08));
  const pad = Math.max(2, Math.round(Math.min(rect.width, rect.height) * 0.1));
  const kinds = [
    { fill: colors.primary, line: null as string | null, mark: colors.accent, align: "end" },
    { fill: colors.background, line: "#D9DCE8", mark: colors.text, align: "center" },
    { fill: tint(colors.primary), line: "#D9DCE8", mark: colors.accent, align: "end-center" },
  ] as const;
  const kind = kinds[variant % kinds.length]!;
  return (
    <div
      className="absolute flex rounded-[3px]"
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        background: kind.fill,
        boxShadow: kind.line ? `inset 0 0 0 1px ${kind.line}` : undefined,
        padding: pad,
        alignItems: kind.align === "center" ? "center" : "flex-end",
        justifyContent: kind.align === "end-center" ? "center" : "flex-start",
      }}
    >
      {detailed ? (
        <div
          className="shrink-0"
          style={{
            width: Math.max(4, Math.round(rect.width * (kind.align === "end-center" ? 0.5 : 0.45))),
            height: kind.align === "end-center" ? Math.max(bar, Math.round(rect.height * 0.18)) : bar,
            borderRadius: kind.align === "end-center" ? "3px 3px 0 0" : 2,
            background: kind.mark,
          }}
        />
      ) : null}
    </div>
  );
}

/** The drawing of a template's artboards. */
export function TemplateThumbnail({ template, presets, kit }: { template: Template; presets: readonly Preset[]; kit: BrandKit | null }) {
  const layout = useMemo(() => thumbnailLayout(templateSizes(template.presets, presets), BOX), [template.presets, presets]);
  const colors = sketchColors(kit);
  if (template.id === "blank") {
    return (
      <div className="flex size-14 items-center justify-center rounded-[3px] border-[1.5px] border-dashed border-border-focus">
        <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
      </div>
    );
  }
  return (
    <div className="relative shrink-0" style={{ width: BOX.width, height: BOX.height }}>
      {layout.rects.map((rect) => (
        // One artboard draws as a page; several start with a filled post.
        <Sketch key={rect.index} rect={rect} colors={colors} variant={layout.rects.length === 1 ? 1 : rect.index} />
      ))}
    </div>
  );
}

export function TemplateCard({
  template,
  presets,
  kit,
  selected,
  onSelect,
  onConfirm,
}: {
  template: Template;
  presets: readonly Preset[];
  kit: BrandKit | null;
  selected: boolean;
  onSelect: () => void;
  /** A double click picks the template and creates the design. */
  onConfirm: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      data-template={template.id}
      onClick={onSelect}
      onDoubleClick={onConfirm}
      className={cn(
        "group/template relative flex min-w-0 flex-col overflow-hidden rounded-lg text-left outline-none",
        // Its line lies over the picture, which reaches the card's edge.
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:transition-shadow",
        selected
          ? "after:shadow-[inset_0_0_0_1.5px_var(--primary)] focus-visible:after:shadow-[inset_0_0_0_1.5px_var(--primary-hover)]"
          : "after:shadow-[inset_0_0_0_1px_var(--line-raised)] hover:after:shadow-[inset_0_0_0_1px_var(--border-focus)] focus-visible:after:shadow-[inset_0_0_0_1px_var(--border-focus)]",
      )}
    >
      <div className={cn("flex h-[100px] shrink-0 items-center justify-center overflow-hidden", selected ? "bg-primary/8 group-focus-visible/template:bg-primary/14" : "bg-muted")}>
        <TemplateThumbnail template={template} presets={presets} kit={kit} />
      </div>
      <div className="flex flex-col gap-px px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{template.name}</span>
          {selected ? (
            <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden className="shrink-0">
              <circle cx="12" cy="12" r="9" fill="var(--primary)" />
              <path d="M8 12.5L10.8 15L16 9.5" fill="none" stroke="var(--primary-foreground)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
        </div>
        <span className="truncate text-2xs text-muted-foreground">{template.description}</span>
      </div>
    </button>
  );
}
