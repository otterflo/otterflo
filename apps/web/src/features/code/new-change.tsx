import { useRef, type ReactElement } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { NEW_CHAT } from "@/features/chats/beside/place";
import { useChatBeside } from "@/features/chats/beside/use-chat-beside";
import type { RepoMount } from "@/features/github/types";
import { NewRow } from "@/features/side-panel/activity-side-panel";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { isConnected, useRepos } from "./repos";

/**
 * A new change starts as a chat: a new one beside the repository's page, about that repository, with the
 * cursor in its message box. What the person asks for there goes on a branch of its own.
 */
export function useNewChange(): (repo: Pick<RepoMount, "id" | "name">) => void {
  const navigate = useNavigate();
  const beside = useChatBeside();
  return ({ id, name }) => {
    void navigate({ ...at.repo({ id, repo: name }), search: { chat: NEW_CHAT } }).then(() => beside.show(NEW_CHAT, { focus: true }));
  };
}

/**
 * Whatever starts one: a button or a row. With several repositories it opens their names first. Nothing
 * at all while there is no repository an agent could work in.
 */
export function NewChange({ children }: {
  /** Draws it. For one repository a press starts the change; for several it opens the menu, and there is nothing to call. */
  children: (onOpen: (() => void) | undefined) => ReactElement;
}) {
  const { workspace } = useActiveWorkspace();
  const repos = useRepos(workspace.id).repos.filter(isConnected);
  const start = useNewChange();
  // The menu gives the focus back to what opened it. The message box has it by then.
  const chose = useRef(false);
  if (repos.length === 0) return null;
  if (repos.length === 1) return children(() => start(repos[0]!));
  return (
    <DropdownMenu onOpenChange={(open) => open && (chose.current = false)}>
      <DropdownMenuTrigger render={children(undefined)} />
      <DropdownMenuContent align="start" className="w-56" finalFocus={() => !chose.current}>
        <DropdownMenuGroup>
          <DropdownMenuLabel>In which repository?</DropdownMenuLabel>
          {repos.map((repo) => (
            <DropdownMenuItem
              key={repo.id}
              onClick={() => {
                chose.current = true;
                start(repo);
              }}
            >
              <ColorIcon name="repo" />
              <span className="truncate">{repo.name}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "+ New change", the first row of the side panel. */
export function NewChangeRow() {
  return <NewChange>{(onOpen) => <NewRow label="New change" onOpen={onOpen} />}</NewChange>;
}
