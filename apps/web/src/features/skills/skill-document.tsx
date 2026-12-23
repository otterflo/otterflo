import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import {
  Alert02Icon,
  ArrowDown01Icon,
  Attachment01Icon,
  CheckmarkBadge01Icon,
  Clock01Icon,
  FolderTransferIcon,
  GithubIcon,
  HugeiconsIcon,
  Message01Icon,
  Tick02Icon,
  Upload04Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { api } from "@/lib/api";
import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";
import type { Chat, Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { chatsListQuery } from "@/features/chats/api";
import { FileIcon } from "@/features/files/file-icon";
import { isMyFilesRoot } from "@/features/files/my-files";
import { useFileActions } from "@/features/files/use-file-actions";
import { skillsClient, skillUsesQuery, skillVersionsQuery, useSkillsSettle } from "./api";
import { ImportDialog } from "./import-dialog";
import { descriptionHint, droppedKeysLine, isUntitledTitle, lastUsed, skillTarget, sourceLine, usageLine } from "./model";
import { recentChats } from "./start-from";
import { AuthorMark, useSkillPlaces, WhereMark } from "./skill-bits";
import { SkillIcon } from "./skill-icon";
import type { SkillDetail, SkillUse, SkillVersion } from "./types";

const PageEditor = lazy(() => import("@/features/files/editor/page/page-editor"));

/*
 * A skill as a document (the founder, 2026-12-08: "edited in the normal document editor"): its
 * SKILL.md's body in the page editor (headings, lists, links, callouts), under a properties
 * header as a page's properties are: the title, large and edited in place (it renames the folder,
 * never the name agents call it by); "Use this when…" on one line; where it lives, with Move;
 * On; its files; how often it was used; who made it, with its history. The front matter is never
 * shown: the API writes `name` and `description` and keeps every other key. Everything saves as
 * a doc does, a moment after the person stops typing.
 */

const SAVE_AFTER_MS = 900;

export type SaveState = "idle" | "saving" | "saved" | "error";

/** The SKILL.md's node for the editor's links and images: the file in the tree, else one made up from its path. */
function skillFileNode(skill: SkillDetail, tree: ReturnType<typeof useTreeState>): TreeNode {
  const folder = nodeAtPath(tree, skill.path);
  const file = folder ? childrenOf(tree, folder.id).find((child) => child.kind === "file" && child.name.toLowerCase() === "skill.md") : undefined;
  if (file) return file;
  return {
    id: `skill-file:${skill.id}`,
    name: "SKILL.md",
    kind: "file",
    parentId: folder?.id ?? null,
    rootId: folder?.rootId ?? skill.id,
    path: `${skill.path}/SKILL.md`,
    size: skill.instructions.length,
    version: skill.version,
    mediaType: "text/markdown",
    contentHash: null,
    createdAt: skill.updatedAt,
    updatedAt: skill.updatedAt,
    updatedBy: null,
  } as unknown as TreeNode;
}

/**
 * Saving the skill's words: the instructions a moment after the last keystroke, the title and the
 * line when they're left; each on the version the page last saw, so someone else's save in
 * between is a conflict, never lost.
 */
function useSkillSaver(workspaceId: string, skill: SkillDetail, onState: (state: SaveState) => void) {
  const queryClient = useQueryClient();
  const settle = useSkillsSettle(workspaceId);
  const version = useRef(skill.version);
  const pending = useRef<{ instructions?: string; title?: string; description?: string }>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);

  // Someone else's change (an agent's improvement, a restore) moves the version the page saves on.
  useEffect(() => {
    if (!busy.current && !timer.current && Object.keys(pending.current).length === 0) version.current = skill.version;
  }, [skill.version]);

  async function flush(): Promise<void> {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (busy.current || Object.keys(pending.current).length === 0) return;
    const change = pending.current;
    pending.current = {};
    busy.current = true;
    onState("saving");
    try {
      const saved = await skillsClient().patch(workspaceId, skill.id, { ...change, baseVersion: version.current });
      version.current = saved.version;
      onState("saved");
      // The page's own copy, so its next read is an echo; then every list that shows skills.
      queryClient.setQueryData(["workspaces", workspaceId, "skills", "skill", skill.id], (old: SkillDetail | undefined) =>
        old ? { ...old, ...saved, instructions: change.instructions ?? old.instructions } : old,
      );
      settle();
    } catch (error) {
      onState("error");
      if (isApiError(error, "conflict")) {
        toast.error("Someone changed this skill while you wrote", {
          description: "Your words are still here. Keep yours, or show theirs.",
          action: {
            label: "Keep mine",
            onClick: async () => {
              const latest = await skillsClient().get(workspaceId, skill.id);
              version.current = latest.version;
              pending.current = { ...change, ...pending.current };
              void flush();
            },
          },
          cancel: { label: "Show theirs", onClick: () => void queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "skills", "skill", skill.id] }) },
        });
      } else {
        pending.current = { ...change, ...pending.current };
        toast.error("Couldn't save the skill", { description: error instanceof Error ? error.message : undefined });
      }
    } finally {
      busy.current = false;
      if (Object.keys(pending.current).length) schedule();
    }
  }

  function schedule() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  }

  // Leaving the page saves what's left.
  useEffect(() => () => void flush(), []);

  return {
    change(part: { instructions?: string; title?: string; description?: string }) {
      pending.current = { ...pending.current, ...part };
      onState("saving");
      schedule();
    },
    flush,
  };
}

export function SkillDocument({
  workspaceId,
  workspaceName,
  skill,
  focusTitle,
  onSaveState,
  onOpenSource,
}: {
  workspaceId: string;
  workspaceName: string;
  skill: SkillDetail;
  /** A new skill opens with its title selected, ready to type. */
  focusTitle: boolean;
  onSaveState: (state: SaveState) => void;
  onOpenSource: () => void;
}) {
  const tree = useTreeState();
  const saver = useSkillSaver(workspaceId, skill, onSaveState);
  const [node] = useState(() => skillFileNode(skill, tree));
  const [body, setBody] = useState(skill.instructions);
  const own = useRef(skill.instructions);
  // The instructions changed outside (an agent, a restore): the page shows them, unless it has words of its own waiting.
  useEffect(() => {
    if (skill.instructions !== own.current) {
      own.current = skill.instructions;
      setBody(skill.instructions);
    }
  }, [skill.instructions]);

  return (
    <Suspense fallback={<div className="mx-auto w-full max-w-[720px] px-8 pt-16"><Skeleton className="h-48" /></div>}>
      <PageEditor
        node={node}
        value={body}
        editable={skill.canEdit}
        review={null}
        reviewing={false}
        onChange={(text) => {
          own.current = text;
          setBody(text);
          saver.change({ instructions: text });
        }}
        onSaveNow={() => void saver.flush()}
        onOpenSource={onOpenSource}
        placeholderText={{ heading: "A heading", paragraph: "Write the steps, or type / for blocks and @ for tasks and files" }}
        header={<SkillProperties workspaceId={workspaceId} workspaceName={workspaceName} skill={skill} focusTitle={focusTitle} onChange={saver.change} onCommit={() => void saver.flush()} />}
      />
    </Suspense>
  );
}

// The properties ------------------------------------------------------------------------------

function SkillProperties({
  workspaceId,
  workspaceName,
  skill,
  focusTitle,
  onChange,
  onCommit,
}: {
  workspaceId: string;
  workspaceName: string;
  skill: SkillDetail;
  focusTitle: boolean;
  onChange: (part: { title?: string; description?: string }) => void;
  onCommit: () => void;
}) {
  const settle = useSkillsSettle(workspaceId);
  const fresh = isUntitledTitle(skill.title) && skill.usedTimes === 0;
  const onOff = useMutation({
    mutationFn: (on: boolean) => (on ? skillsClient().turnOn(workspaceId, skill.id) : skillsClient().turnOff(workspaceId, skill.id)),
    onSuccess: (next) => toast.success(next.state === "on" ? `${skill.title} is on` : `${skill.title} is off`, { description: next.state === "on" ? "Agents can use it from their next start." : "Agents stop using it now." }),
    onError: (error) => toast.error("Couldn't change it", { description: error.message }),
    onSettled: settle,
  });
  const held = skill.state === "held";
  return (
    <div contentEditable={false} className="flex flex-col pb-6" data-skill-properties="">
      <div className="flex items-start gap-3 pb-3">
        <span className="mt-1 flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-file-skill/12">
          <SkillIcon className="size-5" />
        </span>
        <TitleInput value={skill.title} canEdit={skill.canEdit} autoFocus={focusTitle} onChange={(title) => onChange({ title })} onCommit={onCommit} />
      </div>
      {held ? <HeldLine skill={skill} busy={onOff.isPending} onTurnOn={() => onOff.mutate(true)} /> : null}
      <dl className="grid grid-cols-[136px_minmax(0,1fr)] items-start gap-x-2 gap-y-0.5 text-[13px]">
        <Property label="Use this when">
          <WhenInput value={skill.description ?? ""} canEdit={skill.canEdit} onChange={(description) => onChange({ description })} onCommit={onCommit} />
        </Property>
        <Property label="Lives in">
          <span className="flex min-w-0 items-center gap-2">
            <WhereMark skill={skill} workspaceName={workspaceName} />
            {skill.canEdit && skill.scope !== "workspace" ? <MoveMenu skill={skill} /> : null}
          </span>
        </Property>
        <Property label="Status">
          <label className="flex items-center gap-2 text-foreground">
            <Switch
              aria-label={skill.state === "on" ? `Turn ${skill.title} off` : `Turn ${skill.title} on`}
              checked={skill.state === "on"}
              disabled={!skill.canEdit || onOff.isPending}
              onCheckedChange={(on) => onOff.mutate(on)}
            />
            {held ? "Held for a look" : skill.state === "on" ? "On: agents can use it" : "Off: agents don't see it"}
          </label>
        </Property>
        <Property label="Files">
          <FilesValue skill={skill} workspaceId={workspaceId} />
        </Property>
        <Property label="Used">
          <UsedValue skill={skill} />
        </Property>
        <Property label="Made by">
          <MadeByValue skill={skill} />
        </Property>
        {skill.findings.length || skill.scan.findings.length || skill.droppedKeys.length ? (
          <Property label="Checks">
            <ChecksValue skill={skill} />
          </Property>
        ) : null}
      </dl>
      {fresh && skill.canEdit ? <StartFrom workspaceId={workspaceId} skill={skill} /> : null}
      <div aria-hidden className="mt-5 border-b border-border" />
    </div>
  );
}

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="flex h-8 items-center text-muted-foreground">{label}</dt>
      <dd className="flex min-h-8 min-w-0 items-center py-1 text-foreground">{children}</dd>
    </>
  );
}

/** The title, large, typed in place: it saves a moment after typing stops, and when it's left. */
function TitleInput({ value, canEdit, autoFocus, onChange, onCommit }: { value: string; canEdit: boolean; autoFocus: boolean; onChange: (title: string) => void; onCommit: () => void }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // Someone else renamed it: show theirs, unless the person is typing.
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  useEffect(() => {
    if (!autoFocus || !input.current) return;
    input.current.focus();
    input.current.select();
  }, [autoFocus]);
  return (
    <textarea
      ref={input}
      rows={1}
      aria-label="Skill title"
      value={draft}
      readOnly={!canEdit}
      maxLength={120}
      placeholder="Untitled skill"
      spellCheck
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        if (!draft.trim()) setDraft(value);
        onCommit();
      }}
      onChange={(event) => {
        const next = event.target.value.replace(/\s*\n\s*/g, " ");
        setDraft(next);
        if (next.trim()) onChange(next.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          // Enter goes on to the instructions, as a page's title does.
          (event.currentTarget.closest(".otterflo-page")?.querySelector(".ProseMirror") as HTMLElement | null)?.focus();
        }
      }}
      className="field-sizing-content min-w-0 flex-1 resize-none bg-transparent text-[36px] leading-11 font-bold tracking-[-0.02em] text-foreground outline-none placeholder:text-muted-foreground/50"
    />
  );
}

/** "Use this when…": one line that grows, saved as it's typed. */
function WhenInput({ value, canEdit, onChange, onCommit }: { value: string; canEdit: boolean; onChange: (text: string) => void; onCommit: () => void }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  const hint = descriptionHint(draft);
  return (
    <span className="flex w-full min-w-0 flex-col gap-0.5">
      <textarea
        rows={1}
        aria-label="Use this when"
        value={draft}
        readOnly={!canEdit}
        maxLength={1024}
        placeholder="Use this when writing… Say the job and when it comes up."
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          onCommit();
        }}
        onChange={(event) => {
          const next = event.target.value.replace(/\s*\n\s*/g, " ");
          setDraft(next);
          if (next.trim()) onChange(next.trim());
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        className="field-sizing-content -mx-1.5 w-full resize-none rounded-sm bg-transparent px-1.5 py-0.5 text-[13px] leading-5 text-foreground outline-none placeholder:text-muted-foreground/60 hover:bg-muted/60 focus:bg-muted/60"
      />
      {hint && canEdit ? <span className="text-xs text-warning">{hint}</span> : null}
    </span>
  );
}

/** Move: the skill's folder into another teamspace's Skills folder, or into Private's. */
function MoveMenu({ skill }: { skill: SkillDetail }) {
  const tree = useTreeState();
  const actions = useFileActions();
  const places = useSkillPlaces().filter((place) => place.target.scope !== "workspace");
  const folder = nodeAtPath(tree, skill.path);
  const current = skill.scope === "personal" ? "personal" : `team:${skill.team?.id ?? ""}`;

  const rootOf = (place: (typeof places)[number]): TreeNode | undefined => {
    if (place.target.scope === "personal") return [...(tree.children.get(null) ?? [])].map((id) => tree.nodes.get(id)).find((node) => node && isMyFilesRoot(node));
    return place.team ? tree.nodes.get((place.team as Team).rootId) : undefined;
  };

  const move = async (place: (typeof places)[number]) => {
    const root = rootOf(place);
    if (!folder || !root) return toast.error("Couldn't find where to move it");
    let skills = childrenOf(tree, root.id).find((child) => child.kind === "folder" && child.name.toLowerCase() === "skills");
    if (!skills) {
      const made = await actions.create(root.id, "Skills", "folder");
      if (!made) return;
      skills = made as unknown as TreeNode;
    }
    if (await actions.move(folder.id, skills.id)) toast.success(`Moved ${skill.title} to ${place.label.replace(/ › Skills$/, "")}`, { description: "Agents working there get it from their next start." });
  };

  if (!folder) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted-foreground" />}>
        <HugeiconsIcon icon={FolderTransferIcon} strokeWidth={1.5} data-icon="inline-start" />
        Move
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>Move to</DropdownMenuLabel>
        {places.map((place) => (
          <DropdownMenuItem key={place.key} disabled={place.key === current} onClick={() => void move(place)}>
            {place.label.replace(/ › Skills$/, "")}
            {place.key === current ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} className="ml-auto" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The skill's files as chips that open in Files, and Attach. */
function FilesValue({ skill, workspaceId }: { skill: SkillDetail; workspaceId: string }) {
  const tree = useTreeState();
  const session = useWorkspaceStorage();
  const settle = useSkillsSettle(workspaceId);
  const input = useRef<HTMLInputElement>(null);
  const folder = nodeAtPath(tree, skill.path);
  const [adding, setAdding] = useState(false);
  const canAdd = skill.canEdit && Boolean(session && folder?.kind === "folder");

  const add = async (files: FileList | null) => {
    if (!files?.length || !session || !folder) return;
    setAdding(true);
    try {
      for (const file of [...files]) await session.storage.createFile({ parentId: folder.id, name: file.name, body: file, mediaType: file.type || undefined });
      toast.success(files.length === 1 ? `Attached ${files[0]!.name}` : `Attached ${files.length} files`, { description: "Agents find it beside the instructions." });
      settle();
    } catch (error) {
      toast.error(isApiError(error, "name_taken") ? "A file of that name is already there" : "Couldn't attach it", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setAdding(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      {skill.files.map((file) => {
        const node = nodeAtPath(tree, `${skill.path}/${file.path}`);
        const chip = (
          <>
            <FileIcon name={file.path} strokeWidth={1.5} className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{file.path}</span>
          </>
        );
        const look = "inline-flex h-6 max-w-56 items-center gap-1.5 rounded-md border border-border px-2 text-[12px] text-foreground";
        return node ? (
          <Link key={file.path} {...at.file(node)} className={cn(look, "outline-none hover:border-border-focus focus-visible:border-border-focus")}>
            {chip}
          </Link>
        ) : (
          <span key={file.path} className={look}>
            {chip}
          </span>
        );
      })}
      {canAdd ? (
        <>
          <Button variant="ghost" size="sm" className="h-6 px-1.5 text-muted-foreground" disabled={adding} onClick={() => input.current?.click()}>
            <HugeiconsIcon icon={Attachment01Icon} strokeWidth={1.5} data-icon="inline-start" />
            Attach
          </Button>
          <input ref={input} type="file" multiple hidden onChange={(event) => void add(event.target.files)} />
        </>
      ) : skill.files.length === 0 ? (
        <span className="text-muted-foreground/70">None</span>
      ) : null}
    </span>
  );
}

/** "Used 12 times · last 2d ago", opening where. */
function UsedValue({ skill }: { skill: SkillDetail }) {
  return (
    <PropertyPopover label={usageLine(skill)} disabled={skill.usedTimes === 0}>
      <UsedList skill={skill} />
    </PropertyPopover>
  );
}

/** "Made by Sam Taylor · Nov 24", and its history. */
function MadeByValue({ skill }: { skill: SkillDetail }) {
  const from = skill.source.importedFrom;
  const mark =
    skill.source.kind === "import" ? (
      <HugeiconsIcon icon={from?.kind === "upload" ? Upload04Icon : from?.kind === "catalog" ? CheckmarkBadge01Icon : GithubIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
    ) : (
      <AuthorMark by={skill.source.by} />
    );
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="flex min-w-0 items-center gap-1.5">
        {mark}
        {from?.kind === "github" && from.url ? (
          <a href={from.url} target="_blank" rel="noreferrer" className="truncate text-link hover:underline">
            {sourceLine(skill.source).replace(/^Made by /, "")}
          </a>
        ) : (
          <span className="truncate">{sourceLine(skill.source).replace(/^Made by /, "")}</span>
        )}
      </span>
      <PropertyPopover label="History" icon={Clock01Icon} quiet>
        <HistoryList skill={skill} />
      </PropertyPopover>
    </span>
  );
}

function ChecksValue({ skill }: { skill: SkillDetail }) {
  const findings = skill.findings.length ? skill.findings : skill.scan.findings;
  const dropped = droppedKeysLine(skill.droppedKeys);
  const label = findings.length ? (findings.length === 1 ? "1 thing to look at" : `${findings.length} things to look at`) : "Nothing found";
  return (
    <PropertyPopover label={label} icon={findings.length ? Alert02Icon : Tick02Icon}>
      <div className="flex flex-col gap-2 p-1">
        {findings.map((finding, index) => (
          <div key={index} className="flex flex-col gap-0.5">
            <span className={cn("text-xs font-medium", finding.severity === "held" ? "text-destructive" : finding.severity === "warned" ? "text-warning" : "text-muted-foreground")}>
              {finding.severity === "held" ? "Held" : finding.severity === "warned" ? "Warning" : "Note"}
            </span>
            <span className="text-[13px] leading-[18px]">{finding.message}</span>
            {finding.path ? <span className="text-xs text-muted-foreground">{finding.path}{finding.line ? `:${finding.line}` : ""}</span> : null}
          </div>
        ))}
        {dropped ? <p className="text-xs text-muted-foreground">{dropped}</p> : null}
      </div>
    </PropertyPopover>
  );
}

/** A property's value that opens more in a popover (its uses, its history, its checks). */
function PropertyPopover({ label, icon, quiet, disabled, children }: { label: string; icon?: Parameters<typeof HugeiconsIcon>[0]["icon"]; quiet?: boolean; disabled?: boolean; children: ReactNode }) {
  if (disabled) return <span className="text-muted-foreground">{label}</span>;
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "-mx-1.5 inline-flex h-6 items-center gap-1.5 rounded-sm px-1.5 outline-none hover:bg-muted focus-visible:bg-muted",
          quiet ? "text-muted-foreground hover:text-foreground" : "text-foreground",
        )}
      >
        {icon ? <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden className="size-3.5" /> : null}
        {label}
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-h-96 overflow-y-auto">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** A held skill, said first: what to do about it. */
function HeldLine({ skill, busy, onTurnOn }: { skill: SkillDetail; busy: boolean; onTurnOn: () => void }) {
  const finding = (skill.findings.length ? skill.findings : skill.scan.findings).find((item) => item.severity === "held");
  return (
    <div role="note" className="mb-3 flex items-start gap-2.5 rounded-lg bg-warning/8 px-3 py-2.5 text-[13px]">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <span className="min-w-0 flex-1">
        <span className="font-medium text-warning">Held for a look: agents don't get it yet.</span> {finding?.message}
      </span>
      {skill.canEdit ? (
        <Button size="sm" variant="outline" loading={busy} onClick={onTurnOn}>
          Turn on anyway
        </Button>
      ) : null}
    </div>
  );
}

/**
 * A new skill's quiet start: from a chat that went well (its agent writes this skill from the
 * chat), or upload or import one instead.
 */
function StartFrom({ workspaceId, skill }: { workspaceId: string; skill: SkillDetail }) {
  const { me } = useActiveWorkspace();
  const navigate = useNavigate();
  const settle = useSkillsSettle(workspaceId);
  const chats = useQuery(chatsListQuery(workspaceId));
  const recent = recentChats(chats.data ?? [], me.user.id, 6);
  const [importing, setImporting] = useState(false);

  const fromChat = async (chat: Chat) => {
    try {
      await api.postMessage(chat.id, {
        content: `Save what we did here as a skill. Write it into the skill I just made for it, ${skill.name} (${skill.path}): its title, its "use this when" line and the steps.`,
        agent: { id: chat.agentId ?? BUILT_IN_AGENT_ID },
      });
      void navigate(at.chat(chat));
    } catch (error) {
      toast.error("Couldn't ask the chat's agent", { description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-1 rounded-lg bg-sidebar px-2.5 py-1.5 text-[13px] text-muted-foreground">
      <span className="pr-1">Or start from</span>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="h-6 px-1.5" disabled={recent.length === 0} />}>
          <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} data-icon="inline-start" />
          A chat that went well
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuLabel>Its agent writes this skill from the chat</DropdownMenuLabel>
          {recent.map((chat) => (
            <DropdownMenuItem key={chat.id} onClick={() => void fromChat(chat)}>
              <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} />
              <span className="min-w-0 flex-1 truncate">{chat.title?.trim() || "New chat"}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{lastUsed(chat.updatedAt)}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="sm" className="h-6 px-1.5" onClick={() => setImporting(true)}>
        <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.5} data-icon="inline-start" />
        Upload or import
      </Button>
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        target={{ scope: skill.scope, teamId: skill.team?.id, projectId: skill.project?.id }}
        onImported={(result) => {
          // The untitled skill made for this is left over: it goes, and the page opens what came in.
          const first = result.skills[0];
          if (!first) return;
          void skillsClient()
            .remove(workspaceId, skill.id)
            .catch(() => undefined)
            .finally(() => {
              settle();
              void navigate(skillTarget(first));
            });
        }}
      />
    </div>
  );
}

// Lists the popovers open ---------------------------------------------------------------------

function UsedList({ skill }: { skill: SkillDetail }) {
  const { workspace } = useActiveWorkspace();
  const uses = useQuery({ ...skillUsesQuery(workspace.id, skill.id), retry: false });
  if (uses.isPending) return <Skeleton className="h-16" />;
  const list = uses.data?.uses ?? [];
  if (!list.length) return <p className="p-1 text-xs text-muted-foreground">Not used yet.</p>;
  return (
    <div className="flex flex-col gap-0.5">
      {list.slice(0, 12).map((use, index) => (
        <div key={`${use.at}-${index}`} className="flex min-w-0 items-start gap-2 rounded-md px-1 py-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <UseTitle use={use} />
            <span className="truncate text-xs text-muted-foreground">{[use.person?.name, use.agent?.name].filter(Boolean).join(" · ")}</span>
          </div>
          <span className="shrink-0 pt-px text-xs text-muted-foreground">{lastUsed(use.at)}</span>
        </div>
      ))}
    </div>
  );
}

function UseTitle({ use }: { use: SkillUse }): ReactElement {
  const run = use.run;
  const link = "min-w-0 truncate text-[13px] text-link outline-none hover:underline focus-visible:underline";
  if (!run) return <span className="truncate text-[13px] text-muted-foreground">A run you can't open</span>;
  if (run.chatId) {
    return (
      <Link {...at.chat({ id: run.chatId, title: run.title })} className={link}>
        {run.title || "A chat"}
      </Link>
    );
  }
  if (run.taskId) {
    return (
      <Link {...at.task({ id: run.taskId })} className={link}>
        {run.title || run.taskId}
      </Link>
    );
  }
  return <span className="truncate text-[13px]">{run.title || "A run"}</span>;
}

function HistoryList({ skill }: { skill: SkillDetail }) {
  const { workspace } = useActiveWorkspace();
  const versions = useQuery({ ...skillVersionsQuery(workspace.id, skill.id), retry: false });
  const settle = useSkillsSettle(workspace.id);
  const restore = useMutation({
    mutationFn: (version: number) => skillsClient().restore(workspace.id, skill.id, version),
    onSuccess: (_skill, version) => toast.success(`Restored version ${version}`, { description: "Agents use it from their next start." }),
    onError: (error) => toast.error("Couldn't restore it", { description: error.message }),
    onSettled: settle,
  });
  if (versions.isPending) return <Skeleton className="h-20" />;
  const list = versions.data?.versions ?? [];
  if (!list.length) return <p className="p-1 text-xs text-muted-foreground">No history yet.</p>;
  return (
    <div className="flex flex-col gap-2">
      {list.slice(0, 12).map((version: SkillVersion, index) => {
        const latest = index === 0 && version.version === skill.version;
        const who = version.by ? (version.by.agent ? `${version.by.agent.name} for ${version.by.name}` : version.by.name) : "Someone";
        return (
          <div key={version.version} className="flex gap-2 px-1">
            <span className="mt-px">
              <AuthorMark by={version.by} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[13px] leading-[18px]">{version.reason ? `${who}: ${version.reason}` : version.version === 1 ? `Made by ${who}` : `${who} edited it`}</span>
              <span className="text-xs text-muted-foreground">
                {lastUsed(version.at)} · version {version.version}
                {latest ? " · current" : ""}
              </span>
            </div>
            {!latest && skill.canEdit ? (
              <Button size="sm" variant="ghost" className="-mr-1 shrink-0 text-link" disabled={restore.isPending} onClick={() => restore.mutate(version.version)}>
                Restore
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

