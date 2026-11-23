import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { chatQuery, messagesQuery } from "./api";
import { STOP_SHORTCUT } from "./keys";
import { isRunActive } from "./run-state";
import { chatRunId } from "./timeline";
import { useRun, useRunsStore } from "./use-runs";

/**
 * Stop (⌘.) for the chat beside the files while its column isn't on screen, such as the
 * workbench's maximized editor, where no Stop button carries the key. Render it inside the page's
 * `ShortcutScope page`: while the chat's newest run is going, ⌘. there stops it. It draws nothing.
 */
export function ChatStopKey({ chatId }: { chatId: string | null }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const store = useRunsStore();
  // The chat column's own queries, so the key stops the run the column would.
  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: Boolean(chatId), retry: false });
  const messages = useQuery({ ...messagesQuery(chatId ?? ""), enabled: Boolean(chatId) && !chat.isError, retry: false });
  const runId = chatId ? chatRunId(messages.data, chat.data) : null;
  const run = useRun(runId, { follow: true });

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
    { enabled: Boolean(runId) && isRunActive(run) && !run.stopping },
  );

  return <span ref={anchor} hidden />;
}
