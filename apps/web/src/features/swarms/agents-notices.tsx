import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useChatInView } from "@/features/chats/beside/use-chat-beside";
import { desktopNotify, onDesktopChange } from "@/features/desktop/bridge";
import type { InboxSearch } from "@/features/inbox/search";
import { inboxApprovalsQuery } from "@/features/inbox/use-inbox";
import { notifiesSystem } from "@/features/runs/run-end";
import { AgentsNoticePlanner, readNoticeId, type AgentsNotice, type Viewing } from "./notify";

/*
 * The grouped notification, live (./notify.ts has the rules): in every workspace screen
 * (shell/registry.ts, overlays). In the Otterflo app it goes out through the app's `notify`, even
 * while the app is in front, since the planner already left out what is on screen; clicking it
 * opens the lead's group in the Inbox. In a browser it is a system notification while the page is
 * in the background and notifications are allowed, else a toast with Open.
 */
export function AgentsNotices() {
  const { me, workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const { taskId = null } = useParams({ strict: false }) as { taskId?: string };
  const { item = null } = useSearch({ strict: false }) as InboxSearch;
  const chatId = useChatInView();
  const pending = useQuery({ ...inboxApprovalsQuery(workspace.id, "pending"), refetchInterval: 15_000 });
  const planner = useMemo(() => new AgentsNoticePlanner(workspace.id), [workspace.id]);
  const seeded = useRef<AgentsNoticePlanner | null>(null);
  const [tick, setTick] = useState(0);

  // Where the person looks now, read when the plan runs (a window in the background looks at nothing).
  const route = useRef({ chatId, taskId, item });
  route.current = { chatId, taskId, item };
  const viewing = (): Viewing => (typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus() ? route.current : null);

  const open = useRef((tree: string) => void navigate({ ...at.inbox(), search: { lead: tree } }));
  open.current = (tree: string) => void navigate({ ...at.inbox(), search: { lead: tree } });

  useEffect(() => {
    const cards = pending.data;
    if (!cards) return;
    // The cards already waiting when the page loaded make no notification.
    if (seeded.current !== planner) {
      planner.seed(cards, me.user.id);
      seeded.current = planner;
      return;
    }
    const { notices, nextAt } = planner.plan(cards, { userId: me.user.id, viewing: viewing() }, Date.now());
    for (const notice of notices) deliver(notice, (tree) => open.current(tree));
    if (nextAt === null) return;
    const timer = setTimeout(() => setTick((count) => count + 1), Math.max(0, nextAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [pending.data, planner, me.user.id, tick]);

  // A notification the app showed was clicked: its id says which group.
  useEffect(
    () =>
      onDesktopChange((change) => {
        if (change.what !== "notification") return;
        const target = readNoticeId(change.id);
        if (target && target.workspaceId === workspace.id) open.current(target.tree);
      }),
    [workspace.id],
  );

  return null;
}

/** Out through the app, or the browser's notifications in the background, or a toast in front. */
function deliver(notice: AgentsNotice, open: (tree: string) => void): void {
  const notify = desktopNotify();
  if (notify) {
    void notify({ id: notice.id, title: notice.title, body: notice.body }).catch(() => toastNotice(notice, open));
    return;
  }
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  const permission = typeof Notification === "undefined" ? null : Notification.permission;
  if (notifiesSystem({ hidden, permission })) {
    try {
      const shown = new Notification(notice.title, { body: notice.body, tag: notice.id });
      shown.onclick = () => {
        window.focus();
        open(notice.tree);
        shown.close();
      };
      return;
    } catch {
      // Some browsers allow notifications only from a service worker: the toast instead.
    }
  }
  toastNotice(notice, open);
}

function toastNotice(notice: AgentsNotice, open: (tree: string) => void): void {
  toast(notice.title, { id: notice.id, description: notice.body, duration: 10_000, action: { label: "Open", onClick: () => open(notice.tree) } });
}
