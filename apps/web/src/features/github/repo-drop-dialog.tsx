import { useState, useSyncExternalStore } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight01Icon, GitBranchIcon, GitPullRequestIcon, HistoryIcon, HugeiconsIcon, Tick02Icon, Upload04Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useOpenItem } from "@/shell/use-open-item";
import { tasksApi } from "@/features/tasks/api";
import { RepoFolderIcon } from "./github-bits";
import type { RepoMount } from "./types";

/*
 * A document dropped on a repo folder (W114c). Git owns what is inside one, so nothing uploads
 * until the person picks: beside the repo (the approved default) or into the repo, which goes
 * through a task's branch, a push (Allowed by default: contracts/github.md, "The push rule"), and
 * a pull request.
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
  /** Where the drop happened, for the card's place: next to the row. */
  at: { x: number; y: number } | null;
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
        <DialogContent
          showCloseButton={false}
          className={cn("gap-0 p-0 sm:max-w-[440px]", drop.at && "translate-x-0 translate-y-0")}
          style={drop.at ? { left: drop.at.x, top: drop.at.y } : undefined}
        >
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
    <form
      className="flex flex-col gap-3 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void go();
      }}
    >
      <div className="flex flex-col gap-1">
        <DialogTitle className="flex items-center gap-2 text-base font-semibold">
          <RepoFolderIcon className="size-4.5 text-tint-foreground" />
          {drop.folderName} is a code repo
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">Git keeps everything inside it. Where should {drop.label} go?</DialogDescription>
      </div>
      <div role="radiogroup" aria-label={`Where ${drop.label} goes`} className="flex flex-col gap-2">
        <Choice
          checked={choice === "beside"}
          onCheck={() => setChoice("beside")}
          title={`Put it beside the repo, in ${drop.besideName}`}
          chips={[
            { icon: HistoryIcon, label: "Versions and Rewind" },
            { icon: Tick02Icon, label: "Saved right away" },
          ]}
        />
        <Choice
          checked={choice === "repo"}
          onCheck={() => setChoice("repo")}
          title="Add it to the repo"
          chips={[
            { icon: GitBranchIcon, label: "New branch" },
            { icon: Upload04Icon, label: "Your OK to push" },
            { icon: GitPullRequestIcon, label: "Pull request" },
          ]}
          arrows
        />
      </div>
      <div className="flex items-center justify-end gap-2 pt-1">
        <DialogClose render={<Button variant="outline" type="button" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" shortcut="enter" loading={busy}>
          {choice === "beside" ? `Put in ${drop.besideName}` : "Add to the repo"}
        </Button>
      </div>
    </form>
  );
}

function Choice({
  checked,
  onCheck,
  title,
  chips,
  arrows = false,
}: {
  checked: boolean;
  onCheck: () => void;
  title: string;
  chips: Array<{ icon: IconSvgElement; label: string }>;
  arrows?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onCheck}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-left outline-none focus-visible:border-border-focus",
        checked ? "border-primary bg-tint ring-1 ring-primary" : "border-border hover:bg-accent",
      )}
    >
      <span
        aria-hidden
        className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border", checked ? "border-primary" : "border-muted-foreground")}
      >
        {checked ? <span className="size-2 rounded-full bg-primary" /> : null}
      </span>
      <span className="flex min-w-0 flex-col gap-2">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="flex flex-wrap items-center gap-1">
          {chips.map((chip, index) => (
            <span key={chip.label} className="flex items-center gap-1">
              {arrows && index > 0 ? <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-2.5 text-muted-foreground" /> : null}
              <span className="flex h-5 items-center gap-1 rounded-sm border border-border bg-background px-1.5 text-[11px] whitespace-nowrap text-foreground">
                <HugeiconsIcon icon={chip.icon} strokeWidth={1.75} aria-hidden className="size-3 text-muted-foreground" />
                {chip.label}
              </span>
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}
