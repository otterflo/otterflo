import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useLayoutSettings } from "@/features/side-panel/ui-settings";
import { isNumber, readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { CHAT_WIDTH, clampChatWidth } from "./panes";

/*
 * How wide the person made the chat beside a page. It follows them to every device where the server
 * keeps it (`layout.chatWidth`, contracts/side-panel.md). On this device it is kept as well: for the
 * next start, and for a server that doesn't know it yet, which refuses a name it doesn't know.
 */

const keyOf = (workspaceId: string) => personKey(`otterflo.chat-width.${workspaceId}`);

const widths = new Map<string, number | null>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function keptAt(key: string): number | null {
  if (!widths.has(key)) widths.set(key, readStored<number | null>(key, null, isNumber));
  return widths.get(key)!;
}

function keep(key: string, width: number | null): void {
  if (keptAt(key) === width) return;
  widths.set(key, width);
  writeStored(key, width ?? undefined);
  for (const listener of listeners) listener();
}

/** The chat's width beside a page, and a way to change it; null puts it back to where it starts. */
export function useChatWidth(workspaceId: string): [number, (width: number | null) => void] {
  const [layout, changeLayout] = useLayoutSettings(workspaceId);
  const key = keyOf(workspaceId);
  const kept = useSyncExternalStore(subscribe, () => keptAt(key), () => null);
  const fromServer = layout?.chatWidth;
  useEffect(() => {
    if (fromServer !== undefined) keep(key, fromServer);
  }, [key, fromServer]);
  const width = clampChatWidth((fromServer === undefined ? kept : fromServer) ?? CHAT_WIDTH.default);
  const known = fromServer !== undefined;
  const change = useCallback(
    (next: number | null) => {
      const before = keptAt(key);
      const value = next === null ? null : clampChatWidth(next);
      keep(key, value);
      if (known) changeLayout({ chatWidth: value }, { onRevert: () => keep(key, before) });
    },
    [key, known, changeLayout],
  );
  return [width, change];
}
