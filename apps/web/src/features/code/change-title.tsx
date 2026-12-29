import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { composing } from "@otterflo/ui/lib/composing";
import { growWithWords } from "@otterflo/ui/lib/grow-field";
import { cn } from "@otterflo/ui/lib/utils";
import { errorText } from "@/features/github/pull/api";
import { usePullScope, useSetPage } from "@/features/github/pull/context";

/** GitHub takes no longer one. */
const LONGEST = 256;

/**
 * A change's one name: here, in the header, in the side panel, on its chip and on GitHub. Who may change
 * it clicks it, or takes "Edit title" from the menu: ↵ saves, Esc leaves it as it was.
 */
export function ChangeTitle({ number, editing, onEditing, actions }: { number: number | null; editing: boolean; onEditing: (editing: boolean) => void; actions?: ReactNode }) {
  const { page } = usePullScope();
  const mayEdit = Boolean(page.viewer.can.edit?.allowed);
  return (
    // The title keeps the top of its line and what is under it its place, though the button is taller than a line of it.
    // It takes a second line of its own before the button goes under it.
    <PageTitle actions={actions} className={cn("items-start [&>:first-child]:basis-64", actions && "min-h-8 [&>:last-child]:-mb-1")}>
      {editing && mayEdit ? (
        <TitleField onDone={() => onEditing(false)} />
      ) : (
        <span className={cn(mayEdit && "cursor-text")} onClick={mayEdit ? () => onEditing(true) : undefined}>
          {page.title}
          {number === null ? null : <span className="font-normal text-muted-foreground"> #{number}</span>}
        </span>
      )}
    </PageTitle>
  );
}

function TitleField({ onDone }: { onDone: () => void }) {
  const { api, where, page } = usePullScope();
  const setPage = useSetPage();
  const field = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState(page.title);
  const save = useMutation({
    mutationFn: (next: string) => api.update(where.mountId, where.number, { title: next }),
    onSuccess: (next) => {
      setPage(next);
      onDone();
    },
    onError: (error) => toast.error(errorText(error)),
  });
  useLayoutEffect(() => (field.current ? growWithWords(field.current) : undefined), [title]);
  useLayoutEffect(() => field.current?.select(), []);
  const done = () => {
    if (save.isPending) return;
    const next = title.replace(/\s+/g, " ").trim();
    if (next && next !== page.title) save.mutate(next);
    else onDone();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.key !== "Enter" && event.key !== "Escape") || composing(event.nativeEvent)) return;
    // The field's own, before the page hears them: ⌘↵ would press its button.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter") done();
    else onDone();
  };
  return (
    <textarea
      ref={field}
      autoFocus
      rows={1}
      aria-label="Title"
      value={title}
      maxLength={LONGEST}
      readOnly={save.isPending}
      onChange={(event) => setTitle(event.target.value)}
      onKeyDownCapture={onKeyDown}
      onBlur={done}
      className="block field-sizing-content w-full max-w-full min-w-40 resize-none bg-transparent text-foreground outline-none"
    />
  );
}
