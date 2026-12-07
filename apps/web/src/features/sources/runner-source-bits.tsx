import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Alert02Icon,
  CloudIcon,
  Copy01Icon,
  File01Icon,
  GlobeIcon,
  HugeiconsIcon,
  LockKeyIcon,
  RefreshIcon,
  ServerStack01Icon,
  Shield01Icon,
  UserIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRunners } from "@/features/runners/api";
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
import { DatabaseTile } from "./source-bits";

/*
 * Databases a remote runner serves (W103, W104): where the connection lives (Otterflo or a
 * runner), the runner picker, the entry for the runner's sources file, and the fix for a source
 * whose runner was removed or is offline.
 */

export type { ConnectFrom } from "./connect-from";

const CHOICE_ICONS: Record<ConnectFromChoice["icon"], IconSvgElement> = { cloud: CloudIcon, globe: GlobeIcon, server: ServerStack01Icon };

/**
 * W104's two cards, in the order `connectFromOffer` gives (./connect-from.ts): Otterflo keeps the
 * connection, or a runner does and the password stays there. Hosted Otterflo names them for
 * where the database is, the runner first.
 */
export function ConnectFromCards({ choices, value, onChange }: { choices: readonly ConnectFromChoice[]; value: ConnectFrom; onChange: (next: ConnectFrom) => void }) {
  const cards = choices.map((choice) => ({ ...choice, icon: CHOICE_ICONS[choice.icon], note: choice.lock ? LockKeyIcon : null }));
  return (
    <div role="radiogroup" aria-label="Connect from" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {cards.map((card) => {
        const checked = card.id === value;
        return (
          <label
            key={card.id}
            className={cn(
              "flex cursor-default items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors",
              checked
                ? "border-primary bg-tint has-[:focus-visible]:bg-tint-hover"
                : "border-border bg-background hover:bg-accent has-[:focus-visible]:border-border-focus has-[:focus-visible]:bg-accent",
            )}
          >
            <input type="radio" className="sr-only" name="connect-from" value={card.id} checked={checked} onChange={() => onChange(card.id)} />
            <span
              aria-hidden
              className={cn(
                "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border",
                checked ? "border-primary bg-primary" : "border-border-focus",
              )}
            >
              {checked ? <span className="size-1.5 rounded-full bg-white" /> : null}
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className={cn("flex items-center gap-1.5 text-sm font-semibold", checked ? "text-tint-foreground" : "text-foreground")}>
                <HugeiconsIcon icon={card.icon} strokeWidth={1.75} aria-hidden className="size-4" />
                {card.title}
              </span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {card.note ? <HugeiconsIcon icon={card.note} strokeWidth={1.75} aria-hidden className="size-3" /> : null}
                {card.body}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** One runner in a picker: its mark, its name and whether it is online. */
function RunnerLabel({ runner }: { runner: Runner }) {
  const presence = presenceOf(runner);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <RunnerMark name={runner.name} presence={presence} />
      <span className="truncate">{runner.name}</span>
      {presence === "never" ? (
        <span className="shrink-0 text-xs text-muted-foreground">Hasn’t connected yet</span>
      ) : (
        <span className={cn("shrink-0 text-xs", presence === "online" ? "text-success" : "text-muted-foreground")}>{presence}</span>
      )}
    </span>
  );
}

/**
 * The runner a database goes through. One that never connected can't be picked: Otterflo can't
 * reach it yet. `exclude` leaves a runner out (the one a source has now).
 */
export function RunnerSelect({
  runners,
  value,
  onChange,
  exclude,
  id,
  className,
}: {
  runners: readonly Runner[];
  value: string | null;
  onChange: (runnerId: string) => void;
  exclude?: string | null;
  id?: string;
  className?: string;
}) {
  const shown = runners.filter((runner) => runner.id !== exclude);
  const items = Object.fromEntries(shown.map((runner) => [runner.id, runner.name]));
  const current = shown.find((runner) => runner.id === value);
  return (
    <Select value={value} items={items} onValueChange={(next) => next && onChange(String(next))}>
      <SelectTrigger id={id} aria-label="Runner" className={cn("h-8 w-full", className)}>
        <SelectValue placeholder="Pick a runner">{() => (current ? <RunnerLabel runner={current} /> : <span className="text-muted-foreground">Pick a runner</span>)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {shown.map((runner) => (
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

function copy(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`${what} copied`))
    .catch(() => toast.error(`Couldn't copy the ${what.toLowerCase()}. Select it instead.`));
}

/**
 * The runner's sources file with this database in it (W104): the file's path and Copy, the entry
 * keyed by the source's id, then where the password is and which login it uses. Before the source
 * is saved it has no id: `onSave` saves it, and the id fills in. `installed`: a runner the one
 * command installed (hosted Otterflo's way in), with its files where the script puts them and its
 * password in its settings file, read when it starts.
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
  const text = sourceId ? sourcesSnippet(sourceId, settings) : "";
  const id = sourceId ?? "…";
  const path = installed ? INSTALLED_RUNNER.sourcesFile : sourcesFilePath("macos");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col overflow-hidden rounded-xl border border-border">
        <div className="flex h-10 items-center gap-2 border-b border-border bg-background pr-1.5 pl-3">
          <HugeiconsIcon icon={File01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{path}</code>
          {sourceId ? (
            <Button variant="outline" size="sm" shortcut="shift+mod+c" onClick={() => copy(text, "Settings")}>
              <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
              Copy
            </Button>
          ) : onSave ? (
            <Button size="sm" loading={saving} onClick={onSave}>
              Save it to get its id
            </Button>
          ) : null}
        </div>
        <pre className="overflow-x-auto bg-[#0E0F12] px-4 py-3.5 font-mono text-xs leading-[21px] text-[#E8E8EC] dark:bg-[#121314]">
          <span className="block">{`{ "sources": {`}</span>
          <span className="block">
            {"  "}
            <span className={sourceId ? "text-[#9BABFD]" : "text-[#8E8E96]"}>{JSON.stringify(id)}</span>
            {": {"}
          </span>
          <span className="block">
            {`    "host": ${JSON.stringify(settings.host)}, "port": ${settings.port}, "database": ${JSON.stringify(settings.database)},`}
          </span>
          <span className="block">
            {`    "user": ${JSON.stringify(settings.user)}, `}
            <span className="text-[#FBBF24]">{`"passwordEnv": ${JSON.stringify(settings.passwordEnv)}`}</span>
            {`, "sslMode": ${JSON.stringify(settings.sslMode)}`}
          </span>
          <span className="block">{"  }"}</span>
          <span className="block">{"} }"}</span>
        </pre>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3" />
          Password in <code className="font-mono text-2xs text-foreground">{settings.passwordEnv}</code>
          {installed ? (
            <>
              in <code className="font-mono text-2xs text-foreground">{INSTALLED_RUNNER.envFile}</code>
            </>
          ) : (
            "on that machine"
          )}
        </span>
        {installed ? (
          <span className="flex items-center gap-1.5">
            <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.75} aria-hidden className="size-3" />
            Then <code className="font-mono text-2xs text-foreground">{INSTALLED_RUNNER.restart}</code>
          </span>
        ) : null}
        <span className="flex items-center gap-1.5">
          <HugeiconsIcon icon={UserIcon} strokeWidth={1.75} aria-hidden className="size-3" />
          Login <code className="font-mono text-2xs text-foreground">{settings.user || RUNNER_LOGIN}</code>
        </span>
        {sourceId ? <SetupScriptLink sourceId={sourceId} /> : null}
      </p>
    </div>
  );
}

/** Copies the setup script (GET /v1/plugins/databases/:id/setup-script): it names `otterflo_reader`. */
function SetupScriptLink({ sourceId }: { sourceId: string }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="rounded-sm font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-60"
      onClick={() => {
        setBusy(true);
        queryClient
          .fetchQuery(setupScriptQuery(sourceId))
          .then((script) => copy(script, "Setup script"))
          .catch((error: unknown) => toast.error("Couldn't get the setup script", { description: queryErrorText(error) }))
          .finally(() => setBusy(false));
      }}
    >
      Setup script
    </button>
  );
}

/** The tone of the Unreachable badge: warning, as W103's tree draws it. */
export function UnreachableBadge({ className, compact = false }: { className?: string; compact?: boolean }) {
  // The tree's trailing slot holds one 16px signal: the triangle alone there, named for hover and screen readers.
  if (compact) {
    return (
      <span role="img" aria-label="Unreachable" title="Unreachable" className={cn("inline-flex size-4 shrink-0 items-center justify-center text-warning", className)}>
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-sm bg-warning/12 px-1.5 text-2xs font-medium whitespace-nowrap text-warning",
        className,
      )}
    >
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3" />
      Unreachable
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

/**
 * W103: a database whose runner was removed or is offline. Owners and admins give it another
 * runner ("Move it") or go back to a connection Otterflo keeps; everyone else sees that it is
 * unreachable, and who can fix it.
 */
export function RunnerFixCard({ source, className }: { source: Source; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const { state, runners, manage } = useSourceRunner(source);
  const update = useUpdateSource(workspace.id);
  const others = runners.filter((runner) => runner.id !== source.runner?.id);
  const [runnerId, setRunnerId] = useState<string | null>(() => firstServingRunner(others)?.id ?? null);
  const [withConnection, setWithConnection] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const picked = others.find((runner) => runner.id === runnerId) ?? null;
  const headline = runnerProblem(source, state) ?? source.statusMessage ?? "Its runner can't reach it";

  async function move() {
    if (!picked) return;
    setProblem(null);
    try {
      await update.mutateAsync({ sourceId: source.id, runnerId: picked.id });
      toast.success(`${source.name} goes through ${picked.name} now`, { description: "Add its settings to that runner's sources file, then check it." });
    } catch (error) {
      setProblem(queryErrorText(error));
    }
  }

  async function saveConnection() {
    const parsed = parseConnectionString(text);
    if ("problem" in parsed) {
      setProblem(parsed.problem);
      return;
    }
    setProblem(null);
    try {
      await update.mutateAsync({ sourceId: source.id, runnerId: null, connection: connectionInput(parsed) });
      toast.success(`Otterflo keeps ${source.name}'s connection now`, { description: "Check it before anyone queries it." });
    } catch (error) {
      setProblem(queryErrorText(error));
    }
  }

  return (
    <section
      aria-label={`${source.name}: unreachable`}
      className={cn("flex w-full max-w-[520px] flex-col gap-3 rounded-xl border border-warning/40 bg-warning/4 p-3.5", className)}
    >
      <div className="flex items-start gap-2.5">
        <DatabaseTile size={28} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
            {source.name}
            <span className="font-normal text-muted-foreground">·</span>
            Unreachable
          </span>
          <span className="text-xs text-muted-foreground">{headline}</span>
        </div>
      </div>

      {!manage ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          Owners and admins can fix this.
        </p>
      ) : withConnection ? (
        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">Otterflo keeps the connection instead, encrypted</span>
          <ConnectionField id={`fix-connection-${source.id}`} value={text} onChange={setText} invalid={Boolean(problem)} />
          {problem ? <FieldError>{problem}</FieldError> : null}
          <div className="flex items-center gap-2">
            <Button size="sm" loading={update.isPending} onClick={() => void saveConnection()}>
              Save the connection
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setWithConnection(false)}>
              Back
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label htmlFor={`fix-runner-${source.id}`} className="text-xs text-muted-foreground">
            {state === "offline" ? "Give it another runner, or start this one again" : "Give it another runner"}
          </label>
          {others.length ? (
            <RunnerSelect id={`fix-runner-${source.id}`} runners={others} value={runnerId} onChange={setRunnerId} />
          ) : (
            <p className="text-xs text-muted-foreground">No other runner yet. Add one in Settings › Runners, or use a connection.</p>
          )}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={File01Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
            Add its settings to that runner’s <code className="font-mono text-2xs text-foreground">sources.json</code>
          </p>
          {problem ? <FieldError>{problem}</FieldError> : null}
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={!picked} loading={update.isPending} onClick={() => void move()}>
              Move it
            </Button>
            <Button size="sm" variant="outline" onClick={() => setWithConnection(true)}>
              Use a connection instead
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Access's Connection section for a database a runner serves: which runner, and Move to another.
 * The connection itself lives in that runner's sources file, never here.
 */
export function ServedByRunner({ source, children }: { source: Source; children?: ReactNode }) {
  const { workspace } = useActiveWorkspace();
  const { state, runners } = useSourceRunner(source);
  const update = useUpdateSource(workspace.id);
  const current = runners.find((runner) => runner.id === source.runner?.id) ?? null;
  const [runnerId, setRunnerId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const target = runners.find((runner) => runner.id === runnerId && runner.id !== source.runner?.id) ?? null;

  if (state === "removed" || state === "offline") return <RunnerFixCard source={source} />;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
        {current ? <RunnerMark name={current.name} presence={presenceOf(current)} /> : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{source.runner?.name}</span>
          <span className="text-xs text-muted-foreground">Serves it from its sources file. The password never reaches Otterflo.</span>
        </div>
        <div className="w-56 shrink-0">
          <RunnerSelect runners={runners} value={runnerId} onChange={setRunnerId} exclude={source.runner?.id} />
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!target}
          loading={update.isPending}
          onClick={() => {
            if (!target) return;
            setProblem(null);
            update.mutate(
              { sourceId: source.id, runnerId: target.id },
              {
                onSuccess: () => {
                  setRunnerId(null);
                  toast.success(`Moved to ${target.name}`, { description: "Add its settings to that runner's sources file, then check it." });
                },
                onError: (error) => setProblem(queryErrorText(error)),
              },
            );
          }}
        >
          Move
        </Button>
      </div>
      {problem ? <FieldError>{problem}</FieldError> : null}
      {children}
    </div>
  );
}
