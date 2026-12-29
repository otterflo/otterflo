import { useMemo, useRef, useState } from "react";
import { AskHere } from "@otterflo/ui/components/ask-here";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Idea01Icon } from "@otterflo/ui/lib/icons";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { showChat } from "@/features/chats/beside/moves";
import { columnBox } from "@/features/chats/beside/box";
import { useAskHere } from "@/features/chats/beside/use-ask-here";
import { draftsOf, useDraftPart } from "@/features/chats/drafts";
import { errorText } from "@/features/chats/format";
import { askDocuments } from "@/features/files/home/group";
import type { HomeWithRepos } from "@/features/files/home/home-query";
import { useAsked } from "@/features/files/home/use-asked";
import { askOfTeam } from "@/features/files/page-tabs";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { teamSuggestions } from "./suggestions";
import type { TeamProject } from "./teamspaces";
import { itemTitle } from "./words";

/**
 * The line to ask in on a team folder's page while no chat is beside it: what is written here starts one
 * that works in the folder. A few things to ask for stand under it, from the folder's own work. Words
 * that weren't sent are there again when the person comes back.
 */
export function TeamAsk({ team, home, projects }: { team: Team; home: HomeWithRepos | undefined; projects: readonly TeamProject[] }) {
  const { me, workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const ask = useAskHere();
  const asked = useAsked();
  const drafts = draftsOf(workspace.id);
  const key = `team:${team.id}`;
  const text = useDraftPart(drafts, key, (draft) => draft.text);
  const [sending, setSending] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const suggestions = useMemo(
    () =>
      teamSuggestions(
        { teamId: team.id, name: team.name, rootId: team.rootId },
        {
          comments: (home?.comments ?? []).filter(({ author }) => author.userId !== me.user.id).map((comment) => ({ author: comment.author.name, title: itemTitle(comment), rootId: comment.rootId })),
          documents: askDocuments(home?.suggestions ?? [], tree),
          projects: projects.map(({ name, rootId }) => ({ name, rootId })),
        },
      ),
    [team, home, tree, projects, me.user.id],
  );

  const send = async () => {
    setSending(true);
    try {
      await ask({ text, focusId: team.rootId, fresh: true });
      drafts.write(key, "");
    } catch (error) {
      // The new chat says above its box why a message couldn't go. This is for one that never got there.
      const box = columnBox.get();
      if (box?.chat !== NEW_CHAT || !box.ready) toast.error("Couldn't send it", { description: errorText(error) });
      else {
        // This line made way for the chat, so the words wait there.
        showChat(NEW_CHAT, { text });
        drafts.write(key, "");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 pt-4">
      <AskHere
        key={asked}
        size="page"
        className="w-full"
        value={text}
        onChange={(value) => drafts.write(key, value)}
        onSend={() => void send()}
        sending={sending}
        placeholder={askOfTeam(team.name)}
        autoFocus={asked > 0}
        inputRef={field}
      />
      <ul aria-label="Suggestions" className="-mx-2 flex flex-wrap items-center">
        {suggestions.map((suggestion) => (
          <li key={suggestion.text} className="max-w-full min-w-0">
            <button
              type="button"
              onClick={() => {
                drafts.suggest(key, suggestion.text);
                field.current?.focus();
              }}
              className="flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs wrap-anywhere text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
            >
              <HugeiconsIcon icon={Idea01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              {suggestion.text}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
