import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, pathIn } from "@/lib/links";
import {
  GithubAccountCard,
  GithubAccountCardSkeleton,
  useConnectGithub,
  useDisconnectGithub,
  useGithubAccount,
  useGithubComingBack,
} from "@/features/github/accounts";
import { LoadError, SettingsPage } from "./settings-page";

/**
 * Settings › Connected accounts (G5, contracts/github-accounts.md, "Web"): the person's own
 * sign-ins, for now GitHub's, so reviews, comments and merges they make in Otterflo show as them
 * on GitHub. Coming back from GitHub lands here (`?github_account=`).
 */
export function ConnectedAccountsPage() {
  const { workspace, me } = useActiveWorkspace();
  const returnTo = pathIn(workspace.slug, at.settings("connected-accounts"));
  useGithubComingBack();
  const account = useGithubAccount();
  const connect = useConnectGithub();
  const disconnect = useDisconnectGithub();

  return (
    <SettingsPage title="Connected accounts" description="Your own sign-ins. Only you can use them.">
      {account.isPending ? (
        <GithubAccountCardSkeleton />
      ) : account.isError ? (
        <LoadError error={account.error} onRetry={() => void account.refetch()} />
      ) : (
        <GithubAccountCard
          account={account.data}
          personName={me.user.name}
          connecting={connect.pending}
          onConnect={() => connect.start(returnTo)}
          disconnecting={disconnect.isPending}
          onDisconnect={() =>
            disconnect.mutateAsync().then(
              () => toast.success("GitHub disconnected"),
              (error: unknown) => {
                toast.error("Couldn't disconnect GitHub", { description: error instanceof Error ? error.message : undefined });
                throw error;
              },
            )
          }
        />
      )}
    </SettingsPage>
  );
}
