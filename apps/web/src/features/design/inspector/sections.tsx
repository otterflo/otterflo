import type { BrandKit, ParsedNode } from "@otterflo/design";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Kbd } from "@otterflo/ui/components/kbd";
import {
  ArrowDown01Icon,
  ArrowDown02Icon,
  ArrowRight02Icon,
  HugeiconsIcon,
  Leaf01Icon,
  RadiusIcon,
  TextFontIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { DesignApi, InspectorSection } from "../extensions";
import { isAutoLayout } from "../layers/layer-tree";
import { BrandChip, ColorRow, NumberField, RemoveIcon, Section, SectionButton } from "./fields";
import { selectedLayer, setStyles, type Selected } from "./selected";
import {
  brandVariable,
  colorLabel,
  colorVar,
  fontLabel,
  fontVar,
  paddingOf,
  paddingStyles,
  pxNumber,
  sizeMode,
  sizeValue,
  type SizeMode,
} from "./style-values";

/*
 * The canvas's own inspector sections (W105), in the order extensions.ts gives them: position
 * and size 10, auto layout 20, fill 30, stroke 40, radius 50, typography 60, brand kit 70.
 */

const one = (api: DesignApi) => selectedLayer(api) !== null;
const editable = (api: DesignApi) => !api.readOnly;

// Position and size ---------------------------------------------------------------------------

function PositionSection({ api }: { api: DesignApi }) {
  const selected = selectedLayer(api);
  if (!selected) return null;
  const { node, artboard, root } = selected;
  const box = api.measure(artboard.id, node.oid);
  const absolute = node.styles.position === "absolute";
  const readOnly = !editable(api);

  let x: number | null = box?.x ?? null;
  let y: number | null = box?.y ?? null;
  let setX: ((value: number) => void) | null = null;
  let setY: ((value: number) => void) | null = null;
  if (root) {
    x = artboard.tree.x;
    y = artboard.tree.y;
    setX = (value) => api.apply(artboard.id, [{ op: "attrs", oid: node.oid, attrs: { x: Math.round(value) } }]);
    setY = (value) => api.apply(artboard.id, [{ op: "attrs", oid: node.oid, attrs: { y: Math.round(value) } }]);
  } else if (absolute) {
    x = pxNumber(node.styles.left) ?? x;
    y = pxNumber(node.styles.top) ?? y;
    setX = (value) => setStyles(api, selected, { left: `${Math.round(value)}px`, right: null });
    setY = (value) => setStyles(api, selected, { top: `${Math.round(value)}px`, bottom: null });
  }

  const side = (property: "width" | "height", measured: number | null) => {
    const mode = sizeMode(node.styles[property]);
    return (
      <NumberField
        label={property === "width" ? "W" : "H"}
        value={measured}
        min={1}
        disabled={readOnly}
        onCommit={(value) => setStyles(api, selected, { [property]: `${Math.round(value)}px` })}
        suffix={
          <SizeModeMenu
            mode={mode}
            disabled={readOnly}
            allowFill={!root}
            onChange={(next) => setStyles(api, selected, { [property]: sizeValue(next, measured ?? 100) })}
          />
        }
      />
    );
  };

  return (
    <Section title="Position and size">
      <div className="flex gap-2">
        <NumberField label="X" value={x === null ? null : Math.round(x)} disabled={readOnly || !setX} onCommit={(value) => setX?.(value)} />
        <NumberField label="Y" value={y === null ? null : Math.round(y)} disabled={readOnly || !setY} onCommit={(value) => setY?.(value)} />
      </div>
      <div className="flex gap-2">
        {side("width", box ? Math.round(box.width) : null)}
        {side("height", box ? Math.round(box.height) : null)}
      </div>
    </Section>
  );
}

const MODE_LABEL: Record<SizeMode, string> = { fixed: "Fixed", hug: "Hug", fill: "Fill" };

function SizeModeMenu({ mode, onChange, disabled, allowFill }: { mode: SizeMode; onChange: (mode: SizeMode) => void; disabled?: boolean; allowFill: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        render={<button type="button" className="shrink-0 rounded-[4px] px-0.5 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground" />}
      >
        {MODE_LABEL[mode]}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-32">
        <DropdownMenuRadioGroup value={mode} onValueChange={(value) => onChange(value as SizeMode)}>
          <DropdownMenuRadioItem value="fixed">Fixed</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="hug">Hug</DropdownMenuRadioItem>
          {allowFill ? <DropdownMenuRadioItem value="fill">Fill</DropdownMenuRadioItem> : null}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Auto layout ---------------------------------------------------------------------------------

const ALIGN = ["flex-start", "center", "flex-end"] as const;

function alignIndex(value: string | undefined): number {
  if (value === "center") return 1;
  if (value === "flex-end" || value === "end") return 2;
  return 0;
}

/** Turns auto layout on (a column, as Paper starts one) or off. */
export function autoLayoutStyles(node: Pick<ParsedNode, "styles">): Record<string, string | null> {
  if (isAutoLayout(node)) return { display: null, "flex-direction": null, gap: null, "justify-content": null, "align-items": null };
  return { display: "flex", "flex-direction": "column", gap: "0px" };
}

function LayoutSection({ api }: { api: DesignApi }) {
  const selected = selectedLayer(api);
  if (!selected) return null;
  const { node } = selected;
  const readOnly = !editable(api);
  const on = isAutoLayout(node);
  const toggle = () => setStyles(api, selected, autoLayoutStyles(node));
  const aside = readOnly ? null : on ? (
    <SectionButton label="Remove auto layout" icon={RemoveIcon} onClick={toggle} />
  ) : (
    <span className="flex items-center gap-1">
      <Kbd keys="shift+a" variant="quiet" size="sm" />
      <SectionButton label="Add auto layout" onClick={toggle} />
    </span>
  );
  if (!on) return <Section title="Auto layout" aside={aside} />;

  const row = (node.styles["flex-direction"] ?? "row").startsWith("row");
  const gap = pxNumber(node.styles.gap ?? node.styles["column-gap"] ?? node.styles["row-gap"]) ?? 0;
  const justify = alignIndex(node.styles["justify-content"]);
  const align = alignIndex(node.styles["align-items"]);
  // The grid's columns are across, rows down, whichever way the layout runs.
  const across = row ? justify : align;
  const down = row ? align : justify;
  const padding = paddingOf(node.styles);

  return (
    <Section title="Auto layout" aside={aside}>
      <div className="flex items-center gap-2">
        <div role="radiogroup" aria-label="Direction" className="flex gap-0.5 rounded-sm bg-subtle p-0.5">
          {(["row", "column"] as const).map((direction) => {
            const active = (direction === "row") === row;
            return (
              <button
                key={direction}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={direction === "row" ? "Across" : "Down"}
                disabled={readOnly}
                onClick={() => setStyles(api, selected, { "flex-direction": direction })}
                className={cn(
                  "flex h-5 w-7 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground",
                  active && "bg-segment text-foreground shadow-segment",
                )}
              >
                <HugeiconsIcon icon={direction === "row" ? ArrowRight02Icon : ArrowDown02Icon} strokeWidth={1.5} className="size-3.5" />
              </button>
            );
          })}
        </div>
        <NumberField label="Gap" value={gap} min={0} disabled={readOnly} onCommit={(value) => setStyles(api, selected, { gap: `${Math.round(value)}px`, "row-gap": null, "column-gap": null })} />
        <div role="radiogroup" aria-label="Alignment" className="grid shrink-0 grid-cols-3 gap-0.75 rounded-sm bg-subtle p-1 forced-color-adjust-none">
          {[0, 1, 2].flatMap((y) =>
            [0, 1, 2].map((x) => {
              const active = x === across && y === down;
              return (
                <button
                  key={`${x}-${y}`}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`Align ${["top", "middle", "bottom"][y]} ${["left", "center", "right"][x]}`}
                  disabled={readOnly}
                  onClick={() =>
                    setStyles(api, selected, {
                      "justify-content": ALIGN[row ? x : y],
                      "align-items": ALIGN[row ? y : x],
                    })
                  }
                  className={cn("size-1 rounded-[1px] bg-border-focus outline-none", active && "bg-primary")}
                />
              );
            }),
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <NumberField
          label="↔"
          value={padding[3] === padding[1] ? padding[1] : null}
          min={0}
          disabled={readOnly}
          onCommit={(value) => setStyles(api, selected, paddingStyles([padding[0], value, padding[2], value]))}
        />
        <NumberField
          label="↕"
          value={padding[0] === padding[2] ? padding[0] : null}
          min={0}
          disabled={readOnly}
          onCommit={(value) => setStyles(api, selected, paddingStyles([value, padding[1], value, padding[3]]))}
        />
      </div>
    </Section>
  );
}

// Fill, stroke and radius ---------------------------------------------------------------------

function fillOf(node: ParsedNode): string | null {
  return node.styles.background ?? node.styles["background-color"] ?? null;
}

function FillSection({ api }: { api: DesignApi }) {
  const selected = selectedLayer(api);
  if (!selected) return null;
  const fill = fillOf(selected.node);
  const readOnly = !editable(api);
  const kit = api.design.kit;
  const plain = fill && !/gradient|url\(/i.test(fill);
  return (
    <Section
      title="Fill"
      aside={
        readOnly ? null : fill ? (
          <SectionButton label="Remove fill" icon={RemoveIcon} onClick={() => setStyles(api, selected, { background: null, "background-color": null })} />
        ) : (
          <SectionButton label="Add fill" onClick={() => setStyles(api, selected, { background: defaultFill(kit) })} />
        )
      }
    >
      {fill ? (
        plain ? (
          <ColorRow label="Fill" value={fill} kit={kit} disabled={readOnly} onChange={(value) => setStyles(api, selected, { background: value, "background-color": null })} />
        ) : (
          <div className="flex h-6 items-center gap-2 rounded-sm bg-muted px-2 text-xs text-muted-foreground">{/url\(/i.test(fill) ? "Image" : "Gradient"}</div>
        )
      ) : null}
    </Section>
  );
}

function defaultFill(kit: BrandKit | null): string {
  const background = kit?.colors.find((color) => color.role === "background") ?? kit?.colors[0];
  return background ? colorVar(background) : "#FFFFFF";
}

/** `1px solid #E8E8EC` → width, style and color. */
export function parseBorder(value: string | undefined): { width: number; style: string; color: string } | null {
  if (!value || value === "none" || value === "0") return null;
  const parts = value.trim().split(/\s+(?![^(]*\))/);
  let width = 1;
  let style = "solid";
  let color = "currentColor";
  for (const part of parts) {
    const number = pxNumber(part);
    if (number !== null) width = number;
    else if (/^(solid|dashed|dotted|double|none)$/.test(part)) style = part;
    else color = part;
  }
  return { width, style, color };
}

function StrokeSection({ api }: { api: DesignApi }) {
  const selected = selectedLayer(api);
  if (!selected) return null;
  const border = parseBorder(selected.node.styles.border);
  const readOnly = !editable(api);
  const kit = api.design.kit;
  const write = (next: { width: number; style: string; color: string }) =>
    setStyles(api, selected, { border: `${Math.round(next.width)}px ${next.style} ${next.color}` });
  return (
    <Section
      title="Stroke"
      aside={
        readOnly ? null : border ? (
          <SectionButton label="Remove stroke" icon={RemoveIcon} onClick={() => setStyles(api, selected, { border: null })} />
        ) : (
          <SectionButton label="Add stroke" onClick={() => write({ width: 1, style: "solid", color: "#D9D9D9" })} />
        )
      }
    >
      {border ? (
        <div className="flex gap-2">
          <div className="min-w-0 flex-[2]">
            <ColorRow label="Stroke" value={border.color} kit={kit} disabled={readOnly} onChange={(color) => write({ ...border, color })} />
          </div>
          <NumberField label="px" value={border.width} min={0} disabled={readOnly} className="flex-1" onCommit={(width) => write({ ...border, width })} />
        </div>
      ) : null}
    </Section>
  );
}

function RadiusSection({ api }: { api: DesignApi }) {
  const selected = selectedLayer(api);
  if (!selected) return null;
  const value = selected.node.styles["border-radius"];
  const readOnly = !editable(api);
  const kit = api.design.kit;
  const variable = brandVariable(value);
  const kitRadius = kit?.radii.find((radius) => (variable ? variable === `radius-${radius.id}` : pxNumber(value) === radius.value)) ?? null;
  const number = kitRadius?.value ?? pxNumber(value);
  const full = number !== null && number >= 999;
  return (
    <Section
      title="Radius"
      className="flex-row items-center"
      aside={
        <div className="flex w-30 items-center gap-1">
          <NumberField
            icon={RadiusIcon}
            value={full ? null : number}
            min={0}
            disabled={readOnly}
            onCommit={(next) => setStyles(api, selected, { "border-radius": `${Math.round(next)}px` })}
            suffix={
              kit && kit.radii.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={readOnly}
                    render={<button type="button" className="shrink-0 truncate text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground" />}
                  >
                    {full ? "Full" : (kitRadius?.name ?? "Kit")}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{kit.name}</DropdownMenuLabel>
                      {kit.radii.map((radius) => (
                        <DropdownMenuItem key={radius.id} onClick={() => setStyles(api, selected, { "border-radius": `var(--brand-radius-${radius.id})` })}>
                          {radius.name}
                          <span className="ml-auto text-xs text-muted-foreground tabular-nums">{radius.value >= 999 ? "Full" : radius.value}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setStyles(api, selected, { "border-radius": null })}>None</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : full ? (
                <span className="text-2xs text-muted-foreground">Full</span>
              ) : null
            }
          />
        </div>
      }
    />
  );
}

// Typography ----------------------------------------------------------------------------------

const WEIGHTS = [300, 400, 500, 600, 700, 800];
const FAMILIES = ["Inter", "system-ui", "Georgia", "Helvetica", "Arial"];

function TypographySection({ api }: { api: DesignApi }) {
  const selected = selectedLayer(api);
  if (!selected) return null;
  const { node } = selected;
  const kit = api.design.kit;
  const readOnly = !editable(api);
  const font = fontLabel(node.styles, kit);
  const size = pxNumber(node.styles["font-size"]);
  const lineHeight = pxNumber(node.styles["line-height"]);
  const color = node.styles.color ?? "#000000";
  return (
    <Section title={<>Typography <span className="font-normal text-muted-foreground">{node.label}</span></>}>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={readOnly}
          render={
            <button
              type="button"
              className="flex h-6 w-full min-w-0 items-center gap-2 rounded-sm border border-transparent bg-muted px-2 text-left outline-none hover:border-border focus-visible:border-border-focus disabled:opacity-60"
            />
          }
        >
          <span className="shrink-0 text-[13px] leading-4 font-bold text-foreground" style={{ fontFamily: font.family }}>
            Aa
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{font.label}</span>
          {font.brand ? <BrandChip>{font.brand.name}</BrandChip> : null}
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} className="size-3 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {kit && kit.fonts.length > 0 ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>{kit.name}</DropdownMenuLabel>
              {kit.fonts.map((each) => (
                <DropdownMenuItem
                  key={each.id}
                  onClick={() => setStyles(api, selected, { "font-family": fontVar(each), ...(each.weight ? { "font-weight": String(each.weight) } : {}) })}
                >
                  <HugeiconsIcon icon={Leaf01Icon} strokeWidth={1.75} className="text-success" />
                  <span style={{ fontFamily: each.family }}>{each.family}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{each.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          ) : null}
          {kit && kit.fonts.length > 0 ? <DropdownMenuSeparator /> : null}
          <DropdownMenuGroup>
            <DropdownMenuLabel>Weight</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={node.styles["font-weight"] ?? ""} onValueChange={(value) => setStyles(api, selected, { "font-weight": String(value) })}>
              {WEIGHTS.map((weight) => (
                <DropdownMenuRadioItem key={weight} value={String(weight)}>
                  {fontLabel({ "font-weight": String(weight) }, null).label.split(" · ")[1]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Other fonts</DropdownMenuLabel>
            {FAMILIES.map((family) => (
              <DropdownMenuItem key={family} onClick={() => setStyles(api, selected, { "font-family": family })}>
                <HugeiconsIcon icon={TextFontIcon} strokeWidth={1.5} />
                <span style={{ fontFamily: family }}>{family}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="flex gap-2">
        <NumberField label="Size" icon={TextFontIcon} value={size} min={1} disabled={readOnly} onCommit={(value) => setStyles(api, selected, { "font-size": `${Math.round(value)}px` })} />
        <NumberField label="Line" value={lineHeight} min={0} disabled={readOnly} onCommit={(value) => setStyles(api, selected, { "line-height": `${Math.round(value)}px` })} />
      </div>
      <ColorRow label="Text color" value={color} kit={kit} disabled={readOnly} onChange={(value) => setStyles(api, selected, { color: value })} />
    </Section>
  );
}

// The brand kit -------------------------------------------------------------------------------

/** A kit color goes to the text's color, or to anything else's fill. */
export function swatchStyles(node: Pick<ParsedNode, "kind">, value: string): Record<string, string | null> {
  return node.kind === "text" ? { color: value } : { background: value, "background-color": null };
}

function BrandKitSection({ api }: { api: DesignApi }) {
  const kit = api.design.kit;
  const selected = selectedLayer(api);
  const readOnly = !editable(api);
  const path = api.design.kitPath;
  const current = selected ? (selected.node.kind === "text" ? selected.node.styles.color : fillOf(selected.node)) : undefined;
  const currentColor = current ? colorLabel(current, kit).color : null;
  const currentFont = selected ? fontLabel(selected.node.styles, kit).brand : null;
  return (
    <Section
      className="gap-2 border-b-0"
      title={
        <>
          <HugeiconsIcon icon={Leaf01Icon} strokeWidth={1.5} aria-hidden className="size-3.5 text-success" />
          Brand kit
        </>
      }
      aside={<span className="truncate text-xs text-muted-foreground">{kit ? "tokens.json" : path}</span>}
    >
      {!kit ? (
        <p className="text-xs text-muted-foreground">No tokens.json in {path} yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {kit.colors.map((color) => {
              const active = currentColor?.id === color.id;
              return (
                <button
                  key={color.id}
                  type="button"
                  title={`${color.name} · ${color.value}`}
                  aria-label={color.name}
                  aria-pressed={active}
                  disabled={readOnly || !selected}
                  onClick={() => selected && setStyles(api, selected, swatchStyles(selected.node, colorVar(color)))}
                  className={cn(
                    "size-5.5 shrink-0 rounded-sm shadow-[inset_0_0_0_1px_rgb(14_15_18/0.08)] outline-none disabled:cursor-default dark:shadow-[inset_0_0_0_1px_var(--border)]",
                    active && "ring-[1.5px] ring-primary ring-offset-[1.5px] ring-offset-background",
                  )}
                  style={{ background: color.value }}
                />
              );
            })}
          </div>
          {kit.fonts.length > 0 ? (
            <div className="flex gap-1.5">
              {kit.fonts.slice(0, 2).map((font) => (
                <button
                  key={font.id}
                  type="button"
                  disabled={readOnly || selected?.node.kind !== "text"}
                  onClick={() => selected && setStyles(api, selected, { "font-family": fontVar(font), ...(font.weight ? { "font-weight": String(font.weight) } : {}) })}
                  className={cn(
                    "flex h-6.5 min-w-0 flex-1 items-center gap-1.5 rounded-sm border border-border px-2 outline-none hover:bg-accent focus-visible:border-border-focus disabled:hover:bg-transparent",
                    currentFont?.id === font.id && "border-primary",
                  )}
                >
                  <span className="shrink-0 text-sm leading-4 font-semibold text-foreground" style={{ fontFamily: font.family }}>
                    Aa
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{font.family}</span>
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}
    </Section>
  );
}

const containers = new Set(["frame", "artboard"]);

export const CANVAS_SECTIONS: InspectorSection[] = [
  { id: "position", order: 10, applies: one, Component: PositionSection },
  { id: "auto-layout", order: 20, applies: (api) => containers.has(selectedLayer(api)?.node.kind ?? ""), Component: LayoutSection },
  {
    id: "fill",
    order: 30,
    applies: (api) => {
      const selected = selectedLayer(api);
      return Boolean(selected && (selected.node.kind !== "text" || fillOf(selected.node)));
    },
    Component: FillSection,
  },
  { id: "stroke", order: 40, applies: (api) => Boolean(selectedLayer(api) && selectedLayer(api)!.node.kind !== "text"), Component: StrokeSection },
  { id: "radius", order: 50, applies: (api) => Boolean(selectedLayer(api) && selectedLayer(api)!.node.kind !== "text"), Component: RadiusSection },
  { id: "typography", order: 60, applies: (api) => selectedLayer(api)?.node.kind === "text", Component: TypographySection },
  { id: "brand-kit", order: 70, applies: () => true, Component: BrandKitSection },
];

export type { Selected };
