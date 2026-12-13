import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Tree, TreeRow } from "@otterflo/ui/components/tree";
import { CubeIcon, HugeiconsIcon, PackageIcon, ViewIcon, ViewOffSlashIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useState } from "react";
import { assemblyTree, type AssemblyNode } from "./lib/assembly";

/*
 * Components: the model's parts as a tree, assemblies from the "/" in their names. A row selects
 * its part (Shift or ⌘ adds to the selection), an assembly selects every part in it; the eye
 * hides and shows. Hidden parts stay listed, in gray, with the closed eye.
 */

type Props = {
  names: readonly string[];
  colors: ReadonlyMap<string, string>;
  selected: readonly string[];
  hidden: readonly string[];
  onSelect(parts: string[], additive: boolean): void;
  onToggleHidden(parts: string[], hide: boolean): void;
  className?: string;
};

export function ComponentsPanel({ names, colors, selected, hidden, onSelect, onToggleHidden, className }: Props) {
  const tree = assemblyTree(names);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const selectedSet = new Set(selected);
  const hiddenSet = new Set(hidden);

  const rows: { node: AssemblyNode; depth: number }[] = [];
  const walk = (nodes: readonly AssemblyNode[], depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth });
      if (node.kind === "assembly" && !collapsed.has(node.key)) walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);

  return (
    <aside aria-label="Components" className={cn("flex w-56 max-w-full shrink-0 flex-col overflow-hidden border-r border-border bg-sidebar", className)}>
      <div className="flex h-10 shrink-0 items-center gap-1.5 px-3">
        <span className="text-sm font-semibold text-foreground">Components</span>
        <span className="text-xs text-muted-foreground tabular-nums">{names.length}</span>
      </div>
      <Tree aria-label="Components" aria-multiselectable className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
        {rows.map(({ node, depth }) => {
          const parts = node.kind === "assembly" ? node.parts : [node.name];
          const isSelected = parts.length > 0 && parts.every((part) => selectedSet.has(part));
          const isHidden = parts.every((part) => hiddenSet.has(part));
          const color = node.kind === "part" ? colors.get(node.name) : undefined;
          return (
            <TreeRow
              key={node.key}
              depth={depth}
              expanded={node.kind === "assembly" ? !collapsed.has(node.key) : undefined}
              selected={isSelected}
              icon={
                <HugeiconsIcon
                  icon={node.kind === "assembly" ? PackageIcon : CubeIcon}
                  strokeWidth={1.5}
                  aria-hidden
                  className={cn(isHidden && !isSelected && "opacity-50")}
                />
              }
              className={cn(isHidden && !isSelected && "text-muted-foreground")}
              onToggle={
                node.kind === "assembly"
                  ? () =>
                      setCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(node.key)) next.delete(node.key);
                        else next.add(node.key);
                        return next;
                      })
                  : undefined
              }
              onClick={(event: React.MouseEvent) => onSelect(parts, event.shiftKey || event.metaKey || event.ctrlKey)}
              trailing={
                isHidden ? (
                  <HugeiconsIcon icon={ViewOffSlashIcon} strokeWidth={1.5} aria-label="Hidden" className="mr-1 size-3.5 text-muted-foreground" />
                ) : color ? (
                  <span aria-hidden className="mr-1.5 size-2 rounded-full border border-foreground/15" style={{ background: color }} />
                ) : null
              }
              actions={
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={isHidden ? `Show ${node.label}` : `Hide ${node.label}`}
                        onClick={(event: React.MouseEvent) => {
                          event.stopPropagation();
                          onToggleHidden(parts, !isHidden);
                        }}
                      />
                    }
                  >
                    <HugeiconsIcon icon={isHidden ? ViewOffSlashIcon : ViewIcon} strokeWidth={1.5} />
                  </TooltipTrigger>
                  <TooltipContent>{isHidden ? "Show" : "Hide"}</TooltipContent>
                </Tooltip>
              }
            >
              <span className="truncate">{node.label}</span>
            </TreeRow>
          );
        })}
      </Tree>
    </aside>
  );
}
