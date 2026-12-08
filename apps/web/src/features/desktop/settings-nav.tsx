import { useQuery } from "@tanstack/react-query";
import { FolderCodeIcon, HardDriveIcon, LaptopIcon } from "@otterflo/ui/lib/icons";
import type { SettingsPage } from "@/lib/links";
import type { NavGroup } from "@/features/settings/settings-layout";
import { desktopBridge } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { desktopKeys, useDesktopPlatform } from "./queries";

/**
 * Settings › This computer (D16): Overview, Drives (with how many are on; Folders where a
 * workspace can't be a drive) and Claude Code, after Account. Null in a browser, so the group
 * never shows there.
 */
export function useDesktopSettingsNav(): { group: NavGroup; counts: Partial<Record<SettingsPage, number>> } | null {
  const bridge = desktopBridge();
  const platform = useDesktopPlatform();
  const drives = useQuery({ queryKey: desktopKeys.drives, queryFn: () => bridge!.drives(), enabled: bridge !== null, staleTime: 10_000 });
  if (!bridge) return null;
  return {
    group: {
      label: "This computer",
      items: [
        { page: "this-mac", label: "Overview", icon: LaptopIcon, exact: true },
        { page: "this-mac/drives", label: platform.drives ? "Drives" : "Folders", icon: platform.drives ? HardDriveIcon : FolderCodeIcon },
        { page: "this-mac/claude-code", label: "Claude Code", icon: LaptopIcon, logo: <ClaudeCodeMark size={16} /> },
      ],
    },
    counts: { "this-mac/drives": drives.data?.filter((drive) => drive.on).length },
  };
}
