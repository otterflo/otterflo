import { useQuery } from "@tanstack/react-query";
import { createRoute, useNavigate, useParams, useSearch, type AnyRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { OpenedItem } from "@/features/files/editor/opened-item";
import { at, chatParam, idFromSlug } from "@/lib/links";
import { menuIcon } from "@/features/icons/drawings";
import { defineActivity } from "@/shell/activity";
import { chatQuery } from "./api";
import { NEW_CHAT } from "./beside/place";
import { ChatsSidePanel } from "./side-panel";

/*
 * Chats: the person's chats in the side panel (./side-panel.tsx: Pinned, Recent, Shared with you,
 * Archived, on the frame every activity has) and the one in the address, which has the whole width.
 * The chat itself is the one beside every page (./beside); here it is the page. What it opens, a
 * file, a design, a table, stands beside it (`?file=`), and the person stays in Chats.
 */

export interface ChatsSearch {
  /** What is open beside the chat, by the id it has as a tab in Home: a file's node, `table:…`, `pull:…`. */
  file?: string;
}

export function validateChatsSearch(search: Record<string, unknown>): ChatsSearch {
  // Left out when there's none: a key set to undefined would close it on every link.
  return typeof search.file === "string" && search.file && search.file.length <= 500 ? { file: search.file } : {};
}

/**
 * The page beside the chat, and the chat's own address, `/w/{ws}/chats/{title}-{id}`. It is read by
 * its id; once the chat loads, an old or missing title in it is put right in place
 * (contracts/web-addresses.md).
 */
function ChatsMain() {
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { chat?: string };
  const { file } = useSearch({ strict: false }) as ChatsSearch;
  const chatId = idFromSlug(params.chat);
  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: Boolean(chatId) });
  const canonical = chat.data && chat.data.id === chatId ? chatParam(chat.data) : null;
  useEffect(() => {
    if (canonical && params.chat !== canonical) void navigate({ ...at.chat(chat.data!), search: true, replace: true });
  }, [canonical, params.chat]);
  return file ? <OpenedItem key={file} id={file} chat={chatId ?? NEW_CHAT} /> : null;
}

export const chatsActivity = defineActivity({
  id: "chats",
  label: "Chats",
  icon: menuIcon("chats"),
  path: "/chats",
  sidePanel: ChatsSidePanel,
  routes: (parent: AnyRoute) => {
    // The page is on their parent, so what is beside the chat stays as another chat opens, or a new one gets its address.
    const chats = createRoute({ getParentRoute: () => parent, path: "/chats", validateSearch: validateChatsSearch, component: ChatsMain });
    return [
      chats.addChildren([
        createRoute({ getParentRoute: () => chats, path: "/" }),
        // `{title}-{id}`, or the id alone (contracts/web-addresses.md).
        createRoute({ getParentRoute: () => chats, path: "$chat" }),
      ]),
    ];
  },
});
