import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { useAbout } from "@/features/chats/beside/about";
import { useNow } from "@/features/chats/use-now";
import { AskAboutChange } from "@/features/changes/thing-change";
import { HistoryLine, type LinePlace } from "@/features/changes/thing-history";
import { useAsked, type Asked } from "@/features/changes/use-asked";
import { useThingHistory, type HistoryState } from "@/features/changes/use-thing-history";
import { menuIcon } from "@/features/icons/drawings";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { clockTime } from "@/lib/time";
import { pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { versionsQuery } from "../../content";
import { filesStore, useFilesState } from "../../files-store";
import { ChangePage } from "./change-page";
import { useVersionWords } from "./use-version-words";
import { changeWith, fileChanges, sinceThen, type FileChange } from "./versions";

/** A file's History, for the page the file is on. */
export interface FileHistory {
  open: boolean;
  /** The clock's press. */
  toggle: () => void;
  /** The change that is picked. It lies over the file, which stays as it is under it. Null while the file itself is in view. */
  page: ReactNode;
}

/**
 * What changed in a file, in the chat's place, and on the page the change that is picked. Whether it is
 * open is in ../../files-store.ts, so a link, a menu and Undo can open it at a change.
 */
export function useFileHistory(node: TreeNode): FileHistory {
  const { workspace, me } = useActiveWorkspace();
  const storage = useWorkspaceStorage()?.storage ?? null;
  const { history } = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const open = history?.id === node.id;
  const path = pathOf(useTreeState(), node.id) ?? node.path;
  const now = useNow(60_000, open);
  // The next version's list takes the place of this one's when it is there.
  const versions = useQuery({ ...versionsQuery(storage!, workspace.id, node.id, node.version ?? null), enabled: open && storage !== null, placeholderData: keepPreviousData });
  const changes = useMemo(() => versions.data && fileChanges(versions.data, { nodeId: node.id, path, me: me.user.id, now: new Date(now) }), [versions.data, node.id, path, me.user.id, now]);

  const version = open ? history.version : null;
  const state: HistoryState = {
    open,
    picked: changeWith(changes ?? null, version)?.key ?? null,
    forOne: version !== null,
    show: (key) => store.openHistory(node.id, key == null ? null : Number(key)),
    close: () => store.closeHistory(node.id),
  };
  const { change, onBack } = useThingHistory<FileChange>(state, {
    history: { changes: changes ?? null, failed: versions.isError && !versions.data, retry: () => void versions.refetch() },
    line: VersionLine,
    box: (picked) => <AskAboutVersion node={node} change={picked} onFailed={() => state.show(picked.key)} />,
  });

  const newest = changes?.[0];
  return {
    open,
    toggle: open ? state.close : () => state.show(),
    page:
      change && newest ? (
        <ChangePage node={node} change={open && history.withNow ? sinceThen(change, newest) : change} seen={newest.newest.version} onBack={onBack} onClose={state.close} />
      ) : null,
  };
}

function VersionLine({ change, ...place }: { change: FileChange } & LinePlace) {
  const { ref, title, words } = useVersionWords(change, place.selected);
  const asked = useAsked(place.selected ? change.newest.createdBy : null);
  return <HistoryLine {...place} ref={ref} change={change} title={title} words={words} note={asked && <AskedNote {...asked} />} />;
}

/** The message that asked for it: "You, in Landing page words: “One line each.”" */
function AskedNote({ chat, words }: Asked) {
  return (
    <>
      <ColorIcon name={menuIcon("chats")} size={14} />
      <span dir="auto" className="truncate">
        You{chat ? `, in ${chat}` : ""}
        {words ? (
          <>
            : <q className="text-foreground">{words}</q>
          </>
        ) : null}
      </span>
    </>
  );
}

function AskAboutVersion({ node, change, onFailed }: { node: TreeNode; change: FileChange; onFailed: () => void }) {
  const { about: page } = useAbout();
  const { title, came } = useVersionWords(change, true);
  const asked = useAsked(change.newest.createdBy);
  // What the page says it is, by the id its own kind has: a task, a project, else the file.
  const thing = page && !page.parts?.length ? page : { kind: "node" as const, id: node.id, label: node.name };
  return (
    <AskAboutChange
      thing={thing}
      about={{
        kind: thing.kind,
        id: thing.id,
        label: title,
        parts: [
          {
            kind: "change",
            label: `${node.name}, ${clockTime(change.at)}`,
            version: change.newest.version,
            ...(change.before ? { fromVersion: change.before.version } : {}),
            ...(came ? { text: came } : {}),
          },
        ],
      }}
      chatId={asked?.chatId}
      onFailed={onFailed}
    />
  );
}
