import { useMemo, useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { QUIET_LINKS } from "@otterflo/ui/lib/quiet-links";
import { cn } from "@otterflo/ui/lib/utils";
import { ChangeTags } from "@/features/changes/change-tags";
import { NodeIcon } from "@/features/files/node-icon";
import { useCanWrite } from "@/features/files/use-teams";
import { chatOfFilesPath, PREVIEW_BYTES, type DoneAction, type DoneImage } from "@/features/runs/done-actions";
import { DoneLine, GeneratedImage } from "@/features/runs/done-line";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { ChangeCard, ItemCard } from "./change-card";
import { listText } from "./change-lines";
import { useUndone } from "./change-undone";
import { ChatFileCard, useObjectUrl } from "./chat-file-chip";
import { baseName } from "./format";
import { useChatItems } from "./item-cards/item-context";
import type { RunFileChange } from "./run-types";
import { isUndone, nodeIdOf, turnThings, type TurnThing } from "./turn-things";
import { useChatFiles } from "./use-chat-files";

/*
 * Under an agent's answer: what it made or changed, a card each (./change-card.tsx), and before them a
 * quiet line for what it did that has no card, with its Undo.
 */

/** A long list shows its first cards; the rest wait behind "9 more". */
const SHOWN = 4;
/** Names said of what isn't there to open. */
const NAMED = 3;

export function TurnMade({
  runId,
  done,
  paths,
  files,
  mine,
  children,
}: {
  runId: string;
  done: readonly DoneAction[];
  /** What the run says it changed, once it ended, and what was counted of it. */
  paths: readonly string[];
  files: readonly RunFileChange[];
  /** The run works for the person reading. */
  mine: boolean;
  /** What it changed in repos, whose cards stand with these. */
  children?: ReactNode;
}) {
  const live = useTreeState();
  const tree = useChatItems()?.tree ?? live;
  const canWrite = useCanWrite();
  const undone = useUndone(runId);
  const [all, setAll] = useState(false);
  const { lines, things, rest } = useMemo(() => turnThings({ done, paths, files, tree, undone }), [done, paths, files, tree, undone]);
  if (lines.length + things.length + rest.length === 0 && !children) return null;
  const shown = all || things.length <= SHOWN + 1 ? things : things.slice(0, SHOWN);
  /** For who may write the file; the workspace's Guide, for the person the agent worked for. */
  const mayUndo = (action: DoneAction) => {
    const node = getNode(tree, nodeIdOf(action) ?? "");
    return node ? canWrite(node.rootId, node.id) : mine;
  };
  return (
    <div data-turn-made="" className="flex min-w-0 flex-col gap-2 in-data-turn-parts:-mt-1">
      {lines.map((action) => (
        <DoneLine key={action.seq} action={action} canUndo={mayUndo(action)} />
      ))}
      {shown.map((thing) => (
        <Made key={thing.key} runId={runId} thing={thing} undone={undone} />
      ))}
      {shown.length < things.length ? (
        <p className={cn("text-[12px] leading-4 text-muted-foreground", QUIET_LINKS)}>
          <button type="button" className="outline-none" onClick={() => setAll(true)}>
            {things.length - shown.length} more
          </button>
        </p>
      ) : null}
      {children}
      {rest.length ? (
        <p dir="auto" className="text-[12px] leading-4 wrap-break-word text-muted-foreground">
          {things.length || children ? "Also changed" : "Changed"} {listText(rest.length > NAMED + 1 ? [...rest.slice(0, NAMED), `${rest.length - NAMED} more`] : rest)}
        </p>
      ) : null}
    </div>
  );
}

function Made({ runId, thing, undone }: { runId: string; thing: TurnThing; undone: ReadonlySet<string> }) {
  if (thing.kind === "item") return <ItemCard item={thing.item} changes={thing.changes} />;
  if (thing.kind === "image") return <ChatImage action={thing.action} image={thing.image} />;
  // An image it made is there to be looked at: larger than a card's picture, and the card under it says the rest.
  const made = isUndone(thing.row, thing.done, undone) ? undefined : thing.done.findLast((action) => action.image);
  return (
    <>
      {made?.image ? <LargeImage action={made} image={made.image} /> : null}
      <ChangeCard runId={runId} row={thing.row} done={thing.done} withPicture={!made} />
    </>
  );
}

function LargeImage({ action, image }: { action: DoneAction; image: DoneImage }) {
  return <GeneratedImage image={image} path={action.path} name={baseName(action.path ?? "") || action.text} className="max-h-60 max-w-full self-start rounded-lg border-line-raised" />;
}

/** An image in the chat's own files: its card downloads it, or saves a copy to a folder. */
function ChatImage({ action, image }: { action: DoneAction; image: DoneImage }) {
  const files = useChatFiles(chatOfFilesPath(action.path));
  const [open, setOpen] = useState(false);
  const url = useObjectUrl(open && image.size <= PREVIEW_BYTES ? (files?.storage ?? null) : null, image.nodeId);
  const name = baseName(action.path ?? "") || action.text;
  return (
    <>
      <LargeImage action={action} image={image} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <ThingCard
              data-change-card="image"
              icon={<NodeIcon name={name} mediaType={image.mediaType} role="file" className="size-4" />}
              title={name}
              tags={<ChangeTags tags={[{ tone: "blue", text: "New" }]} />}
            />
          }
        />
        <PopoverContent align="start" className="w-72 gap-0 p-0">
          {open ? <ChatFileCard storage={files?.storage ?? null} nodeId={image.nodeId} file={{ name, mediaType: image.mediaType, size: image.size }} thumbnail={url} onDone={() => setOpen(false)} /> : null}
        </PopoverContent>
      </Popover>
    </>
  );
}
