import { useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { PageRow, UNDER_BUTTONS } from "@otterflo/ui/components/page-row";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { toast } from "@otterflo/ui/components/sonner";
import { Alert02Icon, HugeiconsIcon, LockIcon, PencilEdit02Icon, UndoIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { aboutMemory } from "@/features/guide/about-guide";
import { useAskAbout } from "@/features/guide/asked";
import { AnyIcon, type AnyIconValue } from "@/features/icons/any-icon";
import { instructionKeys, instructionLayersQuery, instructionsApi } from "@/features/instructions/api";
import { rowTime } from "@/lib/time";
import type { OpenItem } from "@/shell/open-item";
import { OpenLink } from "@/shell/open-link";
import { useOpenItem } from "@/shell/use-open-item";
import { memoryClient, useMemoryMutation, useMemorySettle } from "./api";
import { pastRange, placeLabel, sourceChip, type SourceIcon } from "./model";
import { factDay, isFresh, sourceStory, whoSaid, withInstruction } from "./rows";
import type { ForgottenMemory, Memory } from "./types";

/*
 * What agents remember, a fact to a row: its words, who it is from and when. A click changes it; at its
 * end are Undo for what an agent saved lately, and ··· with where it came from. One that isn't true
 * anymore, and one someone had agents forget, are quiet rows with Restore.
 */

const SOURCE_ICONS: Record<SourceIcon, AnyIconValue> = {
  chat: "chats",
  task: "tasks",
  file: "doc",
  run: "agent",
  person: PencilEdit02Icon,
  hidden: LockIcon,
};

/** Where a source opens, for those who can open it: a chat, a task, a file. */
export function sourceItem(memory: Pick<Memory, "source">): OpenItem | null {
  const source = memory.source;
  if (!source?.open || !source.id) return null;
  if (source.type === "chat") return { kind: "chat", chat: { id: source.id.split("/")[0]!, title: source.title ?? null } };
  if (source.type === "file") return { kind: "node", node: { id: source.id.split("@")[0]!, name: source.title ?? null, kind: "file" } };
  if (source.type === "task" && source.title && /^[A-Z][A-Z0-9]*-\d+$/.test(source.title)) return { kind: "task", id: source.title, title: null };
  return null;
}

/** Where a fact came from, with its icon: a link for those who can open it. */
export function SourceLink({ memory }: { memory: Pick<Memory, "source" | "hidden" | "addedBy" | "savedAt" | "since"> }) {
  const chip = sourceChip(memory.source, memory);
  if (!chip) return null;
  const item = sourceItem(memory);
  const words = (
    <>
      <AnyIcon icon={SOURCE_ICONS[chip.icon]} strokeWidth={1.75} className="size-3.5" />
      <span className="truncate">{chip.label}</span>
    </>
  );
  const look = "flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground";
  return item ? (
    <OpenLink item={item} className={cn(look, "rounded-sm outline-none hover:text-foreground focus-visible:text-foreground")} title={sourceStory(memory)}>
      {words}
    </OpenLink>
  ) : (
    <span className={look} title={sourceStory(memory)}>
      {words}
    </span>
  );
}

/** Lights a row up once when the address names it, and scrolls to it: as the Guide opens, and when a link names it while it is open. */
function useAddressed(id: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [lit, setLit] = useState(false);
  const isNamed = useRouterState({ select: ({ location }) => location.hash.replace(/^#/, "") === `memory-${id}` });
  // The same link once more is another visit.
  const visit = useRouterState({ select: ({ location }) => (location.hash ? location.state.__TSR_key : undefined) });
  useEffect(() => {
    if (!isNamed || !ref.current) return;
    ref.current.scrollIntoView({ block: "center", behavior: "smooth" });
    setLit(true);
    const timer = window.setTimeout(() => setLit(false), 2400);
    return () => window.clearTimeout(timer);
  }, [isNamed, visit]);
  return { ref, lit };
}

/** Forget, at once, with a toast whose Undo brings it back. */
export function useForget(workspaceId: string) {
  const settle = useMemorySettle(workspaceId);
  return (memory: Pick<Memory, "id" | "text">) =>
    memoryClient()
      .forget(workspaceId, memory.id)
      .then(() => {
        settle();
        toast("Forgot it", {
          description: memory.text,
          action: {
            label: "Undo",
            onClick: () =>
              void memoryClient()
                .restore(workspaceId, memory.id)
                .then(settle, (error: unknown) => toast.error("Couldn't bring it back", { description: error instanceof Error ? error.message : undefined })),
          },
        });
      })
      .catch((error: unknown) => {
        settle();
        toast.error("Couldn't forget it", { description: error instanceof Error ? error.message : undefined });
      });
}

/** 44 high with its line, and its words stand under the part's name. */
const ROW = "min-h-11 border-b border-line-subtle px-0";
const WORDS = "pt-[11px] pb-2.5 text-clip leading-[22px] wrap-anywhere";
const LIT = "[--row:var(--tint)]";

/** One thing agents remember. `onEdit` opens the dialog that changes it, for whoever may. */
export function MemoryRow({ workspaceId, workspaceName, memory, now, onEdit }: { workspaceId: string; workspaceName: string; memory: Memory; now: Date; onEdit: () => void }) {
  const { ref, lit } = useAddressed(memory.id);
  const asking = useAskAbout(memory.id, (page) => aboutMemory(page, memory));
  const forget = useForget(workspaceId);
  const canForget = memory.canEdit || memory.canUndo;
  const isUndo = canForget && isFresh(memory, now);
  const who = whoSaid(memory);
  return (
    <div className="flex flex-col">
      <PageRow
        ref={ref}
        id={`memory-${memory.id}`}
        title={memory.text}
        titleClassName={WORDS}
        pointed={asking?.pointed}
        onClick={memory.canEdit ? onEdit : undefined}
        side={
          <>
            {memory.hidden ? (
              <span role="img" aria-label="Only you can see where this came from." title="Only you can see where this came from." className="text-muted-foreground">
                <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              </span>
            ) : null}
            <span title={sourceStory(memory)} className="flex items-center gap-3 text-xs text-muted-foreground">
              {who ? <span>{who}</span> : null}
              <span className={cn("min-w-14 text-right whitespace-nowrap", UNDER_BUTTONS)}>{rowTime(factDay(memory), now)}</span>
            </span>
          </>
        }
        buttons={
          <>
            {isUndo ? <RowButton label="Undo" icon={UndoIcon} className="pointer-coarse:hidden" onClick={() => void forget(memory)} /> : null}
            <MemoryMenu workspaceId={workspaceId} workspaceName={workspaceName} memory={memory} forget={canForget ? { word: isUndo ? "Undo" : "Forget", now: () => void forget(memory) } : null} onEdit={memory.canEdit ? onEdit : null} onAsk={asking?.ask ?? null} />
          </>
        }
        buttonsAt="over"
        className={cn(ROW, memory.secret && "border-b-0", lit && LIT)}
      />
      {memory.secret ? (
        <p className="flex flex-wrap items-center gap-1.5 border-b border-line-subtle pb-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-destructive" />
          This looks like a password or key: agents don't see it.
          {canForget ? (
            <button type="button" className="rounded-sm text-link outline-none hover:underline focus-visible:underline" onClick={() => void forget(memory)}>
              Forget it?
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/** A row's ···: where it came from, and for a person's own fact, Share with the place it would have gone to and Make it an instruction. */
function MemoryMenu({
  workspaceId,
  workspaceName,
  memory,
  forget,
  onEdit,
  onAsk,
}: {
  workspaceId: string;
  workspaceName: string;
  memory: Memory;
  forget: { word: "Undo" | "Forget"; now: () => void } | null;
  onEdit: (() => void) | null;
  onAsk: (() => void) | null;
}) {
  const opener = useOpenItem();
  const own = useOwnMemory(workspaceId, workspaceName, memory);
  const source = sourceItem(memory);
  const from = source && sourceChip(memory.source, memory);
  if (!onEdit && !onAsk && !forget && !source && !own) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<RowButton label="More" />} />
      <DropdownMenuContent align="end" className="w-auto max-w-72 min-w-44">
        <DropdownMenuGroup>
          {onEdit ? <DropdownMenuItem onClick={onEdit}>Edit</DropdownMenuItem> : null}
          {onAsk ? <DropdownMenuItem onClick={onAsk}>Ask about this</DropdownMenuItem> : null}
          {source && from ? (
            <DropdownMenuItem onClick={() => opener.open(source)}>
              <span className="truncate">Open {from.label}</span>
            </DropdownMenuItem>
          ) : null}
          {own?.where ? <DropdownMenuItem onClick={() => void own.share()}>Share with {own.where}</DropdownMenuItem> : null}
          {own ? <DropdownMenuItem onClick={() => void own.makeInstruction()}>Make it an instruction</DropdownMenuItem> : null}
          {forget ? <DropdownMenuItem onClick={forget.now}>{forget.word}</DropdownMenuItem> : null}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What only the person themself can do with a fact of their own. Null for the ones others share. */
function useOwnMemory(workspaceId: string, workspaceName: string, memory: Memory) {
  const queryClient = useQueryClient();
  const settle = useMemorySettle(workspaceId);
  if (memory.scope !== "personal") return null;
  const shareTo = memory.shareTo && !memory.hidden ? memory.shareTo : null;
  const where = shareTo ? (shareTo.scope === "workspace" ? workspaceName : placeLabel({ scope: shareTo.scope, team: shareTo.team ?? null, project: shareTo.project ?? null })) : null;

  const share = async () => {
    try {
      const result = await memoryClient().share(workspaceId, memory.id);
      toast.success(result.status === "added" ? `Shared with ${where}` : `Suggested for ${where}`, {
        description: result.status === "added" ? "Agents working there use it from their next start." : "Someone who can edit it there adds it or not.",
      });
    } catch (error) {
      toast.error("Couldn't share it", { description: error instanceof Error ? error.message : undefined });
    } finally {
      settle();
    }
  };

  const makeInstruction = async () => {
    try {
      const layers = await queryClient.fetchQuery({ ...instructionLayersQuery(workspaceId), staleTime: 0 });
      await instructionsApi.put(workspaceId, "personal", withInstruction(layers.personal.content, memory.text), layers.personal.version);
      await memoryClient().forget(workspaceId, memory.id);
      toast.success("Moved to what's just for you", { description: "Every run that acts for you reads it now, shared chats and task runs included." });
    } catch (error) {
      toast.error("Couldn't make it an instruction", { description: error instanceof Error ? error.message : undefined });
    } finally {
      settle();
      void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspaceId) });
    }
  };
  return { where, share, makeInstruction };
}

/** A quiet row with Restore: what was true once, and what someone had agents forget. */
function EarlierRow({ text, note, restoring, onRestore, children }: { text: string; note: string; restoring: boolean; onRestore: (() => void) | null; children: ReactNode }) {
  return (
    <PageRow
      title={text}
      titleClassName="pt-[11px] text-clip leading-[22px] wrap-anywhere text-muted-foreground"
      note={note}
      actions={
        onRestore ? (
          <Button variant="ghost" size="sm" loading={restoring} onClick={onRestore}>
            {children}
          </Button>
        ) : undefined
      }
      className={cn(ROW, "[&_[data-slot=row-note]]:pb-2")}
    />
  );
}

/** A fact that isn't true anymore: when it was and where it came from. Restore makes it current again. */
export function PastRow({ workspaceId, memory, canEdit }: { workspaceId: string; memory: Memory; canEdit: boolean }) {
  const { ref, lit } = useAddressed(memory.id);
  const restore = useMemoryMutation(workspaceId, (client, _: void) => client.restore(workspaceId, memory.id), {
    onSuccess: () => toast.success("It's current again", { description: "The fact that replaced it moved to Past." }),
    onError: (error) => toast.error("Couldn't restore it", { description: error.message }),
  });
  const source = sourceChip(memory.source, memory);
  return (
    <div ref={ref} className={cn("rounded-lg transition-colors", lit && "bg-tint")}>
      <EarlierRow
        text={memory.text}
        note={[pastRange(memory), source?.label].filter(Boolean).join(" · ")}
        restoring={restore.isPending}
        onRestore={canEdit ? () => restore.mutate() : null}
      >
        Restore
      </EarlierRow>
    </div>
  );
}

/** A memory forgotten in the last 30 days. */
export function ForgottenRow({ workspaceId, item }: { workspaceId: string; item: ForgottenMemory }) {
  const restore = useMemoryMutation(workspaceId, (client, _: void) => client.restore(workspaceId, item.id), {
    onSuccess: () => toast.success("Brought it back"),
    onError: (error) => toast.error("Couldn't restore it", { description: error.message }),
  });
  const day = new Date(item.forgottenAt).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return (
    <EarlierRow
      text={item.text}
      note={`Forgotten ${day}${item.forgottenBy ? ` by ${item.forgottenBy.name}` : ""}`}
      restoring={restore.isPending}
      onRestore={() => restore.mutate()}
    >
      Restore
    </EarlierRow>
  );
}
