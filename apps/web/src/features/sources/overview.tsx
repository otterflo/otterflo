import { useQuery } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { ViewIcon } from "@otterflo/ui/lib/icons";
import { toolRulesQuery, useSetToolRules } from "@/features/settings/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { DATABASE_READ_TOOLS, groupOf, toolItems } from "@/features/plugins/abilities";
import { AbilityColumns, LatelyList, type AbilityColumn } from "@/features/plugins/plugin-page";
import type { Source } from "./api";

/**
 * A database's Overview (W142b; contracts/plugins.md, "A plugin's page"): what agents may do with
 * it, by the workspace's rules for the data source tools, which apply to every database; it is
 * read-only and starts no routines; then the runs that read it lately.
 */
export function DatabaseOverview({ source, manage }: { source: Source; manage: boolean }) {
  const { workspace, me } = useActiveWorkspace();
  const rules = useQuery(toolRulesQuery(workspace.id));
  const setRules = useSetToolRules(workspace.id);
  const reads = groupOf("reads", toolItems(DATABASE_READ_TOOLS, rules.data));
  const columns: AbilityColumn[] = [
    {
      kind: "reads",
      group: reads,
      rows: reads.items.map((item) => ({ key: item.id, label: item.label, icon: ViewIcon, item })),
      note: "These rules apply to every database.",
      empty: rules.isError ? "Can’t load the rules." : "Loading the rules.",
    },
    { kind: "changes", group: null, rows: [], empty: "Read-only: agents can’t change it." },
    { kind: "triggers", group: null, rows: [], empty: "Nothing here starts routines." },
  ];
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="flex min-w-0 flex-col gap-5 px-6 pt-5 pb-16">
        <AbilityColumns
          columns={columns}
          canManage={manage}
          busy={setRules.isPending}
          onChange={(changes) => {
            if (!changes.length) return;
            setRules.mutate(
              changes.map((change) => ({ tool: change.id, rule: change.rule })),
              { onError: (error) => toast.error("Couldn't change the rule", { description: error instanceof Error ? error.message : undefined }) },
            );
          }}
        />
        <LatelyList workspaceId={workspace.id} pluginId={source.id} viewerId={me.user.id} empty="No agent has read it yet." />
      </div>
    </div>
  );
}
