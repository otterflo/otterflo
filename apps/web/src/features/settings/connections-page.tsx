import { ConnectIcon } from "@otterflo/ui/lib/icons";
import { ConnectDatabaseButton, DatabasesSection } from "@/features/sources/settings-section";
import { EmptyBox, SettingsPage } from "./settings-page";

/**
 * W12, Connections. Databases are built (features/sources, W37); other connections and runners
 * aren't served by the API yet, so they keep the board's empty state.
 */
export function ConnectionsPage() {
  return (
    <SettingsPage title="Connections" action={<ConnectDatabaseButton />}>
      <DatabasesSection />
      <EmptyBox icon={ConnectIcon}>No other connections yet.</EmptyBox>
    </SettingsPage>
  );
}
