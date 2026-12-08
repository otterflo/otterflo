import { useQuery } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Calendar03Icon, FlashIcon, Folder01Icon, GitBranchIcon, AgentSparkleIcon, ViewIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { plural } from "@/features/chats/format";
import { GithubSection } from "@/features/github/plugins-github";
import { toolRulesQuery, useSetToolRules } from "@/features/settings/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { GITHUB_CHANGE_TOOLS, GITHUB_READ_TOOLS, groupOf, toolItems } from "./abilities";
import { BackToPlugins, PluginColumn, PluginPageSkeleton } from "./account-page";
import { pluginsQuery } from "./api";
import { StatusWord } from "./plugin-bits";
import { AbilityColumns, LatelyList, PluginHeader, PluginTopBar, StartRoutine, type AbilityColumn, type PluginFact } from "./plugin-page";
import { ProviderTile } from "./provider-tile";
import { startersFor } from "./starters";
import type { GithubDetail } from "./types";

/** GitHub's events a routine can start on (contracts/routines.md, "GitHub"), in W152's words. */
const GITHUB_TRIGGERS = [
  { event: "pull_request.comment", label: "A comment on a task's pull request", hint: "On its conversation, not from a bot" },
  { event: "check.failed", label: "A check fails", hint: "On the pull request's newest commit" },
];

/**
 * GitHub's page in the Plugins activity (W142b, W113a, W113b): once the App is installed, what
 * agents may do with it by the workspace's tool rules, Lately and its starter routines, then its
 * repos (GitHub's section). Before, the section alone, to install the App. GitHub's install page
 * comes back here (`?github=`, contracts/github.md).
 */
export function GithubPluginPage() {
  const { workspace, me } = useActiveWorkspace();
  const plugins = useQuery(pluginsQuery(workspace.id));
  const rules = useQuery(toolRulesQuery(workspace.id));
  const setRules = useSetToolRules(workspace.id);
  const github = plugins.data?.find((plugin) => plugin.kind === "github") ?? null;
  if (plugins.isPending) return <PluginPageSkeleton />;
  if (!github) {
    return (
      <PluginColumn>
        <BackToPlugins />
        <GithubSection />
      </PluginColumn>
    );
  }
  const manage = workspace.role !== "member";
  const reads = groupOf("reads", toolItems(GITHUB_READ_TOOLS, rules.data));
  const changes = groupOf("changes", toolItems(GITHUB_CHANGE_TOOLS, rules.data));
  const columns: AbilityColumn[] = [
    { kind: "reads", group: reads, rows: reads.items.map((item) => ({ key: item.id, label: item.label, icon: ViewIcon, item })), empty: "Loading its rules." },
    { kind: "changes", group: changes, rows: changes.items.map((item) => ({ key: item.id, label: item.label, icon: GitBranchIcon, item })), empty: "Loading its rules." },
    { kind: "triggers", group: null, rows: GITHUB_TRIGGERS.map((trigger) => ({ key: trigger.event, label: trigger.label, icon: FlashIcon, item: null, hint: trigger.hint })), empty: "" },
  ];
  const mounted = (github.detail as GithubDetail | null)?.mounted ?? 0;
  const facts: PluginFact[] = [
    { key: "repos", icon: Folder01Icon, text: `${plural(mounted, "repo", "repos")} in Files` },
    { key: "agents", icon: AgentSparkleIcon, text: "Every agent, same rules: the workspace's" },
    ...(github.createdBy
      ? [{ key: "added", icon: Calendar03Icon as IconSvgElement, text: `Added by ${github.createdBy.userId === me.user.id ? "you" : github.createdBy.name} · ${new Date(github.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` }]
      : []),
  ];
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PluginTopBar tile={<ProviderTile provider="github" name="GitHub" size={16} />} name={github.name} />
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <div className="flex min-w-0 flex-col gap-5 px-6 pt-5 pb-16">
          <PluginHeader
            tile={<ProviderTile provider="github" name="GitHub" size={44} />}
            name={github.name}
            status={github.status === "suspended" ? <StatusWord tone="warning">Suspended on GitHub</StatusWord> : <StatusWord tone="success">Connected</StatusWord>}
            facts={facts}
            useInChat={github.status === "connected" ? `Use GitHub (${github.name}) to ` : null}
          />
          <AbilityColumns
            columns={columns}
            canManage={manage}
            busy={setRules.isPending}
            onChange={(next) => {
              if (!next.length) return;
              setRules.mutate(
                next.map((change) => ({ tool: change.id, rule: change.rule })),
                { onError: (error) => toast.error("Couldn't change the rule", { description: error instanceof Error ? error.message : undefined }) },
              );
            }}
          />
          <div className="flex min-w-0 flex-col items-stretch gap-3 @4xl:flex-row @4xl:items-start">
            <LatelyList workspaceId={workspace.id} pluginId={github.id} viewerId={me.user.id} empty="No agent has pushed to GitHub yet." />
            <StartRoutine starters={startersFor({ kind: "github" })} teamIds={null} />
          </div>
          <section aria-label="Repos" className="flex min-w-0 flex-col gap-2">
            <h2 className="pl-0.5 text-sm font-semibold text-foreground">Repos</h2>
            <GithubSection />
          </section>
        </div>
      </div>
    </ShortcutScope>
  );
}
