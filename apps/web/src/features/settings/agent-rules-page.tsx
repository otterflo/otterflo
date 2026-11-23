import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AvatarGroup } from "@otterflo/ui/components/avatar";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  CheckmarkSquare02Icon,
  CodeIcon,
  ComputerTerminal01Icon,
  EyeIcon,
  Globe02Icon,
  HugeiconsIcon,
  PencilEdit02Icon,
  Search01Icon,
  Time02Icon,
  Wrench01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import {
  alwaysAllowedBy,
  registryAgentRows,
  RULE_OPTIONS,
  RUN_MODES,
  taskAgentRows,
  workspaceRule,
  type AgentRow,
} from "./agent-rules";
import {
  agentSettingsQuery,
  toolRulesQuery,
  useSetAgentEnabled,
  useSetToolRule,
  useUpdateAgentSettings,
  workspaceAgentsQuery,
  type RunMode,
  type ToolInfo,
  type ToolRuleOverride,
  type ToolRuleValue,
} from "./api";
import { canManageWorkspace } from "./permissions";
import { Segmented } from "./segmented";
import { LoadError, PersonAvatar, SettingsCard, SettingsPage, SettingsSection, SkeletonRows } from "./settings-page";

/** A tool's icon: what it does, at a glance. */
function toolIcon(tool: ToolInfo): IconSvgElement {
  switch (tool.tool) {
    case "write_file":
      return PencilEdit02Icon;
    case "restore_version":
      return Time02Icon;
    case "create_task":
    case "update_task":
      return CheckmarkSquare02Icon;
    case "shell":
      return ComputerTerminal01Icon;
    case "edit":
      return CodeIcon;
    case "webfetch":
      return Globe02Icon;
    case "search_files":
    case "glob":
    case "grep":
      return Search01Icon;
    default:
      return tool.readOnly ? EyeIcon : Wrench01Icon;
  }
}

const MODE_LABEL: Record<RunMode, string> = {
  ask_before_changes: "Ask before changes",
  accept_edits: "Accept edits",
  full_access: "Full access",
};

/**
 * W23, Agent rules: the highest run mode people may pick, Allowed / Ask / Off for each tool
 * an agent can use, and which task agents the workspace runs. Owners and admins change them.
 */
export function AgentRulesPage() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const settings = useQuery(agentSettingsQuery(workspace.id));
  const rules = useQuery(toolRulesQuery(workspace.id));
  const agents = useQuery(workspaceAgentsQuery(workspace.id));
  const update = useUpdateAgentSettings(workspace.id);

  const agentRows: AgentRow[] | null = agents.data
    ? taskAgentRows(agents.data)
    : agents.data === null && settings.data
      ? registryAgentRows(settings.data.agents)
      : null;

  return (
    <SettingsPage title="Agent rules">
      <SettingsSection title="Run modes">
        {settings.isPending ? (
          <SkeletonRows rows={1} height="h-14" />
        ) : settings.isError ? (
          <LoadError error={settings.error} onRetry={() => void settings.refetch()} />
        ) : (
          <SettingsCard>
            <div className="flex min-h-14 items-center gap-3 px-3.5 py-2">
              <div className="flex min-w-0 flex-1 flex-col gap-px">
                <span id="max-run-mode-label">Highest mode people can pick</span>
                <span className="text-xs text-muted-foreground">Runs start in {MODE_LABEL.ask_before_changes}</span>
              </div>
              <Segmented
                label="Highest mode people can pick"
                value={settings.data.maxRunMode}
                options={RUN_MODES}
                disabled={!manage || update.isPending}
                onChange={(mode) =>
                  update.mutate(
                    { maxRunMode: mode },
                    {
                      onSuccess: () => toast.success(`People can pick up to ${MODE_LABEL[mode]}`),
                      onError: (error) => toast.error("Couldn't change the run modes", { description: error.message }),
                    },
                  )
                }
              />
            </div>
          </SettingsCard>
        )}
      </SettingsSection>

      <SettingsSection title="Tools" count={rules.data?.tools.length}>
        {rules.isPending ? (
          <SkeletonRows rows={5} height="h-10" />
        ) : rules.isError ? (
          <LoadError error={rules.error} onRetry={() => void rules.refetch()} />
        ) : (
          <ToolsTable
            tools={rules.data.tools}
            rules={rules.data.workspace}
            overrides={rules.data.overrides}
            manage={manage}
            workspaceId={workspace.id}
          />
        )}
      </SettingsSection>

      <SettingsSection title="Agents that run on tasks" count={agentRows?.length}>
        {agents.isPending || (agents.data === null && settings.isPending) ? (
          <SkeletonRows rows={3} height="h-11" />
        ) : agents.isError ? (
          <LoadError error={agents.error} onRetry={() => void agents.refetch()} />
        ) : agentRows ? (
          <AgentsCard rows={agentRows} manage={manage} workspaceId={workspace.id} />
        ) : null}
      </SettingsSection>
      {!manage ? <p className="-mt-6 px-1 text-xs text-muted-foreground">Only owners and admins can change these.</p> : null}
    </SettingsPage>
  );
}

function ToolsTable({
  tools,
  rules,
  overrides,
  manage,
  workspaceId,
}: {
  tools: ToolInfo[];
  rules: Parameters<typeof workspaceRule>[1];
  overrides: ToolRuleOverride[] | undefined;
  manage: boolean;
  workspaceId: string;
}) {
  const setRule = useSetToolRule(workspaceId);
  // Other people's own rules are for owners and admins, once the API sends them.
  const showOverrides = overrides !== undefined;

  function change(tool: ToolInfo, rule: ToolRuleValue) {
    setRule.mutate(
      { tool: tool.tool, rule },
      { onError: (error) => toast.error(`Couldn't change ${tool.title}`, { description: error.message }) },
    );
  }

  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-2 font-normal">Tool</TableHead>
          <TableHead className="w-[210px] px-0 font-normal">Rule</TableHead>
          {showOverrides ? <TableHead className="w-[200px] px-0 font-normal">Always allowed by</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {tools.map((tool) => {
          const { rule } = workspaceRule(tool, rules, tools);
          const people = showOverrides ? alwaysAllowedBy(tool.tool, overrides) : [];
          return (
            <TableRow key={tool.tool} className="hover:bg-transparent">
              <TableCell className="h-10 pr-3 pl-2">
                <span className="flex min-w-0 items-center gap-2.5">
                  <HugeiconsIcon icon={toolIcon(tool)} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{tool.title}</span>
                  {tool.source === "sandbox" ? (
                    <span className="flex h-[18px] shrink-0 items-center rounded-[5px] border border-border bg-muted px-1.5 text-2xs text-muted-foreground">
                      Sandbox
                    </span>
                  ) : null}
                </span>
              </TableCell>
              <TableCell className="h-10 px-0">
                <Segmented
                  size="sm"
                  label={`${tool.title} rule`}
                  value={rule}
                  options={RULE_OPTIONS}
                  disabled={!manage || setRule.isPending}
                  onChange={(next) => change(tool, next)}
                />
              </TableCell>
              {showOverrides ? (
                <TableCell className="h-10 px-0 text-xs text-muted-foreground">
                  {people.length === 0 ? (
                    "None"
                  ) : (
                    <span className="flex min-w-0 items-center gap-2">
                      <AvatarGroup className="-space-x-1 *:data-[slot=avatar]:border-0">
                        {people.slice(0, 3).map((person) => (
                          <PersonAvatar key={person.userId} name={person.name} image={person.image} size={20} />
                        ))}
                      </AvatarGroup>
                      <span className={cn("truncate", people.length === 1 && "text-sm text-foreground")}>
                        {people.length === 1 ? people[0]!.name : `${people.length} people`}
                      </span>
                    </span>
                  )}
                </TableCell>
              ) : null}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function AgentsCard({ rows, manage, workspaceId }: { rows: AgentRow[]; manage: boolean; workspaceId: string }) {
  const setEnabled = useSetAgentEnabled(workspaceId);
  const [problem, setProblem] = useState<{ agentId: string; message: string } | null>(null);

  return (
    <SettingsCard>
      {rows.map((row) => {
        const locked = row.builtIn || row.available === false || row.enabled === null || !manage;
        const rowProblem = problem?.agentId === row.id ? problem.message : null;
        return (
          <div key={row.id} className="flex min-h-11 items-center gap-3 border-b border-border px-3.5 py-2 last:border-b-0">
            <AgentLogo agent={row} size={20} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">{row.name}</span>
              {rowProblem ? <span className="text-xs text-destructive">{rowProblem}</span> : null}
            </div>
            <span className="flex w-[220px] shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              {row.builtIn ? null : (
                <span
                  aria-hidden
                  className={cn("size-1.5 shrink-0 rounded-full", row.status.ready ? "bg-success" : "bg-border-focus/60")}
                />
              )}
              {row.status.detail ? (
                <Tooltip>
                  <TooltipTrigger render={<span tabIndex={0} className="truncate outline-none focus-visible:text-foreground" />}>
                    {row.status.text}
                  </TooltipTrigger>
                  <TooltipContent className="max-w-64">{row.status.detail}</TooltipContent>
                </Tooltip>
              ) : (
                <span className="truncate">{row.status.text}</span>
              )}
            </span>
            {row.enabled === null ? (
              <span className="w-8 shrink-0" />
            ) : (
              <Switch
                aria-label={`Run ${row.name} on tasks`}
                checked={row.builtIn ? true : row.enabled && row.available !== false}
                disabled={locked || setEnabled.isPending}
                onCheckedChange={(enabled) => {
                  setProblem(null);
                  setEnabled.mutate(
                    { agentId: row.id, enabled },
                    {
                      onError: (error) => {
                        if (isApiError(error, "conflict")) setProblem({ agentId: row.id, message: error.message });
                        else toast.error(`Couldn't turn ${row.name} ${enabled ? "on" : "off"}`, { description: error.message });
                      },
                    },
                  );
                }}
              />
            )}
          </div>
        );
      })}
    </SettingsCard>
  );
}
