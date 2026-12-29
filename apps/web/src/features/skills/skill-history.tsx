import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useRef, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { momentTitle } from "@/lib/time";
import type { TreeNode } from "@/lib/tree/tree-state";
import { byOf } from "@/features/changes/change-entries";
import { AskAboutChange, ChangeHead } from "@/features/changes/thing-change";
import type { ThingChange } from "@/features/changes/thing-history";
import { useHistoryState, useThingHistory } from "@/features/changes/use-thing-history";
import { useFileHistory, type FileHistory } from "@/features/files/editor/history/use-file-history";
import { aboutGuide, aboutSkill } from "@/features/guide/about-guide";
import { TASK_COLUMN } from "@/features/tasks/task-layout";
import { skillsClient, skillVersionsQuery, useSkillsSettle } from "./api";
import type { SkillDetail, SkillVersion } from "./types";

/*
 * A skill's History, which its clock opens in the chat's place. A skill in a folder has the History of
 * its SKILL.md, as every file has. The workspace's own have no file: their list comes from the skills,
 * and what one of their versions said can't be read, only gone back to.
 */

/** `children` draw the page with it. */
export function SkillHistory({ skill, file, children }: { skill: SkillDetail; file: TreeNode | null; children: (history: FileHistory) => ReactNode }) {
  return file ? <HistoryOfFile file={file}>{children}</HistoryOfFile> : <HistoryOfOwn skill={skill}>{children}</HistoryOfOwn>;
}

function HistoryOfFile({ file, children }: { file: TreeNode; children: (history: FileHistory) => ReactNode }) {
  return children(useFileHistory(file));
}

interface OwnChange extends ThingChange {
  version: number;
}

/** The versions as lines, the newest first. A reason someone gave says it best. */
export function ownChanges(versions: readonly SkillVersion[], me: string): OwnChange[] {
  return [...versions]
    .sort((a, b) => b.version - a.version)
    .map(({ version, at, by, reason }) => ({
      key: String(version),
      version,
      at,
      by: byOf(by ? { userId: by.userId, name: by.name } : { userId: null, name: "Someone" }, by?.agent ?? null, null, me),
      title: wentBack(reason) ?? (reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : version === 1 ? "Made it" : "Changed it"),
    }));
}

/** The server's "Restored version 3", in the words History has for it. */
const wentBack = (reason: string | null) => (/^Restored version \d+$/.test(reason ?? "") ? "Went back to an earlier version" : null);

function HistoryOfOwn({ skill, children }: { skill: SkillDetail; children: (history: FileHistory) => ReactNode }) {
  const { workspace, me } = useActiveWorkspace();
  const settle = useSkillsSettle(workspace.id);
  const state = useHistoryState(skill.id);
  const versions = useQuery({ ...skillVersionsQuery(workspace.id, skill.id), enabled: state.open });
  const changes = useMemo(() => versions.data && ownChanges(versions.data.versions, me.user.id), [versions.data, me.user.id]);
  const thing = aboutSkill(aboutGuide(null), skill);
  const { change, onBack } = useThingHistory<OwnChange>(state, {
    history: { changes: changes ?? null, failed: versions.isError && !versions.data, retry: () => void versions.refetch() },
    empty: "Nothing was changed in it yet.",
    box: (picked) => <AskAboutChange thing={thing} about={thing} onFailed={() => state.show(picked.key)} />,
  });

  const goBack = useMutation({
    mutationFn: (to: { version: number; from: number; at: string; back?: boolean }) => skillsClient().restore(workspace.id, skill.id, to.version),
    onSuccess: (_, to) => {
      state.close();
      toast.success(to.back ? "Put it back" : `Went back to the version of ${momentTitle(to.at, new Date()).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}`, {
        description: "Agents use it from their next start.",
        ...(to.back ? {} : { duration: 10_000, action: { label: "Put it back", onClick: () => goBack.mutate({ version: to.from, from: to.version, at: to.at, back: true }) } }),
      });
    },
    onError: (error) => toast.error("Couldn't go back to it", { description: error.message }),
    onSettled: settle,
  });

  const isNewest = change !== null && change.key === changes?.[0]?.key;
  return children({
    open: state.open,
    toggle: state.open ? state.close : () => state.show(),
    page: change ? (
      <OwnChangePage change={change} onBack={onBack} onClose={state.close} isNewest={isNewest}>
        {skill.canEdit && !isNewest ? (
          <Button variant="outline" loading={goBack.isPending} onClick={() => goBack.mutate({ version: change.version, from: skill.version, at: change.at })}>
            Go back to this version
          </Button>
        ) : null}
      </OwnChangePage>
    ) : null,
  });
}

function OwnChangePage({ change, onBack, onClose, isNewest, children }: { change: OwnChange; onBack?: () => void; onClose: () => void; isNewest: boolean; children: ReactNode }) {
  const page = useRef<HTMLElement>(null);
  useShortcut(page, "escape", onClose);
  return (
    <ShortcutScope className="absolute inset-0 z-10 flex min-h-0 flex-col bg-background">
      <section ref={page} aria-label="Change" className="@container/page flex min-h-0 flex-1 flex-col">
        <div className={cn(TASK_COLUMN)}>
          <ChangeHead change={change} onBack={onBack}>
            {children}
          </ChangeHead>
          <p className="pt-5 text-sm text-muted-foreground">
            {isNewest ? "This is the skill as it is now." : "What it said then can't be shown here. Go back to it to read it: you can put the current one back right after."}
          </p>
        </div>
      </section>
    </ShortcutScope>
  );
}
