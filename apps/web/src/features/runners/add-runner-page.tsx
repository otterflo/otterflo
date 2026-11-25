import { Link, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Spinner } from "@otterflo/ui/components/spinner";
import {
  Alert02Icon,
  ArrowDown02Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Copy01Icon,
  CubeIcon,
  HugeiconsIcon,
  Key01Icon,
  Shield01Icon,
  Tick02Icon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { env } from "@/env";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { canManageWorkspace } from "@/features/settings/permissions";
import { useCreateRunner, useRunners } from "./api";
import { AgentLogo } from "@/lib/agents";
import { useServedAgents } from "./runner-bits";
import { copyText, SetupBlock } from "./setup-block";
import { OTHER_KEYS, sourcesFilePath } from "./setup-commands";
import { presenceOf, providerChip, runnerNameProblem, statusWord } from "./status";
import type { CreatedRunner, Runner } from "./types";

/**
 * Add a runner (W100): name it, copy its token (shown this once), start it on the machine, then
 * watch it connect: "Waiting for it to connect…" turns into "Connected · runs …" by itself.
 * Leaving the page loses the token; the runner stays, and a lost token means adding it again.
 */
export function AddRunnerPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const create = useCreateRunner(workspace.id);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedRunner | null>(null);
  // Every 3 seconds until it connects: the page updates by itself.
  const [connected, setConnected] = useState(false);
  const { runners } = useRunners(workspace.id, workspace.role, { poll: created && !connected ? 3_000 : false });
  const live: Runner | null = created ? (runners.find((runner) => runner.id === created.id) ?? created) : null;
  if (live?.lastSeenAt && !connected) setConnected(true);

  if (!canManageWorkspace(workspace.role)) {
    return (
      <Column>
        <p className="flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          Only owners and admins add runners.
        </p>
      </Column>
    );
  }

  async function submit() {
    const problem = runnerNameProblem(name, runners.map((runner) => runner.name));
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    try {
      setCreated(await create.mutateAsync(name.trim()));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't add the runner. Try again.");
    }
  }

  const finishLater = () => void navigate(at.settings("runners"));
  const done = () => void navigate(live ? at.runner(live) : at.settings("runners"));

  return (
    <Column>
      <header className="flex flex-col gap-1">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted-foreground">
          <Link {...at.settings("runners")} className="rounded-sm outline-none hover:text-foreground focus-visible:text-foreground">
            Runners
          </Link>
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3" />
        </nav>
        <h1 className="text-xl font-semibold tracking-[-0.01em]">Add a runner</h1>
      </header>

      <ol className="flex flex-col">
        <Step number={1} state={created ? "done" : "active"} title="Name it">
          <form
            noValidate
            className="flex flex-wrap items-start gap-x-3 gap-y-1"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <div className="flex w-[360px] max-w-full flex-col gap-1">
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
                className="h-8"
              />
              <FieldError>{error}</FieldError>
            </div>
            {created ? null : (
              <Button type="submit" size="lg" shortcut="mod+enter" loading={create.isPending}>
                Create runner
              </Button>
            )}
            <span className="flex h-8 items-center text-xs text-muted-foreground">Shown to owners and admins, and in the “where” picker</span>
          </form>
        </Step>

        <Step
          number={2}
          state={created ? "done" : "waiting"}
          title="Its token"
          badge={
            created ? (
              <span className="inline-flex h-[18px] items-center gap-1 rounded-sm bg-warning/12 px-1.5 text-2xs font-medium text-warning">
                <HugeiconsIcon icon={ViewIcon} strokeWidth={2} aria-hidden className="size-3" />
                Shown once
              </span>
            ) : null
          }
        >
          {created ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-border bg-background px-3">
                  <HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <code className="min-w-0 flex-1 truncate font-mono text-[13px] text-foreground select-all">{created.token}</code>
                </div>
                <Button size="lg" className="h-10" shortcut="shift+mod+c" onClick={() => copyText(created.token, "Token")}>
                  <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
                  Copy
                </Button>
              </div>
              <p className="flex items-center gap-1.5 text-xs text-warning">
                <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
                You won’t see this again. Keep it like a password: it lets a machine take {workspace.name}’s runs.
              </p>
            </div>
          ) : null}
        </Step>

        <Step
          number={3}
          state={!created ? "waiting" : connected ? "done" : "active"}
          title="Start it on the machine"
          aside={
            created ? (
              <span className="flex items-center gap-1.5">
                <HugeiconsIcon icon={CubeIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
                Needs Docker running, for sandboxes
              </span>
            ) : null
          }
        >
          {created ? (
            <div className="flex flex-col gap-2.5">
              <SetupBlock apiUrl={env.apiUrl} token={created.token} />
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                Other keys it reads:
                {OTHER_KEYS.map((key) => (
                  <code key={key} className="rounded-sm border border-border bg-muted px-1.5 py-px font-mono text-2xs text-foreground">
                    {key}
                  </code>
                ))}
                <span aria-hidden>·</span>
                Databases go in
                <code className="rounded-sm border border-border bg-muted px-1.5 py-px font-mono text-2xs text-foreground">{sourcesFilePath("macos")}</code>
              </p>
            </div>
          ) : null}
        </Step>

        <Step number={4} state={!created ? "waiting" : connected ? "done" : "next"} title="Connect" last>
          {live ? <ConnectState runner={live} workspaceId={workspace.id} /> : null}
        </Step>
      </ol>

      <footer className="flex items-center justify-end gap-2 border-t border-border pt-4">
        <Button variant="outline" size="lg" shortcut="escape" onClick={finishLater}>
          {created ? "Finish later" : "Cancel"}
        </Button>
        <Button size="lg" shortcut={created ? "mod+enter" : undefined} disabled={!connected} onClick={done}>
          Done
        </Button>
      </footer>
    </Column>
  );
}

/** The settings column, without SettingsPage's title row: this page has a breadcrumb and steps. */
function Column({ children }: { children: ReactNode }) {
  return (
    <ShortcutScope page className="flex flex-1 flex-col items-center px-6 pt-8 pb-16">
      <div className="flex w-full max-w-[896px] min-w-0 flex-col gap-6">{children}</div>
    </ShortcutScope>
  );
}

/** Done, the one to do now, the one after it (its content shows, its number outlined), or not yet. */
type StepState = "done" | "active" | "next" | "waiting";

/** A numbered step on the left rail: a tick once done, indigo while it's the one to do. */
function Step({
  number,
  state,
  title,
  badge,
  aside,
  last = false,
  children,
}: {
  number: number;
  state: StepState;
  title: string;
  badge?: ReactNode;
  aside?: ReactNode;
  last?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3.5" aria-current={state === "active" ? "step" : undefined}>
      <div className="flex w-6 shrink-0 flex-col items-center">
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums",
            state === "done" && "bg-tint text-tint-foreground",
            state === "active" && "bg-primary text-primary-foreground",
            (state === "waiting" || state === "next") && "border border-border-focus/70 text-muted-foreground",
          )}
        >
          {state === "done" ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.25} aria-label="Done" className="size-3.5" /> : number}
        </span>
        {last ? null : <span aria-hidden className="mt-1 w-px flex-1 bg-border" />}
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-2.5", last ? "pb-2" : "pb-7")}>
        <div className="flex min-h-6 items-center gap-2">
          <h2 className={cn("text-sm font-semibold", state === "waiting" && "text-muted-foreground")}>{title}</h2>
          {badge}
          {aside ? <span className="ml-auto text-xs text-muted-foreground">{aside}</span> : null}
        </div>
        {children}
      </div>
    </li>
  );
}

/** Step 4: waiting, then what it reported once connected. */
function ConnectState({ runner, workspaceId }: { runner: Runner; workspaceId: string }) {
  const presence = presenceOf(runner);
  const agents = useServedAgents(workspaceId, runner.serves.agents);
  if (presence === "never") {
    return (
      <div className="flex flex-col gap-2">
        <div role="status" className="flex items-center gap-3 rounded-xl border border-border px-4 py-2.5">
          <Spinner variant="current" className="size-4 text-primary" aria-hidden />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">Waiting for it to connect…</span>
            <span className="text-xs text-muted-foreground">This page updates by itself</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/60" />
            {runner.name} · never connected
          </span>
        </div>
        <span className="flex items-center gap-1.5 pl-1 text-xs text-muted-foreground">
          <HugeiconsIcon icon={ArrowDown02Icon} strokeWidth={1.75} aria-hidden className="size-3" />
          then it shows what it can run
        </span>
      </div>
    );
  }
  // An OpenAI-compatible address is local models, not a key.
  const keys = runner.serves.models.map((provider) => (provider === "openai-compatible" ? providerChip(provider) : `${providerChip(provider)} key`));
  const databases = runner.serves.sources.length;
  return (
    <div role="status" className="flex min-h-12 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-success/30 bg-success/8 px-4 py-2.5 text-sm">
      <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-4.5 shrink-0 text-success" />
      <span className="font-medium text-success">{presence === "online" ? "Connected" : `Connected, now ${statusWord(presence).toLowerCase()}`}</span>
      {agents.length > 0 ? (
        <>
          <span aria-hidden className="text-muted-foreground">·</span>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">runs</span>
            {agents.map((agent, index) => (
              <span key={agent.id} className="flex items-center gap-1">
                <AgentLogo agent={agent} size={16} />
                {agentDisplayName(agent, { list: true })}
                {index < agents.length - 1 ? "," : null}
              </span>
            ))}
          </span>
        </>
      ) : (
        <>
          <span aria-hidden className="text-muted-foreground">·</span>
          <span className="text-muted-foreground">no agent images yet</span>
        </>
      )}
      {keys.length > 0 ? (
        <>
          <span aria-hidden className="text-muted-foreground">·</span>
          <span>{keys.join(", ")}</span>
        </>
      ) : null}
      {databases > 0 ? (
        <>
          <span aria-hidden className="text-muted-foreground">·</span>
          <span>{databases === 1 ? "1 database" : `${databases} databases`}</span>
        </>
      ) : null}
      {!runner.serves.sandbox ? (
        <span className="basis-full pl-7 text-xs text-warning">Docker isn’t answering on that machine, so runs can’t start there yet.</span>
      ) : null}
    </div>
  );
}
