import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Field, FieldDescription, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { usePageKey } from "@/lib/page-keys";
import { ProviderTile } from "@/features/plugins/provider-tile";
import { cloudLinkQuery } from "@/features/cloud/api";
import { useRunners } from "@/features/runners/api";
import { defaultSourceSettings } from "@/features/runners/setup-commands";
import { canManageWorkspace } from "@/features/settings/permissions";
import { ToolPage } from "@/features/tools/tool-page";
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
import { ConnectionField } from "./connection-form";
import { FolderChoice, foldersInOrder } from "./folder-choice";
import { CheckList } from "./source-bits";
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
 * Connect Postgres: the connection string, the checks, and the team folder it goes in. "Check" saves the
 * source and tests it; "Connect and set masking" opens its Masking tab, where every column starts hidden,
 * with the recommended rules offered first.
 *
 * Owners and admins with a runner can connect it from that runner instead: Otterflo keeps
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
  // Owners and admins choose where it connects from.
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
  // Its keys are for its own fields too. Only Escape isn't: it would throw away what is being typed.
  const form = useRef<HTMLDivElement>(null);
  const keys = { check: usePageKey("mod+r", form), demo: usePageKey("mod+d", form), connect: usePageKey("mod+enter", form), cancel: usePageKey("escape") };

  const folders = foldersInOrder(teams.data);
  const folder = folders.find((team) => team.id === teamId) ?? null;
  const parsed = from === "runner" ? parseRunnerAddress(address) : parseConnectionString(text);
  const shownName = nameTouched ? name : "problem" in parsed ? name : name || parsed.database;
  const busy = create.isPending || update.isPending || test.isPending;
  // What the last check was of: the connection string, or the runner and the address in its file.
  const checkKey = from === "runner" ? `runner|${runnerId}|${address}` : `otterflo|${text}`;
  const stale = check !== null && checkedKey !== checkKey;
  const runner = runners.find((item) => item.id === runnerId) ?? null;
  const settings = "problem" in parsed ? defaultSourceSettings(shownName || "database") : runnerSettings(parsed, shownName);

  if (!manage) {
    return (
      <ToolPage places={[PLACE]}>
        <EmptyState icon={<ProviderTile provider="postgres" size={56} />} as="h1" title="Only owners and admins can connect databases" />
      </ToolPage>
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

  const checking = test.isPending || create.isPending || update.isPending;
  const refusal = refusedAsPrivate(offer, from, stale ? null : check);
  // A private host typed for the internet, on hosted: it points back to the runner.
  const notice = privateHostNotice(offer, from, from === "otterflo" && !("problem" in parsed) ? parsed.host : null);
  const toRunner = (
    <Button variant="outline" size="sm" onClick={() => void switchFrom("runner")}>
      Connect it from your network
    </Button>
  );

  /** Each step's title, its state and what it holds; `connectSteps` gives their order. */
  const stepViews: Record<ConnectStep, { title: string; done: boolean; current: boolean; aside?: ReactNode; content: ReactNode }> = {
    connection: {
      title: "Database",
      done: step1Done,
      current: !step1Done,
      content: (
        <>
          <ConnectionField id="source-connection" label="Connection string" value={text} onChange={setText} invalid={Boolean(errors.connection)} describedBy="source-connection-hint" />
          {errors.connection ? (
            <FieldError id="source-connection-hint" className="wrap-anywhere">{errors.connection}</FieldError>
          ) : notice ? (
            <div id="source-connection-hint" className="flex flex-col items-start gap-2 text-sm">
              {notice}
              {toRunner}
            </div>
          ) : (
            <p id="source-connection-hint" className="text-xs text-muted-foreground">
              Use a login that can only read. Otterflo opens every session read-only either way, and keeps the password encrypted.
            </p>
          )}
          {import.meta.env.DEV ? (
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-muted-foreground">
              Or try it with invented data from {DEMO.company}.
              <Button
                variant="outline"
                size="sm"
                shortcut={keys.demo}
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
            </p>
          ) : null}
        </>
      ),
    },
    address: {
      title: "Database",
      done: step1Done,
      current: !step1Done,
      aside: `As ${runner?.name ?? "the runner"} reaches it`,
      content: (
        <>
          <Input
            id="source-address"
            aria-label="Address"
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
            <FieldError id="source-address-hint" className="wrap-anywhere">{errors.connection}</FieldError>
          ) : (
            <p id="source-address-hint" className="text-xs text-muted-foreground">
              No password: it stays on that machine, in the variable the file names. Only the runner reads this address.
            </p>
          )}
        </>
      ),
    },
    mount: {
      title: "Put it in a team folder",
      done: from === "runner" ? mountDone : false,
      current: from === "runner" ? step1Done && !mountDone : step2Done,
      content: (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <FolderChoice
              teams={folders}
              value={teamId}
              label={folder?.name ?? "Pick a team folder"}
              disabled={!teams.data}
              align="start"
              onPick={(team) => {
                setTeamId(team.id);
                setErrors((previous) => ({ ...previous, folder: undefined }));
              }}
            />
            <span className="text-xs text-muted-foreground">Whoever can open it can use the database.</span>
          </div>
          {errors.folder ? <FieldError>{errors.folder}</FieldError> : null}
          <Field className="max-w-80 pt-1.5">
            <FieldLabel htmlFor="source-name">Name</FieldLabel>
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
            {errors.name ? <FieldError>{errors.name}</FieldError> : null}
          </Field>
        </>
      ),
    },
    "runner-file": {
      title: `Put this on ${runner?.name ?? "the runner"}`,
      done: Boolean(source) && step2Done,
      current: step1Done && mountDone && !step2Done,
      aside: offer?.hosted ? "On that machine, with sudo" : "Edits apply at once, no restart",
      content: (
        <SourcesSnippet sourceId={source?.id ?? null} settings={settings} onSave={() => void saveRunnerSource()} saving={create.isPending || update.isPending} installed={Boolean(offer?.hosted)} />
      ),
    },
    checks: {
      title: "Checks",
      done: step2Done,
      current: from === "runner" ? Boolean(source) && !step2Done : step1Done && !step2Done,
      aside: (
        <>
          {checksSummary(rows)}
          <Button variant="outline" size="sm" shortcut={keys.check} loading={checking} onClick={() => void runCheck()}>
            {check || refused ? "Check again" : "Check"}
          </Button>
        </>
      ),
      content: (
        <>
          <CheckList rows={rows} />
          {stale ? (
            <p role="status" className="text-xs text-muted-foreground">
              {from === "runner" ? "The address changed since the last check. Update the runner’s file, then check again." : "The connection changed since the last check. Check again."}
            </p>
          ) : null}
          {refusal ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
              <span className="min-w-0 flex-[1_1_240px]">The Otterflo runner reaches it from next to the database, on your network.</span>
              {toRunner}
            </div>
          ) : null}
        </>
      ),
    },
  };

  const head = (
    <ThingHead picture={<ProviderTile provider="postgres" size={56} />} name="Connect Postgres">
      <span>Read-only</span>
      <span>Every column is hidden until you say who sees it</span>
    </ThingHead>
  );

  // Whether it is hosted Otterflo decides what comes first: wait for it (and there, for the runners)
  // rather than move the page under the person.
  if (cloud.isPending || (cloud.data?.mode === "hosted" && !runnersLoaded)) {
    return (
      <ToolPage places={[PLACE]}>
        <PageBody aria-busy="true">
          {head}
          <Skeleton className="mt-8 h-36 w-full rounded-xl" />
        </PageBody>
      </ToolPage>
    );
  }

  const steps = connectSteps(from);
  return (
    <ToolPage places={[PLACE]}>
      <PageBody>
        {head}
        <div ref={form} className="flex min-w-0 flex-col gap-7 pt-7">
          {offer ? (
            <section aria-label="Connect from" className="flex flex-col gap-3">
              <SectionTitle>Connect from</SectionTitle>
              <ConnectFromCards choices={offer.choices} value={from} onChange={(next) => void switchFrom(next)} />
              {from !== "runner" ? null : installing ? (
                <RunnerInstall origin={window.location.origin} workspaceName={workspace.name} waiting />
              ) : (
                <>
                  <Field className="max-w-80">
                    <FieldLabel htmlFor="source-runner">Runner</FieldLabel>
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
                    <FieldDescription>Every query goes to this runner only.</FieldDescription>
                    {errors.runner ? <FieldError>{errors.runner}</FieldError> : null}
                  </Field>
                  {offer.hosted ? (
                    anotherMachine ? (
                      <RunnerInstall origin={window.location.origin} workspaceName={workspace.name} waiting={false} />
                    ) : (
                      <Button variant="ghost" size="sm" className="-ml-2 self-start text-link" onClick={() => setAnotherMachine(true)}>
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
              const { title, done, current, aside, content } = stepViews[id];
              const last = index === steps.length - 1;
              // Until a runner connects, the steps after the install show what comes, and nothing to fill in.
              return installing ? (
                <Step key={id} number={index + 1} title={title} last={last} waiting />
              ) : (
                <Step key={id} number={index + 1} title={title} last={last} done={done} current={current} aside={aside}>
                  {content}
                </Step>
              );
            })}
          </ol>

          <footer className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line-subtle pt-4">
            <p role={errors.form ? "alert" : undefined} className={cn("min-w-0 flex-[1_1_260px] text-xs", errors.form ? "text-destructive" : "text-muted-foreground")}>
              {errors.form ?? "Masking comes next, with recommended rules."}
            </p>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <Button variant="ghost" shortcut={keys.cancel} disabled={remove.isPending} onClick={() => void cancel()}>
                Cancel
              </Button>
              <Button shortcut={keys.connect} loading={busy} disabled={installing} onClick={() => void connect()}>
                Connect and set masking
              </Button>
            </div>
          </footer>
        </div>
      </PageBody>
    </ToolPage>
  );
}

const PLACE = { icon: <ProviderTile provider="postgres" size={16} />, label: "Connect Postgres" };

/** A numbered step, with a line down to the next one. `waiting`: its title alone, until what comes before it is done. */
function Step({
  number,
  title,
  done = false,
  current = false,
  waiting = false,
  aside,
  last = false,
  children,
}: {
  number: number;
  title: string;
  done?: boolean;
  current?: boolean;
  waiting?: boolean;
  /** Quiet, at the right of the title. */
  aside?: ReactNode;
  last?: boolean;
  children?: ReactNode;
}) {
  return (
    <li aria-current={current ? "step" : undefined} className="flex gap-3.5">
      <div aria-hidden={!done} className="flex w-[22px] shrink-0 flex-col items-center gap-1.5 pt-[5px]">
        <span
          className={cn(
            "flex size-[22px] shrink-0 items-center justify-center rounded-full text-xs font-medium",
            done ? "bg-tag-green text-tag-green-foreground" : current ? "bg-primary text-primary-foreground" : "bg-chip text-chip-foreground",
          )}
        >
          {done ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} role="img" aria-label="Done" className="size-3.5" /> : number}
        </span>
        {last ? null : <span className="w-px flex-1 bg-border" />}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-2", !last && "pb-7")}>
        <SectionTitle action={aside} className={cn(waiting && "[&_h2]:text-muted-foreground")}>
          {title}
        </SectionTitle>
        {children}
      </div>
    </li>
  );
}
