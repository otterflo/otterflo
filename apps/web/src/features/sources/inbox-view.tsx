import { useQueryClient } from "@tanstack/react-query";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { MainAnswer, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { queryErrorText } from "./errors";
import { newColumnsApi, newColumnsKeys, newColumnsSummary, type NewColumn, type NewColumnsRow } from "./new-columns";
import { tableLabel } from "./recommended";
import { LEVEL_LABELS, LevelIcon } from "./source-bits";

/** The most columns the page lists. The database's rules have every one. */
const SHOWN = 8;

/*
 * A database has columns it didn't have before: which, and who sees each as it stands. Done (⌘↵) leaves
 * the rules as they are. The rules themselves are a step away, with only these columns in them.
 */
export function NewColumnsView({ item: { notice }, line, onAnswered }: InboxViewProps<NewColumnsRow>) {
  const { workspace } = useActiveWorkspace();
  const client = useQueryClient();
  const { answer, state } = useAnswer(onAnswered);
  const shown = notice.columns.slice(0, SHOWN);
  const more = notice.counts.columns - shown.length;
  const done = () =>
    void answer("done", () => newColumnsApi.markDone(workspace.id, [notice.id]), {
      failed: "Couldn't mark it done",
      why: queryErrorText,
      settled: () => void client.invalidateQueries({ queryKey: newColumnsKeys.all(workspace.id) }),
    });

  return (
    <ItemBody title={line.title} detail={newColumnsSummary(notice)}>
      <ItemSheet>
        <ul aria-label="New columns" className="-my-2 flex flex-col divide-y divide-line-subtle">
          {shown.map((column) => (
            <Column key={`${column.schema}.${column.table}.${column.column}`} column={column} />
          ))}
          {more > 0 ? <li className="py-2 text-sm text-muted-foreground">And {more.toLocaleString("en-US")} more</li> : null}
        </ul>
        <ItemFooter note={notice.policy === "hidden" ? "Nobody sees them until you set them." : "Set by their names. Change any of them in the rules."}>
          <MainAnswer {...state("done")} onClick={done}>
            Done
          </MainAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}

function Column({ column: { schema, table, column, type, level, reason } }: { column: NewColumn }) {
  const why = reason ?? (level === "visible" ? "Nothing personal in its name" : null);
  return (
    <li className="flex min-w-0 items-baseline gap-3 py-2">
      <div className="min-w-0 flex-1 wrap-anywhere">
        <span className="text-sm text-foreground">
          <span className="text-muted-foreground">{tableLabel(schema, table)}.</span>
          {column}
        </span>{" "}
        <span className="text-xs text-muted-foreground">{type}</span>
        {why ? <p className="text-xs text-muted-foreground">{why}</p> : null}
      </div>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-foreground">
        <LevelIcon level={level} className="text-muted-foreground" />
        {LEVEL_LABELS[level]}
      </span>
    </li>
  );
}
