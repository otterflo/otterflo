/*
 * A skill's page (contracts/skills.md, "The skill page"; the founder, 2026-12-08: skills are
 * edited as documents, not forms, and the chat stays beside them). Its SKILL.md in the page editor
 * under a properties header (./skill-document.tsx), saved as a doc is; the bar above says where it
 * lives and whether it's saved, with More and the SKILL.md switch, which shows the file as it is.
 *
 * A skill in a folder opens as a tab in Home's workbench, at its folder's file address, beside the
 * chat (./skill-tab.tsx), as a design opens its editor. `/w/{ws}/skills/{name}-{id}` goes there,
 * so old links keep working; only the workspace's own skills, which have no folder, show here on
 * a page of their own. A new skill (`?new=1`) opens with its title selected.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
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
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowRight01Icon, Copy01Icon, Delete02Icon, HugeiconsIcon, LockIcon, MoreHorizontalIcon, Refresh01Icon, Tick02Icon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug, type Target } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, type TreeState } from "@/lib/tree/tree-state";
import { isSkillNode } from "@/features/files/display-name";
import { markNewSkill, takeNewSkill } from "./new-skills";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import { WindowDragRow } from "@/shell/window-chrome";
import { Placeholder } from "@/routes/placeholder";
import { skillQuery, skillsClient, useSkillsSettle } from "./api";
import { frontMatterLines, skillMarkdown } from "./agents-list";
import { ImportDialog } from "./import-dialog";
import { skillTarget, theSkill } from "./model";
import { WhereMark } from "./skill-bits";
import { SkillDocument, type SaveState } from "./skill-document";
import type { SkillDetail } from "./types";

export function SkillPage() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const tree = useTreeState();
  const params = useParams({ strict: false }) as { skill?: string };
  const search = useSearch({ strict: false }) as { new?: unknown };
  const skillId = idFromSlug(params.skill);
  const fresh = search.new === 1 || search.new === "1" || search.new === true;
  const tab = skillId ? skillTabTarget(tree, skillId) : null;
  useEffect(() => {
    if (!tab || !skillId) return;
    if (fresh) markNewSkill(skillId);
    void navigate({ ...tab, replace: true });
  }, [tab?.params?.file, skillId, fresh, navigate]);
  if (!skillId) return <Placeholder title="This skill isn't here, or you can't open it" />;
  // A skill in a folder goes to its tab (above); wait for the tree to tell.
  if (!tree.loaded || tab) return <SkillSkeleton />;
  return <SkillLoader key={skillId} workspaceId={workspace.id} workspaceName={workspace.name} skillId={skillId} fresh={fresh} />;
}

/** Where `/skills/{name}-{id}` goes: the skill folder's tab in Home's workbench, when the tree has it as a skill. */
export function skillTabTarget(tree: TreeState, skillId: string): Target | null {
  const node = getNode(tree, skillId);
  return node && isSkillNode(node, tree) ? at.file({ id: node.id, name: node.name }) : null;
}

export function SkillLoader({ workspaceId, workspaceName, skillId, fresh, inTab = false }: { workspaceId: string; workspaceName: string; skillId: string; fresh: boolean; inTab?: boolean }) {
  const skill = useQuery({ ...skillQuery(workspaceId, skillId), retry: (count, error) => !isApiError(error, "not_found") && !isApiError(error, "forbidden") && count < 2 });
  if (skill.isPending) return <SkillSkeleton inTab={inTab} />;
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
  return <SkillView workspaceId={workspaceId} workspaceName={workspaceName} skill={skill.data} fresh={fresh} inTab={inTab} />;
}

export function SkillSkeleton({ inTab = false }: { inTab?: boolean }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {inTab ? null : <WindowDragRow />}
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-8 pt-16" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-4 w-80" />
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}

function SkillView({ workspaceId, workspaceName, skill, fresh, inTab }: { workspaceId: string; workspaceName: string; skill: SkillDetail; fresh: boolean; inTab: boolean }) {
  // Just made by New skill: the title is selected, once.
  const [focusTitle] = useState(() => takeNewSkill(skill.id) || fresh);
  const navigate = useNavigate();
  const settle = useSkillsSettle(workspaceId);
  const [raw, setRaw] = useStoredState("otterflo.skill.raw", false, isBoolean);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [deleting, setDeleting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [update, setUpdate] = useState<{ diff: string; version: string } | null>(null);
  const client = skillsClient();
  const canEdit = skill.canEdit;
  const from = skill.source.importedFrom;

  const remove = useMutation({
    mutationFn: () => client.remove(workspaceId, skill.id),
    onSuccess: () => {
      setDeleting(false);
      toast.success(`Deleted ${theSkill(skill.title)}`, { description: "It's in Files' trash if you want it back." });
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
      void navigate(skillTarget(copy));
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

  const more = (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${skill.title}`} />} />}>
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
        </TooltipTrigger>
        <TooltipContent>More</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-56">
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
  );

  return (
    <ShortcutScope page={!inTab} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {inTab ? null : <WindowDragRow />}
      <DocBar skill={skill} workspaceName={workspaceName} raw={raw} onRaw={setRaw} saveState={saveState} more={more} />
      {raw ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mx-auto w-full max-w-[856px] px-8 pt-8 pb-16">
            <RawSkillFile skill={skill} />
          </div>
        </div>
      ) : (
        <SkillDocument
          key={skill.id}
          workspaceId={workspaceId}
          workspaceName={workspaceName}
          skill={skill}
          focusTitle={focusTitle}
          onSaveState={setSaveState}
          onOpenSource={() => setRaw(true)}
        />
      )}

      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {theSkill(skill.title)}?</AlertDialogTitle>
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

const SAVE_WORDS: Record<SaveState, string | null> = { idle: null, saving: "Saving…", saved: "Saved", error: "Not saved" };

/** Where it lives, as a breadcrumb; whether it's saved; More; and the switch to the SKILL.md as it is. */
function DocBar({ skill, workspaceName, raw, onRaw, saveState, more }: { skill: SkillDetail; workspaceName: string; raw: boolean; onRaw: (raw: boolean) => void; saveState: SaveState; more: React.ReactNode }) {
  // The folders between where it lives and the skill: `/Fernway/Skills/Launch email` → Skills.
  const middle = skill.path.split("/").filter(Boolean).slice(skill.scope === "workspace" ? 0 : 1, -1);
  const words = SAVE_WORDS[saveState];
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
      {words ? (
        <span className={cn("flex shrink-0 items-center gap-1", saveState === "error" && "text-destructive")} role="status">
          {saveState === "saved" ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3" /> : null}
          {words}
        </span>
      ) : null}
      {more}
      <label className="flex shrink-0 items-center gap-2 text-xs font-medium text-foreground">
        <Switch aria-label="Show the SKILL.md as it is" checked={raw} onCheckedChange={(next) => onRaw(next)} />
        SKILL.md
      </label>
    </div>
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
