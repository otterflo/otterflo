import { useContext, useState, type ReactNode } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { errorMessage } from "@/features/tasks/api";
import { useGivenRecordActions, useLiveRecordActions, type RecordActions } from "./record-actions";
import { RecordCard } from "./record-card";
import type { PluginRecord, RecordSet, SingleRecord } from "./record-parse";
import { fileName, recordMarkdown, recordsCsv, recordTask, rowTask } from "./record-snapshot";
import { recordStateKey, useRecordState } from "./record-state";
import { RecordTable } from "./record-table";

/*
 * A `record` block in an answer, drawn as its card (./record-card.tsx, ./record-table.tsx) with
 * its actions (./record-actions.ts) and what it has become (./record-state.ts). Outside a
 * workspace (a shared chat's public view) the card shows without Save and Make a task.
 */

export interface RecordBlockProps {
  record: PluginRecord;
  /** The block's text as the agent wrote it: names its saved state. */
  text: string;
  renderBody: (markdown: string) => ReactNode;
  now?: Date;
  /** A set's rows open at first (the gallery's). */
  openRows?: readonly number[];
}

export function RecordBlock(props: RecordBlockProps) {
  const given = useGivenRecordActions();
  const active = useContext(ActiveWorkspaceContext);
  if (given) return <WithActions {...props} actions={given} />;
  if (active) return <LiveRecordBlock {...props} />;
  return <WithActions {...props} actions={null} />;
}

function LiveRecordBlock(props: RecordBlockProps) {
  const actions = useLiveRecordActions();
  return <WithActions {...props} actions={actions} />;
}

const NO_SCOPE = { workspaceId: "none", chatId: null };

function WithActions({ record, text, renderBody, now, openRows, actions }: RecordBlockProps & { actions: RecordActions | null }) {
  const [state, setState] = useRecordState(recordStateKey(actions?.scope ?? NO_SCOPE, text));
  const [saving, setSaving] = useState(false);
  const [makingTasks, setMakingTasks] = useState(false);
  const saved = state.file ?? null;
  const saveFile = actions?.saveFile;

  const save = saveFile
    ? async () => {
        if (saving) return;
        setSaving(true);
        try {
          const savedAt = new Date();
          const file =
            record.shape === "one"
              ? await saveFile({ name: fileName(record.title, "md"), text: recordMarkdown(record, savedAt), mediaType: "text/markdown" })
              : await saveFile({ name: fileName(record.title, "csv"), text: recordsCsv(record), mediaType: "text/csv" });
          setState((previous) => ({ ...previous, file }));
          toast.success(`Saved to ${file.path}`, { action: actions ? { label: "Open", onClick: () => actions.openFile(file) } : undefined });
        } catch (error) {
          toast.error(`Couldn't save “${record.title}”`, { description: errorMessage(error) });
        } finally {
          setSaving(false);
        }
      }
    : null;

  if (record.shape === "one") {
    const one: SingleRecord = record;
    return (
      <RecordCard
        record={one}
        saved={saved}
        now={now}
        renderBody={renderBody}
        actions={
          actions
            ? {
                onSave: save,
                onOpenSaved: actions.openFile,
                onMakeTask: actions.makeTask ? () => actions.makeTask?.(recordTask(one, new Date())) : null,
                saving,
              }
            : null
        }
      />
    );
  }

  const set: RecordSet = record;
  const makeTasks = actions?.makeTasks;
  return (
    <RecordTable
      set={set}
      saved={saved}
      renderBody={renderBody}
      openRows={openRows}
      actions={
        actions
          ? {
              onSave: save,
              onOpenSaved: actions.openFile,
              makeTasks: makeTasks
                ? {
                    team: makeTasks.team,
                    run: () => {
                      if (makingTasks) return;
                      setMakingTasks(true);
                      const at = new Date();
                      void makeTasks
                        .run(set.rows.map((row) => rowTask(set, row, at)))
                        .then((keys) => {
                          if (!keys.length) return;
                          setState((previous) => ({ ...previous, tasks: keys }));
                          toast.success(`Made ${keys.length === 1 ? "1 task" : `${keys.length} tasks`} in ${makeTasks.team}`, { description: keys.join(", ") });
                        })
                        .finally(() => setMakingTasks(false));
                    },
                  }
                : null,
              saving,
              makingTasks,
              tasks: state.tasks ?? [],
              taskLink: actions.taskLink,
            }
          : null
      }
    />
  );
}
