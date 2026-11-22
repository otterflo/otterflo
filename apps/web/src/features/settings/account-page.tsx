import { UserCircleIcon } from "@otterflo/ui/lib/icons";
import { EmptyBox, SettingsPage } from "./settings-page";

/** Account. Its board isn't drawn yet, so it stays empty rather than guessing at a design. */
export function AccountPage() {
  return (
    <SettingsPage title="Account">
      <EmptyBox icon={UserCircleIcon}>Account settings aren't built yet.</EmptyBox>
    </SettingsPage>
  );
}
