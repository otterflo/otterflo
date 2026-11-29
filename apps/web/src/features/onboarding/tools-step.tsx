import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight02Icon, File02Icon, Globe02Icon, HugeiconsIcon, PlugSocketIcon, ScanIcon, Upload01Icon, ViewIcon, ViewOffSlashIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { mediaTypeFromName } from "@/lib/files/media-types";
import { CheckList, DatabaseTile, ReadOnlyChip } from "@/features/sources/source-bits";
import { ConnectionField } from "@/features/sources/connection-form";
import { checkRows, connectionInput, isQueryable, parseConnectionString, type ParsedConnection } from "@/features/sources/connect";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { rulesQuery, sourceQuery, type Source, type SourceRules } from "@/features/sources/api";
import { isApiError } from "@/lib/http/errors";
import { onboardingApi, onboardingStorage } from "./api";
import { chooseLevel, defaultSourceName, levelOf, maskLabel, maskSample, personalLabel, personalNote, recommendedLevel, rulesInput, type ColumnLevel, type LevelChoices } from "./database";
import { BackButton, HeadingChip, StepFooter, StepHeading } from "./frame";
import { toolNames } from "./lookup";
import { DrawnToolTile } from "./tool-tiles";
import type { DatabaseResult, OnboardingState } from "./types";

export interface ToolsDraft {
  database: { name: string; status: string } | null;
  uploads: number;
}

/**
 * W59, cut to what works without app accounts: the tools spotted on the site (read only, noted in
 * company.md), a live database with its personal columns masked, and file uploads. Import cards
 * go in `imports` once Plugins can import; until then nothing stands in for them.
 */
export function ToolsStep({
  state,
  onDraftChange,
  onDone,
  busy,
  error,
  onBack,
  imports = null,
}: {
  state: OnboardingState;
  onBack: (() => void) | null;
  onDraftChange: (draft: ToolsDraft) => void;
  /** Marks the step done or skipped (after saving the database's rules), then finishes. */
  onDone: (status: "done" | "skipped") => Promise<void>;
  busy: boolean;
  error: string | null;
  /** The import cards' place, for when Plugins can import. */
  imports?: ReactNode;
}) {
  const tools = state.company.tools.filter((tool) => state.tools.detected.includes(tool.id));
  const [database, setDatabase] = useState<DatabaseResult | null>(null);
  // After a reload, the database connected earlier comes back from the source and its rules.
  const saved = useQuery({ ...sourceQuery(state.tools.sourceId ?? ""), enabled: Boolean(state.tools.sourceId) && !database });
  const savedRules = useQuery({ ...rulesQuery(state.tools.sourceId ?? ""), enabled: Boolean(state.tools.sourceId) && !database });
  if (!database && saved.data && savedRules.data) setDatabase(resultFromSaved(saved.data, savedRules.data));
  const [choices, setChoices] = useState<LevelChoices>({});
  const [uploaded, setUploaded] = useState(0);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    onDraftChange({
      database: database ? { name: database.source.name, status: isQueryable(database.check.status) ? "Read-only" : "Check failed" } : null,
      uploads: uploaded,
    });
  }, [database, uploaded, onDraftChange]);

  async function finish() {
    setProblem(null);
    setSaving(true);
    try {
      if (database && isQueryable(database.check.status)) {
        await onboardingApi.databaseRules(state.workspaceId, database.source.id, rulesInput(database.personal, choices));
      }
      await onDone("done");
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const domain = state.company.domain;
  return (
    <>
      <StepHeading
        title={tools.length > 0 ? `You use ${toolNames(tools)}` : "Bring your data"}
        subtitle={tools.length > 0 && domain ? `Spotted on ${domain}. Connect a database or add files now.` : "Connect a database or add files. Agents read them from the first answer on."}
        chip={tools.length > 0 ? <HeadingChip icon={Globe02Icon}>{tools.length} found on your site</HeadingChip> : null}
      />

      {tools.length > 0 ? (
        <section aria-label="Tools on your site" className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-3">
          <span className="flex shrink-0 -space-x-1">
            {tools.map((tool) => (
              <DrawnToolTile key={tool.id} id={tool.id} name={tool.name} size={28} className="ring-2 ring-background" />
            ))}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-medium">
              {state.company.shortName} uses {toolNames(tools)}
            </span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              Noted in
              <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} aria-hidden className="size-3" />
              <span className="flex h-5 items-center gap-1 rounded-sm bg-muted px-1.5 text-foreground">
                <HugeiconsIcon icon={File02Icon} strokeWidth={2} aria-hidden className="size-3 text-muted-foreground" />
                company.md
              </span>
            </span>
          </div>
        </section>
      ) : null}

      {imports}

      <DatabaseCard state={state} result={database} onResult={setDatabase} choices={choices} onChoices={setChoices} />
      <UploadCard state={state} uploaded={uploaded} onUploaded={(count) => setUploaded((previous) => previous + count)} />

      {problem || error ? <p className="text-xs text-destructive">{problem ?? error}</p> : null}

      <StepFooter
        icon={PlugSocketIcon}
        note={
          <>
            Add more any time in <span className="font-medium text-link">Settings / Plugins</span>
          </>
        }
      >
        {onBack ? <BackButton onClick={onBack} disabled={saving || busy} /> : null}
        <Button variant="ghost" size="lg" shortcut="escape" disabled={saving || busy} onClick={() => void onDone("skipped")}>
          Skip
        </Button>
        <Button size="lg" shortcut="mod+enter" loading={saving || busy} onClick={() => void finish()}>
          {database || uploaded > 0 ? "Finish setup" : "Finish"}
        </Button>
      </StepFooter>
    </>
  );
}

/** A source connected before a reload, as the card shows a fresh connection. */
function resultFromSaved(source: Source, rules: SourceRules): DatabaseResult {
  const personal = rules.tables.flatMap((table) =>
    table.columns
      .filter((column) => column.suggestion)
      .map((column) => ({ schema: table.schema, table: table.name, column: column.name, type: column.type, mask: column.suggestion!.mask, reason: column.suggestion!.reason, kind: column.suggestion!.kind, level: column.suggestion!.access })),
  );
  return {
    source,
    check: { status: source.status, message: source.statusMessage, problems: [], warnings: [], serverVersion: null, tables: source.tables },
    personal,
    columns: rules.tables.reduce((sum, table) => sum + table.columns.length, 0),
  };
}

const DEMO = "postgresql://demo_readonly:local-only-demo-readonly@demo-db:5432/larkspur?sslmode=disable";

/** "Your database": the connection string, its checks, and the columns that look personal. */
function DatabaseCard({
  state,
  result,
  onResult,
  choices,
  onChoices,
}: {
  state: OnboardingState;
  result: DatabaseResult | null;
  onResult: (result: DatabaseResult | null) => void;
  choices: LevelChoices;
  onChoices: (choices: LevelChoices) => void;
}) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = parseConnectionString(text);

  async function connect() {
    const connection = parseConnectionString(text);
    if ("problem" in connection) return setProblem(connection.problem);
    setProblem(null);
    setBusy(true);
    try {
      const parsedConnection = connection as ParsedConnection;
      const base = defaultSourceName(parsedConnection.database);
      // A taken name (the same database connected again) answers 409: try "name 2", "name 3".
      let answer: DatabaseResult | null = null;
      for (let attempt = 1; !answer; attempt += 1) {
        try {
          answer = await onboardingApi.connectDatabase(state.workspaceId, {
            name: attempt === 1 ? base : `${base} ${attempt}`,
            connection: connectionInput(parsedConnection),
          });
        } catch (failure) {
          if (!isApiError(failure, "conflict") || attempt >= 5) throw failure;
        }
      }
      onResult(answer);
      onChoices({});
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "Couldn't connect. Check the string.");
    } finally {
      setBusy(false);
    }
  }

  if (!result) {
    return (
      <ShortcutScope className="flex flex-col gap-2.5 rounded-xl border border-border px-3.5 pt-3 pb-3.5">
        <div className="flex items-center gap-2.5">
          <DatabaseTile size={28} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-semibold">Your database</span>
            <span className="text-xs text-muted-foreground">Postgres, read-only. Personal columns start masked.</span>
          </div>
          <ReadOnlyChip />
        </div>
        <ConnectionField id="onboarding-connection" value={text} onChange={setText} invalid={Boolean(problem)} />
        {problem ? <FieldError>{problem}</FieldError> : null}
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">Lands in General. Use a login that can only read.</span>
          {import.meta.env.DEV ? (
            <Button variant="ghost" size="sm" onClick={() => setText(DEMO)}>
              Use the demo database
            </Button>
          ) : null}
          <Button variant="outline" disabled={"problem" in parsed && !text} loading={busy} shortcut="mod+enter" onClick={() => void connect()}>
            Connect
          </Button>
        </div>
      </ShortcutScope>
    );
  }

  const ok = isQueryable(result.check.status);
  const untested = result.check.status === "untested";

  async function testAgain() {
    if (!result) return;
    setBusy(true);
    try {
      const tested = await api.request<{ source: DatabaseResult["source"]; check: DatabaseResult["check"] }>("POST", `/v1/plugins/databases/${encodeURIComponent(result.source.id)}/test`);
      onResult({ ...result, source: tested.source, check: tested.check });
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "Couldn't test it. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const rows = checkRows(result.check, { user: "problem" in parsed ? "the login" : parsed.user, schemas: result.source.schemas, enforcement: result.source.enforcement, running: false });
  return (
    <section aria-label="Your database" className="flex flex-col overflow-hidden rounded-xl border border-border-focus">
      <div className="flex items-center gap-2.5 px-3.5 pt-3 pb-2.5">
        <DatabaseTile size={28} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold">Your database</span>
          <span className="text-xs text-muted-foreground">
            Postgres · {result.check.tables} {result.check.tables === 1 ? "table" : "tables"} read
          </span>
        </div>
        <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground max-sm:hidden" />
        <span className="flex h-5.5 min-w-0 items-center gap-1.5 rounded-sm bg-muted pr-1.75 pl-1 text-xs max-sm:hidden">
          <span className="size-3.5 shrink-0 rounded-[4px] bg-(image:--team-saffron)" />
          <span className="truncate">
            {result.source.folder.name} / {result.source.name}
          </span>
        </span>
        <ReadOnlyChip />
        <Button variant="ghost" size="sm" onClick={() => onResult(null)}>
          Change
        </Button>
      </div>
      {!ok ? (
        <div className="flex flex-col gap-2 border-t border-border px-3.5 py-3">
          <CheckList rows={rows} />
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {untested ? "No runner answered the test. Test it again once one is running." : "Fix what failed, then test again, or change the connection."}
            </p>
            <Button variant="outline" size="sm" loading={busy} onClick={() => void testAgain()}>
              {untested ? "Test it" : "Test again"}
            </Button>
          </div>
          {problem ? <FieldError>{problem}</FieldError> : null}
        </div>
      ) : result.personal.length > 0 ? (
        <>
          <div className="flex h-8 shrink-0 items-center gap-2 border-t border-border bg-tint px-3.5 text-xs text-tint-foreground">
            <HugeiconsIcon icon={ScanIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            <span className="font-medium">{personalLabel(result.personal)}</span>
            <span className="truncate">{personalNote(result.personal, choices)}</span>
          </div>
          {result.personal.map((column) => (
            <div key={`${column.schema}.${column.table}.${column.column}`} className="flex h-9 shrink-0 items-center gap-2.5 border-t border-border px-3.5">
              <span className="flex w-44 shrink-0 gap-px truncate text-sm">
                <span className="text-muted-foreground">{column.table}.</span>
                <span className="truncate font-medium">{column.column}</span>
              </span>
              <span className="w-29 shrink-0 max-sm:hidden">
                <span className="inline-flex h-5 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground" title={column.reason}>
                  {recommendedLevel(column) === "hidden" ? "Secret" : maskLabel(column.mask)}
                </span>
              </span>
              <span className="min-w-0 flex-1 truncate text-xs whitespace-pre text-muted-foreground max-sm:hidden">
                {levelOf(choices, column) === "hidden" ? "" : levelOf(choices, column) === "masked" ? maskSample(column.mask) : column.type}
              </span>
              <LevelPicker value={levelOf(choices, column)} label={column.column} onChange={(level) => onChoices(chooseLevel(choices, column, level))} />
            </div>
          ))}
        </>
      ) : (
        <p className="border-t border-border px-3.5 py-2.5 text-xs text-muted-foreground">No column looks personal. Every column is visible to the workspace.</p>
      )}
    </section>
  );
}

const LEVELS: Array<{ level: ColumnLevel; label: string; icon: typeof ViewIcon }> = [
  { level: "visible", label: "Visible", icon: ViewIcon },
  { level: "masked", label: "Masked", icon: ScanIcon },
  { level: "hidden", label: "Hidden", icon: ViewOffSlashIcon },
];

function LevelPicker({ value, label, onChange }: { value: ColumnLevel; label: string; onChange: (level: ColumnLevel) => void }) {
  return (
    <div role="radiogroup" aria-label={`${label}: who sees it`} className="flex h-6.5 shrink-0 items-center gap-0.5 rounded-md border border-border bg-muted p-0.5">
      {LEVELS.map((item) => {
        const selected = item.level === value;
        return (
          <button
            key={item.level}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(item.level)}
            className={cn(
              "flex h-5.5 items-center gap-1 rounded-sm px-1.75 text-xs outline-none transition-colors",
              selected ? "bg-tint font-medium text-tint-foreground focus-visible:bg-tint-hover" : "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground",
            )}
          >
            <HugeiconsIcon icon={item.icon} strokeWidth={2} aria-hidden className="size-3" />
            <span className="max-sm:hidden">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Files for agents to read: they land in General / Uploads. */
function UploadCard({ state, uploaded, onUploaded }: { state: OnboardingState; uploaded: number; onUploaded: (count: number) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  async function upload(files: File[]) {
    if (files.length === 0) return;
    setBusy(true);
    try {
      const { folder } = await onboardingApi.uploadsFolder(state.workspaceId);
      let count = 0;
      for (const file of files) {
        try {
          await onboardingStorage(state.workspaceId).createFile({ parentId: folder.id, name: file.name, body: file, mediaType: file.type || mediaTypeFromName(file.name) });
          count += 1;
        } catch (failure) {
          toast.error(`Couldn't upload “${file.name}”`, { description: failure instanceof Error ? failure.message : undefined });
        }
      }
      onUploaded(count);
    } catch (failure) {
      toast.error("Couldn't add the uploads folder", { description: failure instanceof Error ? failure.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void upload(Array.from(event.dataTransfer.files));
      }}
      className={cn("flex items-center gap-3 rounded-xl border border-dashed px-3.5 py-3 transition-colors", dragging ? "border-primary bg-tint" : "border-border-focus")}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted text-muted-foreground">
        <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.75} aria-hidden className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">{uploaded > 0 ? `${uploaded} ${uploaded === 1 ? "file" : "files"} in General / Uploads` : "Files for agents to read"}</span>
        <span className="text-xs text-muted-foreground">Drop them here: docs, sheets, exports. They land in General / Uploads.</span>
      </div>
      <Button variant="outline" loading={busy} onClick={() => input.current?.click()}>
        Upload files
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void upload(files);
        }}
      />
    </div>
  );
}
