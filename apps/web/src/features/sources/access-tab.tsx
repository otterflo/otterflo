import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RadioGroup, RadioGroupItem } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { usePageKey } from "@/lib/page-keys";
import { useTestSource, useUpdateSource, type NewColumnsPolicy, type Source, type SourceCheck } from "./api";
import { checkRows, checksSummary, connectionInput, formatConnection, parseConnectionString } from "./connect";
import { ConnectionField } from "./connection-form";
import { queryErrorText, savedCheck } from "./errors";
import { runnerCheckRows } from "./runner-source";
import { ServedByRunner } from "./runner-source-bits";
import { CheckList } from "./source-bits";

/**
 * How Otterflo gets to a database, for owners and admins: its connection or the runner that has it, the checks
 * of that, and what new columns get. Its team folder is at the page's title, its name and removing it in ···.
 */
export function AccessTab({ source }: { source: Source }) {
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <Connection source={source} />
      <Checks source={source} />
      <NewColumns source={source} />
    </div>
  );
}

function Connection({ source }: { source: Source }) {
  const { workspace } = useActiveWorkspace();
  const title = useId();
  const form = useRef<HTMLFormElement>(null);
  const save = usePageKey("mod+s", form);
  const update = useUpdateSource(workspace.id);
  const saved = { connection: source.connection ? formatConnection(source.connection) : "", schemas: source.schemas.join(", ") };
  // Only what was typed: a field nobody has touched follows what someone else saves.
  const [typed, setTyped] = useState<{ connection?: string; schemas?: string }>({});
  const [problem, setProblem] = useState<{ field: "connection" | "schemas" | null; words: string } | null>(null);
  const { connection, schemas } = { ...saved, ...typed };
  const schemaList = schemas
    .split(",")
    .map((schema) => schema.trim())
    .filter(Boolean);
  const changed = connection !== saved.connection || schemaList.join(", ") !== saved.schemas;
  const type = (part: typeof typed) => {
    setTyped((previous) => ({ ...previous, ...part }));
    setProblem(null);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!changed || update.isPending) return;
    // With a runner only the schemas are Otterflo's to change: the rest is in the runner's sources file.
    const parsed = source.runner ? null : parseConnectionString(connection);
    if (parsed && "problem" in parsed) return setProblem({ field: "connection", words: parsed.problem });
    if (schemaList.length === 0 || schemaList.length > 10) return setProblem({ field: "schemas", words: "List one to ten schemas, separated by commas." });
    try {
      await update.mutateAsync({ sourceId: source.id, schemas: schemaList, ...(parsed ? { connection: connectionInput(parsed) } : {}) });
      setTyped({});
      toast.success("Saved. Check the connection before anyone uses it.");
    } catch (error) {
      setProblem({ field: null, words: queryErrorText(error) });
    }
  }

  return (
    <section aria-labelledby={title}>
      <SectionTitle id={title}>Connection</SectionTitle>
      <form ref={form} noValidate className="flex flex-col gap-4 pt-1.5" onSubmit={(event) => void submit(event)}>
        {source.runner ? (
          <ServedByRunner source={source} />
        ) : (
          <Field>
            <FieldLabel htmlFor="access-connection">Connection string</FieldLabel>
            <ConnectionField id="access-connection" value={connection} onChange={(next) => type({ connection: next })} invalid={problem?.field === "connection"} />
            {problem?.field === "connection" ? <FieldError className="wrap-anywhere">{problem.words}</FieldError> : null}
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="access-schemas">Schemas</FieldLabel>
          <Input id="access-schemas" value={schemas} spellCheck={false} autoComplete="off" placeholder="public" aria-invalid={problem?.field === "schemas" || undefined} onChange={(event) => type({ schemas: event.target.value })} />
          <FieldDescription>
            {source.enforcement === "database" ? "One, while the database enforces the rules itself: its views are made from it." : "Up to ten, separated by commas, in the order they are searched."}
          </FieldDescription>
          {problem?.field === "schemas" ? <FieldError className="wrap-anywhere">{problem.words}</FieldError> : null}
        </Field>
        {problem && !problem.field ? <FieldError className="wrap-anywhere">{problem.words}</FieldError> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="submit" variant="outline" disabled={!changed} loading={update.isPending} shortcut={save}>
            Save
          </Button>
          {changed ? <span className="text-xs text-muted-foreground">Nobody can use it then until it is checked again.</span> : null}
        </div>
      </form>
    </section>
  );
}

function Checks({ source }: { source: Source }) {
  const { workspace } = useActiveWorkspace();
  const title = useId();
  const test = useTestSource(workspace.id);
  const checkKey = usePageKey("mod+r");
  const [last, setLast] = useState<SourceCheck | null>(null);
  const check = last && last.status !== "untested" && last.status === source.status ? last : savedCheck(source);
  const context = { schemas: source.schemas, enforcement: source.enforcement, running: test.isPending };
  // Behind a runner its login and its address are in the runner's sources file, not here.
  const rows = source.runner
    ? runnerCheckRows(check, { ...context, runnerName: source.runner.name, sourceId: source.id, user: "Its login" })
    : checkRows(check, { ...context, user: source.connection?.user ?? "the login" });
  return (
    <section aria-labelledby={title}>
      <SectionTitle
        id={title}
        note={checksSummary(rows)}
        action={
          <Button
            variant="outline"
            size="sm"
            shortcut={checkKey}
            loading={test.isPending}
            onClick={() =>
              test.mutate(source.id, {
                onSuccess: (answer) => setLast(answer.check),
                onError: (error) => toast.error("The check didn’t run", { description: queryErrorText(error) }),
              })
            }
          >
            {source.status === "untested" ? "Check" : "Check again"}
          </Button>
        }
      >
        Checks
      </SectionTitle>
      <div className="pt-1.5">
        <CheckList rows={rows} />
      </div>
    </section>
  );
}

const POLICIES: ReadonlyArray<{ value: NewColumnsPolicy; label: string; note: string }> = [
  { value: "recommended", label: "Follow the recommended rules", note: "Secrets are hidden from everyone. Personal data is masked for your audiences and hidden from everyone else. The rest is visible." },
  { value: "hidden", label: "Hidden until someone sets them", note: "Nobody sees a new column until it has a rule." },
];

/** What columns get that appear in the database later. Those with a rule keep theirs. */
function NewColumns({ source }: { source: Source }) {
  const { workspace } = useActiveWorkspace();
  const id = useId();
  const update = useUpdateSource(workspace.id);
  const pick = (next: NewColumnsPolicy) =>
    update.mutate(
      { sourceId: source.id, newColumns: next },
      {
        onSuccess: () => toast.success(next === "recommended" ? "New columns follow the recommended rules" : "New columns stay hidden until someone sets them"),
        onError: (error) => toast.error("Couldn’t change it", { description: queryErrorText(error) }),
      },
    );
  return (
    <section aria-labelledby={`${id}-title`}>
      <SectionTitle id={`${id}-title`}>New columns</SectionTitle>
      <p id={`${id}-note`} className="text-sm text-muted-foreground">
        For columns that appear in the database later. Owners and admins get them in their Inbox either way.
      </p>
      <RadioGroup aria-labelledby={`${id}-title`} aria-describedby={`${id}-note`} value={source.newColumns ?? "hidden"} disabled={update.isPending} onValueChange={(next) => pick(next as NewColumnsPolicy)} className="gap-3 pt-3">
        {POLICIES.map(({ value, label, note }) => (
          <label key={value} className="flex cursor-default items-start gap-3">
            <RadioGroupItem value={value} className="mt-0.5" />
            <span className="flex min-w-0 flex-col">
              <span className="text-sm text-foreground">{label}</span>
              <span className="text-xs text-muted-foreground">{note}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
    </section>
  );
}
