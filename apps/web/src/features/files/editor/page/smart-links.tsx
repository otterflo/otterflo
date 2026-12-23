import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChatItemsProvider, useTaskPrefixes } from "@/features/chats/chat-markdown";
import type { ItemRef } from "@/features/chats/item-cards/item-links";
import { LinkedItem, useItems, useTree } from "@/features/chats/item-cards/item-resolve";
import { itemKey, smartLinkMeta, type SmartLinkStore } from "./smart-link-plugin";

/*
 * The React side of a page's smart links (./smart-link-plugin.ts finds and places them): it looks
 * each item up once, the way its own screen does, tells the page which can be drawn, and fills the
 * page's slots with the mention chat answers draw (features/chats/item-cards). So a task's icon
 * follows its status, a click opens the item where shell/open-item.ts says, and an item that is
 * gone, or that the person can't see, stays the text it was.
 */

const NONE: ReadonlySet<string> = new Set();

interface SmartLinksProps {
  editor: Editor;
  store: SmartLinkStore;
  filePath: string;
}

export function SmartLinks(props: SmartLinksProps) {
  return (
    <ChatItemsProvider>
      <Links {...props} />
    </ChatItemsProvider>
  );
}

function Links({ editor, store, filePath }: SmartLinksProps) {
  const { place, workspaceId } = useItems();
  const tree = useTree();
  const prefixes = useTaskPrefixes(workspaceId);
  const scope = useMemo(() => ({ tree, prefixes, place, filePath }), [tree, prefixes, place, filePath]);
  useEffect(() => {
    if (!editor.isDestroyed) editor.view.dispatch(smartLinkMeta(editor.state.tr, { scope }));
  }, [editor, scope]);

  const [ready, setReady] = useState(NONE);
  const onRead = useCallback((key: string, read: boolean) => {
    setReady((previous) => {
      if (previous.has(key) === read) return previous;
      const next = new Set(previous);
      if (read) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  useEffect(() => {
    if (!editor.isDestroyed) editor.view.dispatch(smartLinkMeta(editor.state.tr, { ready }));
  }, [editor, ready]);

  const items = useSyncExternalStore(store.subscribe, store.items, store.items);
  const slots = useSyncExternalStore(store.subscribe, store.slots, store.slots);
  return (
    <>
      {items.map((item) => (
        <ReadItem key={itemKey(item)} item={item} onRead={onRead} />
      ))}
      {slots.map(({ id, element, item, label }) =>
        createPortal(<LinkedItem item={item} shape="mention" label={label ?? undefined} fallback={label} />, element, String(id)),
      )}
    </>
  );
}

/** Reads an item without drawing it, and says when it can be drawn. */
function ReadItem({ item, onRead }: { item: ItemRef; onRead: (key: string, read: boolean) => void }) {
  const key = itemKey(item);
  const shape = useCallback(() => <Read id={key} onRead={onRead} />, [key, onRead]);
  return <LinkedItem item={item} shape={shape} fallback={null} />;
}

function Read({ id, onRead }: { id: string; onRead: (key: string, read: boolean) => void }) {
  useEffect(() => {
    onRead(id, true);
    return () => onRead(id, false);
  }, [id, onRead]);
  return null;
}
