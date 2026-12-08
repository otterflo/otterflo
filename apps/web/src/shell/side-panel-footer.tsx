import { useEffect, useRef, useState, type ComponentType } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { DesktopAccountMenu } from "@/features/desktop/account-menu";
import { isDesktop } from "@/features/desktop/bridge";
import { AccountMenu } from "./account-menu";
import { HelpMenu } from "./help-menu";

/**
 * The side panel's footer (2026-12-08, in place of the status bar): a 44 row with the workspace
 * menu at the left (the workspace's square, its name and ⌄), then the statuses that have something
 * to say (sync while it isn't all synced, the app's conflicts and Claude Code's changes, who's
 * here) and help at the right. A hairline on top only while the panel's list runs on under it.
 * It isn't a drag region in the Otterflo app.
 */
export function SidePanelFooter({ statusItems }: { statusItems: readonly ComponentType[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const underneath = useScrolledUnder(ref);
  return (
    <div ref={ref} className={cn("mt-auto flex h-11 shrink-0 items-center gap-0.5 border-t px-2", underneath ? "border-border" : "border-transparent")}>
      <div className="flex min-w-0 flex-1">{isDesktop() ? <DesktopAccountMenu place="footer" /> : <AccountMenu place="footer" />}</div>
      <div className="flex shrink-0 items-center gap-0.5">
        {statusItems.map((Item, index) => (
          <Item key={index} />
        ))}
      </div>
      <HelpMenu place="footer" />
    </div>
  );
}

/** Whether the side panel's scrolling list (the footer's sibling) has more under the footer. */
function useScrolledUnder(ref: React.RefObject<HTMLElement | null>): boolean {
  const [under, setUnder] = useState(false);
  useEffect(() => {
    const panel = ref.current?.parentElement;
    if (!panel) return;
    let list: HTMLElement | null = null;
    const check = () => setUnder(list ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : false);
    const resize = new ResizeObserver(check);
    const watch = () => {
      const next = panel.querySelector<HTMLElement>("[data-sidebar=content]");
      if (next === list) return;
      list?.removeEventListener("scroll", check);
      if (list) resize.unobserve(list);
      list = next;
      list?.addEventListener("scroll", check, { passive: true });
      if (list) {
        resize.observe(list);
        if (list.firstElementChild) resize.observe(list.firstElementChild);
      }
      check();
    };
    // The panel's content changes with the activity, and its rows load later.
    const mutations = new MutationObserver(() => {
      watch();
      check();
    });
    mutations.observe(panel, { childList: true, subtree: true });
    watch();
    return () => {
      mutations.disconnect();
      resize.disconnect();
      list?.removeEventListener("scroll", check);
    };
  }, [ref]);
  return under;
}
