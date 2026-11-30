import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useMemo, useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { chatHistory, chatQuery, messagePagesQuery } from "./api";
import { STOP_SHORTCUT } from "./keys";
import { canStopRun, isRunActive } from "./run-state";
import { chatRunId } from "./timeline";
import { useRun, useRunsStore } from "./use-runs";

/**
 * Stop (⌘.) for the chat beside the files while its column isn't on screen, such as the
 * workbench's maximized editor, where no Stop button carries the key. Render it inside the page's
 * `ShortcutScope page`: while the chat's newest run is going, and the person may stop it, ⌘.
 * there stops it. It draws nothing.
 */
export function ChatStopKey({ chatId }: { chatId: string | null }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const store = useRunsStore();
  const { me, workspace } = useActiveWorkspace();
  // The chat column's own queries, so the key stops the run the column would.
  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: Boolean(chatId), retry: false });
  const messages = useInfiniteQuery({ ...messagePagesQuery(chatId ?? ""), enabled: Boolean(chatId) && !chat.isError, retry: false });
  const history = useMemo(() => chatHistory(messages.data), [messages.data]);
  const runId = chatId ? chatRunId(history, chat.data) : null;
  const run = useRun(runId, { follow: true });
  const allowed = canStopRun(run, { viewerId: me.user.id, chatAccess: chat.data?.access, role: workspace.role });

  useShortcut(
    anchor,
    STOP_SHORTCUT,
    () => {
      if (!runId) return;
      store
        .stop(runId)
        .then(() => toast("Stopped the agent"))
        .catch((error: unknown) => toast.error("Couldn't stop the agent", { description: error instanceof Error ? error.message : undefined }));
    },
    { enabled: Boolean(runId) && isRunActive(run) && !run.stopping && allowed },
  );

  return <span ref={anchor} hidden />;
}
