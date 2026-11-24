import { useQuery } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { agentSettingsQuery, useUpdateAgentSettings } from "@/features/settings/api";
import { LoadError, SettingsCard, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";

/**
 * Settings · Agent rules, "Conversation": the workspace's switch for posts (contracts/agent-runs.md,
 * "Posts and the session"). Owners and admins turn it on; it applies to runs started from then on.
 */
export function PostsSetting({ workspaceId, manage }: { workspaceId: string; manage: boolean }) {
  const settings = useQuery(agentSettingsQuery(workspaceId));
  const update = useUpdateAgentSettings(workspaceId);
  const on = settings.data?.agentPosts === true;
  return (
    <SettingsSection title="Conversation">
      {settings.isPending ? (
        <SkeletonRows rows={1} height="h-14" />
      ) : settings.isError ? (
        <LoadError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <SettingsCard>
          <div className="flex min-h-14 items-center gap-3 px-3.5 py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-px">
              <span id="agent-posts-label">Agents talk in posts</span>
              <span className="text-xs text-muted-foreground">
                Chats show what agents post; their steps open beside the chat. For runs started from now on.
              </span>
            </div>
            <Switch
              aria-labelledby="agent-posts-label"
              checked={on}
              disabled={!manage || update.isPending}
              onCheckedChange={(checked) =>
                update.mutate(
                  { agentPosts: checked },
                  {
                    onSuccess: () => toast.success(checked ? "Agents talk in posts from now on" : "Agents' text shows in chats again"),
                    onError: (error) => toast.error("Couldn't change it", { description: error.message }),
                  },
                )
              }
            />
          </div>
        </SettingsCard>
      )}
    </SettingsSection>
  );
}
