import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { bridgeErrorMessage, desktopBridge, isDesktop, onDesktopChange, type DesktopPage } from "./bridge";
import { openChanges } from "./changes-panel";
import { OPEN_SHORTCUT } from "./claude-code-actions";
import { ConflictDialog } from "./conflict-dialog";
import { driveFor } from "./format";
import { panels } from "./panels";
import { useDesktopDrives } from "./queries";
import { isSwitching, reloadForAccountChange } from "./switching";

/**
 * What the Otterflo app adds to every workspace screen (shell/registry.ts, overlays): the conflict
 * dialog (D15), the pages the menu bar extra asks for, ⇧⌘C to open the drive in Claude Code, and
 * a fresh page when another window switches accounts. Nothing in a browser.
 */
export function DesktopOverlay() {
  if (!isDesktop()) return null;
  return <Overlay />;
}

function Overlay() {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const drives = useDesktopDrives();

  useEffect(
    () =>
      onDesktopChange((change) => {
        if (change.what === "accounts" && reloadForAccountChange(me.user.id, change.active, isSwitching())) {
          window.location.assign("/");
        }
        if (change.what === "navigate") show(change.page);
      }),
    [me.user.id],
  );

  function show(page: DesktopPage) {
    switch (page) {
      case "this-mac":
        void navigate(at.thisMac());
        break;
      case "drives":
        void navigate(at.drives());
        break;
      case "claude-code":
        void navigate(at.claudeCode());
        break;
      case "changes":
        openChanges();
        break;
      case "conflict":
        panels.openConflict();
        break;
    }
  }

  // ⇧⌘C: this workspace's drive in Claude Code, in the app chosen last.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, OPEN_SHORTCUT)) return;
      const drive = driveFor(drives.data, workspace.id, me.user.id);
      if (!drive?.on || !drive.claudeCode) return;
      event.preventDefault();
      void desktopBridge()
        ?.openIn(drive.workspace.id, null, { userId: drive.userId })
        .catch((error) => toast.error(bridgeErrorMessage(error)));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drives.data, workspace.id, me.user.id]);

  return <ConflictDialog />;
}
