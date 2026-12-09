import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  BubbleChatIcon,
  Comment01Icon,
  File02Icon,
  HugeiconsIcon,
  LockIcon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  PlayCircleIcon,
  Task01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { instructionKeys, instructionLayersQuery, instructionsApi } from "@/features/instructions/api";
import type { OpenItem } from "@/shell/open-item";
import { OpenLink } from "@/shell/open-link";
import { memoryClient, useMemoryMutation, useMemorySettle } from "./api";
import { confirmedLine, looksChanged, pastRange, placeLabel, rowPerson, shortDate, sinceLabel, sourceChip, type SourceIcon } from "./model";
import { withInstruction } from "./rows";
import type { ForgottenMemory, Memory } from "./types";

/*
 * One memory as the Guide shows it (contracts/memory.md, "UI contract"; Paper "Memory · Row
 * states", 3W7W-0): the fact, since when, where it came from, who said yes, and Edit and Forget
 * in a lane kept free for them. Past rows are gray, never struck through, with Restore. A row's
 * own address (`#memory-<id>`) scrolls to it and lights it up.
 */

export type RowSize = "section" | "card";

const SOURCE_ICONS: Record<SourceIcon, IconSvgElement> = {
  chat: BubbleChatIcon,
  task: Task01Icon,
  file: File02Icon,
  run: PlayCircleIcon,
  person: PencilEdit02Icon,
  hidden: LockIcon,
};

/** Where a source opens, for those who can open it: a chat, a task, a file. */
function sourceItem(memory: Pick<Memory, "source">): OpenItem | null {
  const source = memory.source;
  if (!source?.open || !source.id) return null;
  if (source.type === "chat") return { kind: "chat", chat: { id: source.id.split("/")[0]!, title: source.title ?? null } };
  if (source.type === "file") return { kind: "node", node: { id: source.id.split("@")[0]!, name: source.title ?? null, kind: "file" } };
  if (source.type === "task" && source.title && /^[A-Z][A-Z0-9]*-\d+$/.test(source.title)) return { kind: "task", id: source.title, title: null };
  return null;
}

/** The story behind a chip, on hover: who saved it, from where, and when. */
function sourceStory(memory: Pick<Memory, "addedBy" | "savedAt" | "since" | "source" | "hidden">): string {
  if (memory.hidden) return "Only you can see where this came from.";
  const by = memory.addedBy;
  const when = memory.savedAt ? new Date(memory.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : shortDate(memory.since);
  if (!by) return `In the file since ${when}.`;
  if (by.agent) return `${by.agent.name} saved it for ${by.name} on ${when}.`;
  return `${by.name} added it on ${when}.`;
}

/** The source as a chip: its kind's icon and its words, linked when the reader can open it. */
export function SourceChip({ memory, className }: { memory: Pick<Memory, "source" | "hidden" | "addedBy" | "savedAt" | "since">; className?: string }) {
  const chip = sourceChip(memory.source, memory);
  if (!chip) return null;
  const item = sourceItem(memory);
  const body = (
    <>
      <HugeiconsIcon icon={SOURCE_ICONS[chip.icon]} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{chip.label}</span>
    </>
  );
  const look = cn(
    "flex h-5.5 max-w-49 min-w-0 items-center gap-1.25 rounded-sm border border-border px-1.75 text-xs text-muted-foreground",
    item && "hover:border-border-focus hover:text-foreground",
    className,
  );
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex min-w-0" />}>
        {item ? (
          <OpenLink item={item} className={look}>
            {body}
          </OpenLink>
        ) : (
          <span className={look}>{body}</span>
        )}
      </TooltipTrigger>
      <TooltipContent>{sourceStory(memory)}</TooltipContent>
    </Tooltip>
  );
}

/** Who confirmed it (or added it by hand), as an avatar with the words on hover. */
function PersonMark({ memory }: { memory: Pick<Memory, "confirmedBy" | "addedBy"> }) {
  const person = rowPerson(memory);
  if (!person) return <span aria-hidden className="size-5 shrink-0" />;
  return (
    <Tooltip>
      <TooltipTrigger render={<Avatar size="xs" aria-label={confirmedLine(memory)} />}>
        <AvatarFallback>{initials(person.name)}</AvatarFallback>
      </TooltipTrigger>
      <TooltipContent>{confirmedLine(memory)}</TooltipContent>
    </Tooltip>
  );
}

/** Lights a row up once when the address names it (`#memory-<id>`), and scrolls to it. */
function useAddressed(id: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [lit, setLit] = useState(false);
  useEffect(() => {
    const check = () => {
      if (globalThis.location?.hash !== `#memory-${id}` || !ref.current) return;
      ref.current.scrollIntoView({ block: "center", behavior: "smooth" });
      setLit(true);
      window.setTimeout(() => setLit(false), 2400);
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, [id]);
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

/**
 * The words, edited in place (board "Editing inline"): ⌘↵ or Enter saves, Esc cancels. When the
 * dates or numbers differ, "It changed" starts checked, so the old words move to Past.
 */
export function MemoryEditor({
  initial,
  label = "Edit the memory",
  saving,
  withChanged = true,
  onSave,
  onCancel,
}: {
  initial: string;
  label?: string;
  saving: boolean;
  withChanged?: boolean;
  onSave: (text: string, changed: boolean) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [changed, setChanged] = useState<boolean | null>(null);
  const isChanged = changed ?? looksChanged(initial, draft);
  const text = draft.trim();
  const valid = text.length > 0 && text.length <= 280 && text !== initial.trim();
  const save = () => {
    if (valid && !saving) onSave(text, withChanged && isChanged);
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-border p-2">
      <div className="flex items-center gap-2 p-0.5">
        <Input
          autoFocus
          aria-label={label}
          value={draft}
          maxLength={280}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              save();
            } else if (event.key === "Escape") {
              event.preventDefault();
              onCancel();
            }
          }}
          className="h-8 flex-1 text-sm"
        />
        <Button variant="ghost" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button loading={saving} disabled={!valid} onClick={save}>
          Save
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pr-1 pb-0.5 pl-3 text-xs text-muted-foreground">
        {initial ? <span className="min-w-0 truncate">Was “{initial}”</span> : null}
        {initial ? <span aria-hidden className="text-border-focus">·</span> : null}
        <span>⌘↵ saves, Esc cancels</span>
        {withChanged && initial ? (
          <label className="ml-auto flex cursor-default items-center gap-1.5 text-foreground">
            <Checkbox checked={isChanged} onCheckedChange={(next) => setChanged(next === true)} />
            It changed (keep the old one in Past)
          </label>
        ) : null}
      </div>
    </div>
  );
}

/** A row's hover lane: words as quiet buttons, kept free so rows line up whether or not they show. */
function Lane({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex shrink-0 items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover/memory:opacity-100 group-focus-within/memory:opacity-100", className)}>
      {children}
    </div>
  );
}

function LaneButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="ghost" size="sm" disabled={disabled} onClick={onClick} className="h-6 px-1.75 text-[13px]">
      {children}
    </Button>
  );
}

/** One current memory: the fact, its since, source and person, and Edit and Forget. */
export function MemoryRow({ workspaceId, memory, size = "section", workspaceName }: { workspaceId: string; memory: Memory; size?: RowSize; workspaceName: string }) {
  const { ref, lit } = useAddressed(memory.id);
  const [editing, setEditing] = useState(false);
  const forget = useForget(workspaceId);
  const edit = useMemoryMutation(workspaceId, (client, input: { text: string; changed: boolean }) => client.edit(workspaceId, memory.id, input));
  const personal = memory.scope === "personal";

  if (editing) {
    return (
      <div id={`memory-${memory.id}`} ref={ref} className="py-1">
        <MemoryEditor
          initial={memory.text}
          saving={edit.isPending}
          onCancel={() => setEditing(false)}
          onSave={(text, changed) =>
            edit.mutate(
              { text, changed },
              {
                onSuccess: () => {
                  setEditing(false);
                  toast.success(changed ? "Saved, and kept the old one in Past" : "Saved the new words");
                },
                onError: (error) => toast.error(isApiError(error, "conflict") ? "It changed while you edited" : "Couldn't save it", { description: error.message }),
              },
            )
          }
        />
      </div>
    );
  }

  const actions = (
    <>
      {memory.canEdit ? <LaneButton onClick={() => setEditing(true)}>Edit</LaneButton> : null}
      {memory.canEdit || memory.canUndo ? <LaneButton onClick={() => void forget(memory)}>Forget</LaneButton> : null}
      {personal ? <PersonalMenu workspaceId={workspaceId} memory={memory} workspaceName={workspaceName} /> : null}
    </>
  );
  const lock = memory.hidden ? (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex shrink-0 text-muted-foreground" aria-label="Only you can see where this came from." />}>
        <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>Only you can see where this came from.</TooltipContent>
    </Tooltip>
  ) : null;
  const secret = memory.secret ? (
    <span className="flex items-center gap-1.5 text-xs text-warning">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      This looks like a password or key: agents don't see it.
      <button type="button" className="font-medium text-link hover:underline" onClick={() => void forget(memory)}>
        Forget it?
      </button>
    </span>
  ) : null;

  if (size === "card") {
    return (
      <div
        id={`memory-${memory.id}`}
        ref={ref}
        className={cn("group/memory relative flex flex-col gap-1 rounded-md py-1.5 pr-1 pl-0 transition-colors", lit && "bg-tint")}
      >
        <div className="flex items-start gap-2">
          <span className="min-w-0 flex-1 text-sm text-foreground">{memory.text}</span>
          {/* Over the text's end while the row is hovered, so the fact has the card's width. */}
          <Lane className="pointer-events-none absolute top-1 right-0 rounded-md bg-background pl-1 shadow-[-8px_0_8px_var(--background)] group-focus-within/memory:pointer-events-auto group-hover/memory:pointer-events-auto">
            {actions}
          </Lane>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-xs text-muted-foreground">{sinceLabel(memory.since)}</span>
          <SourceChip memory={memory} className="h-5" />
          {lock}
          <span className="flex-1" />
          <PersonMark memory={memory} />
        </div>
        {secret}
      </div>
    );
  }

  return (
    <div id={`memory-${memory.id}`} ref={ref} className={cn("group/memory flex flex-col rounded-md transition-colors hover:bg-sidebar", lit && "bg-tint hover:bg-tint")}>
      <div className="flex min-h-9 items-center gap-3 pr-2 pl-2.5">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-foreground">
          <span className="min-w-0">{memory.text}</span>
          {lock}
        </span>
        <div className="flex w-49 shrink-0 justify-end">
          <SourceChip memory={memory} />
        </div>
        <span className="w-22 shrink-0 text-[13px] text-muted-foreground">{sinceLabel(memory.since)}</span>
        <PersonMark memory={memory} />
        <Lane className="w-28">{actions}</Lane>
      </div>
      {secret ? <div className="pb-1.5 pl-2.5">{secret}</div> : null}
    </div>
  );
}

/** A personal row's ···: Share with the place it would have gone to, and Make it an instruction. */
function PersonalMenu({ workspaceId, memory, workspaceName }: { workspaceId: string; memory: Memory; workspaceName: string }) {
  const queryClient = useQueryClient();
  const settle = useMemorySettle(workspaceId);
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

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="More for this memory" />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          {where ? <DropdownMenuItem onClick={() => void share()}>Share with {where}</DropdownMenuItem> : null}
          <DropdownMenuItem onClick={() => void makeInstruction()}>Make it an instruction</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A Past fact: gray, never struck through, its dates and source, and Restore. */
export function PastRow({ workspaceId, memory, canEdit }: { workspaceId: string; memory: Memory; canEdit: boolean }) {
  const { ref, lit } = useAddressed(memory.id);
  const restore = useMemoryMutation(workspaceId, (client, _: void) => client.restore(workspaceId, memory.id));
  const source = sourceChip(memory.source, memory);
  return (
    <div id={`memory-${memory.id}`} ref={ref} className={cn("group/memory flex items-center gap-3 rounded-md py-1.5 pr-2 pl-2", lit && "bg-tint")}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className="text-sm text-muted-foreground">{memory.text}</span>
        <span className="truncate text-xs text-muted-foreground/70">{[pastRange(memory), source?.label].filter(Boolean).join(" · ")}</span>
      </div>
      {canEdit ? (
        <Lane>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.75 text-[13px]"
                  loading={restore.isPending}
                  onClick={() =>
                    restore.mutate(undefined, {
                      onSuccess: () => toast.success("It's current again", { description: "The fact that replaced it moved to Past." }),
                      onError: (error) => toast.error("Couldn't restore it", { description: error.message }),
                    })
                  }
                />
              }
            >
              Restore
            </TooltipTrigger>
            <TooltipContent>Make current again</TooltipContent>
          </Tooltip>
        </Lane>
      ) : null}
    </div>
  );
}

/** A memory forgotten in the last 30 days, with Restore. */
export function ForgottenRow({ workspaceId, item }: { workspaceId: string; item: ForgottenMemory }) {
  const restore = useMemoryMutation(workspaceId, (client, _: void) => client.restore(workspaceId, item.id));
  const by = item.forgottenBy ? ` by ${item.forgottenBy.name}` : "";
  return (
    <div className="group/memory flex items-center gap-3 rounded-md py-1.5 pr-2 pl-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className="text-sm text-muted-foreground">{item.text}</span>
        <span className="truncate text-xs text-muted-foreground/70">
          Forgotten {new Date(item.forgottenAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
          {by}
        </span>
      </div>
      <Lane>
        <LaneButton
          disabled={restore.isPending}
          onClick={() =>
            restore.mutate(undefined, {
              onSuccess: () => toast.success("Brought it back"),
              onError: (error) => toast.error("Couldn't restore it", { description: error.message }),
            })
          }
        >
          Restore
        </LaneButton>
      </Lane>
    </div>
  );
}
