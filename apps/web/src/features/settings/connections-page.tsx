import { ConnectIcon } from "@otterflo/ui/lib/icons";
import { EmptyBox, SettingsPage } from "./settings-page";

/**
 * W12, Connections. The API doesn't serve connections or runners yet, so the page is the
 * board's empty state: nothing connected, and no catalog to add from until adding works.
 */
export function ConnectionsPage() {
  return (
    <SettingsPage title="Connections">
      <EmptyBox icon={ConnectIcon}>No connections yet.</EmptyBox>
    </SettingsPage>
  );
}
