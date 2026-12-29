import { BesideChatContext } from "@/shell/open-item";
import { useTabAbout } from "../files-about";
import { TabView } from "./editor-panel";

/**
 * What is open beside a chat on Chats, `?file=` in its address, by the id it has in Files
 * (../page-tabs.ts), as Files shows it: with its own row on top.
 */
export function OpenedItem({ id, chat }: { id: string; /** The chat it stands beside. */ chat: string }) {
  const title = useTabAbout(id);
  return (
    <section aria-label={title || "Open item"} data-pane="file" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <BesideChatContext value={chat}>
        <TabView id={id} />
      </BesideChatContext>
    </section>
  );
}
