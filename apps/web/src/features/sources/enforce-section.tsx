import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { usePageKey } from "@/lib/page-keys";
import { setupScriptQuery, useTestSource, useUpdateSource, type Source, type SourceRules } from "./api";
import { queryErrorText } from "./errors";
import { COLUMN, CopyButton } from "./source-bits";

/** So many lines of the script show. The whole of it is copied. */
const PREVIEW = 12;

const many = (count: number, one: string, more: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;

/** How the database's own roles stand, in words. Nothing while they are off: that they are optional says it. */
export function enforcementState(source: Pick<Source, "enforcement" | "status" | "statusMessage">): { label: string; tone: TagTone } {
  if (source.enforcement !== "database") return { label: "Optional", tone: "gray" };
  if (source.status === "untested") return { label: "Not checked", tone: "gray" };
  if (/out of date/.test(source.statusMessage ?? "")) return { label: "Out of date", tone: "red" };
  return source.status === "ready" || source.status === "warning" ? { label: "In place", tone: "green" } : { label: "Not run", tone: "red" };
}

/**
 * The same rules a second time, in the database itself: read-only roles and masked views, from a script its
 * owner runs. Optional, because Otterflo checks every query either way.
 */
export function EnforceSection({ source, rules }: { source: Source; rules: SourceRules }) {
  const { workspace } = useActiveWorkspace();
  const id = useId();
  const update = useUpdateSource(workspace.id);
  const test = useTestSource(workspace.id);
  const on = source.enforcement === "database";
  const [asked, setAsked] = useState(false);
  const open = on || asked;
  const script = useQuery({ ...setupScriptQuery(source.id), enabled: open && rules.tables.length > 0 });
  const checkKey = usePageKey("mod+r");
  const state = enforcementState(source);
  const roles = rules.audiences.length + 1;
  const views = roles * rules.tables.filter((table) => table.schema === (source.schemas[0] ?? "public")).length;
  const lines = script.data ? script.data.trimEnd().split("\n") : [];
  const more = lines.length - PREVIEW;

  const turn = (next: boolean) =>
    update.mutate(
      { sourceId: source.id, enforcement: next ? "database" : "checker" },
      {
        onSuccess: () => toast.success(next ? "On. Run the script, then check." : "The database’s own roles are off"),
        onError: (error) => toast.error("Couldn’t change it", { description: queryErrorText(error) }),
      },
    );

  return (
    <section aria-labelledby={`${id}-title`} className={COLUMN}>
      <div className="flex items-center gap-3">
        <SectionTitle id={`${id}-title`} note={<Tag tone={state.tone}>{state.label}</Tag>} className="min-w-0 flex-1">
          Enforce in the database
        </SectionTitle>
        <Switch aria-labelledby={`${id}-title`} aria-describedby={`${id}-note`} checked={on} disabled={update.isPending} onCheckedChange={turn} />
      </div>
      <p id={`${id}-note`} className="max-w-[640px] text-sm text-muted-foreground">
        Each view also gets a read-only role and masked views of its own in the database, under Otterflo’s own check of every query. Turning this on or off means the connection has to be checked again.
      </p>
      {open ? (
        <div className="mt-3 overflow-hidden rounded-xl border border-line-raised bg-background">
          <div className="flex min-h-11 items-center gap-2 border-b border-line-subtle py-1.5 pr-2 pl-4">
            <span className="min-w-0 flex-1 truncate text-sm">otterflo-setup.sql</span>
            <span className="shrink-0 text-xs text-muted-foreground @max-[620px]/page:hidden">
              {many(roles, "role", "roles")}, {many(views, "view", "views")}
              {script.data ? `, ${many(lines.length, "line", "lines")}` : ""}
            </span>
            {script.data ? <CopyButton text={script.data} what="script" shortcut="shift+mod+c" /> : null}
          </div>
          {script.data ? (
            <pre tabIndex={0} aria-label="The script" className="max-h-72 overflow-auto px-4 py-3 font-mono text-[12px] leading-[18px] text-foreground outline-none focus-visible:bg-accent">
              {lines.slice(0, PREVIEW).join("\n")}
              {more > 0 ? <span className="text-muted-foreground">{`\n-- ${many(more, "more line", "more lines")}: copy the whole script`}</span> : null}
            </pre>
          ) : (
            <p className="px-4 py-3 text-sm text-muted-foreground">{script.isError ? queryErrorText(script.error) : "Writing the script"}</p>
          )}
          <div className="flex min-h-11 items-center gap-2 border-t border-line-subtle py-1.5 pr-2 pl-4">
            <span role="status" className="min-w-0 flex-1 text-xs text-muted-foreground">
              {test.data?.source.id === source.id ? (test.data.check.message ?? "Checked. It is in place.") : "Its owner runs it once, and again after the rules change."}
            </span>
            {script.isError ? (
              <Button variant="outline" size="sm" onClick={() => void script.refetch()}>
                Try again
              </Button>
            ) : null}
            <Button variant="outline" size="sm" shortcut={checkKey} loading={test.isPending} onClick={() => test.mutate(source.id, { onError: (error) => toast.error("The check didn’t run", { description: queryErrorText(error) }) })}>
              Check
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAsked(true)} className="mt-1 rounded-sm text-sm text-link outline-none hover:underline focus-visible:underline">
          See the script
        </button>
      )}
    </section>
  );
}
