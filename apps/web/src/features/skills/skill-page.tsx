import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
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
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { AiChat02Icon, Copy01Icon, Delete02Icon, HistoryIcon, Link01Icon, PropertyViewIcon, Refresh01Icon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { at, idFromSlug, type Target } from "@/lib/links";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { usePageAbout } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { isSkillNode } from "@/features/files/display-name";
import { FileBarControls, FileTime, FileTop, SaveStatus, useFolderPlaces, type Places } from "@/features/files/editor/file-bar";
import { FileMenuView, type FileMenuEntry } from "@/features/files/editor/file-menu";
import type { FileHistory } from "@/features/files/editor/history/use-file-history";
import { TabTop } from "@/features/files/editor/tab-top";
import { aboutGuide, aboutSkill } from "@/features/guide/about-guide";
import { TASK_COLUMN } from "@/features/tasks/task-layout";
import { DidNotLoad } from "@/features/tools/tool-page";
import { PageTop } from "@/shell/page-top";
import { skillKeys, skillQuery, skillsClient, useSkillsSettle } from "./api";
import { ImportDialog } from "./import-dialog";
import { skillTarget, theSkill } from "./model";
import { markNewSkill, takeNewSkill } from "./new-skills";
import { skillAuthor, SkillBody } from "./skill-body";
import { SkillHistory } from "./skill-history";
import { skillsAt } from "./routes";
import { useSkillSaver } from "./skill-saver";
import { SkillText } from "./skill-text";
import type { SkillDetail } from "./types";

/*
 * A skill's page: its words (./skill-body.tsx) under the row every file has, with its History and what
 * else can be done with it.
 *
 * A skill in a folder is an open file of Files, at its folder's address (./skill-tab.tsx), as a design
 * is. `/w/{ws}/skills/{name}-{id}` goes there, so old links keep working. Only the workspace's own
 * skills, which have no folder, show here on a page of their own. A new skill (`?new=1`) opens with its
 * title selected.
 */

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
  const name = missingName(params.skill ?? "");
  if (!skillId) return <MissingPage name={name} />;
  // A skill in a folder goes to its tab (above); wait for the tree to tell.
  if (!tree.loaded || tab) return <SkillSkeleton />;
  return <SkillLoader key={skillId} skillId={skillId} name={name} fresh={fresh} />;
}

/** Where `/skills/{name}-{id}` goes: the skill folder's tab in Home's workbench, when the tree has it as a skill. */
export function skillTabTarget(tree: TreeState, skillId: string): Target | null {
  const node = getNode(tree, skillId);
  return node && isSkillNode(node, tree) ? at.file({ id: node.id, name: node.name }) : null;
}

/** `name`: what its address calls it, to search for when it isn't there. */
export function SkillLoader({ skillId, name, fresh, inTab = false }: { skillId: string; name?: string; fresh: boolean; inTab?: boolean }) {
  const { workspace } = useActiveWorkspace();
  const skill = useQuery({ ...skillQuery(workspace.id, skillId), retry: (count, error) => !isGone(error) && count < 2 });
  if (isGone(skill.error)) return <MissingPage name={name} />;
  // Reading it once more can fail while someone writes: what they see stays.
  if (skill.data) return <SkillView skill={skill.data} fresh={fresh} inTab={inTab} />;
  if (skill.isPending) return <SkillSkeleton tabId={inTab ? skillId : null} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {inTab ? <TabTop id={skillId} /> : <PageTop>{null}</PageTop>}
      <DidNotLoad icon={<ColorIcon name="skill" size={72} />} title="This skill didn't load" error={skill.error} onRetry={() => void skill.refetch()} />
    </div>
  );
}

const isGone = (error: unknown) => isApiError(error, "not_found") || isApiError(error, "forbidden");

export function SkillSkeleton({ tabId = null }: { tabId?: string | null }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {tabId ? <TabTop id={tabId} /> : <PageTop>{null}</PageTop>}
      <div className="@container/page flex min-h-0 flex-1 flex-col overflow-hidden" aria-busy="true" aria-label="Loading the skill">
        <div className={cn(TASK_COLUMN, "flex flex-col gap-3.5 pt-6")}>
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-80 max-w-full" />
          <Skeleton className="h-4 w-56" />
          <Skeleton className="mt-4 h-48" />
        </div>
      </div>
    </div>
  );
}

/** Its SKILL.md in the tree. The workspace's own skills have none. */
function skillFileOf(tree: TreeState, skillId: string): TreeNode | null {
  return childrenOf(tree, skillId).find((child) => child.kind === "file" && child.name.toLowerCase() === "skill.md") ?? null;
}

/**
 * Reads the skill again while its file is newer than what is on the page: someone else wrote in it, or
 * it went back to an earlier version. The list of skills follows the file a moment later, so it is asked
 * a few times.
 */
function useCatchUp(skill: SkillDetail, file: TreeNode | null, pause: boolean): void {
  const queryClient = useQueryClient();
  const { workspace } = useActiveWorkspace();
  const behind = !pause && file !== null && (file.version ?? 0) > skill.version ? file.version : null;
  useEffect(() => {
    if (behind === null) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (tries >= CATCH_UP_TRIES) clearInterval(timer);
      void queryClient.invalidateQueries({ queryKey: skillKeys.detail(workspace.id, skill.id), exact: true });
    }, 1_000);
    return () => clearInterval(timer);
  }, [behind, queryClient, workspace.id, skill.id]);
}
const CATCH_UP_TRIES = 12;

function SkillView({ skill, fresh, inTab }: { skill: SkillDetail; fresh: boolean; inTab: boolean }) {
  // Just made by New skill: the title is selected, once.
  const [focusTitle] = useState(() => takeNewSkill(skill.id) || fresh);
  const tree = useTreeState();
  const file = skillFileOf(tree, skill.id);
  const { saver, ...state } = useSkillSaver(skill);
  useCatchUp(skill, file, state.status !== "saved");
  const [raw, setRaw] = useStoredState("otterflo.skill.raw", false, isBoolean);
  const showRaw = (next: boolean) => {
    void saver.flush();
    setRaw(next);
  };

  return (
    <ShortcutScope page={!inTab} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {inTab ? null : <AboutSkill skill={skill} />}
      <SkillHistory skill={skill} file={file}>
        {(history) => (
          <>
            <SkillTop
              skill={skill}
              inTab={inTab}
              status={state.status === "clash" ? "unsaved" : state.status}
              onRetry={state.status === "unsaved" ? () => void saver.flush() : undefined}
              history={{
                ...history,
                toggle: () => {
                  void saver.flush();
                  history.toggle();
                },
              }}
              raw={raw}
              onRaw={showRaw}
            />
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              <div inert={history.page !== null} className="isolate flex min-h-0 min-w-0 flex-1 flex-col">
                {raw ? (
                  <div className="@container/page flex min-h-0 flex-1 flex-col overflow-y-auto">
                    <div className={cn(TASK_COLUMN, "pt-5 pb-16")}>
                      <SkillText skill={{ ...skill, ...state.shown }} file={file} />
                    </div>
                  </div>
                ) : (
                  <SkillBody skill={skill} file={file} saver={saver} state={state} focusTitle={focusTitle} onOpenSource={() => showRaw(true)} />
                )}
              </div>
              {history.page}
            </div>
          </>
        )}
      </SkillHistory>
    </ShortcutScope>
  );
}

/** What a message beside it is about. In a tab Files says it. */
function AboutSkill({ skill }: { skill: SkillDetail }) {
  usePageAbout(aboutSkill(aboutGuide(null), skill));
  return null;
}

/** The row on top: where it lives, what isn't saved, when it changed, and what else can be done with it. */
function SkillTop({
  skill,
  inTab,
  status,
  onRetry,
  history,
  raw,
  onRaw,
}: {
  skill: SkillDetail;
  inTab: boolean;
  status: "saved" | "saving" | "unsaved";
  onRetry?: () => void;
  history: FileHistory;
  raw: boolean;
  onRaw: (raw: boolean) => void;
}) {
  const tree = useTreeState();
  const folders = useFolderPlaces(getNode(tree, getNode(tree, skill.id)?.parentId ?? ""));
  const navigate = useNavigate();
  const own: Places = [{ icon: <ColorIcon name="plugins" />, label: "Plugins", onClick: () => void navigate(at.plugins()) }, { label: "Skills", onClick: () => void navigate(skillsAt.page()) }];
  const node = { updatedAt: skill.updatedAt, updatedBy: skillAuthor(skill) };
  return (
    <FileTop
      id={inTab ? skill.id : null}
      places={[...(folders.length ? folders : own), { icon: <ColorIcon name="skill" />, label: skill.title }]}
      actions={
        <FileBarControls
          saved={<SaveStatus status={status} onRetry={onRetry} />}
          time={<FileTime node={node} open={history.open} onOpen={history.toggle} />}
          more={<SkillMenu skill={skill} history={history} raw={raw} onRaw={onRaw} />}
        />
      }
    />
  );
}

/** The ··· of a skill, with the windows it opens. */
function SkillMenu({ skill, history, raw, onRaw }: { skill: SkillDetail; history: FileHistory; raw: boolean; onRaw: (raw: boolean) => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const settle = useSkillsSettle(workspace.id);
  const trigger = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<"delete" | "upload" | null>(null);
  const { canEdit, source } = skill;
  const from = source.importedFrom;

  const duplicate = useMutation({
    mutationFn: () =>
      skillsClient().create(workspace.id, {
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
  const update = useMutation({
    mutationFn: () => skillsClient().checkUpdate(workspace.id, skill.id),
    onSuccess: (answer) => {
      if (!("diff" in answer && answer.diff)) toast.success("It's up to date", { description: "Nothing changed in the repository since it came in." });
    },
    onError: (error) => toast.error("Couldn't check for updates", { description: error.message }),
  });
  const newer = update.data && "diff" in update.data && update.data.diff ? update.data : null;

  const groups: FileMenuEntry[][] = [
    [
      { id: "ask", label: "Ask about this skill", icon: AiChat02Icon, leaves: true, onSelect: bringChat },
      { id: "view", label: raw ? "Show as a page" : "Show as Markdown", icon: PropertyViewIcon, onSelect: () => onRaw(!raw) },
    ],
    [
      {
        id: "copy-link",
        label: "Copy link",
        icon: Link01Icon,
        onSelect: () =>
          void navigator.clipboard
            .writeText(linkTo(workspace.slug, skill))
            .then(() => toast.success("Link copied"))
            .catch(() => toast.error("Couldn't copy the link")),
      },
      { id: "history", label: "Version history", icon: HistoryIcon, leaves: true, onSelect: () => (history.open ? undefined : history.toggle()) },
    ],
    [
      { id: "duplicate", label: "Duplicate", icon: Copy01Icon, disabled: !canEdit || duplicate.isPending, onSelect: () => duplicate.mutate() },
      ...(from?.kind === "github" ? [{ id: "update", label: "Check for updates", icon: Refresh01Icon, disabled: !canEdit || update.isPending, onSelect: () => update.mutate() }] : []),
      ...(from?.kind === "upload" ? [{ id: "upload", label: "Upload a new version", icon: Upload04Icon, disabled: !canEdit, onSelect: () => setAsking("upload") }] : []),
    ],
    [{ id: "delete", label: "Delete", icon: Delete02Icon, disabled: !canEdit, destructive: true, onSelect: () => setAsking("delete") }],
  ];
  return (
    <>
      <FileMenuView groups={groups} triggerRef={trigger} />
      <DeleteSkill skill={skill} open={asking === "delete"} onClose={() => setAsking(null)} />
      <UpdateSkill skill={skill} newer={newer} onClose={() => update.reset()} />
      <ImportDialog open={asking === "upload"} onOpenChange={(open) => setAsking(open ? "upload" : null)} way="upload" target={{ scope: skill.scope, teamId: skill.team?.id, projectId: skill.project?.id }} />
    </>
  );
}

/** The skill's own address, the same from both places it opens in. */
function linkTo(slug: string, skill: SkillDetail): string {
  const { params } = at.skill(skill);
  return `${window.location.origin}/w/${slug}/skills/${params?.skill ?? skill.id}`;
}

function DeleteSkill({ skill, open, onClose }: { skill: SkillDetail; open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const settle = useSkillsSettle(workspace.id);
  // The workspace's own have no folder, so nothing of them goes to the trash.
  const comesBack = skill.scope !== "workspace";
  const remove = useMutation({
    mutationFn: () => skillsClient().remove(workspace.id, skill.id),
    onSuccess: () => {
      onClose();
      toast.success(`Deleted ${theSkill(skill.title)}`, { description: comesBack ? "It's in the trash if you want it back." : undefined });
      void navigate(skillsAt.page());
    },
    onError: (error) => toast.error("Couldn't delete it", { description: error.message }),
    onSettled: settle,
  });
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {theSkill(skill.title)}?</AlertDialogTitle>
          <AlertDialogDescription>Agents stop using it now. {comesBack ? "You can put it back from the trash." : "You can't bring it back."}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+backspace" loading={remove.isPending} onClick={() => remove.mutate()}>
            Delete skill
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** What is new in the repository it came from, before it takes the place of what is here. */
function UpdateSkill({ skill, newer, onClose }: { skill: SkillDetail; newer: { diff: string; version: string } | null; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const settle = useSkillsSettle(workspace.id);
  const repo = skill.source.importedFrom?.repo;
  // While the window closes it still says what it said.
  const last = useRef(newer);
  if (newer) last.current = newer;
  const apply = useMutation({
    mutationFn: (version: string) => skillsClient().update(workspace.id, skill.id, version),
    onSuccess: () => {
      onClose();
      toast.success(`Updated ${skill.title}`, { description: "It was checked again before agents get it." });
    },
    onError: (error) => toast.error("Couldn't update it", { description: error.message }),
    onSettled: settle,
  });
  return (
    <Dialog open={newer !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>Update {skill.title}?</DialogTitle>
          <DialogDescription>{repo ? `github.com/${repo}` : "The repository"} has a newer version. It takes the place of this one, and is checked again before agents get it.</DialogDescription>
        </DialogHeader>
        <Difference diff={last.current?.diff ?? ""} />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Not now</DialogClose>
          <Button shortcut="mod+enter" loading={apply.isPending} onClick={() => newer && apply.mutate(newer.version)}>
            Update
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The new and the old lines, each on its own ground. */
export function Difference({ diff }: { diff: string }) {
  return (
    <pre tabIndex={0} aria-label="What changed" className="max-h-80 min-w-0 overflow-y-auto rounded-lg border border-border py-2 font-mono text-[12px] leading-[18px] wrap-anywhere whitespace-pre-wrap outline-none">
      {diff.split("\n").map((line, index) => (
        <div key={index} className={cn("px-3", /^\+(?!\+\+)/.test(line) ? "bg-diff-added" : /^-(?!--)/.test(line) ? "bg-diff-removed" : "text-muted-foreground")}>
          {line || " "}
        </div>
      ))}
    </pre>
  );
}
