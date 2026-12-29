import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { FileTab, FileTabDot, FileTabs } from "@otterflo/ui/components/file-tabs";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { Popover, PopoverContent } from "@otterflo/ui/components/popover";
import { CancelCircleIcon, CancelSquareIcon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, descendantIds, getNode } from "@/lib/tree/tree-state";
import { isCodeTab } from "@/features/github/format";
import { CodeFileTab } from "@/features/github/repo-view";
import { NodeFaces } from "@/features/live/node-faces";
import { isTableTab } from "@/features/sources/table-tab";
import { TableFileTab } from "@/features/sources/table-tab-view";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { displayName, isDesignNode, isSkillNode } from "../display-name";
import { filesStore, useFilesState } from "../files-store";
import { itemTitleOf } from "../item-titles";
import { isPageTab } from "../page-tabs";
import { otherTabs, tabHints } from "../tabs";
import { ThingIcon } from "../thing-icon";
import type { OpenFiles } from "./open-files";
import { PageFileTab } from "./page-tab";
import { FileTabsMenu } from "./tab-menu";

/*
 * The files that are open. The name in the header opens them as a list once there are two or more:
 * one click shows another one, × or Delete closes it, a drag or ⌥ with an arrow moves it, and a right
 * click has the rest. The list belongs to the panel, not to the header of one file, so it stays while
 * files behind it come and go.
 */

// Looked up when needed: every file has a header of its own, and the list stays while they change.
const placeNow = () => document.querySelector<HTMLElement>("[data-open-files]");

/** Whether a press or a move of the cursor went to the name that opens the list. */
function atPlace(event: Event): boolean {
  const to = event instanceof FocusEvent ? event.relatedTarget : event.target;
  return to instanceof Node && (placeNow()?.contains(to) ?? false);
}

export function OpenFilesList({ files }: { files: OpenFiles }) {
  const { workspace } = useActiveWorkspace();
  const store = filesStore(workspace.id);
  const { tabs, listed, setListed, close } = files;
  const open = listed && tabs.tabs.length > 1;
  // With one file left there is nothing to list, and the list doesn't come back by itself with the next one.
  useEffect(() => {
    if (listed && !open) setListed(false);
  }, [listed, open, setListed]);
  // Where the name was last, while the next file's header isn't there yet.
  const anchor = useMemo(() => {
    let last = new DOMRect();
    return { getBoundingClientRect: () => (last = placeNow()?.getBoundingClientRect() ?? last) };
  }, []);
  // A file was picked: the cursor goes to it, so ⌘W and ⌃Tab go on from there.
  const picked = useRef(false);
  const others = tabs.active ? otherTabs(tabs, tabs.active) : [];

  return (
    <Popover
      open={open}
      onOpenChange={(next, details) => {
        // The name closes it by itself: closed here, its click would open it again.
        if (!next && atPlace(details.event)) return details.cancel();
        picked.current = false;
        setListed(next);
      }}
    >
      <PopoverContent
        anchor={anchor}
        align="start"
        className="w-auto max-w-105 min-w-65"
        aria-label="Open files"
        // The keys for files (⌘W, ⌃Tab) work here as they do in the file.
        data-pane="file"
        initialFocus={() => document.querySelector<HTMLElement>("[data-slot=file-tabs] [role=tab][aria-selected=true]")}
        finalFocus={() => {
          const place = picked.current ? null : placeNow();
          if (place) return place;
          // The panel itself, not the first button in it.
          document.querySelector<HTMLElement>("section[data-pane=file]")?.focus({ preventScroll: true });
          return false;
        }}
      >
        <FileTabsMenu tabs={tabs} onClose={close} onLeave={() => setListed(false)}>
          <FileTabs onMove={(id, over) => store.moveTab(id, tabs.tabs.indexOf(over))}>
            {tabs.tabs.map((id) => (
              <span key={id} data-tab-id={id} className="contents">
                <OpenFileRow
                  id={id}
                  files={files}
                  onSelect={() => {
                    // The file in view, picked again: it stays when the next one opens.
                    if (id === tabs.active) store.keepTab(id);
                    else store.activate(id);
                    picked.current = true;
                    setListed(false);
                  }}
                />
              </span>
            ))}
          </FileTabs>
        </FileTabsMenu>
        <div className="-mx-1.5 my-1.5 h-px shrink-0 bg-border" />
        {others.length ? (
          <ListAction icon={CancelSquareIcon} onClick={() => close(others)}>
            Close others
          </ListAction>
        ) : null}
        <ListAction icon={CancelCircleIcon} onClick={() => close([...tabs.tabs])}>
          Close all
        </ListAction>
      </PopoverContent>
    </Popover>
  );
}

function ListAction({ icon, onClick, children }: { icon: IconSvgElement; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[30px] shrink-0 cursor-default items-center gap-2 rounded-sm px-1.5 text-left text-sm text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
    >
      <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
      {children}
    </button>
  );
}

/** One open thing in the list, drawn by its kind. */
function OpenFileRow({ id, files: { tabs, close }, onSelect }: { id: string; files: OpenFiles; onSelect: () => void }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const { drafts } = useFilesState(workspace.id);
  const agents = useAgentActivity();
  // Files with the same name (four mark.svg) also name the folder that tells them apart.
  const hint = useMemo(
    () =>
      tabHints(
        tabs.tabs.flatMap((each) => {
          const node = getNode(state, each);
          return node ? [{ id: each, label: itemTitleOf(node, state), folders: ancestorsOf(state, each).map((folder) => displayName(folder, state)).reverse() }] : [];
        }),
      ).get(id),
    [tabs.tabs, state, id],
  );
  const row = { active: id === tabs.active, preview: tabs.preview === id, onSelect, onClose: () => close([id]) };

  if (isTableTab(id)) return <TableFileTab id={id} {...row} />;
  if (isPageTab(id)) return <PageFileTab id={id} {...row} />;
  if (isCodeTab(id)) return <CodeFileTab id={id} {...row} />;
  const node = getNode(state, id);
  if (!node) return null;

  const design = isDesignNode(node, state);
  const working = agents.nodes.has(id) || (design && descendantIds(state, id).some((each) => agents.nodes.has(each)));
  // What it is, by its title: a project.md its project, a MEMORY.md "Fernway memory", a SKILL.md its skill (../item-titles.ts).
  const name = itemTitleOf(node, state);
  return (
    <FileTab
      {...row}
      icon={<ThingIcon node={node} state={state} />}
      label={name}
      note={hint}
      title={node.path}
      signal={
        <span className="flex items-center gap-1.5 empty:hidden">
          {node.kind === "file" || design || isSkillNode(node, state) ? <NodeFaces nodeId={id} edgeClassName="border-popover" /> : null}
          {working ? <HalftoneSea state="working" size="row" label="An agent is working on this" /> : drafts[id] ? <FileTabDot /> : null}
        </span>
      }
      closeLabel={`Close ${hint ? `${name} in ${hint}` : name}`}
    />
  );
}
