import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowRight01Icon,
  HugeiconsIcon,
  InformationCircleIcon,
  Leaf01Icon,
  SquareLock02Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useCreateSource, useDeleteSource, useTestSource, useUpdateSource, type Source, type SourceCheck } from "./api";
import {
  checkRows,
  checksSummary,
  connectionInput,
  isQueryable,
  parseConnectionString,
  sourceNameProblem,
  type ParsedConnection,
} from "./connect";
import { ConnectionField, FolderPicker } from "./connection-form";
import { CheckList, DatabaseTile } from "./source-bits";
import { queryErrorText } from "./errors";

/**
 * The demo database (`.docker/demo-db`), for trying Otterflo on invented data. It runs in the
 * development stack only, so production builds leave the card out.
 */
const DEMO = {
  string: "postgresql://demo_readonly:local-only-demo-readonly@demo-db:5432/larkspur?sslmode=disable",
  name: "Demo database",
  company: "Larkspur Analytics",
};

/**
 * Connect Postgres (W37), under Settings › Connections: the connection string, the checks, and
 * the team folder it is mounted in. "Check" saves the source and tests it; "Connect and set
 * masking" opens its Masking tab, where every column starts hidden.
 */
export function ConnectSourcePage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const teams = useQuery(teamsQuery(workspace.id));
  const create = useCreateSource(workspace.id);
  const update = useUpdateSource(workspace.id);
  const test = useTestSource(workspace.id);
  const remove = useDeleteSource(workspace.id);

  const [text, setText] = useState("");
  const [teamId, setTeamId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [source, setSource] = useState<Source | null>(null);
  const [check, setCheck] = useState<SourceCheck | null>(null);
  const [errors, setErrors] = useState<{ connection?: string; name?: string; folder?: string; form?: string }>({});
  const [checkedText, setCheckedText] = useState<string | null>(null);

  const sortedTeams = useMemo(() => [...(teams.data ?? [])].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral)), [teams.data]);
  const folder = sortedTeams.find((team) => team.id === teamId) ?? null;
  const parsed = parseConnectionString(text);
  const shownName = nameTouched ? name : "problem" in parsed ? name : name || parsed.database;
  const busy = create.isPending || update.isPending || test.isPending;
  const stale = check !== null && checkedText !== text;

  if (workspace.role === "member") {
    return (
      <Column>
        <p className="text-sm text-muted-foreground">Only owners and admins can connect databases.</p>
      </Column>
    );
  }

  /** Saves the source (new, or its changed settings) and tests it. Returns the test, or null. */
  async function runCheck(): Promise<{ source: Source; check: SourceCheck } | null> {
    const connection = parseConnectionString(text);
    const problems = {
      connection: "problem" in connection ? connection.problem : undefined,
      name: sourceNameProblem(shownName) ?? undefined,
      folder: teamId ? undefined : "Pick the team folder it goes in.",
    };
    if (problems.connection || problems.name || problems.folder) {
      setErrors(problems);
      return null;
    }
    setErrors({});
    const conn = connection as ParsedConnection;
    try {
      let saved: Source;
      if (!source) {
        saved = await create.mutateAsync({ name: shownName.trim(), kind: "postgres", teamId: teamId!, connection: connectionInput(conn) });
      } else {
        saved = await update.mutateAsync({ sourceId: source.id, name: shownName.trim(), teamId: teamId!, connection: connectionInput(conn) });
      }
      setSource(saved);
      const tested = await test.mutateAsync(saved.id);
      setSource(tested.source);
      setCheck(tested.check);
      setCheckedText(text);
      return tested;
    } catch (error) {
      const message = queryErrorText(error);
      if (/name/i.test(message)) setErrors({ name: message });
      else setErrors({ form: message });
      return null;
    }
  }

  async function connect() {
    const result = !check || stale || !source ? await runCheck() : { source: source!, check };
    if (!result) return;
    if (!isQueryable(result.check.status)) {
      setErrors({ form: "Fix the failed check first, then check again." });
      return;
    }
    if (result.source.name !== shownName.trim() || result.source.teamId !== teamId) {
      try {
        await update.mutateAsync({ sourceId: result.source.id, name: shownName.trim(), teamId: teamId! });
      } catch (error) {
        setErrors({ form: queryErrorText(error) });
        return;
      }
    }
    toast.success(`Connected ${shownName.trim()}`);
    void navigate({ ...at.connection({ id: result.source.id, name: shownName.trim() }), search: { tab: "masking" } });
  }

  async function cancel() {
    // A source made by Check and never finished goes away again.
    if (source) await remove.mutateAsync(source.id).catch(() => undefined);
    void navigate(at.settings("connections"));
  }

  const rows = checkRows(stale ? null : check, {
    user: "problem" in parsed ? "the login" : parsed.user,
    schemas: source?.schemas ?? ["public"],
    enforcement: source?.enforcement ?? "checker",
    running: test.isPending,
  });
  const step1Done = !("problem" in parsed);
  const step2Done = check !== null && !stale && isQueryable(check.status);

  return (
    <Column>
      <header className="flex items-center gap-3">
        <DatabaseTile size={36} />
        <div className="flex min-w-0 flex-1 flex-col gap-px">
          <Link {...at.settings("connections")} className="flex w-fit items-center gap-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
            Connections
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </Link>
          <h1 className="text-lg font-semibold tracking-[-0.01em]">Connect Postgres</h1>
        </div>
        <FlowDiagram />
      </header>

      <ol className="flex flex-col">
        <Step number={1} done={step1Done} current={!step1Done} title="Database">
          <div className="flex gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <ConnectionField id="source-connection" value={text} onChange={setText} invalid={Boolean(errors.connection)} describedBy="source-connection-hint" />
              {errors.connection ? (
                <FieldError>{errors.connection}</FieldError>
              ) : (
                <p id="source-connection-hint" className="text-xs text-muted-foreground">
                  Use a login that can only read. Otterflo opens every session read-only either way, and keeps the password encrypted.
                </p>
              )}
            </div>
            {import.meta.env.DEV ? (
              <>
                <div aria-hidden className="flex w-5 shrink-0 flex-col items-center gap-1 pt-1">
                  <span className="h-4 w-px bg-border" />
                  <span className="text-xs text-muted-foreground">or</span>
                  <span className="w-px flex-1 bg-border" />
                </div>
                <div className="flex w-68 shrink-0 flex-col gap-2 rounded-xl border border-dashed border-border-focus px-3 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] bg-success/12 text-success">
                      <HugeiconsIcon icon={Leaf01Icon} strokeWidth={1.75} className="size-[18px]" />
                    </span>
                    <div className="flex min-w-0 flex-col">
                      <span className="text-sm font-semibold">Try the demo database</span>
                      <span className="truncate text-xs text-muted-foreground">{DEMO.company} · invented data</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-xs text-muted-foreground">6 tables, read-only</span>
                    <Button
                      variant="outline"
                      size="sm"
                      shortcut="mod+d"
                      onClick={() => {
                        setText(DEMO.string);
                        if (!nameTouched) {
                          setName(DEMO.name);
                          setNameTouched(true);
                        }
                        setErrors({});
                      }}
                    >
                      Use demo
                    </Button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </Step>

        <Step
          number={2}
          done={step2Done}
          current={step1Done && !step2Done}
          title="Checks"
          aside={
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {checksSummary(rows)}
              <Button variant="ghost" size="sm" shortcut="mod+r" loading={test.isPending || create.isPending || update.isPending} onClick={() => void runCheck()}>
                {check ? "Check again" : "Check"}
              </Button>
            </span>
          }
        >
          <CheckList rows={rows} />
          {stale ? <p className="text-xs text-muted-foreground">The connection changed since the last check. Check again.</p> : null}
        </Step>

        <Step number={3} done={false} current={step2Done} title="Mount it in a team folder" aside={<span className="text-xs text-muted-foreground">Who can read the folder can query it</span>} last>
          {teams.isPending ? (
            <div className="h-[68px] rounded-xl border border-border" />
          ) : (
            <FolderPicker
              label="Team folder"
              teams={sortedTeams}
              value={teamId}
              onChange={(next) => {
                setTeamId(next);
                setErrors((previous) => ({ ...previous, folder: undefined }));
              }}
            />
          )}
          {errors.folder ? <FieldError>{errors.folder}</FieldError> : null}
          <div className="flex items-center gap-2">
            <label htmlFor="source-name" className="w-25 shrink-0 text-xs text-muted-foreground">
              Name in the tree
            </label>
            <div className="w-65 shrink-0">
              <Input
                id="source-name"
                value={shownName}
                maxLength={80}
                placeholder="prod database"
                aria-invalid={errors.name ? true : undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  setNameTouched(true);
                  setErrors((previous) => ({ ...previous, name: undefined }));
                }}
              />
            </div>
            <span className="truncate text-xs text-muted-foreground">
              {folder ? `${folder.name} / ${shownName.trim() || "…"}` : "Pick a folder"}
            </span>
          </div>
          {errors.name ? <FieldError>{errors.name}</FieldError> : null}
        </Step>
      </ol>

      <footer className="flex items-center gap-2 border-t border-border pt-3.5">
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0 text-muted-foreground" />
        <p className={cn("min-w-0 flex-1 text-xs", errors.form ? "text-destructive" : "text-muted-foreground")}>
          {errors.form ?? "Masking comes next. Every column stays hidden until you set it."}
        </p>
        <Button variant="ghost" shortcut="escape" disabled={remove.isPending} onClick={() => void cancel()}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" loading={busy} onClick={() => void connect()}>
          Connect and set masking
        </Button>
      </footer>
    </Column>
  );
}

function Column({ children }: { children: ReactNode }) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-6 pt-8 pb-16">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-[22px]">{children}</div>
    </ShortcutScope>
  );
}

/** A numbered step with the line down to the next one. */
function Step({
  number,
  title,
  done,
  current = false,
  aside,
  last = false,
  children,
}: {
  number: number;
  title: string;
  done: boolean;
  current?: boolean;
  aside?: ReactNode;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3.5">
      <div className="flex w-[22px] shrink-0 flex-col items-center gap-1.5">
        <span
          className={cn(
            "flex size-[22px] shrink-0 items-center justify-center rounded-full text-xs font-semibold",
            done ? "bg-tint text-tint-foreground" : current ? "bg-primary text-primary-foreground" : "border border-border-focus bg-background text-muted-foreground",
          )}
        >
          {done ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} aria-label="Done" className="size-3.5" /> : number}
        </span>
        {last ? null : <span aria-hidden className="w-px flex-1 bg-border" />}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-2.5", !last && "pb-[22px]")}>
        <div className="flex h-[22px] shrink-0 items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          {aside}
        </div>
        {children}
      </div>
    </li>
  );
}

/** Where queries go (W37, header): the database, the runner, the team folder, the people and agents, read-only. */
function FlowDiagram() {
  const arrow = (
    <svg aria-hidden width="22" height="10" viewBox="0 0 22 10" className="shrink-0 text-border-focus">
      <path d="M1 5H18" fill="none" stroke="currentColor" strokeWidth="1.25" strokeDasharray="2 2.5" />
      <path d="M16 2L19.5 5L16 8" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  return (
    <div aria-label="Queries run through Otterflo's runner, read-only" role="img" className="hidden h-8 items-center gap-1.5 rounded-lg border border-border bg-sidebar px-2.5 lg:flex">
      <DatabaseTile size={20} />
      {arrow}
      <span className="flex h-5 items-center gap-1 rounded-[5px] border border-border bg-background px-1.5 text-2xs font-medium">
        <span className="size-1.5 rounded-full bg-success" />
        runner
      </span>
      {arrow}
      <span className="flex h-5 items-center rounded-[5px] border border-border bg-background px-1.5 text-2xs font-medium">team folder</span>
      <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
      <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} className="size-3 text-muted-foreground" />
      <span className="text-xs text-muted-foreground">Read-only</span>
    </div>
  );
}
