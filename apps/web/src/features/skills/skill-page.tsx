/*
 * A skill's page (contracts/skills.md, "The skill page"; Paper "Skills · Skill page · Launch
 * email", 3Y1A-0): `/w/{ws}/skills/{name}-{id}`, opened from the Guide, a "Used the … skill" step,
 * Files' bar or Search. The title, where it lives, where it came from and the On switch; "Use this
 * when…" and the instructions, each edited in place; at the right its files, where it was used,
 * its history and the scan's checks. The SKILL.md switch shows the file as it is, front matter
 * included. A held skill shows its findings first.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Alert02Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Copy01Icon,
  Delete02Icon,
  FolderTransferIcon,
  GithubIcon,
  HugeiconsIcon,
  LockIcon,
  MoreHorizontalIcon,
  Refresh01Icon,
  Tick02Icon,
  Upload04Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug } from "@/lib/links";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import { Markdown } from "@/lib/markdown";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { formatBytes } from "@/features/desktop/format";
import { FileIcon } from "@/features/files/file-icon";
import { WindowDragRow } from "@/shell/window-chrome";
import { Placeholder } from "@/routes/placeholder";
import { skillQuery, skillsClient, skillUsesQuery, skillVersionsQuery, useSkillsSettle } from "./api";
import { frontMatterLines, skillMarkdown } from "./agents-list";
import { ImportDialog } from "./import-dialog";
import { authorName, descriptionHint, droppedKeysLine, lastUsed, sourceLine } from "./model";
import { AuthorMark, WhereMark } from "./skill-bits";
import { SkillIcon } from "./skill-icon";
import type { SkillDetail, SkillFinding, SkillUse, SkillVersion } from "./types";

export function SkillPage() {
  const { workspace } = useActiveWorkspace();
  const params = useParams({ strict: false }) as { skill?: string };
  const skillId = idFromSlug(params.skill);
  if (!skillId) return <Placeholder title="This skill isn't here, or you can't open it" />;
  return <SkillLoader key={skillId} workspaceId={workspace.id} workspaceName={workspace.name} skillId={skillId} />;
}

function SkillLoader({ workspaceId, workspaceName, skillId }: { workspaceId: string; workspaceName: string; skillId: string }) {
  const skill = useQuery({ ...skillQuery(workspaceId, skillId), retry: (count, error) => !isApiError(error, "not_found") && !isApiError(error, "forbidden") && count < 2 });
  if (skill.isPending) return <SkillSkeleton />;
  if (skill.isError) {
    return isApiError(skill.error, "not_found") || isApiError(skill.error, "forbidden") ? (
      <Placeholder title="This skill isn't here, or you can't open it" />
    ) : (
      <div className="flex flex-1 items-center justify-center gap-3 text-sm text-muted-foreground">
        Can't load this skill.
        <Button variant="outline" onClick={() => void skill.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  return <SkillView workspaceId={workspaceId} workspaceName={workspaceName} skill={skill.data} />;
}

function SkillSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <WindowDragRow />
      <div className="mx-auto flex w-full max-w-[1104px] gap-12 px-12 pt-14" aria-busy="true">
        <div className="flex flex-1 flex-col gap-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-4 w-80" />
          <Skeleton className="h-24" />
          <Skeleton className="h-48" />
        </div>
        <Skeleton className="h-64 w-72" />
      </div>
    </div>
  );
}

/** A change to the SKILL.md, said in a toast when it doesn't land. */
function changeError(error: unknown, what: string) {
  if (isApiError(error, "conflict")) {
    toast.error("Someone changed this skill while you edited", { description: "Your text is still here. Copy it, cancel to see theirs, then edit again." });
  } else {
    toast.error(`Couldn't save ${what}`, { description: error instanceof Error ? error.message : undefined });
  }
}

function SkillView({ workspaceId, workspaceName, skill }: { workspaceId: string; workspaceName: string; skill: SkillDetail }) {
  const navigate = useNavigate();
  const settle = useSkillsSettle(workspaceId);
  const [raw, setRaw] = useStoredState("otterflo.skill.raw", false, isBoolean);
  const [deleting, setDeleting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [update, setUpdate] = useState<{ diff: string; version: string } | null>(null);
  const client = skillsClient();
  const canEdit = skill.canEdit;

  const patch = useMutation({
    mutationFn: (change: { title?: string; description?: string; instructions?: string }) => client.patch(workspaceId, skill.id, { ...change, baseVersion: skill.version }),
    onSettled: settle,
  });
  const onOff = useMutation({
    mutationFn: (on: boolean) => (on ? client.turnOn(workspaceId, skill.id) : client.turnOff(workspaceId, skill.id)),
    onSuccess: (next) => toast.success(next.state === "on" ? `${skill.title} is on` : `${skill.title} is off`, { description: next.state === "on" ? "Agents can use it from their next start." : "Agents stop using it now." }),
    onError: (error) => toast.error("Couldn't change it", { description: error.message }),
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: () => client.remove(workspaceId, skill.id),
    onSuccess: () => {
      setDeleting(false);
      toast.success(`Deleted the ${skill.title} skill`, { description: "It's in Files' trash if you want it back." });
      void navigate(at.guide());
    },
    onError: (error) => toast.error("Couldn't delete it", { description: error.message }),
    onSettled: settle,
  });
  const duplicate = useMutation({
    mutationFn: () =>
      client.create(workspaceId, {
        scope: skill.scope,
        teamId: skill.team?.id,
        projectId: skill.project?.id,
        title: `${skill.title} copy`,
        description: skill.description ?? "",
        instructions: skill.instructions,
      }),
    onSuccess: (copy) => {
      toast.success(`Made ${copy.title}`);
      void navigate(at.skill(copy));
    },
    onError: (error) => toast.error("Couldn't duplicate it", { description: error.message }),
    onSettled: settle,
  });
  const checkUpdate = useMutation({
    mutationFn: () => client.checkUpdate(workspaceId, skill.id),
    onSuccess: (answer) => {
      if ("diff" in answer && answer.diff) setUpdate({ diff: answer.diff, version: answer.version });
      else toast.success("It's up to date", { description: "Nothing changed in the repository since it came in." });
    },
    onError: (error) => toast.error("Couldn't check for updates", { description: error.message }),
  });
  const applyUpdate = useMutation({
    mutationFn: (version: string) => client.update(workspaceId, skill.id, version),
    onSuccess: () => {
      setUpdate(null);
      toast.success(`Updated ${skill.title}`, { description: "It was checked again before agents get it." });
    },
    onError: (error) => toast.error("Couldn't update it", { description: error.message }),
    onSettled: settle,
  });

  const from = skill.source.importedFrom;
  const held = skill.state === "held";

  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <WindowDragRow />
      <DocBar skill={skill} workspaceName={workspaceName} raw={raw} onRaw={setRaw} />
      <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1104px] flex-col gap-12 px-8 pt-10 pb-16 @[880px]:flex-row @[880px]:px-12">
          <main className="flex min-w-0 flex-1 flex-col gap-1.5">
            <header className="flex items-center gap-3.5">
              <span className="flex size-[42px] shrink-0 items-center justify-center rounded-[11px] bg-file-skill/12">
                <SkillIcon className="size-[22px]" />
              </span>
              <TitleField value={skill.title} canEdit={canEdit} saving={patch.isPending} onSave={(title) => patch.mutate({ title }, { onError: (error) => changeError(error, "the title") })} />
              <span className="flex-1" />
              <label className="flex shrink-0 items-center gap-2 text-[13px] text-muted-foreground">
                {held ? "Held" : skill.state === "on" ? "On" : "Off"}
                <Switch
                  aria-label={skill.state === "on" ? `Turn ${skill.title} off` : `Turn ${skill.title} on`}
                  checked={skill.state === "on"}
                  disabled={!canEdit || onOff.isPending}
                  onCheckedChange={(on) => onOff.mutate(on)}
                />
              </label>
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More for ${skill.title}`} />} />}>
                    <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
                  </TooltipTrigger>
                  <TooltipContent>More</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem
                    disabled={!canEdit}
                    onClick={() => toast("Move it in Files", { description: `Drag its folder, ${skill.title}, to another teamspace, a project or Private. Its uses and history go with it.` })}
                  >
                    <HugeiconsIcon icon={FolderTransferIcon} strokeWidth={1.5} />
                    Move to…
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!canEdit || duplicate.isPending} onClick={() => duplicate.mutate()}>
                    <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
                    Duplicate
                  </DropdownMenuItem>
                  {from?.kind === "github" ? (
                    <DropdownMenuItem disabled={!canEdit || checkUpdate.isPending} onClick={() => checkUpdate.mutate()}>
                      <HugeiconsIcon icon={Refresh01Icon} strokeWidth={1.5} />
                      Check for updates
                    </DropdownMenuItem>
                  ) : null}
                  {from?.kind === "upload" ? (
                    <DropdownMenuItem disabled={!canEdit} onClick={() => setUploading(true)}>
                      <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.5} />
                      Upload a new version
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={!canEdit} onClick={() => setDeleting(true)}>
                    <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </header>
            <MadeBy skill={skill} workspaceName={workspaceName} />

            {held ? (
              <HeldNotice
                skill={skill}
                busy={onOff.isPending}
                onTurnOn={() => onOff.mutate(true)}
                onDelete={() => setDeleting(true)}
              />
            ) : null}
            {skill.problem ? <p className="mb-2 rounded-lg bg-muted px-3.5 py-2.5 text-[13px] text-muted-foreground">{skill.problem}</p> : null}

            {raw ? (
              <RawSkillFile skill={skill} />
            ) : (
              <>
                <WhenField
                  value={skill.description}
                  canEdit={canEdit}
                  saving={patch.isPending}
                  onSave={(description, done) => patch.mutate({ description }, { onSuccess: done, onError: (error) => changeError(error, "the line") })}
                />
                <Instructions
                  value={skill.instructions}
                  canEdit={canEdit}
                  saving={patch.isPending}
                  onSave={(instructions, done) => patch.mutate({ instructions }, { onSuccess: () => (done(), toast.success("Saved the instructions", { description: "Agents use them from their next start." })), onError: (error) => changeError(error, "the instructions") })}
                />
              </>
            )}
          </main>

          <aside aria-label="About this skill" className="flex w-full shrink-0 flex-col gap-6.5 pt-2 @[880px]:w-72.5">
            <FilesRail skill={skill} workspaceId={workspaceId} />
            <UsedRail skill={skill} workspaceId={workspaceId} />
            <HistoryRail skill={skill} workspaceId={workspaceId} />
            <ChecksRail skill={skill} />
          </aside>
        </div>
      </div>

      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete the {skill.title} skill?</AlertDialogTitle>
            <AlertDialogDescription>Agents stop using it now. You can restore it from Files' trash.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" shortcut="mod+backspace" loading={remove.isPending} onClick={() => remove.mutate()}>
              Delete skill
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={update !== null} onOpenChange={(open) => !open && setUpdate(null)}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>Update {skill.title}?</DialogTitle>
            <DialogDescription>
              The repository has a newer version{from?.repo ? ` at github.com/${from.repo}` : ""}. It's checked again before agents get it.
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-72 overflow-auto rounded-md bg-muted px-3 py-2.5 font-mono text-[12px] leading-[18px] whitespace-pre-wrap">{update?.diff}</pre>
          <DialogFooter>
            <Button variant="outline" shortcut="escape" onClick={() => setUpdate(null)}>
              Not now
            </Button>
            <Button loading={applyUpdate.isPending} onClick={() => update && applyUpdate.mutate(update.version)}>
              Update
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ImportDialog open={uploading} onOpenChange={setUploading} way="upload" target={{ scope: skill.scope, teamId: skill.team?.id, projectId: skill.project?.id }} />
    </ShortcutScope>
  );
}

/** Where it lives, as a breadcrumb, and the switch to the SKILL.md as it is. */
function DocBar({ skill, workspaceName, raw, onRaw }: { skill: SkillDetail; workspaceName: string; raw: boolean; onRaw: (raw: boolean) => void }) {
  // The folders between where it lives and the skill: `/Fernway/Skills/Launch email` → Skills.
  const middle = skill.path.split("/").filter(Boolean).slice(skill.scope === "workspace" ? 0 : 1, -1);
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-1.5 px-4 text-xs text-muted-foreground">
      <span className="inline-flex min-w-0 items-center gap-1.5">
        {skill.scope === "workspace" ? <span>{workspaceName}</span> : skill.scope === "personal" ? (
          <span className="inline-flex items-center gap-1.5">
            <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            Private
          </span>
        ) : (
          <WhereMark skill={{ scope: "team", team: skill.team, project: null }} workspaceName={workspaceName} />
        )}
      </span>
      {middle.map((segment, index) => (
        <span key={`${segment}-${index}`} className="inline-flex items-center gap-1.5">
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3" />
          {segment}
        </span>
      ))}
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3" />
      <span className="min-w-0 flex-1 truncate text-foreground">{skill.title}</span>
      <label className="flex shrink-0 items-center gap-2 text-xs font-medium text-foreground">
        <Switch aria-label="Show the SKILL.md as it is" checked={raw} onCheckedChange={(next) => onRaw(next)} />
        SKILL.md
      </label>
    </div>
  );
}

/** The title, renamed in place: Enter saves, Esc puts it back. It renames the folder, never the name agents call it by. */
function TitleField({ value, canEdit, saving, onSave }: { value: string; canEdit: boolean; saving: boolean; onSave: (title: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const title = "min-w-0 text-[32px] leading-10 font-bold tracking-[-0.02em] text-foreground";
  if (!editing || !canEdit) {
    return (
      <h1
        className={cn(title, "truncate", canEdit && "cursor-text rounded-md hover:bg-muted/60")}
        onClick={() => {
          if (!canEdit) return;
          setDraft(value);
          setEditing(true);
        }}
      >
        {value}
      </h1>
    );
  }
  const commit = () => {
    const next = draft.trim();
    setEditing(false);
    if (next && next !== value) onSave(next);
  };
  return (
    <input
      autoFocus
      aria-label="Skill title"
      value={draft}
      disabled={saving}
      maxLength={120}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        else if (event.key === "Escape") setEditing(false);
      }}
      className={cn(title, "min-w-0 flex-1 rounded-md bg-muted/60 px-1 outline-none")}
    />
  );
}

/** "Fernway · Made by Otterflo for Sam Taylor · Nov 24 · edited by Sam Taylor". */
function MadeBy({ skill, workspaceName }: { skill: SkillDetail; workspaceName: string }) {
  const from = skill.source.importedFrom;
  const mark =
    skill.source.kind === "import" ? (
      <HugeiconsIcon icon={from?.kind === "upload" ? Upload04Icon : GithubIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
    ) : (
      <AuthorMark by={skill.source.by} />
    );
  const edited = skill.updatedBy && skill.version > 1 ? `edited by ${authorName(skill.updatedBy)}` : null;
  const line = sourceLine(skill.source);
  return (
    <div className="flex flex-wrap items-center gap-x-1.75 gap-y-1 pt-1.5 pb-4.5 text-[13px] leading-[18px] text-muted-foreground @[880px]:pl-14">
      <WhereMark skill={skill} workspaceName={workspaceName} />
      <span aria-hidden>·</span>
      {mark}
      {from?.kind === "github" && from.url ? (
        <a href={from.url} target="_blank" rel="noreferrer" className="text-link hover:underline">
          {line}
        </a>
      ) : (
        <span>{line}</span>
      )}
      {edited ? <span>· {edited}</span> : null}
    </div>
  );
}

/** A held skill: what the check found, first, with Turn on anyway and Delete. */
function HeldNotice({ skill, busy, onTurnOn, onDelete }: { skill: SkillDetail; busy: boolean; onTurnOn: () => void; onDelete: () => void }) {
  const findings = skill.findings.filter((finding) => finding.severity === "held");
  return (
    <section aria-label="Held for a look" className="mb-4 flex flex-col gap-2 rounded-lg bg-warning/6 px-4 py-3.5">
      <span className="flex items-center gap-2 text-sm font-semibold text-warning">
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="size-4" />
        Held for a look: agents don't get it yet
      </span>
      <ul className="flex flex-col gap-1 pl-6 text-[13px] text-foreground">
        {(findings.length ? findings : skill.findings).map((finding, index) => (
          <li key={index}>
            {finding.message}
            {finding.path ? <span className="text-muted-foreground"> ({finding.path}{finding.line ? `, line ${finding.line}` : ""})</span> : null}
          </li>
        ))}
      </ul>
      {skill.canEdit ? (
        <div className="flex gap-2 pl-6">
          <Button size="sm" variant="outline" loading={busy} onClick={onTurnOn}>
            Turn on anyway
          </Button>
          <Button size="sm" variant="destructive" onClick={onDelete}>
            Delete
          </Button>
        </div>
      ) : (
        <span className="pl-6 text-xs text-muted-foreground">Someone who can edit its folder can read the findings and turn it on.</span>
      )}
    </section>
  );
}

/** "Use this when…": the line agents pick the skill by, edited in place. */
function WhenField({ value, canEdit, saving, onSave }: { value: string | null; canEdit: boolean; saving: boolean; onSave: (text: string, done: () => void) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  const hint = descriptionHint(value);
  const save = () => {
    if (draft.trim() === (value ?? "").trim()) return setEditing(false);
    onSave(draft.trim(), () => setEditing(false));
  };
  return (
    <section aria-label="Use this when" className="flex flex-col gap-1 rounded-lg bg-sidebar px-4 py-3.5">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold text-muted-foreground">Use this when</span>
        <span className="flex-1" />
        {canEdit && !editing ? (
          <button
            type="button"
            onClick={() => {
              setDraft(value ?? "");
              setEditing(true);
            }}
            className="text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline"
          >
            Edit
          </button>
        ) : null}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            autoFocus
            aria-label="Use this when"
            value={draft}
            maxLength={1024}
            placeholder="Use this when writing a launch email for Fernway: the announcement, the countdown, or the day-of email."
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                save();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setEditing(false);
              }
            }}
            className="min-h-[72px] bg-background text-[15px] leading-6"
          />
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">{draft.length} / 1,024</span>
            <span className="flex-1" />
            <Button variant="ghost" shortcut="escape" disabled={saving} onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button shortcut="mod+enter" loading={saving} onClick={save}>
              Save
            </Button>
          </div>
        </div>
      ) : value?.trim() ? (
        <p className="text-base leading-6 text-foreground">{value}</p>
      ) : (
        <p className="text-base leading-6 text-muted-foreground/70">No line yet, so agents don't list this skill.</p>
      )}
      {hint && !editing ? <span className="text-xs text-warning">{hint}</span> : null}
    </section>
  );
}

/** The instructions, rendered, and edited in place as Markdown: ⌘↵ saves, Esc puts it back. */
function Instructions({ value, canEdit, saving, onSave }: { value: string; canEdit: boolean; saving: boolean; onSave: (text: string, done: () => void) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const save = () => {
    if (draft === value) return setEditing(false);
    onSave(draft, () => setEditing(false));
  };
  return (
    <section aria-label="Instructions" className="flex flex-col gap-2 pt-5.5">
      <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2">
        <h2 className="text-[20px] leading-7 font-semibold tracking-[-0.01em] text-foreground">Instructions</h2>
        {canEdit && !editing ? (
          <Button
            variant="ghost"
            className="text-link"
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        ) : null}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border-focus p-2.5">
          <Textarea
            autoFocus
            aria-label="Instructions"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                save();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setEditing(false);
              }
            }}
            className="max-h-[640px] min-h-[320px] border-none bg-transparent px-1.5 font-mono text-[13px] leading-5 focus-visible:border-none"
          />
          <div className="flex items-center gap-2 px-1">
            <span className="text-xs text-muted-foreground">Markdown. Agents read it when the job comes up.</span>
            <span className="flex-1" />
            <Button variant="ghost" shortcut="escape" disabled={saving} onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button shortcut="mod+enter" loading={saving} disabled={draft === value} onClick={save}>
              Save
            </Button>
          </div>
        </div>
      ) : value.trim() ? (
        <Markdown text={value.replace(/^#\s+.*\n+/, "")} className="text-[15px] leading-6 text-foreground" />
      ) : (
        <p className="text-sm text-muted-foreground/70">No instructions yet. Say what to do, step by step, and what to check before it goes out.</p>
      )}
    </section>
  );
}

/** The SKILL.md as it is: front matter and body, the keys agents don't get marked. */
function RawSkillFile({ skill }: { skill: SkillDetail }) {
  const lines = frontMatterLines(skill.frontMatter, skill.droppedKeys);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(skillMarkdown(skill));
      toast.success("Copied the SKILL.md");
    } catch {
      toast.error("Couldn't copy it");
    }
  };
  return (
    <section aria-label="SKILL.md" className="flex min-w-0 flex-col overflow-clip rounded-xl border border-border">
      <header className="flex min-h-10 items-center gap-2 border-b border-border bg-sidebar py-1.5 pr-2 pl-3.5">
        <span className="text-sm font-semibold text-foreground">SKILL.md</span>
        <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground">{`${skill.path}/SKILL.md`}</code>
        <Tooltip>
          <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label="Copy the SKILL.md" onClick={() => void copy()} />}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
          </TooltipTrigger>
          <TooltipContent>Copy the SKILL.md</TooltipContent>
        </Tooltip>
      </header>
      <div className="overflow-x-auto px-3.5 py-3 font-mono text-[12px] leading-[18px] text-foreground">
        {lines.length ? (
          <>
            <div className="text-muted-foreground">---</div>
            {lines.map((line) => (
              <div key={line.key} className={cn("flex flex-wrap items-baseline gap-x-2 whitespace-pre-wrap", line.dropped && "text-muted-foreground")}>
                <span>{line.text}</span>
                {line.dropped ? <span className="rounded-sm bg-muted px-1 font-sans text-[11px]">Agents don't get this</span> : null}
              </div>
            ))}
            <div className="text-muted-foreground">---</div>
            <div className="h-[18px]" />
          </>
        ) : null}
        <div className="whitespace-pre-wrap">{skill.instructions}</div>
      </div>
      <p className="border-t border-border px-3.5 py-2 text-xs text-muted-foreground">Read only here. Turn the switch off to edit, or open the file in Files.</p>
    </section>
  );
}

// The rail --------------------------------------------------------------------------------------

function RailSection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <div className="flex items-center justify-between px-1.5 pb-1">
        <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** "Template", "Checklist": what a file is for, from its name. */
function fileRole(path: string): string {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  if (/template/.test(name)) return "Template";
  if (/checklist/.test(name)) return "Checklist";
  if (/^scripts?\//.test(path) || /\.(sh|py|js|ts|rb)$/.test(name)) return "Script";
  if (/^references?\//.test(path)) return "Reference";
  if (/^assets?\//.test(path)) return "Asset";
  return "";
}

/** The skill's files, each opening in Files; Add a file puts one in its folder. */
function FilesRail({ skill, workspaceId }: { skill: SkillDetail; workspaceId: string }) {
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
      for (const file of [...files]) {
        await session.storage.createFile({ parentId: folder.id, name: file.name, body: file, mediaType: file.type || undefined });
      }
      toast.success(files.length === 1 ? `Added ${files[0]!.name}` : `Added ${files.length} files`, { description: "Agents find it beside the instructions." });
      settle();
    } catch (error) {
      toast.error(isApiError(error, "name_taken") ? "A file of that name is already there" : "Couldn't add it", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setAdding(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <RailSection
      title="Files"
      aside={
        canAdd ? (
          <>
            <button type="button" disabled={adding} onClick={() => input.current?.click()} className="text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-50">
              Add
            </button>
            <input ref={input} type="file" multiple hidden onChange={(event) => void add(event.target.files)} />
          </>
        ) : null
      }
    >
      {skill.files.length === 0 ? (
        <p className="px-1.5 text-xs text-muted-foreground/70">Only the instructions. Add a template or a checklist the steps can point at.</p>
      ) : (
        skill.files.map((file) => {
          const node = nodeAtPath(tree, `${skill.path}/${file.path}`);
          const row = (
            <>
              <FileIcon name={file.path} strokeWidth={1.5} className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{file.path}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{fileRole(file.path) || formatBytes(file.size)}</span>
            </>
          );
          return node ? (
            <Link key={file.path} {...at.file(node)} className="flex h-7.5 items-center gap-2 rounded-md px-1.5 outline-none hover:bg-muted focus-visible:bg-muted">
              {row}
            </Link>
          ) : (
            <div key={file.path} className="flex h-7.5 items-center gap-2 px-1.5">
              {row}
            </div>
          );
        })
      )}
    </RailSection>
  );
}

const runDone = (use: SkillUse) => use.run && /^(done|completed|succeeded|ok)$/.test(use.run.status);
const runFailed = (use: SkillUse) => use.run && /^(failed|error|errored|canceled|stopped)$/.test(use.run.status);

/** Where it was used, newest first: who, which agent, the chat or task, when. */
function UsedRail({ skill, workspaceId }: { skill: SkillDetail; workspaceId: string }) {
  const uses = useQuery({ ...skillUsesQuery(workspaceId, skill.id), retry: false });
  const list = uses.data?.uses ?? [];
  return (
    <RailSection title="Used in" aside={<span className="text-xs text-muted-foreground">{skill.usedTimes === 1 ? "1 run" : `${skill.usedTimes} runs`}</span>}>
      {uses.isPending ? (
        <Skeleton className="mx-1.5 h-16" />
      ) : list.length === 0 ? (
        <p className="px-1.5 text-xs text-muted-foreground/70">Not used yet. Agents use it when a task matches its “use this when” line.</p>
      ) : (
        list.slice(0, 6).map((use, index) => (
          <div key={`${use.at}-${index}`} className="flex min-w-0 items-start gap-2 rounded-md px-1.5 py-1">
            <span className="mt-[3px] flex w-3.5 shrink-0 justify-center">
              {use.run === null ? (
                <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
              ) : runFailed(use) ? (
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-label="Failed" className="size-3.5 text-destructive" />
              ) : runDone(use) ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-label="Done" className="size-3.5 text-success" />
              ) : (
                <span aria-hidden className="mt-1 size-1.5 rounded-full bg-border-focus" />
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <UseTitle use={use} />
              <span className="truncate text-xs text-muted-foreground">{[use.person?.name, use.agent?.name].filter(Boolean).join(" · ")}</span>
            </div>
            <span className="shrink-0 pt-px text-xs text-muted-foreground">{lastUsed(use.at)}</span>
          </div>
        ))
      )}
    </RailSection>
  );
}

function UseTitle({ use }: { use: SkillUse }) {
  const run = use.run;
  const link = "min-w-0 truncate text-sm text-link outline-none hover:underline focus-visible:underline";
  if (!run) return <span className="truncate text-sm text-muted-foreground">A run you can't open</span>;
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
  return <span className="truncate text-sm text-foreground">{run.title || "A run"}</span>;
}

/** The SKILL.md's versions with who made each and why, each with Restore. */
function HistoryRail({ skill, workspaceId }: { skill: SkillDetail; workspaceId: string }) {
  const versions = useQuery({ ...skillVersionsQuery(workspaceId, skill.id), retry: false });
  const settle = useSkillsSettle(workspaceId);
  const [all, setAll] = useState(false);
  const restore = useMutation({
    mutationFn: (version: number) => skillsClient().restore(workspaceId, skill.id, version),
    onSuccess: (_skill, version) => toast.success(`Restored version ${version}`, { description: "Agents use it from their next start." }),
    onError: (error) => toast.error("Couldn't restore it", { description: error.message }),
    onSettled: settle,
  });
  const list = versions.data?.versions ?? [];
  const shown = all ? list : list.slice(0, 3);
  return (
    <RailSection title="History">
      {versions.isPending ? (
        <Skeleton className="mx-1.5 h-20" />
      ) : versions.isError ? (
        <p className="px-1.5 text-xs text-muted-foreground">Can't load the history.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {shown.map((version, index) => (
            <HistoryRow
              key={version.version}
              version={version}
              latest={index === 0 && version.version === skill.version}
              previous={list[index + 1]?.version ?? null}
              canEdit={skill.canEdit}
              busy={restore.isPending}
              onRestore={(to) => restore.mutate(to)}
            />
          ))}
          {list.length > 3 ? (
            <button type="button" onClick={() => setAll(!all)} className="self-start px-1.5 text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline">
              {all ? "Show fewer" : "See all versions"}
            </button>
          ) : null}
        </div>
      )}
    </RailSection>
  );
}

const WEEK = 7 * 24 * 3600 * 1000;

function HistoryRow({
  version,
  latest,
  previous,
  canEdit,
  busy,
  onRestore,
}: {
  version: SkillVersion;
  latest: boolean;
  previous: number | null;
  canEdit: boolean;
  busy: boolean;
  onRestore: (version: number) => void;
}) {
  const who = authorName(version.by);
  const what = version.reason ? `${who}: ${version.reason}` : version.version === 1 ? `Made by ${who}` : `${who} edited this`;
  // An agent's latest change of this week has Undo (the version before); older ones Restore.
  const undo = latest && canEdit && previous !== null && Boolean(version.by?.agent) && Date.now() - Date.parse(version.at) < WEEK;
  return (
    <div className="flex gap-2.5 px-1.5">
      <span className="mt-px">
        <AuthorMark by={version.by} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] leading-[18px] text-foreground">
          {what}
          {undo ? (
            <>
              {" · "}
              <button type="button" disabled={busy} onClick={() => onRestore(previous!)} className="font-medium text-link outline-none hover:underline focus-visible:underline disabled:opacity-50">
                Undo
              </button>
            </>
          ) : null}
        </span>
        <span className="text-xs text-muted-foreground">
          {lastUsed(version.at)} · version {version.version}
          {latest ? " · current" : ""}
        </span>
      </div>
      {!latest && canEdit ? (
        <Button size="sm" variant="ghost" className="-mr-1.5 shrink-0 text-link" disabled={busy} onClick={() => onRestore(version.version)}>
          Restore
        </Button>
      ) : null}
    </div>
  );
}

const SEVERITY: Record<SkillFinding["severity"], string> = { held: "Held", warned: "Warning", noted: "Note" };

/** What the scan found, and the front matter keys agents don't get. */
function ChecksRail({ skill }: { skill: SkillDetail }) {
  const dropped = droppedKeysLine(skill.droppedKeys);
  const findings = skill.findings.length ? skill.findings : skill.scan.findings;
  return (
    <RailSection title="Checks">
      {findings.length === 0 ? (
        <p className="flex items-center gap-1.5 px-1.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
          Nothing found. Checked {lastUsed(skill.scan.at)}.
        </p>
      ) : (
        findings.map((finding, index) => (
          <div key={index} className="flex flex-col gap-0.5 px-1.5 py-1">
            <span className={cn("text-xs font-medium", finding.severity === "held" ? "text-destructive" : finding.severity === "warned" ? "text-warning" : "text-muted-foreground")}>
              {SEVERITY[finding.severity]}
            </span>
            <span className="text-[13px] leading-[18px] text-foreground">{finding.message}</span>
            {finding.path ? <span className="truncate font-mono text-[11.5px] text-muted-foreground">{finding.path}{finding.line ? `:${finding.line}` : ""}</span> : null}
          </div>
        ))
      )}
      {dropped ? <p className="px-1.5 pt-1 text-xs text-muted-foreground">{dropped}</p> : null}
    </RailSection>
  );
}
