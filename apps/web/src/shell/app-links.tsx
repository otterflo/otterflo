import { useMemo, type ReactNode } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { AppLinksContext, type AppLinks } from "@/lib/markdown/app-links";
import { itemFromHref } from "@/features/chats/item-cards/item-links";
import { useOpenItem } from "./use-open-item";

/**
 * Links to the workspace's items in Markdown (comments, descriptions, answers) open in this tab,
 * where they open from the activity it shows (./open-item.ts), as chips and cards do.
 */
export function AppLinksProvider({ children }: { children: ReactNode }) {
  const opener = useOpenItem();
  const { workspace } = useActiveWorkspace();
  const value = useMemo<AppLinks>(() => {
    const place = { origin: globalThis.location?.origin ?? "", slug: workspace.slug };
    return {
      opens: (href) => itemFromHref(href, place) !== null,
      open: (href) => {
        const ref = itemFromHref(href, place);
        if (ref) opener.openRef(ref);
      },
    };
  }, [opener, workspace.slug]);
  return <AppLinksContext value={value}>{children}</AppLinksContext>;
}
