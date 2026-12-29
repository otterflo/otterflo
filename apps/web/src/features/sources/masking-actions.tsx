import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { usePageKey } from "@/lib/page-keys";
import { rulesQuery, usePatchRules, type Audience, type Level, type Source } from "./api";
import { queryErrorText } from "./errors";
import { maskingDraft, useAskBeforeClosing, useMaskingDraft } from "./masking-draft";
import { tableLabel } from "./recommended";
import { changeCount, clashes, MASK_LABELS, rebase, startedFrom, toPatch, withoutCells, type Clash, type RulesDraft } from "./rules";
import { LEVEL_LABELS } from "./source-bits";

const changesOf = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "change" : "changes"}`;

/**
 * Saves what is unsaved. The rules are read once more first: where someone else saved another value for a cell
 * that was changed here too, the person decides whose counts, and nothing is saved until they did.
 */
function useSaveMasking(source: Source) {
  const queryClient = useQueryClient();
  const patch = usePatchRules(source.id);
  const [reading, setReading] = useState(false);
  const [twice, setTwice] = useState<{ cells: Clash[]; audiences: readonly Audience[] } | null>(null);

  async function send(changes: RulesDraft) {
    try {
      const rules = changeCount(changes) > 0 ? await patch.mutateAsync(toPatch(changes)) : await queryClient.fetchQuery(rulesQuery(source.id));
      // What was changed while this was on its way stays unsaved, and starts from what was just saved.
      const { changes: now, from } = maskingDraft.get(source.id);
      const rest = rebase(now, rules);
      const older = Object.fromEntries(Object.entries(from).filter(([key]) => !(key in changes)));
      maskingDraft.putBack(source.id, { changes: rest, from: startedFrom(rest, older, rules) });
      setTwice(null);
      toast.success("Masking saved");
    } catch (error) {
      toast.error("Masking isn’t saved", { description: queryErrorText(error) });
    }
  }

  async function save() {
    setReading(true);
    try {
      const rules = await queryClient.fetchQuery({ ...rulesQuery(source.id), staleTime: 0 });
      const { changes, from } = maskingDraft.get(source.id);
      const current = rebase(changes, rules);
      const cells = clashes(current, from, rules);
      if (cells.length) setTwice({ cells, audiences: rules.audiences });
      else await send(current);
    } catch (error) {
      toast.error("Masking isn’t saved", { description: queryErrorText(error) });
    } finally {
      setReading(false);
    }
  }

  return {
    save,
    saving: reading || patch.isPending,
    twice,
    /** Whose values count for the cells both changed. The other changes are saved either way. */
    settle: async (whose: "mine" | "theirs") => {
      if (!twice) return;
      const { changes, from } = maskingDraft.get(source.id);
      const settled = whose === "mine" ? changes : withoutCells(changes, twice.cells);
      if (whose === "theirs") maskingDraft.putBack(source.id, { changes: settled, from });
      await send(settled);
    },
    cancel: () => setTwice(null),
  };
}

/** In the top row of a database's page, on every tab, while masking has changes that aren't saved. */
export function MaskingActions({ source }: { source: Source }) {
  const unsaved = useMaskingDraft(source.id);
  const count = changeCount(unsaved.changes);
  const { save, saving, twice, settle, cancel } = useSaveMasking(source);
  useAskBeforeClosing(count > 0);
  const escape = usePageKey("escape");
  const saveKey = usePageKey("mod+s");

  function discard() {
    maskingDraft.discard(source.id);
    toast(`Discarded ${changesOf(count)}`, { action: { label: "Undo", onClick: () => maskingDraft.putBack(source.id, unsaved) } });
  }

  return (
    <>
      {count > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5 pr-1">
          <span role="status" className="pr-1 text-xs whitespace-nowrap text-muted-foreground group-data-[tight~=time]/page-header:sr-only">
            {changesOf(count)} not saved
          </span>
          <Button variant="ghost" size="sm" shortcut={escape} disabled={saving} onClick={discard}>
            Discard
          </Button>
          <Button size="sm" shortcut={saveKey} loading={saving} onClick={() => void save()}>
            Save masking
          </Button>
        </div>
      ) : null}
      <Dialog open={twice !== null} onOpenChange={(open) => !open && cancel()}>
        <DialogContent className="sm:max-w-[520px]">{twice ? <Twice {...twice} saving={saving} onSettle={(whose) => void settle(whose)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

/** A level or a mask, in words. */
const valueWords = (value: Clash["yours"]): string => (value in LEVEL_LABELS ? LEVEL_LABELS[value as Level] : MASK_LABELS[value as keyof typeof MASK_LABELS]);

function Twice({ cells, audiences, saving, onSettle }: { cells: readonly Clash[]; audiences: readonly Audience[]; saving: boolean; onSettle: (whose: "mine" | "theirs") => void }) {
  const forWhom = ({ part }: Clash) => (part === "mask" ? "how it is masked" : `for ${part.audienceId === null ? "everyone else" : (audiences.find(({ id }) => id === part.audienceId)?.name ?? "an audience")}`);
  return (
    <>
      <DialogHeader>
        <DialogTitle>Someone else changed {cells.length === 1 ? "one of these rules" : `${cells.length.toLocaleString("en-US")} of these rules`} too</DialogTitle>
        <DialogDescription>They saved something else while you were at it. Your other changes are saved either way.</DialogDescription>
      </DialogHeader>
      <ul className="-mx-1 flex max-h-72 flex-col overflow-y-auto px-1">
        {cells.map((cell) => (
          <li key={JSON.stringify([cell.schema, cell.table, cell.column, cell.part])} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-line-subtle py-2 first:border-t-0">
            <span className="min-w-0 flex-[1_1_200px] text-sm wrap-anywhere">
              {tableLabel(cell.schema, cell.table)}.{cell.column} <span className="text-muted-foreground">{forWhom(cell)}</span>
            </span>
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              Theirs: <span className="text-foreground">{valueWords(cell.theirs)}</span>
            </span>
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              Yours: <span className="text-foreground">{valueWords(cell.yours)}</span>
            </span>
          </li>
        ))}
      </ul>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button variant="outline" disabled={saving} onClick={() => onSettle("theirs")}>
          Leave theirs
        </Button>
        <Button loading={saving} onClick={() => onSettle("mine")}>
          Use mine
        </Button>
      </DialogFooter>
    </>
  );
}
