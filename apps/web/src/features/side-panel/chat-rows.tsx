import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Face } from "@otterflo/ui/components/face";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { ChangeTags } from "@/features/changes/change-tags";
import { archivedChatsQuery, membersQuery } from "@/features/chats/api";
import { openBehind } from "@/features/chats/beside/moves";
import { usePlace } from "@/features/chats/beside/use-place";
import { chatName } from "@/features/chats/chat-actions";
import { useChatActions } from "@/features/chats/chat-menu";
import { chatWorkQuery } from "@/features/chats/chat-work";
import { firstName } from "@/features/chats/format";
import { hasNews, useRecentChats } from "@/features/chats/recent-chats";
import { copyChatLink } from "@/features/chats/share-dialog";
import { saveChatTitle } from "@/features/chats/use-chat-sharing";
import { useNow } from "@/features/chats/use-now";
import { isDesktop } from "@/features/desktop/bridge";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { TeamMark } from "@/features/files/team-mark";
import { NodeIcon } from "@/features/files/node-icon";
import { ItemIcon } from "@/features/icons";
import { useRunning } from "@/features/runs/use-running";
import { teamsQuery } from "@/lib/api/queries";
import type { Chat, Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { rowTime } from "@/lib/time";
import { useOpenItem } from "@/shell/use-open-item";
import { aboutShown, chatLine, chatStands, chatTeamId, type AboutShown } from "./chat-line";
import { ChatRow } from "./chat-row";

/**
 * A list of chats in a side panel, with everything their rows say and do. The chats, their order and how
 * many show are the caller's. A chat opens where chats do: beside the page, or as the page in Chats.
 *
 *   <ChatRows label="Pinned chats" chats={pinned} />
 */
export function ChatRows({
  chats,
  label,
  selectedId,
  people = false,
  pins = true,
  boxed = false,
  now,
  children,
}: {
  chats: readonly Chat[];
  /** What the list is called for people who hear it. */
  label: string;
  /** The chat that is selected. The one on screen unless told otherwise. */
  selectedId?: string | null;
  /** A chat with other people says what someone else wrote last, with their face, instead of what it is about. */
  people?: boolean;
  /** Whether a pinned chat has its pin. Not in a list that is called Pinned. */
  pins?: boolean;
  /** In a team folder's box: the box gives the room around the rows, and their titles stand under the folder's icon. */
  boxed?: boolean;
  /** When the times are told from. The list of one day passes a moment of that day, so its rows say only the clock time. */
  now?: Date;
  /** Rows after the chats, such as Show more. */
  children?: ReactNode;
}) {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const readerId = me.user.id;
  const work = useQuery(chatWorkQuery(workspace.id));
  const running = useRunning();
  const teams = useQuery(teamsQuery(workspace.id)).data;
  const members = useQuery({ ...membersQuery(workspace.id), enabled: people }).data;
  const tree = useTreeState();
  const tick = useNow(60_000);
  const recent = useRecentChats(readerId, workspace.id);
  const place = usePlace();
  const onScreen = selectedId === undefined ? place.chat : selectedId;
  const actions = useChatActions(workspace.id);
  const items = useOpenItem();

  const rename = async (chat: Chat, title: string | null): Promise<void> => {
    const saved = await saveChatTitle(queryClient, workspace.id, chat.id, title);
    if (!saved.ok) {
      toast.error("Couldn't rename the chat", { description: "It keeps its old name", action: { label: "Retry", onClick: () => void rename(chat, title) } });
    } else if (chat.archived) void queryClient.invalidateQueries({ queryKey: archivedChatsQuery(workspace.id).queryKey });
  };

  return (
    <>
      <ul aria-label={label} className={cn("flex flex-col", !boxed && "px-2")}>
        {chats.map((chat) => {
          // Not known while it loads. When it fails there is nothing to wait for.
          const facts = work.data ? (work.data[chat.id] ?? null) : work.isError ? null : undefined;
          const stands = chatStands(chat, running.loaded ? running.rows : null, readerId);
          const line = chatLine(chat, facts, stands, { readerId, said: people });
          const about = line?.about ? aboutShown(line.about, tree) : null;
          // The second line's end, so not without one, and not before it is known: another folder may turn out to be meant.
          const teamId = line && facts !== undefined && line.about?.kind !== "team" ? chatTeamId(chat, facts) : null;
          const team = teamId ? teams?.find((each) => each.id === teamId) : undefined;
          const creator = chat.access && chat.access !== "owner" ? members?.find((member) => member.userId === chat.createdBy)?.name : undefined;
          return (
            <ChatRow
              key={chat.id}
              chat={chat}
              href={items.href({ kind: "chat", chat })}
              selected={chat.id === onScreen}
              pinned={pins && chat.pinned}
              className={boxed ? "pl-[25px]" : undefined}
              tip={creator ? `${chatName(chat)} · shared by ${creator}` : undefined}
              unread={hasNews(recent, chat.id, chat.updatedAt, onScreen)}
              working={stands.working}
              time={stands.queued ? "Queued" : rowTime(chat.updatedAt, now ?? new Date(tick))}
              line={
                line === null
                  ? undefined
                  : {
                      face: line?.said ? <Face aria-hidden size={14} name={line.said.authorName} picture={members?.find((member) => member.userId === line.said!.authorId)?.image} /> : undefined,
                      icon: about ? <AboutIcon about={about} team={teams?.find((each) => each.id === line?.about?.teamId)} /> : undefined,
                      text: line?.said ? `${firstName(line.said.authorName)}: ${line.said.text}` : about?.name,
                      tags: line ? <ChangeTags size="row" tags={line.tags} /> : undefined,
                    }
              }
              endIcon={team ? <TeamMark team={team} /> : undefined}
              onOpen={() => items.open({ kind: "chat", chat })}
              onOpenBehind={isDesktop() ? () => openBehind(chat, workspace.slug) : undefined}
              onAction={actions.run}
              onCopyLink={() => copyChatLink(workspace.slug, chat)}
              onRename={(chat.access ?? "owner") === "owner" ? (title) => rename(chat, title) : undefined}
            />
          );
        })}
        {children}
      </ul>
      {actions.dialog}
    </>
  );
}

/** The icon of what a chat is about, as wide as the row's second line has room for. */
function AboutIcon({ about: { name, nodeId, role }, team }: { about: AboutShown; team: Team | undefined }) {
  if (role === "team") return <TeamFolderSquare team={team} size={11} />;
  const own = role === "repo" ? <ColorIcon name="repo" size={11} /> : <NodeIcon nodeId={nodeId} name={name} role={role} className="size-[11px]" />;
  return <ItemIcon nodeId={nodeId} size="xs" className="size-[11px]" fallback={own} />;
}
