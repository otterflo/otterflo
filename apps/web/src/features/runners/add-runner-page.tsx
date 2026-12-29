import { useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Spinner } from "@otterflo/ui/components/spinner";
import { CheckmarkCircle02Icon, Copy01Icon, HugeiconsIcon, Key01Icon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { canManageWorkspace } from "@/features/settings/permissions";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { usePageKey } from "@/lib/page-keys";
import { useCreateRunner, useRunners } from "./api";
import { useServedAgents } from "./runner-bits";
import { ManagersOnly, RunnerScreen } from "./runner-screen";
import { useRunnersAt } from "./routes";
import { copyText, SetupBlock } from "./setup-block";
import { OTHER_KEYS, sourcesFilePath } from "./setup-commands";
import { presenceOf, providerChip, runnerNameProblem, statusWord } from "./status";
import type { CreatedRunner, Runner } from "./types";

const HERE = { label: "Add a runner" };

/** Adding a runner. Its steps have hooks of their own, so a member's page never runs half of them. */
export function AddRunnerPage() {
  const { workspace } = useActiveWorkspace();
  return (
    <RunnerScreen here={HERE}>
      <PageTitle>Add a runner</PageTitle>
      <div className="flex min-w-0 flex-col pt-6">
        {canManageWorkspace(workspace.role) ? <AddRunner /> : <ManagersOnly>Only owners and admins add runners.</ManagersOnly>}
      </div>
    </RunnerScreen>
  );
}

/**
 * Name it, copy its token (shown this once), start it on the machine, then watch it connect: the page
 * updates by itself. Leaving loses the token. The runner stays, and a lost token means adding it again.
 */
function AddRunner() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const runnersAt = useRunnersAt();
  const create = useCreateRunner(workspace.id);
  const form = useRef<HTMLFormElement>(null);
  // None of them while someone types in the chat beside it.
  const createKey = usePageKey("mod+enter", form);
  const leaveKey = usePageKey("escape", form);
  const copyKey = usePageKey("shift+mod+c");
  const doneKey = usePageKey("mod+enter");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedRunner | null>(null);
  const [connected, setConnected] = useState(false);
  // Every 3 seconds until it connects.
  const { runners } = useRunners(workspace.id, workspace.role, { poll: created && !connected ? 3_000 : false });
  const live: Runner | null = created ? (runners.find((runner) => runner.id === created.id) ?? created) : null;
  if (live?.lastSeenAt && !connected) setConnected(true);

  async function submit() {
    if (create.isPending) return;
    const problem = runnerNameProblem(name, runners.map((runner) => runner.name));
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    try {
      setCreated(await create.mutateAsync(name.trim()));
    } catch (caught) {
      setError(failureText(caught, "It couldn’t be added. Try again."));
    }
  }

  const finishLater = () => void navigate(runnersAt.list());
  const done = () => void navigate(live ? runnersAt.runner(live) : runnersAt.list());

  return (
    <>
      <ol className="flex flex-col">
        <Step number={1} state={created ? "done" : "active"} title="Name it">
          <form
            ref={form}
            noValidate
            className="flex flex-wrap items-start gap-x-3 gap-y-1"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="flex max-w-[360px] min-w-0 flex-[1_1_220px] flex-col gap-1">
              <Input
                autoFocus
                aria-label="Name"
                value={name}
                maxLength={60}
                autoComplete="off"
                placeholder="Studio Mac mini"
                disabled={Boolean(created)}
                aria-invalid={error ? true : undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  if (error) setError(null);
                }}
              />
              <FieldError>{error}</FieldError>
            </div>
            {created ? null : (
              <Button type="submit" shortcut={createKey} loading={create.isPending}>
                Create runner
              </Button>
            )}
            <p className="basis-full text-xs text-muted-foreground">Owners and admins see it, here and where they pick what a run runs on.</p>
          </form>
        </Step>

        <Step
          number={2}
          state={created ? "done" : "waiting"}
          title="Its token"
          aside={created ? "Shown once" : null}
        >
          {created ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-md border border-line-raised bg-card px-3">
                  <HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <code className="min-w-0 flex-1 truncate text-sm text-foreground select-all">{created.token}</code>
                </div>
                <Button variant="outline" size="page" shortcut={copyKey} onClick={() => copyText(created.token, "Token")}>
                  <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                  Copy
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                You won’t see this again. Keep it like a password: it lets a machine take {workspace.name}’s runs.
              </p>
            </div>
          ) : null}
        </Step>

        <Step
          number={3}
          state={!created ? "waiting" : connected ? "done" : "active"}
          title="Start it on the machine"
          aside={created ? "Needs Docker running, for sandboxes" : null}
        >
          {created ? (
            <div className="flex flex-col gap-2.5">
              <SetupBlock apiUrl={env.apiUrl} token={created.token} />
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                Other keys it reads:
                {OTHER_KEYS.map((key) => (
                  <code key={key} className="rounded-sm bg-muted px-1.5 py-px font-mono text-[11.5px] wrap-anywhere text-foreground">
                    {key}
                  </code>
                ))}
                <span aria-hidden>·</span>
                Databases go in
                <code className="rounded-sm bg-muted px-1.5 py-px font-mono text-[11.5px] wrap-anywhere text-foreground">{sourcesFilePath("macos")}</code>
              </p>
            </div>
          ) : null}
        </Step>

        <Step number={4} state={!created ? "waiting" : connected ? "done" : "next"} title="Connect" last>
          {live ? <ConnectState runner={live} workspaceId={workspace.id} /> : null}
        </Step>
      </ol>

      <footer className="flex items-center justify-end gap-2 border-t border-line-subtle pt-4">
        <Button variant="outline" size="page" shortcut={leaveKey} onClick={finishLater}>
          {created ? "Finish later" : "Cancel"}
        </Button>
        {created ? (
          <Button size="page" shortcut={doneKey} disabled={!connected} onClick={done}>
            Done
          </Button>
        ) : null}
      </footer>
    </>
  );
}

/** Done, the one to do now, the one after it (its content shows, its number outlined), or not yet. */
type StepState = "done" | "active" | "next" | "waiting";

/** A numbered step on the left rail: a tick once done, the main color while it's the one to do. */
function Step({
  number,
  state,
  title,
  aside,
  last = false,
  children,
}: {
  number: number;
  state: StepState;
  title: string;
  /** A few quiet words beside its name. */
  aside?: string | null;
  last?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3.5" aria-current={state === "active" ? "step" : undefined}>
      <div className="flex w-6 shrink-0 flex-col items-center">
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums",
            state === "done" && "bg-tag-green text-tag-green-foreground",
            state === "active" && "bg-primary text-primary-foreground",
            (state === "waiting" || state === "next") && "border border-border-focus text-muted-foreground",
          )}
        >
          {state === "done" ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.25} aria-label="Done" className="size-3.5" /> : number}
        </span>
        {last ? null : <span aria-hidden className="mt-1 w-px flex-1 bg-line-raised" />}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-2.5", last ? "pb-2" : "pb-7")}>
        <div className="flex min-h-6 flex-wrap items-baseline gap-x-2.5">
          <h2 className={cn("text-sm font-semibold", state === "waiting" && "text-muted-foreground")}>{title}</h2>
          {aside ? <span className="text-sm text-muted-foreground">{aside}</span> : null}
        </div>
        {children}
      </div>
    </li>
  );
}

/** The last step: waiting, then what it reported once connected. */
function ConnectState({ runner, workspaceId }: { runner: Runner; workspaceId: string }) {
  const presence = presenceOf(runner);
  const agents = useServedAgents(workspaceId, runner.serves.agents);
  if (presence === "never") {
    return (
      <div role="status" className="flex items-center gap-3 rounded-xl border border-line-raised px-4 py-2.5">
        <Spinner variant="current" className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm">Waiting for {runner.name} to connect…</span>
          <span className="text-xs text-muted-foreground">This page updates by itself, then says what it can run.</span>
        </span>
      </div>
    );
  }
  return (
    <div role="status" className="flex items-start gap-3 rounded-xl border border-line-raised px-4 py-2.5">
      <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm">{presence === "online" ? "Connected" : `It connected, and is ${statusWord(presence).toLowerCase()} now`}</span>
        <span className="text-xs text-muted-foreground">{connectedLine(runner, agents.map((agent) => agentDisplayName(agent, { list: true })))}</span>
        {!runner.serves.sandbox ? <span className="text-xs text-destructive">Docker isn’t answering on that machine, so runs can’t start there yet.</span> : null}
      </span>
    </div>
  );
}

/** "Runs Claude Code, Codex · Anthropic key · 1 database". */
export function connectedLine(runner: Pick<Runner, "serves">, agents: readonly string[]): string {
  // An address for local models is no key.
  const keys = runner.serves.models.map((provider) => (provider === "openai-compatible" ? providerChip(provider) : `${providerChip(provider)} key`));
  const databases = runner.serves.sources.length;
  return [
    agents.length ? `Runs ${agents.join(", ")}` : "No agent images yet",
    keys.join(", "),
    databases ? (databases === 1 ? "1 database" : `${databases} databases`) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
