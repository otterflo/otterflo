import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { chatsListQuery } from "@/features/chats/api";
import { isYoursAlone } from "@/features/chats/recent-chats";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { useRunning } from "@/features/runs/use-running";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { Loading, Top } from "./change-page";
import { NoCodePage } from "./no-code";
import { useChangeChat } from "./own-chat";
import { changeTarget } from "./place";
import { useRepos } from "./repos";
import { inPanelOrder, lastChange, startWith } from "./start";
import { useChanges } from "./use-changes";

/**
 * `/code`: it leads on to the change somebody had open last, while it is still open, else to the first one
 * in the side panel, else to the repositories. Without any it says what is missing.
 */
export function CodeHome() {
  const { me, workspace } = useActiveWorkspace();
  const { repos, loaded, failed, nothing } = useRepos(workspace.id);
  const { rows, query } = useChanges(workspace.id, "open");
  const { rows: runs } = useRunning();
  const { byRoot } = useTeamsByRoot();
  const chats = useQuery(chatsListQuery(workspace.id)).data;
  const changeChat = useChangeChat();
  const [last] = useState(() => lastChange(workspace.id));
  const first = useMemo(() => startWith({ last, open: rows, repos: inPanelOrder(repos, byRoot.values()), runs }), [last, rows, repos, byRoot, runs]);

  if (nothing) return <NoCodePage why={nothing} />;
  if (failed || (loaded && query.isError)) return <Navigate {...at.repositories()} replace />;
  if (!loaded || query.isPending) {
    return (
      <>
        <Top title={null} list={null} />
        <Loading />
      </>
    );
  }
  const target = first && changeTarget(first);
  if (!target) return <Navigate {...at.repositories()} replace />;
  // Nobody picked this change, so its chat comes along only for who has it to themselves (./own-chat.ts).
  const alone = chats?.some((chat) => chat.id === first.chatId && isYoursAlone(chat, me.user.id));
  return <Navigate {...target} search={(alone ? changeChat(first.chatId) : {}) as never} state={true} replace />;
}
