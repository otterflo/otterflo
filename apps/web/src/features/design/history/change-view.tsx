import { useMemo, useState, type ReactNode } from "react";
import { designDisplayName } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { ChangePicture } from "@otterflo/ui/components/change-picture";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Tag, type TagTone } from "@otterflo/ui/components/tag";
import { HugeiconsIcon, Undo02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Pictured } from "@/features/changes/picture-of";
import { ChangeHead } from "@/features/changes/thing-change";
import { useUndoChange } from "@/features/changes/undo-change";
import { useChangePicture } from "@/features/changes/use-change-picture";
import { useSeen } from "@/features/chats/use-change-count";
import { useBoxSize } from "../use-box-size";
import { layerWords, pairLayout, PAIR_GAP, type ChangedFile, type FileHappened } from "./design-changes";
import { DrawnArtboard, type ArtboardDress, type LayerMark } from "./drawn-artboard";
import { useArtboardAt, useArtboardDiff, useChangeTitle } from "./use-change-words";
import type { DesignChange } from "./use-design-history";

/*
 * One change to a design, on the page in the canvas's place: each artboard it touched before and
 * after, the layers that changed by name with a line around them, and Undo for just this change.
 */

/** More lines than this around layers hide more than they show. Then only the one under the pointer gets one. */
const MOST_MARKS = 8;
/** So many layers are named. */
const MOST_NAMES = 6;

export function ChangeView({ change, dress, nowOf, canEdit, onBack }: { change: DesignChange; dress: ArtboardDress; /** The version a file has now. */ nowOf: (nodeId: string) => number | null; canEdit: boolean; /** Back to the list, where that isn't beside the page. */ onBack?: () => void }) {
  const title = useChangeTitle(change, true);
  const { undo, busy } = useUndoChange();
  // Undo found something newer in the way: what the artboards were before the change, beside what they are now.
  const [besideNow, setBesideNow] = useState<string | null>(null);
  const isBesideNow = besideNow === change.key;
  const [ref, size] = useBoxSize();
  const files = change.files.filter(({ kind }) => kind !== "artboard" && kind !== "manifest");
  const artboards = change.files.filter(({ kind }) => kind === "artboard");

  return (
    <section aria-label={title} className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <ChangeHead change={change} title={title} onBack={onBack} className="px-6">
        {canEdit && change.undo.length > 0 ? (
          <Button variant="outline" loading={busy} onClick={() => void undo(change.undo, { seeBoth: () => setBesideNow(change.key) })}>
            <HugeiconsIcon icon={Undo02Icon} strokeWidth={1.75} />
            Undo just this
          </Button>
        ) : null}
      </ChangeHead>
      <div className="min-h-0 flex-1 overflow-y-auto bg-canvas">
        {/* New artboards stand next to each other, where one before and after takes a line of its own. */}
        <div ref={ref} className="mx-auto flex max-w-[1080px] flex-wrap items-start gap-x-6 gap-y-9 px-6 pt-5 pb-12">
          {size ? artboards.map((file) => <ArtboardChange key={`${change.key}:${file.nodeId}`} file={file} isAll={change.files.length === 1} room={size.width} dress={dress} now={isBesideNow ? nowOf(file.nodeId) : null} canEdit={canEdit} />) : null}
          {files.map((file) => (
            <FileChange key={`${change.key}:${file.nodeId}`} file={file} />
          ))}
          {artboards.length === 0 && files.length === 0 ? <p className="w-full py-10 text-center text-[13px] text-muted-foreground">There is nothing to see of this change on the artboards.</p> : null}
        </div>
      </div>
    </section>
  );
}

const TAGS: Partial<Record<FileHappened, { tone: TagTone; text: string }>> = {
  added: { tone: "green", text: "Added" },
  deleted: { tone: "red", text: "Deleted" },
  renamed: { tone: "gray", text: "Renamed" },
};

function FileHead({ name, happened, children }: { name: string; happened: FileHappened; children?: ReactNode }) {
  const tag = TAGS[happened];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h3 className="min-w-0 truncate text-sm leading-5 font-medium">{name}</h3>
      {tag ? <Tag tone={tag.tone}>{tag.text}</Tag> : null}
      {children}
    </div>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="text-[13px] leading-[18px] text-muted-foreground">{children}</p>;

/** An artboard in a change. Nothing of it is read or drawn before it is near the screen. */
function ArtboardChange({ file, isAll, room, dress, now, canEdit }: { file: ChangedFile; /** Nothing else changed: the title says already what a single layer's name would. */ isAll: boolean; room: number; dress: ArtboardDress; now: number | null; canEdit: boolean }) {
  const [ref, seen] = useSeen();
  // Someone else changed it in between: what this change did is in several pieces, the newest first.
  const saves = file.changes.filter(({ kind, to }) => (kind === "made" || kind === "changed") && to !== null);
  const moved = file.changes.find(({ kind }) => kind === "moved");
  return (
    <section ref={ref} aria-label={file.name} className={cn("flex min-w-0 flex-col gap-3", file.happened !== "added" && "w-full")}>
      {file.happened === "deleted" ? (
        <>
          <FileHead name={file.name} happened="deleted" />
          <Quiet>{canEdit ? "Undo brings this artboard back." : "This artboard isn't in the design anymore."}</Quiet>
        </>
      ) : saves.length === 0 ? (
        <>
          <FileHead name={file.name} happened={file.happened} />
          {moved?.before ? <Quiet>Its file was called {moved.before.name} before.</Quiet> : null}
        </>
      ) : (
        saves.map((change) => <ArtboardPair key={`${change.from}:${change.to}`} name={file.name} happened={file.happened} isAll={isAll} change={change} room={room} dress={dress} now={now} seen={seen} />)
      )}
    </section>
  );
}

function ArtboardPair({ name, happened, isAll, change, room, dress, now, seen }: { name: string; happened: FileHappened; isAll: boolean; change: Pictured; room: number; dress: ArtboardDress; now: number | null; seen: boolean }) {
  const isNew = change.from === null;
  const before = useArtboardAt(change.nodeId, change.from, seen);
  const after = useArtboardAt(change.nodeId, now ?? change.to, seen);
  const diff = useArtboardDiff(before.tree, after.tree);
  const layers = diff?.layers.filter(({ oid }) => oid !== after.tree?.root.oid) ?? [];
  const [pointed, setPointed] = useState<string | null>(null);
  const marks = useMemo<LayerMark[]>(() => {
    const shown = pointed ? layers.filter(({ oid }) => oid === pointed) : layers.length <= MOST_MARKS ? layers : [];
    return shown.map(({ oid, change }) => ({ oid, tone: change }));
  }, [diff, pointed]);

  const drawn = after.tree ?? before.tree;
  if (!drawn) {
    return (
      <>
        <FileHead name={name} happened={happened} />
        {!seen || before.isLoading || after.isLoading ? (
          <div aria-busy="true" className="flex gap-6">
            {isNew ? null : <Skeleton className="h-64 w-60" />}
            <Skeleton className="h-64 w-60" />
          </div>
        ) : (
          <Quiet>This version can't be shown.</Quiet>
        )}
      </>
    );
  }
  const layout = pairLayout({ width: drawn.width || 1080, height: drawn.height }, room);
  const side = (tree: typeof drawn | null, words: string) => (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className={cn("text-xs leading-4 text-muted-foreground", words === "New" && "sr-only")}>{words}</figcaption>
      {tree ? <DrawnArtboard tree={tree} dress={dress} scale={layout.scale} marks={marks} label={`${name}, ${words.toLowerCase()}`} /> : <Skeleton className="h-64 w-60" />}
    </figure>
  );
  const named = layers.slice(0, MOST_NAMES);
  return (
    <>
      <FileHead name={name} happened={happened}>
        {diff?.renamedFrom ? <span className="text-[13px] leading-[18px] text-muted-foreground">Was “{diff.renamedFrom}”</span> : null}
      </FileHead>
      {named.length > (isAll ? 1 : 0) ? (
        <ul aria-label="Layers that changed" className="-mt-1 flex flex-wrap gap-1.5">
          {named.map((layer) => (
            <li
              key={layer.oid}
              onPointerEnter={() => setPointed(layer.oid)}
              onPointerLeave={() => setPointed(null)}
              className={cn("rounded-sm bg-card px-2 py-0.5 text-xs leading-4 text-muted-foreground", pointed === layer.oid && "text-foreground")}
            >
              {layerWords(layer)}
            </li>
          ))}
          {layers.length > named.length ? <li className="px-1 py-0.5 text-xs leading-4 text-muted-foreground">and {layers.length - named.length} more</li> : null}
        </ul>
      ) : null}
      <div className={cn("flex", layout.stacked && !isNew ? "flex-col" : "flex-row")} style={{ gap: PAIR_GAP }}>
        {isNew ? null : side(before.tree, "Before")}
        {side(after.tree, now ? "Now" : isNew ? "New" : "After")}
      </div>
    </>
  );
}

/** Any other file of the design: an image that was put in, a model's code. */
function FileChange({ file }: { file: ChangedFile }) {
  const seen = useMemo(() => (file.changes.length > 0 ? { kind: "file" as const, name: file.name, path: file.path, changes: file.changes } : null), [file]);
  const { ref, picture, changed } = useChangePicture(seen);
  const name = file.kind === "folder" ? designDisplayName(file.name) : file.name;
  return (
    <section ref={ref} aria-label={name} className="flex w-full max-w-[640px] flex-col gap-3">
      <FileHead name={name} happened={file.happened}>
        {file.happened === "changed" && changed ? <span className="text-[13px] leading-[18px] text-muted-foreground">{changed}</span> : null}
      </FileHead>
      {picture ? <ChangePicture {...picture} /> : null}
    </section>
  );
}
