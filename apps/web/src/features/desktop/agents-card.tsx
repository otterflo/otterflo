import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tag } from "@otterflo/ui/components/tag";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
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
import { saveAtOnce } from "@/features/settings/api";
import { CardHead, CardHeadSkeleton, CardStrip, LoadError, SettingsCard } from "@/features/settings/settings-page";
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
  agentUse,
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
  /** The switches the app is still answering for. */
  const [going, setGoing] = useState<readonly string[]>([]);
  // Every agent, in the order they were listed when the rest was asked for: a row doesn't jump away from under the pointer when its switch goes on.
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const key = agentsKeys.one(userId, workspaceId);
  const options = { userId };
  const connect = useMutation(
    saveAtOnce(queryClient, {
      queryKey: key,
      // Whether it is connected then is the app's to say.
      change: (data: AgentsView, { id, on }: { id: string; on: boolean }) => ({ ...data, agents: data.agents.map((agent) => (agent.id === id ? { ...agent, on } : agent)) }),
      save: ({ id, on }) => bridge!.setAgentConnected(workspaceId, id, on, options),
      onSaved: (data) => queryClient.setQueryData(key, data),
    }),
  );
  if (!bridge) return null;
  if (view.isPending) return <CardHeadSkeleton />;
  if (view.isError) return <LoadError error={new Error(bridgeErrorMessage(view.error))} onRetry={() => void view.refetch()} />;
  const data = view.data;
  if (!data) return null;

  const toggle = (agent: DesktopAgent, on: boolean) => {
    setGoing((ids) => [...ids, agent.id]);
    void connect
      .mutateAsync({ id: agent.id, on })
      .catch((error: unknown) => toast.error(agentSwitchProblem(error, agent)))
      .finally(() => setGoing((ids) => ids.filter((id, index) => index !== ids.indexOf(agent.id))));
  };
  const act = async (file: MovedAgentFile, call: () => Promise<AgentsView>) => {
    setWorking(file.path);
    try {
      queryClient.setQueryData(key, await call());
    } catch (error) {
      toast.error(bridgeErrorMessage(error));
      void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      setWorking(null);
    }
  };
  const reveal = (file: MovedAgentFile) => {
    const path = movedFilePath(data.root, file.to);
    if (path) void bridge.revealInFinder(path).catch((error) => toast.error(bridgeErrorMessage(error)));
  };

  const rows = agentRows(data.agents);
  const listed = order ? order.flatMap((id) => data.agents.find((agent) => agent.id === id) ?? []) : rows.shown;
  return (
    <section aria-label="Agents">
      <SettingsCard>
        <CardHead mark={<ColorIcon name="agent" size={32} />} title="Agents" line={agentsDescription(data, displayRoot)} />

        {data.notice ? <CardStrip icon={InformationCircleIcon}>{data.notice}</CardStrip> : null}

        {data.moved.map((file) => (
          <MovedRow
            key={file.path}
            file={file}
            busy={working === file.path}
            canReveal={data.root !== null}
            onAdd={() => void act(file, () => bridge.addMovedToInstructions(workspaceId, file.path, options))}
            onDismiss={() => void act(file, () => bridge.dismissMovedFile(workspaceId, file.path, options))}
            onReveal={() => reveal(file)}
          />
        ))}

        <div role="table" aria-label="Agents and their connection" className="flex flex-col">
          {listed.map((agent) => (
            <AgentRow key={agent.id} agent={agent} agents={data.agents} busy={going.includes(agent.id)} onToggle={(on) => toggle(agent, on)} />
          ))}
        </div>

        {order || rows.more.length > 0 ? (
          <button
            type="button"
            aria-expanded={order !== null}
            onClick={() => setOrder(order ? null : [...rows.shown, ...rows.more].map((agent) => agent.id))}
            className="flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-t border-border px-5 py-2.5 text-left text-xs text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent"
          >
            <span className="flex items-center gap-1.5">
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className={cn("size-3.5 shrink-0 transition-transform", order && "rotate-180")} />
              {order ? "Fewer agents" : `${rows.more.length} more ${rows.more.length === 1 ? "agent" : "agents"}, not on this computer`}
            </span>
            {order ? null : (
              <span aria-hidden className="flex items-center gap-1">
                {rows.more.map((agent) => (
                  <AgentLogo key={agent.id} agent={{ id: agent.id, logo: agentLogoName(agent.id) }} size={16} className="opacity-70" />
                ))}
              </span>
            )}
          </button>
        ) : null}

        <CardStrip
          action={
            <Tooltip>
              <TooltipTrigger
                render={<Button variant="ghost" size="icon-sm" aria-label="Copy the MCP address" onClick={() => void copy(data.serverUrl, "MCP address")} />}
              >
                <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.75} />
              </TooltipTrigger>
              <TooltipContent>Copy the MCP address: it signs in the same way</TooltipContent>
            </Tooltip>
          }
        >
          Another agent? <code className="wrap-anywhere text-foreground">{data.serverUrl}</code>
        </CardStrip>

        {data.problem ? (
          <CardStrip role="alert" tone="red" icon={Alert02Icon}>
            {data.problem}
          </CardStrip>
        ) : null}
      </SettingsCard>
    </section>
  );
}

/** How an agent stands, beside its name. Nothing for one that is off: its switch says so. */
function StateTag({ agent }: { agent: DesktopAgent }) {
  const { tone } = agentStateLine(agent);
  if (tone === "off") return null;
  return <Tag tone={tone === "ok" ? "green" : tone === "waiting" ? "blue" : "red"}>{tone === "failed" ? "Not connected" : "Connected"}</Tag>;
}

function AgentRow({ agent, agents, busy, onToggle }: { agent: DesktopAgent; agents: readonly DesktopAgent[]; busy: boolean; onToggle: (on: boolean) => void }) {
  const state = agentStateLine(agent);
  const use = agentUse(agent);
  return (
    <div role="row" className="flex items-start gap-4 border-t border-border px-5 py-3">
      <div role="cell" className="flex min-w-0 flex-1 items-start gap-3">
        <AgentLogo agent={{ id: agent.id, logo: agentLogoName(agent.id) }} size={24} className={cn("mt-px", !agent.found && !agent.on && "opacity-60")} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[15px] leading-[22px] font-medium text-foreground">{agent.name}</span>
            <StateTag agent={agent} />
          </span>
          <span className="text-xs wrap-anywhere text-muted-foreground">
            {agentFoundLine(agent)}
            {!agent.found ? (
              <>
                {" "}
                <a href={agent.installUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-link outline-none hover:underline focus-visible:underline">
                  Get it
                  <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
                </a>
              </>
            ) : null}
            {" · "}
            <Tooltip>
              <TooltipTrigger render={<code tabIndex={0} className="outline-none focus-visible:underline" />}>{agent.file}</TooltipTrigger>
              <TooltipContent>{pointerFileHint(agent, agents)}</TooltipContent>
            </Tooltip>
            {use ? ` · ${use}` : ""}
          </span>
          {state.tone === "failed" ? <span className="mt-1 text-xs wrap-anywhere text-foreground">{state.text}</span> : null}
          {agent.state === "waiting" && agent.firstSteps ? (
            <span className="mt-2 rounded-md bg-muted px-2.5 py-1.5 text-xs wrap-anywhere text-muted-foreground">
              <span className="font-medium text-foreground">Once:</span> {agent.firstSteps}
            </span>
          ) : null}
        </div>
      </div>
      {/* Beside the name and its line, also when more comes under them. */}
      <span role="cell" className="flex h-10 shrink-0 items-center">
        <Switch checked={agent.on} aria-busy={busy || undefined} onCheckedChange={onToggle} aria-label={`Connect ${agent.name}`} />
      </span>
    </div>
  );
}

/** A file of the person's own that was in the way: where it is now, and what to do with it. */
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
    <CardStrip
      icon={FileImportIcon}
      action={
        file.instructions ? (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onDismiss}>
              Not now
            </Button>
            <Button size="sm" variant="outline" loading={busy} onClick={onAdd}>
              Add to my instructions
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" loading={busy} onClick={onDismiss}>
            Dismiss
          </Button>
        )
      }
    >
      <span className="text-foreground">{file.message}</span>
      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <code className="wrap-anywhere">{file.to}</code>
        {canReveal ? (
          <Button variant="link" size="sm" className="h-auto gap-1 px-0 text-xs font-medium has-data-[icon=inline-start]:pl-0" onClick={onReveal}>
            <HugeiconsIcon icon={FolderOpenIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3" />
            {revealLabel(platform)}
          </Button>
        ) : null}
      </span>
    </CardStrip>
  );
}
