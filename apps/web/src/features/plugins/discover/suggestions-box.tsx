import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { askedQuery, nudgesQuery } from "../api";
import { isSnoozed, snoozeNudge } from "../nudges";
import { ProviderTile } from "../provider-tile";
import type { PluginCatalog } from "../types";
import { type Suggestion, suggestions } from "./suggestions";

/** How many stand there at once: the apps are what the page is for. */
const SHOWN = 2;

/** What is worth connecting now, by what this person's team folders use and what agents asked for. Nothing where that is nothing. */
export function SuggestionsBox({ catalog, onAct }: { catalog: PluginCatalog; onAct: (suggestion: Suggestion) => void }) {
  const { workspace, me } = useActiveWorkspace();
  const nudges = useQuery(nudgesQuery(workspace.id)).data;
  const asked = useQuery(askedQuery(workspace.id)).data;
  const [all, setAll] = useState(false);
  // "Not now" is kept on this device. This only draws the box again.
  const [, setHidden] = useState(0);
  const rows = suggestions({ nudges: nudges ?? [], asked: asked ?? [], catalog, role: workspace.role, viewerId: me.user.id }).filter((row) => !isSnoozed(workspace.id, row));
  if (!rows.length) return null;
  const more = rows.length - SHOWN;
  return (
    <section aria-label="Worth connecting" className="mt-5 flex flex-col rounded-xl bg-muted px-4 py-1.5">
      <ul className="flex flex-col">
        {(all ? rows : rows.slice(0, SHOWN)).map((row) => (
          <li key={`${row.teamId}:${row.provider}`} data-suggestion={row.provider} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
            <ProviderTile provider={row.provider} name={row.entry.name} group={row.entry.group} size={28} />
            <div className="min-w-0 flex-[1_1_220px]">
              <p className="text-sm font-medium wrap-anywhere">{row.title}</p>
              {row.note ? <p className="text-[12px] leading-[18px] wrap-anywhere text-muted-foreground">{row.note}</p> : null}
            </div>
            <span className="flex shrink-0 items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Not now: ${row.title}`}
                onClick={() => {
                  snoozeNudge(workspace.id, row);
                  setHidden((count) => count + 1);
                }}
              >
                Not now
              </Button>
              <Button size="sm" variant="outline" aria-label={`${row.act.label}: ${row.entry.name}`} onClick={() => onAct(row)}>
                {row.act.label}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && !all ? (
        <Button size="sm" variant="ghost" className="-ml-2 mb-1 self-start text-muted-foreground" onClick={() => setAll(true)}>
          Show {more} more
        </Button>
      ) : null}
    </section>
  );
}
