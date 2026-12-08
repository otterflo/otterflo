import { AgentSparkleIcon, HugeiconsIcon, ShapesIcon } from "@otterflo/ui/lib/icons";
import type { DesignApi, InspectorSection } from "../extensions";
import { LayerIcon } from "../layers/layer-icon";
import { kindLine } from "../layers/layer-tree";
import { selectedLayer } from "./selected";

/*
 * The inspector (W105, W106): the selected layer's name and kind, then each section that applies
 * to it, the canvas's own and the plug-ins', by order. While an agent sets the layer, a line says
 * so, with the sparkle in the agent blue and the name in the text color.
 */
export function Inspector({ api, sections, agent }: { api: DesignApi; sections: readonly InspectorSection[]; agent: string | null }) {
  const selected = selectedLayer(api);
  const size = selected ? api.measure(selected.artboard.id, selected.node.oid) : null;
  const shown = sections.filter((section) => {
    try {
      return section.applies(api);
    } catch {
      return false;
    }
  });
  return (
    <aside aria-label="Inspector" className="flex w-62 shrink-0 flex-col overflow-x-hidden overflow-y-auto border-l border-border bg-background">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-3">
        {selected ? (
          <>
            <LayerIcon node={selected.node} className="size-4 shrink-0 text-primary dark:text-link" />
            <span className="truncate text-sm font-semibold text-foreground">
              {selected.oids.length > 1 ? `${selected.oids.length} layers` : selected.node.label}
            </span>
            <span className="truncate text-xs text-muted-foreground">{selected.oids.length > 1 ? "" : kindLine(selected.node, size)}</span>
          </>
        ) : (
          <>
            <HugeiconsIcon icon={ShapesIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-semibold text-foreground">{api.design.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {api.design.artboards.length === 1 ? "1 artboard" : `${api.design.artboards.length} artboards`}
            </span>
          </>
        )}
      </div>
      {agent ? (
        <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border px-3 text-xs text-foreground">
          <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-agent" />
          <span className="truncate">{agent} is setting this</span>
        </div>
      ) : null}
      {shown.map((section) => (
        <section.Component key={section.id} api={api} />
      ))}
    </aside>
  );
}
