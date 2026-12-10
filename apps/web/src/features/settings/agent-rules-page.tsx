import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AvatarGroup } from "@otterflo/ui/components/avatar";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@otterflo/ui/components/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  AiImageIcon,
  ArrowDown01Icon,
  CheckmarkSquare02Icon,
  CodeIcon,
  ComputerTerminal01Icon,
  Delete02Icon,
  EyeIcon,
  Globe02Icon,
  HugeiconsIcon,
  Message01Icon,
  PencilEdit02Icon,
  Time02Icon,
  Wrench01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import {
  alwaysAllowedByAny,
  DEFAULT_RUN_MODE,
  DEFAULT_RUN_MODE_TEXT,
  groupRuleChanges,
  RUN_MODES,
  taskAgentRows,
  toolGroups,
  type AgentRow,
  type ToolGroup,
  type ToolGroupTool,
} from "./agent-rules";
import {
  agentSettingsQuery,
  toolRulesQuery,
  useSetAgentEnabled,
  useSetToolRules,
  useUpdateAgentSettings,
  workspaceAgentsQuery,
  type RunMode,
  type ToolInfo,
  type ToolRule,
  type ToolRuleOverride,
  type ToolRuleValue,
} from "./api";
import { PostsSetting } from "@/features/chats/session/posts-setting";
import { HelpersSettingsSection } from "@/features/swarms/settings-section";
import { canManageWorkspace } from "./permissions";
import { Segmented } from "./segmented";
import { LoadError, PersonAvatar, SettingsCard, SettingsPage, SettingsSection, SkeletonRows } from "./settings-page";

/** A section's icon (W23): what its tools do, at a glance. */
const GROUP_ICONS: Record<string, IconSvgElement> = {
  read: EyeIcon,
  write: PencilEdit02Icon,
  images: AiImageIcon,
  move: Delete02Icon,
  restore: Time02Icon,
  tasks: CheckmarkSquare02Icon,
  shell: ComputerTerminal01Icon,
  code: CodeIcon,
  web: Globe02Icon,
  post: Message01Icon,
};

const MODE_LABEL = Object.fromEntries(RUN_MODES.map((mode) => [mode.value, mode.label])) as Record<RunMode, string>;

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

  const agentRows: AgentRow[] | null = agents.data ? taskAgentRows(agents.data) : null;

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
                <span className="text-xs text-muted-foreground">
                  Runs start in {MODE_LABEL[DEFAULT_RUN_MODE]}. {DEFAULT_RUN_MODE_TEXT}
                </span>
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

      <PostsSetting workspaceId={workspace.id} manage={manage} />

      <HelpersSettingsSection workspaceId={workspace.id} manage={manage} />

      <SettingsSection title="Tools" count={rules.data ? toolGroups(rules.data.tools, rules.data.workspace).length : undefined}>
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
        {agents.isPending ? (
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

export function ToolsTable({
  tools,
  rules,
  overrides,
  manage,
  workspaceId,
}: {
  tools: ToolInfo[];
  rules: ToolRule[];
  overrides: ToolRuleOverride[] | undefined;
  manage: boolean;
  workspaceId: string;
}) {
  const setRules = useSetToolRules(workspaceId);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // Other people's own rules are for owners and admins, once the API sends them.
  const showOverrides = overrides !== undefined;
  const groups = toolGroups(tools, rules);

  function save(title: string, changes: { tool: string; rule: ToolRuleValue | null }[]) {
    if (changes.length === 0) return;
    setRules.mutate(changes, { onError: (error) => toast.error(`Couldn't change ${title}`, { description: error.message }) });
  }

  function toggle(id: string) {
    setOpen((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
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
        {groups.flatMap((group) => {
          const mixed = group.rule === "mixed";
          // A mixed group opens to one row a tool; it stays open until closed, once its tools agree.
          const expanded = open.has(group.id) && group.tools.length > 1;
          const rows = [
            // An open group's toggle has aria-expanded; the row stays plain all the same.
            <TableRow key={group.id} className="hover:bg-transparent has-aria-expanded:bg-transparent">
              <TableCell className="h-10 pr-3 pl-2">
                <span className="flex min-w-0 items-center gap-2.5">
                  <HugeiconsIcon
                    icon={GROUP_ICONS[group.id] ?? Wrench01Icon}
                    strokeWidth={1.5}
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="truncate">{group.title}</span>
                  {group.sandbox ? <SandboxBadge /> : null}
                  {mixed || expanded ? (
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`${expanded ? "Hide" : "Show"} each tool in ${group.title}`}
                      onClick={() => toggle(group.id)}
                      className="flex h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
                    >
                      {mixed ? "Mixed" : null}
                      <HugeiconsIcon
                        icon={ArrowDown01Icon}
                        strokeWidth={1.75}
                        aria-hidden
                        className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
                      />
                    </button>
                  ) : null}
                </span>
              </TableCell>
              <TableCell className="h-10 px-0">
                <Segmented
                  size="sm"
                  label={`${group.title} rule`}
                  value={group.rule}
                  options={group.options}
                  disabled={!manage || setRules.isPending}
                  onChange={(rule) => {
                    if (rule !== "mixed") save(group.title, groupRuleChanges(group, rule));
                  }}
                />
              </TableCell>
              {showOverrides ? (
                <TableCell className="h-10 px-0">
                  <People people={alwaysAllowedByAny(group.tools.map((item) => item.tool.tool), overrides)} />
                </TableCell>
              ) : null}
            </TableRow>,
          ];
          if (expanded) {
            for (const item of group.tools) {
              rows.push(
                <ToolRow
                  key={`${group.id}:${item.tool.tool}`}
                  item={item}
                  overrides={showOverrides ? overrides : undefined}
                  disabled={!manage || setRules.isPending}
                  onChange={(rule) => save(item.tool.title, [{ tool: item.tool.tool, rule }])}
                />,
              );
            }
          }
          return rows;
        })}
      </TableBody>
    </Table>
  );
}

/** One tool of an open group: its own rule, under the group's row. */
function ToolRow({
  item,
  overrides,
  disabled,
  onChange,
}: {
  item: ToolGroupTool;
  overrides: ToolRuleOverride[] | undefined;
  disabled: boolean;
  onChange: (rule: ToolRuleValue) => void;
}) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className="h-9 pr-3 pl-[34px]">
        <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
          <span className="truncate">{item.tool.title}</span>
          {item.tool.source === "sandbox" ? <SandboxBadge /> : null}
        </span>
      </TableCell>
      <TableCell className="h-9 px-0">
        <Segmented
          size="sm"
          label={`${item.tool.title} rule`}
          value={item.rule}
          options={item.options}
          disabled={disabled}
          onChange={onChange}
        />
      </TableCell>
      {overrides ? (
        <TableCell className="h-9 px-0">
          <People people={alwaysAllowedByAny([item.tool.tool], overrides)} />
        </TableCell>
      ) : null}
    </TableRow>
  );
}

function SandboxBadge() {
  return (
    <span className="flex h-[18px] shrink-0 items-center rounded-[5px] border border-border bg-muted px-1.5 text-2xs text-muted-foreground">
      Sandbox
    </span>
  );
}

/** Who always allows it for themselves: "None", one name, or faces and a count. */
function People({ people }: { people: ToolRuleOverride["user"][] }) {
  if (people.length === 0) return <span className="text-xs text-muted-foreground">None</span>;
  return (
    <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <AvatarGroup className="-space-x-1 *:data-[slot=avatar]:border-0">
        {people.slice(0, 3).map((person) => (
          <PersonAvatar key={person.userId} name={person.name} image={person.image} size={20} />
        ))}
      </AvatarGroup>
      <span className={cn("truncate", people.length === 1 && "text-sm text-foreground")}>
        {people.length === 1 ? people[0]!.name : `${people.length} people`}
      </span>
    </span>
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
