import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { RadioCard, RadioCardIndicator, RadioGroup } from "@otterflo/ui/components/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { Alert02Icon, CloudIcon, GlobeIcon, HugeiconsIcon, ServerStack01Icon, Tick02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRunners } from "@/features/runners/api";
import { runnersAt } from "@/features/runners/routes";
import { RunnerMark } from "@/features/runners/runner-mark";
import { INSTALLED_RUNNER, sourcesFilePath, sourcesSnippet, type SourceSettings } from "@/features/runners/setup-commands";
import { presenceOf } from "@/features/runners/status";
import type { Runner } from "@/features/runners/types";
import { setupScriptQuery, useUpdateSource, type Source } from "./api";
import { connectionInput, parseConnectionString } from "./connect";
import type { ConnectFrom, ConnectFromChoice } from "./connect-from";
import { ConnectionField } from "./connection-form";
import { queryErrorText } from "./errors";
import { RUNNER_LOGIN, runnerProblem, sourceRunnerState, type SourceRunnerState } from "./runner-source";
import { CopyButton } from "./source-bits";

/*
 * Databases that a runner of the workspace's own serves: where the connection is kept (Otterflo or a runner),
 * which runner, the entry for that runner's sources file, and what helps when the runner is gone.
 */

export type { ConnectFrom } from "./connect-from";

const CHOICE_ICONS: Record<ConnectFromChoice["icon"], IconSvgElement> = { cloud: CloudIcon, globe: GlobeIcon, server: ServerStack01Icon };

/**
 * The two ways to reach a database, in the order `connectFromOffer` gives (./connect-from.ts): Otterflo keeps
 * the connection, or a runner does and the password stays there. Hosted Otterflo names them for where the
 * database is, the runner first.
 */
export function ConnectFromCards({ choices, value, onChange }: { choices: readonly ConnectFromChoice[]; value: ConnectFrom; onChange: (next: ConnectFrom) => void }) {
  return (
    <RadioGroup aria-label="Connect from" value={value} onValueChange={(next) => onChange(next as ConnectFrom)} className="grid-cols-1 @min-[560px]/page:grid-cols-2">
      {choices.map(({ id, title, body, icon }) => (
        <RadioCard key={id} value={id} className="flex-row items-start gap-3 rounded-xl px-4 py-3">
          <HugeiconsIcon icon={CHOICE_ICONS[icon]} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm text-foreground">{title}</span>
            <span className="text-xs text-muted-foreground">{body}</span>
          </span>
          {/* Its room is there before it is chosen, so the words don't move. */}
          <span className="mt-0.5 flex size-4 shrink-0">
            <RadioCardIndicator>
              <span className="flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} aria-hidden className="size-2.5" />
              </span>
            </RadioCardIndicator>
          </span>
        </RadioCard>
      ))}
    </RadioGroup>
  );
}

/** One runner in a picker: its mark, its name and whether it is online. */
function RunnerLabel({ runner }: { runner: Runner }) {
  const presence = presenceOf(runner);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <RunnerMark presence={presence} />
      <span className="truncate">{runner.name}</span>
      {presence === "never" ? (
        <span className="shrink-0 text-xs text-muted-foreground">Hasn’t connected yet</span>
      ) : (
        <span className={cn("shrink-0 text-xs", presence === "online" ? "text-success" : "text-muted-foreground")}>{presence}</span>
      )}
    </span>
  );
}

/** The runner a database goes through. One that never connected can't be picked: Otterflo can't reach it yet. */
export function RunnerSelect({
  runners,
  value,
  onChange,
  id,
  className,
}: {
  runners: readonly Runner[];
  value: string | null;
  onChange: (runnerId: string) => void;
  id?: string;
  className?: string;
}) {
  const items = Object.fromEntries(runners.map((runner) => [runner.id, runner.name]));
  const current = runners.find((runner) => runner.id === value);
  return (
    <Select value={value} items={items} onValueChange={(next) => next && onChange(String(next))}>
      <SelectTrigger id={id} aria-label="Runner" className={cn("h-8 w-full", className)}>
        <SelectValue placeholder="Pick a runner">{() => (current ? <RunnerLabel runner={current} /> : <span className="text-muted-foreground">Pick a runner</span>)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {runners.map((runner) => (
          <SelectItem key={runner.id} value={runner.id} disabled={!runner.lastSeenAt}>
            <RunnerLabel runner={runner} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The first runner that can serve a database: online first, then one that connected before. */
export function firstServingRunner(runners: readonly Runner[]): Runner | null {
  return runners.find((runner) => runner.status === "online" && runner.lastSeenAt) ?? runners.find((runner) => runner.lastSeenAt) ?? null;
}

/**
 * This database's entry in the runner's sources file: where the file is and Copy, the entry under the database's
 * id, then where the password is and which login it uses. Before it is saved it has no id: `onSave` saves it, and
 * the id fills in. `installed`: a runner the one command installed (hosted Otterflo's way in), with its files
 * where the script puts them and its password in its settings file, read when it starts.
 */
export function SourcesSnippet({
  sourceId,
  settings,
  onSave,
  saving = false,
  installed = false,
}: {
  sourceId: string | null;
  settings: SourceSettings;
  onSave?: () => void;
  saving?: boolean;
  installed?: boolean;
}) {
  const path = installed ? INSTALLED_RUNNER.sourcesFile : sourcesFilePath("macos");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-col overflow-hidden rounded-xl border border-line-raised">
        <div className="flex min-h-11 items-center gap-2 bg-background py-1.5 pr-2 pl-4">
          <code title={path} className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground">
            {path}
          </code>
          {sourceId ? (
            <CopyButton text={sourcesSnippet(sourceId, settings)} what="settings" shortcut="shift+mod+c" />
          ) : onSave ? (
            <Button variant="outline" size="sm" loading={saving} onClick={onSave}>
              Save it to get its id
            </Button>
          ) : null}
        </div>
        <pre tabIndex={0} aria-label="The entry" className="overflow-x-auto bg-commands px-4 py-3 font-mono text-[12px] leading-5 text-commands-foreground outline-none">
          {sourcesSnippet(sourceId ?? "…", settings)}
        </pre>
      </div>
      <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground [&_code]:font-mono [&_code]:text-[12px] [&_code]:text-foreground">
        <li>
          The password goes in <code>{settings.passwordEnv}</code> {installed ? <>in <code>{INSTALLED_RUNNER.envFile}</code>.</> : "on that machine."}
          {installed ? (
            <>
              {" "}
              Then run <code>{INSTALLED_RUNNER.restart}</code>
            </>
          ) : null}
        </li>
        <li>
          It signs in as <code>{settings.user || RUNNER_LOGIN}</code>.{sourceId ? <SetupScriptLink sourceId={sourceId} /> : null}
        </li>
      </ul>
    </div>
  );
}

/** Copies the script that makes that login (GET /v1/plugins/databases/:id/setup-script). */
function SetupScriptLink({ sourceId }: { sourceId: string }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function copy() {
    setBusy(true);
    try {
      await navigator.clipboard.writeText(await queryClient.fetchQuery(setupScriptQuery(sourceId)));
      toast.success("Setup script copied");
    } catch (error) {
      toast.error("Couldn’t copy the setup script", { description: queryErrorText(error) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {" "}
      <button type="button" disabled={busy} onClick={() => void copy()} className="rounded-sm text-link outline-none hover:underline focus-visible:underline disabled:opacity-60">
        Copy the script that makes it
      </button>
    </>
  );
}

/** In the side panel: a database that can't be reached. Its page says why. */
export function Unreachable({ className }: { className?: string }) {
  return (
    <span role="img" aria-label="Can’t be reached" title="Can’t be reached" className={cn("inline-flex size-4 shrink-0 items-center justify-center text-destructive", className)}>
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5" />
    </span>
  );
}

/** How the source's runner stands, with the runners list for owners and admins. */
export function useSourceRunner(source: Pick<Source, "runner" | "status" | "statusMessage">): {
  state: SourceRunnerState;
  runners: Runner[];
  manage: boolean;
} {
  const { workspace } = useActiveWorkspace();
  const { runners, loaded, allowed, query } = useRunners(workspace.id, workspace.role, { enabled: Boolean(source.runner) });
  const listed = allowed && query.isSuccess ? { loaded, ids: runners.map((runner) => runner.id) } : null;
  return { state: sourceRunnerState(source, listed), runners, manage: allowed };
}

const lateWords = (state: SourceRunnerState, manage: boolean): string => {
  if (state === "offline") return manage ? "Nobody can use it until the runner is back. Start it again on its machine, or give the database another one." : "Nobody can use it until the runner is back. An owner or admin can start it again.";
  return manage ? "Nobody can use it until another runner serves it, or Otterflo keeps its connection." : "Nobody can use it until an owner or admin gives it another one.";
};

/**
 * A database whose runner was removed or is offline: what that means and, for owners and admins, the two ways
 * out. Another runner serves it, or Otterflo keeps its connection.
 */
export function RunnerFixCard({ source, className }: { source: Source; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const { state, runners, manage } = useSourceRunner(source);
  const update = useUpdateSource(workspace.id);
  const others = runners.filter((runner) => runner.id !== source.runner?.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const picked = others.find((runner) => runner.id === (chosen ?? firstServingRunner(others)?.id)) ?? null;
  const turn = (toConnection: boolean) => {
    setConnecting(toConnection);
    setProblem(null);
  };

  async function move() {
    if (!picked) return;
    setProblem(null);
    try {
      await update.mutateAsync({ sourceId: source.id, runnerId: picked.id });
      toast.success(`${source.name} goes through ${picked.name} now`, { description: "Add its settings to that runner’s sources file, then check it." });
    } catch (error) {
      setProblem(queryErrorText(error));
    }
  }

  async function connect(event: FormEvent) {
    event.preventDefault();
    const parsed = parseConnectionString(text);
    if ("problem" in parsed) {
      setProblem(parsed.problem);
      return;
    }
    setProblem(null);
    try {
      await update.mutateAsync({ sourceId: source.id, runnerId: null, connection: connectionInput(parsed) });
      toast.success(`Otterflo keeps the connection of ${source.name} now`, { description: "Check it before anyone uses it." });
    } catch (error) {
      setProblem(queryErrorText(error));
    }
  }

  return (
    <section aria-label={`${source.name} can’t be reached`} className={cn("flex w-full min-w-0 items-start gap-3 rounded-xl border border-line-raised bg-background px-4 py-3", className)}>
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-sm wrap-anywhere text-foreground">{runnerProblem(source, state) ?? source.statusMessage ?? "Its runner can’t reach it"}</p>
          <p className="text-xs text-muted-foreground">{lateWords(state, manage)}</p>
        </div>
        {!manage ? null : connecting ? (
          <form className="flex flex-col gap-2" onSubmit={(event) => void connect(event)}>
            <ConnectionField id={`fix-connection-${source.id}`} label="Connection string" value={text} onChange={setText} invalid={Boolean(problem)} />
            {problem ? <FieldError>{problem}</FieldError> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" variant="outline" loading={update.isPending}>
                Save the connection
              </Button>
              <Button size="sm" variant="ghost" onClick={() => turn(false)}>
                Back
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {others.length ? (
                <>
                  <div className="w-52 max-w-full">
                    <RunnerSelect runners={others} value={picked?.id ?? null} onChange={setChosen} className="h-6" />
                  </div>
                  <Button size="sm" variant="outline" disabled={!picked} loading={update.isPending} onClick={() => void move()}>
                    Move it
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="outline" nativeButton={false} render={<Link {...runnersAt("plugins").add()} />}>
                  Add a runner
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => turn(true)}>
                Use a connection instead
              </Button>
            </div>
            {problem ? <FieldError>{problem}</FieldError> : null}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The connection of a database that a runner serves: which runner, and another one for it. The connection itself
 * is in that runner's sources file, never here.
 */
export function ServedByRunner({ source }: { source: Source }) {
  const { workspace } = useActiveWorkspace();
  const { state, runners } = useSourceRunner(source);
  const update = useUpdateSource(workspace.id);
  const current = runners.find((runner) => runner.id === source.runner?.id) ?? null;
  const others = runners.filter((runner) => runner.id !== source.runner?.id);
  const [runnerId, setRunnerId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const target = others.find((runner) => runner.id === runnerId) ?? null;
  // While it is gone, the page says so over its tabs, and what helps.
  const gone = state === "removed" || state === "offline";

  function move() {
    if (!target) return;
    setProblem(null);
    update.mutate(
      { sourceId: source.id, runnerId: target.id },
      {
        onSuccess: () => {
          setRunnerId(null);
          toast.success(`${source.name} goes through ${target.name} now`, { description: "Add its settings to that runner’s sources file, then check it." });
        },
        onError: (error) => setProblem(queryErrorText(error)),
      },
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl border border-line-raised bg-background px-4 py-3">
        {current ? <RunnerMark presence={presenceOf(current)} /> : null}
        <div className="min-w-0 flex-[1_1_240px]">
          <p className="flex min-w-0 items-center gap-2 text-sm">
            {current ? (
              <Link {...runnersAt("plugins").runner(current)} className="min-w-0 truncate rounded-sm outline-none hover:underline focus-visible:underline">
                {current.name}
              </Link>
            ) : (
              <span className="min-w-0 truncate">{source.runner?.name}</span>
            )}
            {gone ? <Tag tone="gray">{state === "removed" ? "Removed" : "Offline"}</Tag> : null}
          </p>
          <p className="text-xs text-muted-foreground">Its sources file has the connection. The password never reaches Otterflo.</p>
        </div>
        {others.length && !gone ? (
          <div className="flex min-w-0 items-center gap-2">
            <div className="w-48">
              <RunnerSelect runners={others} value={runnerId} onChange={setRunnerId} className="h-6" />
            </div>
            <Button variant="outline" size="sm" disabled={!target} loading={update.isPending} onClick={move}>
              Move it
            </Button>
          </div>
        ) : null}
      </div>
      {problem ? <FieldError>{problem}</FieldError> : null}
    </div>
  );
}
