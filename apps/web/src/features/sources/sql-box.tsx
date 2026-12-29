import type { UseMutationResult } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Textarea } from "@otterflo/ui/components/textarea";
import type { QueryResult } from "./api";
import { queryErrorText } from "./errors";

/** A query of the person's own, over the rows that its answer then takes the place of. ⌘↵ runs it, Esc closes it. */
export function SqlBox({ sql, onSql, run, onClose }: { sql: string; onSql: (sql: string) => void; run: UseMutationResult<QueryResult, Error, string>; onClose: () => void }) {
  return (
    <ShortcutScope className="flex shrink-0 flex-col gap-2 border-b border-line-subtle p-3">
      <Textarea
        autoFocus
        value={sql}
        onChange={(event) => onSql(event.target.value)}
        aria-label="SQL"
        aria-invalid={run.isError || undefined}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        rows={4}
        className="max-h-60 min-h-20 font-mono text-xs leading-[18px]"
      />
      {run.isError ? (
        <p role="alert" className="px-0.5 text-xs wrap-anywhere text-destructive">
          {queryErrorText(run.error)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
        <p className="min-w-0 flex-[1_1_260px] text-xs text-muted-foreground">One SELECT that names its columns. Masked ones come back masked, and can’t be compared or sorted.</p>
        <Button variant="ghost" size="sm" shortcut="escape" onClick={onClose}>
          Close
        </Button>
        <Button variant="outline" size="sm" shortcut="mod+enter" loading={run.isPending} disabled={!sql.trim()} onClick={() => run.mutate(sql)}>
          Run
        </Button>
      </div>
    </ShortcutScope>
  );
}
