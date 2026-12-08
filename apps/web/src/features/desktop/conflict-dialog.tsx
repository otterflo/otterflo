import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@otterflo/ui/components/dialog";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Alert02Icon, CloudIcon, Clock01Icon, HugeiconsIcon, LaptopIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { authorLabel } from "@/lib/storage/authors";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { Version } from "@/lib/storage/types";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { Segmented } from "@/features/settings/segmented";
import type { SyncConflict } from "./bridge";
import { ClaudeCodeMark } from "./claude-code-actions";
import { baseName, choiceLabel, headingOf, onlyDifferences, sideBySide, teamFolder, type ConflictChoice, type ConflictLine } from "./conflict";
import { driveFor, timeOfDay } from "./format";
import { panels, usePanels } from "./panels";
import { useDesktopDrives, useSyncStatus } from "./queries";

/**
 * A conflict (D15): a file changed here and in Otterflo. Otterflo's version stayed the file and
 * this computer's was saved beside it, so nothing is lost while the person decides. Keep both leaves
 * them so; Use Otterflo's puts this computer's copy in the file's history; Use this computer's saves it as
 * the file's next version and puts the copy away.
 */
export function ConflictDialog() {
  const { conflict: open } = usePanels();
  const { me, workspace } = useActiveWorkspace();
  const drives = useDesktopDrives();
  const sync = useSyncStatus();
  const drive = driveFor(drives.data, workspace.id, me.user.id);
  const first = sync.data?.find((status) => status.driveId === drive?.id)?.conflicts[0] ?? null;

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? panels.openConflict() : panels.closeConflict())}>
      <DialogContent showCloseButton={false} className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[940px]">
        {first && drive ? (
          <Resolve key={first.copy} conflict={first} driveName={drive.name} />
        ) : (
          <div className="flex flex-col gap-3 p-6">
            <DialogTitle>No conflicts in {workspace.name}</DialogTitle>
            <p className="text-sm text-muted-foreground">Every file here matches Otterflo.</p>
            <div className="flex justify-end">
              <DialogClose render={<Button variant="outline" shortcut="escape" />}>Close</DialogClose>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface Loaded {
  otterflo: { nodeId: string; text: string; version: number; latest: Version | null };
  mac: { nodeId: string; text: string; latest: Version | null };
}

function Resolve({ conflict, driveName }: { conflict: SyncConflict; driveName: string }) {
  const session = useWorkspaceStorage();
  const tree = useTreeState();
  const queryClient = useQueryClient();
  const [view, setView] = useState<"side" | "diff">("side");
  const [choice, setChoice] = useState<ConflictChoice>("both");
  const [busy, setBusy] = useState(false);
  const fileNode = nodeAtPath(tree, conflict.path);
  const copyNode = nodeAtPath(tree, conflict.copy);

  const loaded = useQuery({
    queryKey: ["desktop", "conflict", conflict.path, conflict.copy, fileNode?.id, copyNode?.id],
    enabled: Boolean(session && fileNode && copyNode),
    queryFn: async (): Promise<Loaded> => {
      const storage = session!.storage;
      const [file, copy, fileVersions, copyVersions] = await Promise.all([
        storage.getText(fileNode!.id),
        storage.getText(copyNode!.id),
        storage.listVersions(fileNode!.id),
        storage.listVersions(copyNode!.id),
      ]);
      return {
        otterflo: { nodeId: fileNode!.id, text: file.text, version: file.version ?? fileVersions[0]?.version ?? 1, latest: fileVersions[0] ?? null },
        mac: { nodeId: copyNode!.id, text: copy.text, latest: copyVersions[0] ?? null },
      };
    },
  });

  async function decide() {
    const data = loaded.data;
    if (choice === "both" || !data || !session) {
      panels.closeConflict();
      return;
    }
    setBusy(true);
    try {
      if (choice === "mac") {
        await session.storage.saveContent(data.otterflo.nodeId, data.mac.text, { baseVersion: data.otterflo.version, mediaType: "text/markdown" });
      }
      // Either way the copy goes to history: deleted files are restored from there.
      await session.storage.deleteNode(data.mac.nodeId);
      await queryClient.invalidateQueries({ queryKey: ["desktop"] });
      toast.success(choice === "mac" ? "This computer’s version is the file now." : "Otterflo’s version stays.");
      panels.closeConflict();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t resolve the conflict.");
    } finally {
      setBusy(false);
    }
  }

  const sides = loaded.data ? sideBySide(loaded.data.otterflo.text, loaded.data.mac.text) : null;
  const shown = (side: ConflictLine[]) => (view === "diff" ? onlyDifferences(side) : side);
  const otterfloBy = loaded.data?.otterflo.latest?.createdBy;
  const macBy = loaded.data?.mac.latest?.createdBy;
  const theirName = otterfloBy?.name ? otterfloBy.name.split(" ")[0] : "Otterflo";
  const name = baseName(conflict.path);
  const folder = teamFolder(conflict.path);
  const copyName = baseName(conflict.copy);

  return (
    <>
      <header className="flex items-center gap-3 border-b border-border px-5 py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-warning/30 bg-warning/10">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-4 text-warning" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <DialogTitle className="truncate">{name} changed in two places</DialogTitle>
          <span className="truncate text-xs text-muted-foreground">
            {[folder, `${driveName} drive`, "nothing is lost until you choose"].filter(Boolean).join(" · ")}
          </span>
        </div>
        <Segmented
          size="sm"
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: "side", label: "Side by side" },
            { value: "diff", label: "Only differences" },
          ]}
        />
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-2 overflow-hidden">
        <Column
          icon={CloudIcon}
          title="In Otterflo"
          by={otterfloBy ? `${authorLabel(otterfloBy)} · ${timeOfDay(loaded.data!.otterflo.latest!.createdAt)}` : null}
          agent={Boolean(otterfloBy?.agent)}
          lines={sides ? shown(sides.otterflo) : null}
          tone="removed"
          missing={!fileNode}
        />
        <Column
          icon={LaptopIcon}
          title="On this computer"
          by={macBy ? `${authorLabel(macBy)} · ${timeOfDay(loaded.data!.mac.latest!.createdAt)}` : null}
          agent={Boolean(macBy?.agent)}
          lines={sides ? shown(sides.mac) : null}
          tone="added"
          missing={!copyNode}
          className="border-l border-border"
        />
      </div>
      <footer className="flex flex-col gap-3 border-t border-border px-5 py-4">
        <div role="radiogroup" aria-label="Which version" className="grid grid-cols-[1.4fr_1fr_1fr] gap-2.5">
          <ChoiceCard
            checked={choice === "both"}
            onSelect={() => setChoice("both")}
            title="Keep both"
            badge="Safest"
            text={
              <>
                This computer’s version is saved as <code className="font-mono text-[11px]">{copyName}</code>
              </>
            }
          />
          <ChoiceCard checked={choice === "otterflo"} onSelect={() => setChoice("otterflo")} title="Use Otterflo’s" text="This computer’s change goes to history" />
          <ChoiceCard checked={choice === "mac"} onSelect={() => setChoice("mac")} title="Use this computer’s" text={`${theirName}’s change goes to history`} />
        </div>
        <div className="flex items-center gap-2">
          <span className="flex flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            Either way, both versions stay in the file’s history.
          </span>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Decide later</DialogClose>
          <Button shortcut="mod+enter" disabled={busy || (choice !== "both" && !loaded.data)} onClick={() => void decide()}>
            {choiceLabel(choice)}
          </Button>
        </div>
      </footer>
    </>
  );
}

function Column({
  icon,
  title,
  by,
  agent,
  lines,
  tone,
  missing,
  className,
}: {
  icon: typeof CloudIcon;
  title: string;
  by: string | null;
  agent: boolean;
  lines: ConflictLine[] | null;
  tone: "added" | "removed";
  missing: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-5">
        <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="size-4" />
        <span className="flex-1 text-sm font-semibold">{title}</span>
        {by ? (
          <span className={cn("flex min-w-0 items-center gap-1.5 truncate text-xs", agent ? "text-agent-foreground" : "text-muted-foreground")}>
            {agent ? <ClaudeCodeMark size={14} /> : null}
            {by}
          </span>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-3">
        {missing ? (
          <p className="px-5 text-sm text-muted-foreground">This version hasn’t reached Otterflo yet.</p>
        ) : !lines ? (
          <div className="flex flex-col gap-2 px-5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        ) : (
          lines.map((line, index) => {
            const heading = headingOf(line.text);
            return (
              <div
                key={index}
                className={cn(
                  "border-l-2 border-transparent px-5 py-[5px] text-sm leading-5 whitespace-pre-wrap",
                  heading && "pt-3 font-semibold",
                  line.changed && tone === "removed" && "border-destructive bg-destructive/8",
                  line.changed && tone === "added" && "border-success bg-success/8",
                  line.text === "…" && !line.changed && "text-muted-foreground",
                )}
              >
                {heading ? heading.text : line.text || " "}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function ChoiceCard({
  checked,
  onSelect,
  title,
  badge,
  text,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  badge?: string;
  text: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn(
        "flex items-start gap-2.5 rounded-lg px-3.5 py-3 text-left outline-none transition-colors",
        checked ? "border-[1.5px] border-primary" : "border border-border hover:border-border-focus focus-visible:border-border-focus",
      )}
    >
      <span
        aria-hidden
        className={cn("mt-px size-4 shrink-0 rounded-full bg-background", checked ? "border-[4.5px] border-primary" : "border-[1.5px] border-border-focus")}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-semibold">
          {title}
          {badge ? <span className="rounded-[4px] bg-tint px-1.5 text-2xs leading-[18px] font-semibold text-primary">{badge}</span> : null}
        </span>
        <span className="text-xs text-muted-foreground">{text}</span>
      </span>
    </button>
  );
}
