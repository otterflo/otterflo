import { useState, useSyncExternalStore } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { RadioCard, RadioCardIndicator, RadioGroup } from "@otterflo/ui/components/radio-group";
import { toast } from "@otterflo/ui/components/sonner";
import { Tag } from "@otterflo/ui/components/tag";
import { ArrowRight01Icon, CheckmarkSquare02Icon, GitBranchIcon, GitPullRequestIcon, HistoryIcon, HugeiconsIcon, Tick02Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useOpenItem } from "@/shell/use-open-item";
import { tasksApi } from "@/features/tasks/api";
import type { RepoMount } from "./types";

/*
 * A document dropped on a repo folder. Git owns what is inside one, so nothing uploads
 * until the person picks: beside the repo, which is picked already, or into the repo, which goes
 * through a task: an agent adds it on the task's branch, and a pull request brings it in.
 */

export interface RepoDrop {
  workspaceId: string;
  mount: RepoMount;
  /** The repo folder's name, `web`. */
  folderName: string;
  /** The folder beside the repo: the repo folder's parent, `Development`. */
  besideName: string;
  /** "Q4 roadmap.md", or "3 files". */
  label: string;
  /** Puts the files (or the dragged file) beside the repo; false when that failed. */
  putBeside: () => Promise<boolean>;
}

export type RepoDropChoice = "beside" | "repo";

let current: RepoDrop | null = null;
const listeners = new Set<() => void>();

function set(next: RepoDrop | null) {
  current = next;
  for (const listener of listeners) listener();
}

/** Asks where a drop on a repo folder goes. */
export function askRepoDrop(drop: RepoDrop): void {
  set(drop);
}

/** The label for what was dropped: its name, or how many. */
export function dropLabel(names: readonly string[]): string {
  return names.length === 1 ? names[0]! : `${names.length} files`;
}

/** The task "Add it to the repo" makes. */
export function intoRepoTask(drop: Pick<RepoDrop, "mount" | "label" | "besideName" | "folderName">): { title: string; description: string } {
  const where = `/${drop.besideName}`;
  const what = drop.label.endsWith(" files") ? `the ${drop.label} put in ${where}` : `${drop.label}, put in ${where}`;
  return {
    title: `Add ${drop.label} to ${drop.mount.repo}`,
    description: `Add ${what}, to the repo ${drop.mount.repo} (${drop.folderName} in Files), on this task's branch. Pick the folder in the repo it belongs in, then commit it.`,
  };
}

export function RepoDropHost() {
  const drop = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  return (
    <Dialog open={drop !== null} onOpenChange={(open) => !open && set(null)}>
      {drop ? (
        <DialogContent>
          <RepoDropForm key={`${drop.mount.id}:${drop.label}`} drop={drop} onDone={() => set(null)} />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

export function RepoDropForm({ drop, onDone }: { drop: RepoDrop; onDone: () => void }) {
  const [choice, setChoice] = useState<RepoDropChoice>("beside");
  const [busy, setBusy] = useState(false);
  const opener = useOpenItem();
  const go = async () => {
    setBusy(true);
    try {
      const placed = await drop.putBeside();
      if (!placed) return;
      if (choice === "repo") {
        const { title, description } = intoRepoTask(drop);
        const task = await tasksApi.createTask(drop.workspaceId, { teamId: drop.mount.teamId, title, description });
        const taskId = task.id;
        toast.success(`${taskId ?? "A task"} adds it to ${drop.mount.repo}`, {
          description: "Start an agent on it: it pushes to the task's branch, and a pull request opens when the run ends.",
          // Where it opens from Files (shell/open-item.ts): its task page there.
          action: taskId ? { label: "Open", onClick: () => opener.open({ kind: "task", id: taskId, title: task.title }) } : undefined,
        });
      }
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle className="wrap-anywhere">{drop.folderName} is a code repo</DialogTitle>
        <DialogDescription className="wrap-anywhere">Git keeps everything inside it. Where should {drop.label} go?</DialogDescription>
      </DialogHeader>
      <form
        id={FORM}
        onSubmit={(event) => {
          event.preventDefault();
          void go();
        }}
      >
        <RadioGroup value={choice} onValueChange={(value) => setChoice(value === "repo" ? "repo" : "beside")} aria-label={`Where ${drop.label} goes`} className="gap-2">
          <Choice
            value="beside"
            checked={choice === "beside"}
            title={`Put it beside the repo, in ${drop.besideName}`}
            tags={[
              { icon: HistoryIcon, label: "Versions" },
              { icon: Tick02Icon, label: "Saved right away" },
            ]}
          />
          <Choice
            value="repo"
            checked={choice === "repo"}
            title="Add it to the repo"
            tags={[
              { icon: CheckmarkSquare02Icon, label: "New task" },
              { icon: GitBranchIcon, label: "New branch" },
              { icon: GitPullRequestIcon, label: "Pull request" },
            ]}
            inOrder
          />
        </RadioGroup>
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form={FORM} shortcut="enter" loading={busy}>
          {choice === "beside" ? `Put in ${drop.besideName}` : "Add to the repo"}
        </Button>
      </DialogFooter>
    </>
  );
}

const FORM = "repo-drop";

/** One of the two places, with what it means there: what a file has, or the steps to it in their order. */
function Choice({ value, checked, title, tags, inOrder = false }: { value: RepoDropChoice; checked: boolean; title: string; tags: ReadonlyArray<{ icon: IconSvgElement; label: string }>; inOrder?: boolean }) {
  return (
    <RadioCard value={value} className={cn("flex-row items-start gap-2.5 rounded-[10px] px-3.5 py-3", checked && "bg-primary/8 hover:bg-primary/14 focus-visible:bg-primary/14")}>
      <span aria-hidden className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border", checked ? "border-primary bg-primary" : "border-border-focus bg-field")}>
        <RadioCardIndicator className="size-1.5 rounded-full bg-primary-foreground" />
      </span>
      <span className="flex min-w-0 flex-col gap-2">
        <span className="text-sm font-medium wrap-anywhere text-foreground">{title}</span>
        <span className="flex flex-wrap items-center gap-1">
          {tags.map((tag, index) => (
            <span key={tag.label} className="flex items-center gap-1">
              {inOrder && index > 0 ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" /> : null}
              <Tag tone="gray" icon={tag.icon}>
                {tag.label}
              </Tag>
            </span>
          ))}
        </span>
      </span>
    </RadioCard>
  );
}
