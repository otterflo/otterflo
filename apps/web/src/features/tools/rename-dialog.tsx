import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { failureText } from "@/lib/http/failure-text";

interface Renaming {
  /** "Rename this database". */
  title: string;
  /** The name it has. */
  name: string;
  maxLength: number;
  /** Why a name can't be used, or null. */
  problem: (name: string) => string | null;
  onRename: (name: string) => Promise<unknown>;
}

/** A new name for the thing a page is about, from its ···. It waits for the answer, and says in place why a name can't be used. */
export function RenameDialog({ open, onClose, ...renaming }: Renaming & { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[400px]">
        <RenameForm {...renaming} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({ title, name, maxLength, problem, onRename, onClose }: Renaming & { onClose: () => void }) {
  const form = useId();
  const why = useId();
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const next = value.trim();
  const wrong = refused ?? (next === name || !next ? null : problem(next));

  async function rename() {
    if (!next || problem(next)) return;
    if (next === name) return onClose();
    setBusy(true);
    try {
      await onRename(next);
      onClose();
    } catch (error) {
      setRefused(failureText(error, "It couldn’t be renamed. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <form
        id={form}
        noValidate
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void rename();
        }}
      >
        <Input
          aria-label="Name"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          maxLength={maxLength}
          value={value}
          aria-invalid={Boolean(wrong) || undefined}
          aria-describedby={wrong ? why : undefined}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setRefused(null);
            setValue(event.target.value);
          }}
        />
        {wrong ? <FieldError id={why}>{wrong}</FieldError> : null}
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form={form} shortcut="mod+enter" loading={busy} disabled={!next || Boolean(problem(next))}>
          Rename
        </Button>
      </DialogFooter>
    </>
  );
}
