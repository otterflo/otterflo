import { ConnectIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { GithubSection } from "@/features/github/connections-github";
import { ConnectDatabaseButton, DatabasesSection } from "@/features/sources/settings-section";
import { EmptyBox, SettingsPage } from "./settings-page";

/**
 * W12, Connections, with GitHub first (W113a, W113b; features/github). Databases are built
 * (features/sources, W37); other connections and runners aren't served by the API yet, so they
 * keep the board's empty state.
 */
export function ConnectionsPage() {
  const { workspace } = useActiveWorkspace();
  return (
    <SettingsPage
      title="Connections"
      description={`Accounts and tools ${workspace.name}'s agents can use, each with its own access.`}
      action={<ConnectDatabaseButton />}
    >
      <GithubSection />
      <DatabasesSection />
      <EmptyBox icon={ConnectIcon}>No other connections yet.</EmptyBox>
    </SettingsPage>
  );
}
