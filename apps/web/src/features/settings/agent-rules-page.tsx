import { useQuery } from "@tanstack/react-query";
import { Fragment, useState, type ReactNode } from "react";
import { AvatarGroup } from "@otterflo/ui/components/avatar";
import { Badge } from "@otterflo/ui/components/badge";
import { RulePicker } from "@otterflo/ui/components/rule-picker";
import { Segmented } from "@otterflo/ui/components/segmented";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import {
  AiImageIcon,
  AiNetworkIcon,
  ArrowDown01Icon,
  BookOpen01Icon,
  BubbleChatIcon,
  CheckmarkSquare02Icon,
  CodeIcon,
  ComputerTerminal01Icon,
  ConnectIcon,
  DatabaseIcon,
  Delete02Icon,
  EyeIcon,
  GithubIcon,
  Globe02Icon,
  HugeiconsIcon,
  Layers01Icon,
  Message01Icon,
  NoteEditIcon,
  PaintBoardIcon,
  PencilEdit02Icon,
  RepeatIcon,
  Search01Icon,
  SquareLock01Icon,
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
  toolsByCategory,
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
  type AgentSettings,
  type RunMode,
  type ToolInfo,
  type ToolRule,
  type ToolRuleOverride,
  type ToolRuleValue,
} from "./api";
import { HelpersSettingsSection } from "@/features/swarms/settings-section";
import { canManageWorkspace } from "./permissions";
import {
  LINK_TABLE,
  LoadError,
  ManagersNote,
  PersonAvatar,
  SettingsCard,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SkeletonRows,
} from "./settings-page";

/** A group's icon (W23): what its tools do, at a glance. The ones with a page in Settings have that page's. */
const GROUP_ICONS: Record<string, IconSvgElement> = {
  read: EyeIcon,
  write: PencilEdit02Icon,
  design: PaintBoardIcon,
  images: AiImageIcon,
  move: Delete02Icon,
  restore: Time02Icon,
  tasks: CheckmarkSquare02Icon,
  data: DatabaseIcon,
  plugins: ConnectIcon,
  routines: RepeatIcon,
  chats: BubbleChatIcon,
  instructions: NoteEditIcon,
  memory: Layers01Icon,
  skills: BookOpen01Icon,
  shell: ComputerTerminal01Icon,
  code: CodeIcon,
  git: GithubIcon,
  secrets: SquareLock01Icon,
  web: Globe02Icon,
  lookups: Search01Icon,
  post: Message01Icon,
  helpers: AiNetworkIcon,
};

const MODE_LABEL = Object.fromEntries(RUN_MODES.map((mode) => [mode.value, mode.label])) as Record<RunMode, string>;

/**
 * W23, Agent rules: the highest run mode people may pick, what agents may do with each tool, and
 * which task agents the workspace runs. Owners and admins change them, members read them.
 */
export function AgentRulesPage() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const settings = useQuery(agentSettingsQuery(workspace.id));
  const rules = useQuery(toolRulesQuery(workspace.id));
  const agents = useQuery(workspaceAgentsQuery(workspace.id));
  const update = useUpdateAgentSettings(workspace.id);

  const agentRows: AgentRow[] | null = agents.data ? taskAgentRows(agents.data) : null;
  /** A section with one setting of the workspace's in it, once that is here. */
  const setting = (row: (data: AgentSettings) => ReactNode) =>
    settings.isPending ? (
      <SkeletonRows rows={1} height="h-15" />
    ) : settings.isError ? (
      <LoadError error={settings.error} onRetry={() => void settings.refetch()} />
    ) : (
      <SettingsCard>{row(settings.data)}</SettingsCard>
    );

  return (
    <SettingsPage title="Agent rules">
      <SettingsSection title="Run modes">
        {setting((data) => (
          <SettingsRow
            label="Highest mode people can pick"
            description={`Runs start in ${MODE_LABEL[DEFAULT_RUN_MODE]}. ${DEFAULT_RUN_MODE_TEXT}`}
            controlWidth="auto"
            textWidth={280}
          >
            {manage ? (
              <Segmented
                label="Highest mode people can pick"
                value={data.maxRunMode}
                items={RUN_MODES}
                onChange={(maxRunMode) =>
                  update.mutateAsync({ maxRunMode }).then(
                    () => toast.success(`People can pick up to ${MODE_LABEL[maxRunMode]}`),
                    (error: Error) => toast.error("Couldn't change the run modes", { description: error.message }),
                  )
                }
                className="@max-[480px]/page:w-full @max-[480px]/page:flex-wrap @max-[480px]/page:*:grow"
              />
            ) : (
              <span className="text-sm">{MODE_LABEL[data.maxRunMode]}</span>
            )}
          </SettingsRow>
        ))}
      </SettingsSection>

      <SettingsSection title="Conversation">
        {/* The workspace's switch for posts (contracts/agent-runs.md, "Posts and the session"). */}
        {setting((data) => (
          <SettingsRow
            label="Agents talk in posts"
            labelId="agent-posts-label"
            description="Chats show what agents post; their steps open beside the chat. For runs started from now on."
            controlWidth="auto"
          >
            {manage ? (
              <Switch
                aria-labelledby="agent-posts-label"
                checked={data.agentPosts === true}
                onCheckedChange={(agentPosts) =>
                  update.mutateAsync({ agentPosts }).then(
                    () => toast.success(agentPosts ? "Agents talk in posts from now on" : "Agents' text shows in chats again"),
                    (error: Error) => toast.error("Couldn't change it", { description: error.message }),
                  )
                }
              />
            ) : (
              <span className="text-sm">{data.agentPosts ? "On" : "Off"}</span>
            )}
          </SettingsRow>
        ))}
      </SettingsSection>

      <HelpersSettingsSection workspaceId={workspace.id} manage={manage} />

      <SettingsSection title="Tools" count={rules.data ? toolGroups(rules.data.tools, rules.data.workspace).length : undefined}>
        {rules.isPending ? (
          <SkeletonRows rows={5} height="h-11" />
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
        {!manage ? <ManagersNote /> : null}
      </SettingsSection>
    </SettingsPage>
  );
}

/** A row of tools. Where the name and the rule don't fit beside each other the rule goes under the name. */
const TOOL_ROW = "flex flex-wrap items-center gap-x-4 border-b border-border py-1 pr-4 text-sm last:border-b-0";

/** Every tool agents have, by what it does, each group with one rule. A group opens to its tools and their own rules. */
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
  // Other people's own rules are for owners and admins; the API sends them to nobody else.
  const people = overrides?.some((item) => item.rule === "allowed") ? overrides : null;

  function save(title: string, changes: { tool: string; rule: ToolRuleValue | null }[]) {
    if (changes.length === 0) return;
    setRules.mutateAsync(changes).catch((error: Error) => toast.error(`Couldn't change ${title}`, { description: error.message }));
  }

  function toggle(id: string) {
    setOpen((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <SettingsCard>
      <div role="table" aria-label="Tools">
        <div role="row" className={LINK_TABLE.head}>
          <span role="columnheader" className="min-w-0 flex-1">
            Tool
          </span>
          <span role="columnheader" className="w-[134px] @max-[420px]/page:sr-only">
            Rule
          </span>
          {people ? (
            <span role="columnheader" className="w-[180px] @max-[760px]/page:hidden">
              Always allowed by
            </span>
          ) : null}
        </div>
        {toolGroups(tools, rules).map((group) => (
          <GroupRows
            key={group.id}
            group={group}
            people={people}
            open={open.has(group.id)}
            onToggle={() => toggle(group.id)}
            save={manage ? save : null}
          />
        ))}
      </div>
    </SettingsCard>
  );
}

function GroupRows({
  group,
  people,
  open,
  onToggle,
  save,
}: {
  group: ToolGroup;
  people: ToolRuleOverride[] | null;
  open: boolean;
  onToggle: () => void;
  /** Null for a member, who reads them. */
  save: ((title: string, changes: { tool: string; rule: ToolRuleValue | null }[]) => void) | null;
}) {
  const several = group.tools.length > 1;
  return (
    <>
      <div role="row" onPointerEnter={showCutText} className={cn(TOOL_ROW, "min-h-11 pl-5")}>
        <div role="cell" className="flex min-w-0 flex-[1_1_180px] items-center gap-2.5">
          <HugeiconsIcon
            icon={GROUP_ICONS[group.id] ?? Wrench01Icon}
            strokeWidth={1.5}
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          <span {...CUT} className="truncate">
            {group.title}
          </span>
          {group.sandbox ? <SandboxBadge /> : null}
          {several ? (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Hide" : "Show"} the ${group.tools.length} tools of ${group.title}`}
              onClick={onToggle}
              className="flex h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
            >
              <span className="@max-[620px]/page:hidden">{group.tools.length} tools</span>
              <HugeiconsIcon
                icon={ArrowDown01Icon}
                strokeWidth={1.75}
                aria-hidden
                className={cn("size-3.5 transition-transform", open && "rotate-180")}
              />
            </button>
          ) : null}
        </div>
        <div role="cell" className="shrink-0 @max-[420px]/page:pl-[26px]">
          <RulePicker
            label={group.title}
            value={group.rule === "mixed" ? null : group.rule}
            takes={group.options.map((option) => option.value)}
            readOnly={!save}
            onPick={(rule) => save?.(group.title, groupRuleChanges(group, rule as ToolRuleValue))}
            className="@max-[420px]/page:**:text-left!"
          />
        </div>
        <AllowedBy tools={group.tools} people={people} className="@max-[760px]/page:pl-[26px]" />
      </div>
      {several && open
        ? toolsByCategory(group.tools).map(({ category, tools }) => (
            <Fragment key={category ?? ""}>
              {category ? (
                <div role="row" className={cn(TOOL_ROW, "min-h-9 pl-[46px] text-xs text-muted-foreground")}>
                  <span role="cell">{category}</span>
                </div>
              ) : null}
              {tools.map((item) => (
                <div key={item.tool.tool} role="row" onPointerEnter={showCutText} className={cn(TOOL_ROW, "min-h-10 pl-[46px]")}>
                  <div role="cell" className="flex min-w-0 flex-[1_1_160px] items-center gap-2 text-muted-foreground">
                    <span {...CUT} className="truncate">
                      {item.tool.title}
                    </span>
                    {item.tool.source === "sandbox" && !group.sandbox ? <SandboxBadge /> : null}
                  </div>
                  <div role="cell" className="shrink-0">
                    <RulePicker
                      label={item.tool.title}
                      value={item.rule}
                      takes={item.options.map((option) => option.value)}
                      readOnly={!save}
                      onPick={(rule) => save?.(item.tool.title, [{ tool: item.tool.tool, rule: rule as ToolRuleValue }])}
                    />
                  </div>
                  <AllowedBy tools={[item]} people={people} />
                </div>
              ))}
            </Fragment>
          ))
        : null}
    </>
  );
}

function SandboxBadge() {
  return <Badge variant="secondary">Sandbox</Badge>;
}

/** Who always allows it for themselves: "None", one name, or faces and a count. In a narrow page it stands under the name. */
function AllowedBy({ tools, people, className }: { tools: readonly ToolGroupTool[]; people: ToolRuleOverride[] | null; className?: string }) {
  if (!people) return null;
  const who = alwaysAllowedByAny(
    tools.map((item) => item.tool.tool),
    people,
  );
  const words = who.length === 0 ? "None" : who.length === 1 ? who[0]!.name : `${who.length} people`;
  return (
    <div
      role="cell"
      className={cn(
        "flex w-[180px] shrink-0 items-center gap-2 text-xs text-muted-foreground",
        who.length ? "@max-[760px]/page:w-full @max-[760px]/page:pb-1.5" : "@max-[760px]/page:hidden",
        className,
      )}
    >
      <span className="hidden @max-[760px]/page:inline">Always allowed by</span>
      {who.length ? (
        <AvatarGroup className="-space-x-1 *:data-[slot=avatar]:border-0">
          {who.slice(0, 3).map((person) => (
            <PersonAvatar key={person.userId} name={person.name} image={person.image} size={20} />
          ))}
        </AvatarGroup>
      ) : null}
      <span {...CUT} className="truncate">
        {words}
      </span>
    </div>
  );
}

function AgentsCard({ rows, manage, workspaceId }: { rows: AgentRow[]; manage: boolean; workspaceId: string }) {
  const setEnabled = useSetAgentEnabled(workspaceId);
  const [problem, setProblem] = useState<{ agentId: string; message: string } | null>(null);

  function turn(row: AgentRow, enabled: boolean) {
    setProblem(null);
    setEnabled.mutateAsync({ agentId: row.id, enabled }).catch((error: Error) => {
      if (isApiError(error, "conflict")) setProblem({ agentId: row.id, message: error.message });
      else toast.error(`Couldn't turn ${row.name} ${enabled ? "on" : "off"}`, { description: error.message });
    });
  }

  return (
    <SettingsCard>
      {rows.map((row) => {
        const on = row.builtIn || (row.enabled === true && row.available !== false);
        return (
          <div
            key={row.id}
            onPointerEnter={showCutText}
            className="flex min-h-11 items-center gap-3 border-b border-border py-2 pr-4 pl-5 text-sm last:border-b-0"
          >
            <AgentLogo agent={row} size={20} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span {...CUT} className="truncate font-medium">
                {row.name}
              </span>
              <AgentStatus row={row} className="hidden @max-[620px]/page:flex" />
              {problem?.agentId === row.id ? <span className="text-xs text-destructive">{problem.message}</span> : null}
            </div>
            <AgentStatus row={row} className="w-[220px] shrink-0 @max-[620px]/page:hidden" />
            <span className="flex w-16 shrink-0 justify-end">
              {row.builtIn ? (
                <span className="text-xs text-muted-foreground">Always on</span>
              ) : row.enabled === null ? null : manage ? (
                <Switch
                  aria-label={`Run ${row.name} on tasks`}
                  checked={on}
                  disabled={row.available === false}
                  onCheckedChange={(enabled) => turn(row, enabled)}
                />
              ) : (
                <span className="text-xs text-muted-foreground">{on ? "On" : "Off"}</span>
              )}
            </span>
          </div>
        );
      })}
    </SettingsCard>
  );
}

/** Whether an agent can run here. When it can't, the whole reason is in the tooltip. */
function AgentStatus({ row, className }: { row: AgentRow; className: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)}>
      {row.builtIn ? null : (
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", row.status.ready ? "bg-success" : "bg-line-number")} />
      )}
      {row.status.detail ? (
        <Tooltip>
          <TooltipTrigger render={<span tabIndex={0} className="truncate outline-none focus-visible:text-foreground" />}>
            {row.status.text}
          </TooltipTrigger>
          <TooltipContent>{row.status.detail}</TooltipContent>
        </Tooltip>
      ) : (
        <span {...CUT} className="truncate">
          {row.status.text}
        </span>
      )}
    </span>
  );
}
