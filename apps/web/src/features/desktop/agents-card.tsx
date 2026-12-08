import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  AiNetworkIcon,
  Alert02Icon,
  ArrowDown01Icon,
  ArrowUpRight01Icon,
  Copy01Icon,
  FileImportIcon,
  FolderOpenIcon,
  HugeiconsIcon,
  InformationCircleIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { bridgeErrorMessage, DESKTOP_EVENT } from "./bridge";
import {
  agentFoundLine,
  agentLogoName,
  agentRows,
  agentsDescription,
  agentsKeys,
  agentsStale,
  agentStateLine,
  agentSwitchProblem,
  desktopAgents,
  movedFilePath,
  pointerFileHint,
  type AgentsView,
  type DesktopAgent,
  type MovedAgentFile,
} from "./agents-model";
import { revealLabel } from "./platform";
import { useDesktopPlatform } from "./queries";

/*
 * Settings › This computer › Agents (contracts/agents-anywhere.md, "Connect, per agent"), in the
 * family of the Claude Code card: one row per agent Otterflo writes a pointer file for, whether
 * it is on this computer, and its switch. On writes the agent's file (read only), which starts the
 * app's helper with a client made for this computer: nothing to sign in to. Off removes the file and
 * ends the client's connections. Files of the person's own that were in the way are kept in
 * .otterflo/your-files, and the card offers what to do with them.
 */

/** The card's data, read again whenever the app says agents, drives or sync changed. Null data: an app without agents. */
export function useDesktopAgents(workspaceId: string, userId: string) {
  const bridge = desktopAgents();
  const queryClient = useQueryClient();
  useEffect(() => {
    const handler = (event: Event) => {
      if (agentsStale((event as CustomEvent).detail)) void queryClient.invalidateQueries({ queryKey: agentsKeys.all });
    };
    window.addEventListener(DESKTOP_EVENT, handler);
    return () => window.removeEventListener(DESKTOP_EVENT, handler);
  }, [queryClient]);
  return useQuery<AgentsView | null>({
    queryKey: agentsKeys.one(userId, workspaceId),
    queryFn: () => (bridge ? bridge.agents(workspaceId, { userId }) : Promise.resolve(null)),
    // An agent's first use is its own: the app says when, and while one is awaited the card looks again.
    refetchInterval: (query) => (query.state.data?.agents.some((agent) => agent.state === "waiting") ? 10_000 : 60_000),
  });
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied the ${what}`);
  } catch {
    toast.error(`Couldn't copy the ${what}`, { description: "Select it and copy it by hand." });
  }
}

export function AgentsCard({
  workspaceId,
  userId,
  displayRoot,
}: {
  workspaceId: string;
  userId: string;
  /** `~/Code/acme`, for the card's words. */
  displayRoot: string | null;
}) {
  const bridge = desktopAgents();
  const queryClient = useQueryClient();
  const view = useDesktopAgents(workspaceId, userId);
  const [working, setWorking] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const key = agentsKeys.one(userId, workspaceId);
  if (!bridge) return null;
  if (view.isPending) return <Skeleton className="h-[220px] rounded-lg" />;
  const data = view.data;
  if (!data) return null;
  const options = { userId };

  const act = async (what: string, call: () => Promise<AgentsView>, problem: (error: unknown) => string) => {
    setWorking(what);
    try {
      queryClient.setQueryData(key, await call());
    } catch (error) {
      toast.error(problem(error));
      void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      setWorking(null);
    }
  };
  const toggle = (agent: DesktopAgent, on: boolean) =>
    void act(agent.id, () => bridge.setAgentConnected(workspaceId, agent.id, on, options), (error) => agentSwitchProblem(error, agent));
  const addToInstructions = (file: MovedAgentFile) =>
    void act(`moved:${file.path}`, () => bridge.addMovedToInstructions(workspaceId, file.path, options), (error) => bridgeErrorMessage(error));
  const dismiss = (file: MovedAgentFile) =>
    void act(`moved:${file.path}`, () => bridge.dismissMovedFile(workspaceId, file.path, options), (error) => bridgeErrorMessage(error));
  const reveal = (file: MovedAgentFile) => {
    const path = movedFilePath(data.root, file.to);
    if (path) void bridge.revealInFinder(path).catch((error) => toast.error(bridgeErrorMessage(error)));
  };

  const rows = agentRows(data.agents);
  const listed = more ? [...rows.shown, ...rows.more] : rows.shown;
  return (
    <section aria-label="Agents" className="flex flex-col rounded-lg border border-border bg-background">
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span aria-hidden className="flex size-[30px] shrink-0 items-center justify-center rounded-md bg-tint text-primary">
          <HugeiconsIcon icon={AiNetworkIcon} strokeWidth={1.6} className="size-[18px]" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-semibold text-foreground">Agents</span>
          <span className="text-xs text-muted-foreground">{agentsDescription(data, displayRoot)}</span>
        </div>
      </div>

      {data.notice ? (
        <p className="flex items-center gap-2 border-t border-border bg-tint px-4 py-2.5 text-xs text-tint-foreground">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{data.notice}</span>
        </p>
      ) : null}

      {data.moved.map((file) => (
        <MovedRow
          key={file.path}
          file={file}
          busy={working === `moved:${file.path}`}
          canReveal={data.root !== null}
          onAdd={() => addToInstructions(file)}
          onDismiss={() => dismiss(file)}
          onReveal={() => reveal(file)}
        />
      ))}

      <div role="table" aria-label="Agents and their connection" className="flex flex-col">
        {listed.map((agent) => (
          <AgentRow
            key={agent.id}
            agent={agent}
            agents={data.agents}
            busy={working === agent.id}
            disabled={working !== null}
            onToggle={(on) => toggle(agent, on)}
          />
        ))}
      </div>

      {rows.more.length > 0 ? (
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((open) => !open)}
          className="flex h-9 items-center gap-1.5 border-t border-border px-4 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3.5 transition-transform", more && "rotate-180")} />
          {more ? "Fewer agents" : `${rows.more.length} more ${rows.more.length === 1 ? "agent" : "agents"}, not on this computer`}
          {!more ? (
            <span aria-hidden className="ml-1 flex items-center gap-1">
              {rows.more.map((agent) => (
                <AgentLogo key={agent.id} agent={{ id: agent.id, logo: agentLogoName(agent.id) }} size={16} className="opacity-70" />
              ))}
            </span>
          ) : null}
        </button>
      ) : null}

      <div className="flex items-center gap-2 border-t border-border bg-sidebar px-4 py-2.5 text-xs text-muted-foreground last:rounded-b-lg">
        <span className="shrink-0">Another agent?</span>
        <code className="min-w-0 truncate font-mono text-[11.5px] text-foreground">{data.serverUrl}</code>
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon-sm" aria-label="Copy the MCP address" onClick={() => void copy(data.serverUrl, "MCP address")} />}
          >
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>Copy the MCP address: it signs in the same way</TooltipContent>
        </Tooltip>
      </div>

      {data.problem ? (
        <p role="alert" className="flex items-center gap-1.5 rounded-b-lg border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">{data.problem}</span>
        </p>
      ) : null}
    </section>
  );
}

function StateDot({ tone }: { tone: ReturnType<typeof agentStateLine>["tone"] }) {
  if (tone === "failed") return <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-warning" />;
  return (
    <span
      aria-hidden
      className={cn(
        "size-[7px] shrink-0 rounded-full",
        tone === "ok" && "bg-success",
        tone === "waiting" && "bg-primary",
        tone === "off" && "border-[1.5px] border-border-focus",
      )}
    />
  );
}

function AgentRow({
  agent,
  agents,
  busy,
  disabled,
  onToggle,
}: {
  agent: DesktopAgent;
  agents: readonly DesktopAgent[];
  busy: boolean;
  disabled: boolean;
  onToggle: (on: boolean) => void;
}) {
  const state = agentStateLine(agent);
  return (
    <div role="row" className="flex flex-col border-t border-border px-4 py-2.5">
      <div className="flex items-center gap-3">
        <span role="cell" className="flex min-w-0 flex-1 items-center gap-2.5">
          <AgentLogo agent={{ id: agent.id, logo: agentLogoName(agent.id) }} size={20} className={cn(!agent.found && !agent.on && "opacity-60")} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-[13px] leading-[18px] font-medium text-foreground">{agent.name}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span className="shrink-0">{agentFoundLine(agent)}</span>
              {!agent.found ? (
                <a href={agent.installUrl} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-0.5 font-medium text-link hover:underline">
                  Get it
                  <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
                </a>
              ) : null}
              <span aria-hidden>·</span>
              <Tooltip>
                <TooltipTrigger render={<code tabIndex={0} className="truncate font-mono text-[11px] outline-none focus-visible:underline" />}>{agent.file}</TooltipTrigger>
                <TooltipContent className="h-auto max-w-72 py-1.5 whitespace-normal">{pointerFileHint(agent, agents)}</TooltipContent>
              </Tooltip>
            </span>
          </span>
        </span>
        <span role="cell" className="flex w-[264px] shrink-0 items-center gap-1.5">
          <StateDot tone={state.tone} />
          <span
            className={cn(
              "min-w-0 text-xs",
              state.tone === "ok" && "font-medium text-success",
              state.tone === "waiting" && "font-medium text-foreground",
              state.tone === "off" && "text-muted-foreground",
              state.tone === "failed" && "text-foreground",
            )}
          >
            {state.text}
          </span>
        </span>
        <span role="cell" className="flex w-[52px] shrink-0 items-center justify-end gap-1.5">
          {busy ? <Spinner className="size-3.5 text-muted-foreground" aria-label="Working" /> : null}
          <Switch checked={agent.on} disabled={disabled} onCheckedChange={onToggle} aria-label={`Connect ${agent.name}`} />
        </span>
      </div>
      {agent.state === "waiting" && agent.firstSteps ? (
        <span className="mt-1.5 ml-[30px] flex items-start gap-1.5 rounded-sm bg-sidebar px-2 py-1.5 text-xs text-muted-foreground">
          <span className="shrink-0 font-medium text-foreground">Once:</span>
          <span className="min-w-0">{agent.firstSteps}</span>
        </span>
      ) : null}
    </div>
  );
}

function MovedRow({
  file,
  busy,
  canReveal,
  onAdd,
  onDismiss,
  onReveal,
}: {
  file: MovedAgentFile;
  busy: boolean;
  canReveal: boolean;
  onAdd: () => void;
  onDismiss: () => void;
  onReveal: () => void;
}) {
  const platform = useDesktopPlatform();
  return (
    <div className="flex items-start gap-3 border-t border-border bg-[#FBFAFF] px-4 py-3 dark:bg-tint/40">
      <HugeiconsIcon icon={FileImportIcon} strokeWidth={1.6} aria-hidden className="mt-px size-[18px] shrink-0 text-primary" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[13px] leading-[18px] text-foreground">{file.message}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <code className="truncate font-mono text-[11px]">{file.to}</code>
          {canReveal ? (
            <Button variant="link" size="sm" className="h-auto gap-1 px-0 text-xs font-medium" onClick={onReveal}>
              <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
              {revealLabel(platform)}
            </Button>
          ) : null}
        </span>
      </div>
      <span className="flex shrink-0 items-center gap-1.5">
        {file.instructions ? (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onDismiss}>
              Not now
            </Button>
            <Button size="sm" loading={busy} disabled={busy} onClick={onAdd}>
              Add to my instructions
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" loading={busy} disabled={busy} onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </span>
    </div>
  );
}
