import { MATERIALS, type MaterialId, type ParamsFile } from "@otterflo/cad";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Slider } from "@otterflo/ui/components/slider";
import { Switch } from "@otterflo/ui/components/switch";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { cn } from "@otterflo/ui/lib/utils";
import { useId } from "react";
import { partLabel } from "./lib/assembly";
import type { Box } from "./lib/geometry";
import { formatMass } from "./lib/materials";
import type { ParamValue } from "./lib/params-edit";
import { ParamField } from "./param-field";
import type { SectionAxis } from "./viewport/scene";

/*
 * The inspector, right of the canvas (the founder's mock): what's selected, the Dimensions
 * (params.json's parameters), the Material with the estimated mass, and Inspect (a section cut and
 * the exploded view). Read-only people see the values with the fields off.
 */

export type InspectorProps = {
  designName: string;
  /** Every part's name, in the model's order. */
  parts: readonly string[];
  selected: readonly string[];
  /** For "Solid", or "Open mesh" when a part isn't closed. */
  openParts: ReadonlySet<string>;
  params: ParamsFile;
  values: Record<string, ParamValue>;
  onParam(name: string, value: ParamValue): void;
  material: MaterialId | null;
  colors: ReadonlyMap<string, string>;
  onMaterial(id: MaterialId): void;
  massGrams: number | null;
  section: { axis: SectionAxis; position: number } | null;
  sectionRange: Box | null;
  onSection(section: { axis: SectionAxis; position: number } | null): void;
  exploded: boolean;
  canExplode: boolean;
  onExploded(on: boolean): void;
  canEdit: boolean;
  className?: string;
};

function SectionBlock({ title, aside, children, className }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("flex flex-col gap-1 border-b border-border px-4 py-3.5 last:border-b-0", className)}>
      <div className="flex h-6 items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {aside ? <span className="text-sm text-muted-foreground">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

function SwitchRow({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  const id = useId();
  return (
    <div className="flex h-8 items-center justify-between gap-3">
      <label htmlFor={id} className={cn("text-sm text-foreground", disabled && "text-muted-foreground")}>
        {label}
      </label>
      <Switch size="sm" id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className="data-disabled:cursor-not-allowed data-disabled:opacity-50" />
    </div>
  );
}

const AXES: SectionAxis[] = ["x", "y", "z"];
const AXIS_INDEX: Record<SectionAxis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

function middleOf(range: Box | null, axis: SectionAxis): number {
  if (!range) return 0;
  const i = AXIS_INDEX[axis];
  return Number(((range.min[i] + range.max[i]) / 2).toFixed(2));
}

export function CadInspector(props: InspectorProps) {
  const { selected, parts } = props;
  const one = selected.length === 1 ? selected[0]! : null;
  const index = one ? parts.indexOf(one) : -1;
  const kind = one && props.openParts.has(one) ? "Open mesh" : "Solid";
  const names = Object.keys(props.params);
  const allMm = names.every((name) => {
    const spec = props.params[name]!;
    return typeof spec.value !== "number" || !spec.unit || spec.unit === "mm";
  });
  const range = props.sectionRange;
  const section = props.section;
  const axisIndex = section ? AXIS_INDEX[section.axis] : 0;

  return (
    <aside aria-label="Inspector" className={cn("flex w-68 max-w-full shrink-0 flex-col overflow-x-hidden overflow-y-auto border-l border-border bg-background", props.className)}>
      <section aria-label="Selection" className="flex flex-col gap-0.5 border-b border-border px-4 pt-3.5 pb-4">
        <span className="text-sm text-muted-foreground">{one ? "Selected body" : selected.length > 1 ? "Selected bodies" : "Model"}</span>
        <span className="truncate text-md font-semibold text-foreground">
          {one ? partLabel(one) : selected.length > 1 ? `${selected.length} bodies` : props.designName}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {one ? `${kind} · ${index + 1} of ${parts.length}` : parts.length === 1 ? "1 body" : `${parts.length} bodies`}
        </span>
      </section>

      {names.length ? (
        <SectionBlock title="Dimensions" aside={allMm ? "mm" : undefined}>
          {names.map((name) => (
            <ParamField key={name} name={name} spec={props.params[name]!} value={props.values[name] ?? props.params[name]!.value} disabled={!props.canEdit} onChange={(value) => props.onParam(name, value)} />
          ))}
        </SectionBlock>
      ) : null}

      <SectionBlock title="Material">
        <Select value={props.material ?? ""} disabled={!props.canEdit} onValueChange={(next) => next && props.onMaterial(next as MaterialId)}>
          <SelectTrigger className="w-full" aria-label={one ? `Material of ${partLabel(one)}` : selected.length ? "Material of the selected bodies" : "Material of every body"}>
            {one && props.colors.get(one) ? <span aria-hidden className="size-4 shrink-0 rounded-full border border-foreground/15" style={{ background: props.colors.get(one) }} /> : null}
            <SelectValue placeholder="Mixed">{props.material ? MATERIALS.find((material) => material.id === props.material)?.label : "Mixed"}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {MATERIALS.map((material) => (
              <SelectItem key={material.id} value={material.id}>
                {material.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="pt-1 text-xs text-muted-foreground tabular-nums">
          {props.massGrams === null ? "Estimated mass —" : `Estimated mass ${formatMass(props.massGrams)}`}
          {!selected.length && parts.length > 1 ? " in all" : ""}
        </span>
      </SectionBlock>

      <SectionBlock title="Inspect">
        <SwitchRow
          label="Section view"
          checked={section !== null}
          disabled={!range}
          onChange={(on) => props.onSection(on ? { axis: "x", position: middleOf(range, "x") } : null)}
        />
        {section && range ? (
          <div className="flex flex-col gap-2 pb-1">
            <Tabs value={section.axis} onValueChange={(axis) => props.onSection({ axis: axis as SectionAxis, position: middleOf(range, axis as SectionAxis) })}>
              <TabsList size="sm" className="w-full" aria-label="Cut across">
                {AXES.map((axis) => (
                  <TabsTrigger key={axis} value={axis} className="flex-1">
                    {axis.toUpperCase()}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <div className="flex items-center gap-3">
              <Slider
                min={range.min[axisIndex]}
                max={range.max[axisIndex]}
                step={0.1}
                value={section.position}
                onValueChange={(value) => props.onSection({ axis: section.axis, position: Array.isArray(value) ? value[0]! : (value as number) })}
                getAriaLabel={() => `Cut position on ${section.axis.toUpperCase()}`}
              />
              <span className="w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{section.position.toFixed(1)} mm</span>
            </div>
          </div>
        ) : null}
        <SwitchRow label="Exploded view" checked={props.exploded} disabled={!props.canExplode} onChange={props.onExploded} />
      </SectionBlock>
    </aside>
  );
}
