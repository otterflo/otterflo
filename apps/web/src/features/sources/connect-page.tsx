import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Alert02Icon,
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
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { WindowDragRow } from "@/shell/window-chrome";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { cloudLinkQuery } from "@/features/cloud/api";
import { useRunners } from "@/features/runners/api";
import { defaultSourceSettings } from "@/features/runners/setup-commands";
import { canManageWorkspace } from "@/features/settings/permissions";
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
import { connectFromOffer, connectSteps, installFirst, privateHostNotice, refusedAsPrivate, type ConnectFrom, type ConnectStep } from "./connect-from";
import { ConnectionField, FolderPicker } from "./connection-form";
import { CheckList, DatabaseTile } from "./source-bits";
import { queryErrorText } from "./errors";
import { parseRunnerAddress, RUNNER_ADDRESS_EXAMPLE, runnerCheckRows, runnerSettings } from "./runner-source";
import { ConnectFromCards, firstServingRunner, RunnerSelect, SourcesSnippet } from "./runner-source-bits";
import { RunnerInstall } from "./runner-install";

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
 * Connect Postgres (W37), in the Plugins activity: the connection string, the checks, and
 * the team folder it is mounted in. "Check" saves the source and tests it; "Connect and set
 * masking" opens its Masking tab, where every column starts hidden, with the recommended rules
 * offered first.
 *
 * Owners and admins with a runner can connect it from that runner instead (W104): Otterflo keeps
 * no connection, only where it goes; the runner's sources file holds the settings, keyed by the
 * source's id, and the password stays on that machine. The source is saved to get its id, the
 * person puts the entry in the file, then Check asks the runner.
 *
 * Hosted Otterflo can't reach private networks, so there the runner comes first and picked, as
 * "From your network", with the one command that installs it while the workspace has none, and
 * "From the internet" second; a private host typed there, or a check refused for one, points back
 * to the runner (./connect-from.ts). A self-hosted server keeps the page as it was.
 */
export function ConnectSourcePage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const teams = useQuery(teamsQuery(workspace.id));
  const create = useCreateSource(workspace.id);
  const update = useUpdateSource(workspace.id);
  const test = useTestSource(workspace.id);
  const remove = useDeleteSource(workspace.id);
  const manage = canManageWorkspace(workspace.role);
  const cloud = useQuery({ ...cloudLinkQuery(), enabled: manage });
  // While the runner's install shows, the runners are asked for every 3 seconds, so the page goes on by itself once one connects.
  const [watching, setWatching] = useState(false);
  const { runners, allowed: runnersAllowed, loaded: runnersLoaded } = useRunners(workspace.id, workspace.role, { poll: watching ? 3_000 : false });
  // Owners and admins choose where it connects from; everyone else sees W37 as it was.
  const offer = connectFromOffer({ hosted: cloud.data?.mode === "hosted", manageRunners: runnersAllowed, runnerCount: runners.length });

  const [chosenFrom, setChosenFrom] = useState<ConnectFrom | null>(null);
  const from: ConnectFrom = offer ? (chosenFrom ?? offer.initial) : "otterflo";
  const serving = firstServingRunner(runners);
  const [pickedRunnerId, setRunnerId] = useState<string | null>(null);
  const runnerId = pickedRunnerId ?? serving?.id ?? null;
  const installing = installFirst(offer, from, Boolean(serving));
  // Hosted, with a runner already: the install for another machine, on demand.
  const [anotherMachine, setAnotherMachine] = useState(false);
  const watch = installing || (anotherMachine && from === "runner");
  if (watch !== watching) setWatching(watch);
  const [address, setAddress] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [teamId, setTeamId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [source, setSource] = useState<Source | null>(null);
  const [check, setCheck] = useState<SourceCheck | null>(null);
  const [errors, setErrors] = useState<{ connection?: string; name?: string; folder?: string; runner?: string; form?: string }>({});
  const [checkedKey, setCheckedKey] = useState<string | null>(null);

  const sortedTeams = useMemo(() => [...(teams.data ?? [])].sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral)), [teams.data]);
  const folder = sortedTeams.find((team) => team.id === teamId) ?? null;
  const parsed = from === "runner" ? parseRunnerAddress(address) : parseConnectionString(text);
  const shownName = nameTouched ? name : "problem" in parsed ? name : name || parsed.database;
  const busy = create.isPending || update.isPending || test.isPending;
  // What the last check was of: the connection string, or the runner and the address in its file.
  const checkKey = from === "runner" ? `runner|${runnerId}|${address}` : `otterflo|${text}`;
  const stale = check !== null && checkedKey !== checkKey;
  const runner = runners.find((item) => item.id === runnerId) ?? null;
  const settings = "problem" in parsed ? defaultSourceSettings(shownName || "database") : runnerSettings(parsed, shownName);

  if (workspace.role === "member") {
    return (
      <Column>
        <p className="text-sm text-muted-foreground">Only owners and admins can connect databases.</p>
      </Column>
    );
  }

  /** Otterflo or a runner. A source saved the other way goes again: its connection lives in one place. */
  async function switchFrom(next: ConnectFrom) {
    if (next === from) return;
    setChosenFrom(next);
    setErrors({});
    setCheck(null);
    setRefused(null);
    setCheckedKey(null);
    if (source) {
      const made = source;
      setSource(null);
      await remove.mutateAsync(made.id).catch(() => undefined);
    }
  }

  /** The problems that keep a runner's source from being saved, or null. */
  function runnerProblems() {
    const problems = {
      connection: "problem" in parsed ? parsed.problem : undefined,
      name: sourceNameProblem(shownName) ?? undefined,
      folder: teamId ? undefined : "Pick the team folder it goes in.",
      runner: runner ? (runner.lastSeenAt ? undefined : `${runner.name} hasn't connected yet. Start it with its token first.`) : "Pick the runner that reaches the database.",
    };
    return problems.connection || problems.name || problems.folder || problems.runner ? problems : null;
  }

  /** Saves a runner's source, so it has its id for the runner's file. Otterflo keeps no connection. */
  async function saveRunnerSource(): Promise<Source | null> {
    const problems = runnerProblems();
    if (problems) {
      setErrors(problems);
      return null;
    }
    setErrors({});
    try {
      let saved: Source;
      if (!source) {
        saved = await create.mutateAsync({ name: shownName.trim(), kind: "postgres", teamId: teamId!, runnerId: runner!.id });
      } else if (source.runner?.id !== runner!.id) {
        saved = await update.mutateAsync({ sourceId: source.id, runnerId: runner!.id });
      } else {
        saved = source;
      }
      setSource(saved);
      return saved;
    } catch (error) {
      const message = queryErrorText(error);
      if (/name/i.test(message)) setErrors({ name: message });
      else setErrors({ form: message });
      return null;
    }
  }

  /** Saves the runner's source and asks the runner to test it. A runner that is offline refuses at once (503). */
  async function runRunnerCheck(): Promise<{ source: Source; check: SourceCheck } | null> {
    const saved = await saveRunnerSource();
    if (!saved) return null;
    setRefused(null);
    try {
      const tested = await test.mutateAsync(saved.id);
      setSource(tested.source);
      setCheck(tested.check);
      setCheckedKey(checkKey);
      return tested;
    } catch (error) {
      const message = queryErrorText(error);
      setCheck(null);
      if (isApiError(error) && error.status === 503) setRefused(message);
      else setErrors({ form: message });
      return null;
    }
  }

  /** Saves the source (new, or its changed settings) and tests it. Returns the test, or null. */
  async function runCheck(): Promise<{ source: Source; check: SourceCheck } | null> {
    if (from === "runner") return runRunnerCheck();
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
      setCheckedKey(checkKey);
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
    void navigate({ ...at.database({ id: result.source.id, name: shownName.trim() }), search: { tab: "masking", recommend: true } });
  }

  async function cancel() {
    // A source made by Check and never finished goes away again.
    if (source) await remove.mutateAsync(source.id).catch(() => undefined);
    void navigate({ ...at.plugins(), search: {} });
  }

  const user = "problem" in parsed ? "the login" : parsed.user;
  const rows =
    from === "runner"
      ? runnerCheckRows(stale ? null : check, {
          runnerName: runner?.name ?? "The runner",
          sourceId: source?.id ?? null,
          user,
          schemas: source?.schemas ?? ["public"],
          enforcement: source?.enforcement ?? "checker",
          running: test.isPending,
          refused: stale ? null : refused,
        })
      : checkRows(stale ? null : check, {
          user,
          schemas: source?.schemas ?? ["public"],
          enforcement: source?.enforcement ?? "checker",
          running: test.isPending,
        });
  const step1Done = !("problem" in parsed) && (from === "otterflo" || Boolean(runner?.lastSeenAt));
  const step2Done = check !== null && !stale && isQueryable(check.status);
  const mountDone = Boolean(folder) && !sourceNameProblem(shownName);

  const checksAside = (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {checksSummary(rows)}
      <Button variant="ghost" size="sm" shortcut="mod+r" loading={test.isPending || create.isPending || update.isPending} onClick={() => void runCheck()}>
        {check || refused ? "Check again" : "Check"}
      </Button>
    </span>
  );
  const refusal = refusedAsPrivate(offer, from, stale ? null : check);
  const checks = (
    <>
      <CheckList rows={rows} />
      {stale ? <p className="text-xs text-muted-foreground">{from === "runner" ? "The address changed since the last check: update the runner's file, then check again." : "The connection changed since the last check. Check again."}</p> : null}
      {refusal ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border px-3 py-2">
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">The Otterflo runner reaches it from next to the database, on your network.</span>
          <Button variant="outline" size="sm" onClick={() => void switchFrom("runner")}>
            Connect it from your network
          </Button>
        </div>
      ) : null}
    </>
  );
  const mountAside = <span className="text-xs text-muted-foreground">Who can read the folder can query it</span>;
  const mount = (
    <>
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
    </>
  );
  // A private host typed for the internet, on hosted: it points back to the runner.
  const notice = privateHostNotice(offer, from, from === "otterflo" && !("problem" in parsed) ? parsed.host : null);

  /** Each step's title, its state and what it holds; `connectSteps` gives their order. */
  const stepViews: Record<ConnectStep, { title: string; done: boolean; current: boolean; aside?: ReactNode; content: ReactNode }> = {
    address: {
      title: "Database",
      done: step1Done,
      current: !step1Done,
      aside: <span className="text-xs text-muted-foreground">As {runner?.name ?? "the runner"} reaches it</span>,
      content: (
        <div className="flex flex-col gap-2">
          <Input
            id="source-address"
            value={address}
            spellCheck={false}
            autoComplete="off"
            placeholder={RUNNER_ADDRESS_EXAMPLE}
            aria-invalid={errors.connection ? true : undefined}
            aria-describedby="source-address-hint"
            onChange={(event) => {
              setAddress(event.target.value);
              setErrors((previous) => ({ ...previous, connection: undefined }));
            }}
            className="h-8"
          />
          {errors.connection ? (
            <FieldError>{errors.connection}</FieldError>
          ) : (
            <p id="source-address-hint" className="text-xs text-muted-foreground">
              No password: it stays on that machine, in the variable the file names. Only the runner reads this address.
            </p>
          )}
        </div>
      ),
    },
    mount: {
      title: "Mount it in a team folder",
      done: from === "runner" ? mountDone : false,
      current: from === "runner" ? step1Done && !mountDone : step2Done,
      aside: mountAside,
      content: mount,
    },
    "runner-file": {
      title: `Put this on ${runner?.name ?? "the runner"}`,
      done: Boolean(source) && step2Done,
      current: step1Done && mountDone && !step2Done,
      aside: <span className="text-xs text-muted-foreground">{offer?.hosted ? "On that machine, with sudo" : "Edits apply at once, no restart"}</span>,
      content: (
        <SourcesSnippet
          sourceId={source?.id ?? null}
          settings={settings}
          onSave={() => void saveRunnerSource()}
          saving={create.isPending || update.isPending}
          installed={Boolean(offer?.hosted)}
        />
      ),
    },
    checks: {
      title: "Checks",
      done: step2Done,
      current: from === "runner" ? Boolean(source) && !step2Done : step1Done && !step2Done,
      aside: checksAside,
      content: checks,
    },
    connection: {
      title: "Database",
      done: step1Done,
      current: !step1Done,
      content: (
        <div className="flex flex-col gap-3 @2xl:flex-row">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <ConnectionField id="source-connection" value={text} onChange={setText} invalid={Boolean(errors.connection)} describedBy="source-connection-hint" />
            {errors.connection ? (
              <FieldError>{errors.connection}</FieldError>
            ) : notice ? (
              <div id="source-connection-hint" className="flex flex-col items-start gap-2">
                <p className="flex items-start gap-1.5 text-xs text-warning">
                  <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="mt-px size-3.5 shrink-0" />
                  {notice}
                </p>
                <Button variant="outline" size="sm" onClick={() => void switchFrom("runner")}>
                  Connect it from your network
                </Button>
              </div>
            ) : (
              <p id="source-connection-hint" className="text-xs text-muted-foreground">
                Use a login that can only read. Otterflo opens every session read-only either way, and keeps the password encrypted.
              </p>
            )}
          </div>
          {import.meta.env.DEV ? (
            <>
              <div aria-hidden className="hidden w-5 shrink-0 flex-col items-center gap-1 pt-1 @2xl:flex">
                <span className="h-4 w-px bg-border" />
                <span className="text-xs text-muted-foreground">or</span>
                <span className="w-px flex-1 bg-border" />
              </div>
              <div className="flex shrink-0 flex-col gap-2 rounded-xl border border-dashed border-border-focus px-3 py-2.5 @2xl:w-68">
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
      ),
    },
  };
  const steps = connectSteps(from);

  const header = (
    <header className="flex items-center gap-3">
      <ProviderTile provider="postgres" size={36} />
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <Link {...at.plugins()} search={{}} className="flex w-fit items-center gap-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          Plugins
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
        </Link>
        <h1 className="text-lg font-semibold tracking-[-0.03em] @lg:text-[26px] @lg:leading-8">Connect Postgres</h1>
      </div>
      <FlowDiagram />
    </header>
  );

  // Whether it is hosted Otterflo decides what comes first: wait for it (and there, for the runners)
  // rather than move the page under the person.
  if (manage && (cloud.isPending || (cloud.data?.mode === "hosted" && !runnersLoaded))) {
    return (
      <Column>
        {header}
        <Skeleton className="h-[148px] w-full rounded-xl" />
      </Column>
    );
  }

  return (
    <Column>
      {header}

      {offer ? (
        <section aria-label="Connect from" className="flex flex-col gap-2.5">
          <h2 className="text-sm font-semibold">Connect from</h2>
          <ConnectFromCards choices={offer.choices} value={from} onChange={(next) => void switchFrom(next)} />
          {from !== "runner" ? null : installing ? (
            <RunnerInstall origin={window.location.origin} workspaceName={workspace.name} waiting />
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <label htmlFor="source-runner" className="w-[76px] shrink-0 text-sm text-muted-foreground">
                    Runner
                  </label>
                  <div className="w-80 max-w-full">
                    <RunnerSelect
                      id="source-runner"
                      runners={runners}
                      value={runnerId}
                      onChange={(next) => {
                        setRunnerId(next);
                        setRefused(null);
                        setErrors((previous) => ({ ...previous, runner: undefined }));
                      }}
                    />
                  </div>
                  <span className="text-xs text-muted-foreground">Otterflo sends every query to this runner only</span>
                </div>
                {errors.runner ? <FieldError className="pl-[88px]">{errors.runner}</FieldError> : null}
              </div>
              {offer.hosted ? (
                anotherMachine ? (
                  <RunnerInstall origin={window.location.origin} workspaceName={workspace.name} waiting={false} />
                ) : (
                  <Button variant="link" size="sm" className="self-start px-0" onClick={() => setAnotherMachine(true)}>
                    Install the runner on another machine
                  </Button>
                )
              ) : null}
            </>
          )}
        </section>
      ) : null}

      <ol className="flex flex-col">
        {steps.map((id, index) => {
          const view = stepViews[id];
          const last = index === steps.length - 1;
          // Until a runner connects, the steps after the install show what comes, and nothing to fill in.
          return installing ? (
            <Step key={id} number={index + 1} done={false} waiting title={view.title} last={last} />
          ) : (
            <Step key={id} number={index + 1} done={view.done} current={view.current} title={view.title} aside={view.aside} last={last}>
              {view.content}
            </Step>
          );
        })}
      </ol>

      <footer className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-[13px] shrink-0 text-muted-foreground" />
        <p className={cn("min-w-0 flex-1 basis-48 text-xs", errors.form ? "text-destructive" : "text-muted-foreground")}>
          {errors.form ??
            (from === "runner" && folder
              ? `Mounts as ${folder.name} / ${shownName.trim() || "…"} · masking comes next`
              : "Masking comes next, with recommended rules to start from. Every column stays hidden until you set it.")}
        </p>
        <Button variant="ghost" shortcut="escape" disabled={remove.isPending} onClick={() => void cancel()}>
          Cancel
        </Button>
        <Button shortcut="mod+enter" loading={busy} disabled={installing} onClick={() => void connect()}>
          Connect and set masking
        </Button>
      </footer>
    </Column>
  );
}

function Column({ children }: { children: ReactNode }) {
  return (
    <ShortcutScope page className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <WindowDragRow className="border-b border-border" />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-8 pb-16 @lg:px-8">
        <div className="mx-auto flex w-full max-w-[896px] min-w-0 flex-col gap-8">{children}</div>
      </div>
    </ShortcutScope>
  );
}

/** A numbered step with the line down to the next one. `waiting`: its title alone, gray, until the steps before it are done. */
function Step({
  number,
  title,
  done,
  current = false,
  waiting = false,
  aside,
  last = false,
  children,
}: {
  number: number;
  title: string;
  done: boolean;
  current?: boolean;
  waiting?: boolean;
  aside?: ReactNode;
  last?: boolean;
  children?: ReactNode;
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
          <h2 className={cn("text-sm font-semibold", waiting && "text-muted-foreground")}>{title}</h2>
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
    <div aria-label="Queries run through Otterflo's runner, read-only" role="img" className="hidden h-8 items-center gap-1.5 rounded-lg border border-border bg-sidebar px-2.5 @2xl:flex">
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
