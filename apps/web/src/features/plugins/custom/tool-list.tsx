import { cn } from "@otterflo/ui/lib/utils";
import { RULES } from "../abilities";
import { RuleChip, RuleToggle } from "../rules";
import type { Rule } from "../types";
import { isWarningRow, toolLabel, toolLine } from "./tools";
import type { McpServerTool, McpTool } from "./types";

/** A tool as a row shows it: Check server's, or a server's own (with who sees it). */
export type ToolRowData = McpTool & Partial<Pick<McpServerTool, "seenBy" | "rule">>;

/**
 * A server's tools (P21, P22): one row each, its name in mono and its description under it, what
 * it does (Reads, Changes, Deletes) or New / Changed while it waits, and its rule as the four
 * segments. A changed or suspicious tool's row is amber and says why. People who don't manage the
 * rules see the rule as a chip.
 */
export function ToolList({
  tools,
  rules,
  canManage,
  busy = false,
  onPick,
  label = "Tools",
}: {
  tools: readonly ToolRowData[];
  rules: Readonly<Record<string, Rule>>;
  canManage: boolean;
  busy?: boolean;
  onPick: (tool: ToolRowData, rule: Rule) => void;
  label?: string;
}) {
  return (
    <ul aria-label={label} className="flex flex-col overflow-hidden rounded-[10px] border border-border bg-background">
      {tools.map((tool) => {
        const kind = toolLabel(tool);
        const warning = isWarningRow(tool);
        const rule = rules[tool.name] ?? "off";
        const line = toolLine(tool);
        return (
          <li
            key={tool.name}
            data-tool={tool.name}
            data-state={tool.state ?? "active"}
            className={cn("flex min-h-14 shrink-0 items-center gap-3 border-b border-border px-3.5 py-2 last:border-b-0", warning && "bg-warning/8")}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-2">
                <span title={tool.title ?? tool.name} className="truncate font-mono text-[13px] leading-5 text-foreground">
                  {tool.name}
                </span>
                {tool.seenBy === "some" ? (
                  <span title="Only some people’s sign-ins show this tool" className="shrink-0 rounded-[4px] bg-subtle px-[5px] text-2xs leading-4 font-medium text-muted-foreground">
                    Some people
                  </span>
                ) : null}
              </span>
              {line ? <span className={cn("line-clamp-2 text-[12px] leading-4", warning ? "text-warning" : "text-muted-foreground")}>{line}</span> : null}
            </span>
            <span
              className={cn(
                "hidden w-[72px] shrink-0 text-[12px] leading-4 @lg:block",
                kind.tone === "primary" ? "font-medium text-primary" : kind.tone === "warning" ? "font-medium text-warning" : "text-muted-foreground",
              )}
            >
              {kind.text}
            </span>
            {canManage ? (
              <RuleToggle value={rule} takes={RULES} label={tool.title || tool.name} disabled={busy} onPick={(next) => onPick(tool, next)} />
            ) : (
              <RuleChip rule={rule} className="h-5.5 px-1.5" />
            )}
          </li>
        );
      })}
    </ul>
  );
}
