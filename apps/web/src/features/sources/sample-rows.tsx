import { useId } from "react";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import type { Audience, RulesTable } from "./api";
import { AudienceSquares } from "./rule-controls";
import { columnKey, restName, sampleRows, seenByAudience, type RulesDraft } from "./rules";
import { COLUMN, LEVEL_LABELS } from "./source-bits";

/** Over so many columns the map says no names: nobody could read them. */
const NAMED_COLUMNS = 12;

/** One made-up row of a table as each view gets it, with what isn't saved yet. `map` adds a small square for each column over it. */
export function SampleRows({ table, draft, audiences, teams, map }: { table: RulesTable; draft: RulesDraft; audiences: readonly Audience[]; teams: readonly Team[]; map: boolean }) {
  const title = useId();
  const rows = sampleRows(table, draft, audiences);
  const shown = new Set(rows.flatMap(({ parts }) => parts.map(({ column }) => column)));
  const changed = table.columns.some((column) => draft[columnKey({ schema: table.schema, table: table.name, column: column.name })]);
  return (
    <section aria-labelledby={title} className={COLUMN}>
      <SectionTitle id={title}>A row, as each view gets it</SectionTitle>
      <p className="text-sm wrap-anywhere text-muted-foreground">
        {shown.size > 0 ? `Made-up values for ${listed(table.columns.map(({ name }) => name).filter((name) => shown.has(name)))}${changed ? ", with your changes" : ""}.` : `No view has a column of ${table.name}.`}
      </p>
      {map ? <ColumnMap table={table} draft={draft} audiences={audiences} teams={teams} /> : null}
      {shown.size > 0 ? (
        <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-6 gap-y-2 px-1 pt-3 text-sm">
          {rows.map(({ audienceId, parts }) => (
            <div key={audienceId ?? "everyone"} className="contents">
              <dt className="max-w-44 truncate">
                <Who audience={audiences.find((audience) => audience.id === audienceId) ?? null} rest={restName(audiences)} teams={teams} />
              </dt>
              <dd className="min-w-0 wrap-anywhere">
                {parts.length === 0 ? <span className="text-muted-foreground">Nothing</span> : null}
                {parts.map(({ column, text, masked }, index) => (
                  <span key={column}>
                    {index > 0 ? <span className="text-muted-foreground"> · </span> : null}
                    <span title={masked ? `${column}, masked` : column} className={cn(masked && "text-tint-foreground")}>
                      {text}
                    </span>
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

/** "email, phone and tax_id". */
const listed = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

function Who({ audience, rest, teams }: { audience: Audience | null; rest: string; teams: readonly Team[] }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <AudienceSquares audience={audience} teams={teams} />
      <span className="min-w-0 truncate">{audience?.name ?? rest}</span>
    </span>
  );
}

/** The whole table at a glance: a square for each column, for each view. */
function ColumnMap({ table, draft, audiences, teams }: { table: RulesTable; draft: RulesDraft; audiences: readonly Audience[]; teams: readonly Team[] }) {
  return (
    <div className="flex flex-col gap-1.5 px-1 pt-3">
      {table.columns.length <= NAMED_COLUMNS ? (
        <div aria-hidden className="flex gap-[3px] pl-[152px] text-[12px] leading-4 text-muted-foreground">
          {table.columns.map((column) => (
            <span key={column.name} title={column.name} className="min-w-0 flex-1 truncate text-center">
              {column.name}
            </span>
          ))}
        </div>
      ) : null}
      {seenByAudience(table, draft, audiences).map(({ audienceId, levels }) => {
        const audience = audiences.find((each) => each.id === audienceId) ?? null;
        const count = (level: (typeof levels)[number]) => levels.filter((each) => each === level).length;
        return (
          <div key={audienceId ?? "everyone"} role="img" aria-label={`${audience?.name ?? restName(audiences)}: ${count("visible")} visible, ${count("masked")} masked, ${count("hidden")} hidden`} className="flex items-center gap-[3px] text-sm">
            <span className="w-[149px] shrink-0 pr-3">
              <Who audience={audience} rest={restName(audiences)} teams={teams} />
            </span>
            {levels.map((level, index) => (
              <span
                key={table.columns[index]!.name}
                title={`${table.columns[index]!.name}: ${LEVEL_LABELS[level]}`}
                className={cn(
                  "h-5 min-w-0 flex-1 rounded-[4px]",
                  level === "visible" && "bg-chart-1",
                  level === "masked" && "border border-tint-foreground bg-tint",
                  level === "hidden" && "border border-dashed border-border-focus",
                )}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}
