import { useId, useState } from "react";
import { Card } from "@otterflo/ui/components/card";
import { ChangedBar } from "@otterflo/ui/components/changed-bar";
import { RulePicker } from "@otterflo/ui/components/rule-picker";
import { Tag } from "@otterflo/ui/components/tag";
import { ruleWords } from "@otterflo/ui/lib/rule-words";
import { cn } from "@otterflo/ui/lib/utils";
import { SectionWord } from "../rules-card";
import type { RuleMark } from "../rule-changes";
import type { Rule } from "../types";
import { heldOf, reviewHeld, shownRule, takesOf, toolLine, toolsByKind, toolTag } from "./tools";
import type { McpServerTool, McpTool } from "./types";

/** A tool as a row shows it: one that Check server found, or one of a plugin that was added. */
export type ToolRowData = McpTool & Partial<Pick<McpServerTool, "seenBy" | "rule" | "ruleSet" | "policy">>;

export interface ToolRowsProps {
  tools: readonly ToolRowData[];
  /** Rules picked here and not saved yet. */
  picked?: Readonly<Record<string, Rule>>;
  /** Who may only read them gets words. */
  readOnly?: boolean;
  /** "Always allow" on a tool that changes things is only for who may review its tools. */
  canReview?: boolean;
  busy?: boolean;
  onPick?: (tool: ToolRowData, rule: Rule) => void;
  markOf?: (tool: ToolRowData) => RuleMark | null;
  /** All of what a tool says, for someone who has to read it. */
  whole?: boolean;
}

/**
 * A server's tools, a row each, with their rules. Its words are the server's own, and nobody has checked
 * them, so what a tool says it does stands under its name.
 */
export function ToolRows({ tools, picked = {}, readOnly = false, canReview = true, busy = false, onPick, markOf, whole = false }: ToolRowsProps) {
  return (
    <Card className="bg-transparent">
      <ul className="flex flex-col">
        {tools.map((tool) => {
          const tag = toolTag(tool);
          const line = toolLine(tool);
          const mark = markOf?.(tool);
          const label = tool.title?.trim() || tool.name;
          const isPicked = Object.hasOwn(picked, tool.name);
          return (
            <li
              key={tool.name}
              data-tool={tool.name}
              data-state={tool.state ?? "active"}
              className="relative flex min-h-[54px] flex-wrap items-center gap-x-[18px] gap-y-1 border-t border-line-subtle py-2 pr-4 pl-5 first:border-t-0"
            >
              {mark ? <ChangedBar label={mark.label} className="absolute inset-y-0 left-[7px] my-auto h-5" /> : null}
              <div className="flex min-w-0 flex-[1_1_220px] flex-col">
                <span className="flex min-w-0 items-center gap-2">
                  <span title={tool.name} className="truncate text-sm text-foreground">
                    {label}
                  </span>
                  {tag ? (
                    <Tag size="row" tone={tag.tone}>
                      {tag.label}
                    </Tag>
                  ) : null}
                  {tool.seenBy === "some" ? (
                    <Tag size="row" tone="gray" title="Only some people’s sign-ins show this tool">
                      Some people
                    </Tag>
                  ) : null}
                </span>
                {line ? (
                  <span title={whole ? undefined : line} className={cn("text-xs wrap-anywhere text-muted-foreground", !whole && "line-clamp-2")}>
                    {line}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-x-[18px]">
                {mark?.note || mark?.was ? <span className="text-xs whitespace-nowrap text-muted-foreground">{mark.note ?? `was ${ruleWords(mark.was!).label}`}</span> : null}
                <RulePicker
                  label={label}
                  value={isPicked ? picked[tool.name]! : shownRule(tool)}
                  takes={takesOf(tool, canReview)}
                  held={isPicked ? reviewHeld(tool, picked[tool.name]!) : heldOf(tool)}
                  readOnly={readOnly}
                  disabled={busy}
                  onPick={onPick && ((rule) => onPick(tool, rule))}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** How many of a kind show before "See all". Some servers bring a hundred. */
const FIRST = 8;

/** Its tools under "Reads" and "Changes". */
export function ToolGroups({ tools, all = false, ...rows }: ToolRowsProps & { /** Every one, whatever their number. */ all?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {toolsByKind(tools).map((part) => (
        <ToolGroup key={part.title} title={part.title} tools={part.tools} all={all} {...rows} />
      ))}
    </div>
  );
}

function ToolGroup({ title, tools, all, ...rows }: ToolRowsProps & { title: string; all: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const folds = !all && tools.length > FIRST + 2;
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1">
      <div className="flex min-h-8 min-w-0 items-center justify-between gap-3">
        <h3 id={id} className="min-w-0 truncate text-sm text-muted-foreground">
          {title} <span className="tabular-nums">{tools.length.toLocaleString("en-US")}</span>
        </h3>
        {folds ? (
          <SectionWord aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show less" : "See all"}
          </SectionWord>
        ) : null}
      </div>
      <ToolRows tools={folds && !open ? tools.slice(0, FIRST) : tools} {...rows} />
    </section>
  );
}
