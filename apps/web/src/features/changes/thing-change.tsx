import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { AskHere } from "@otterflo/ui/components/ask-here";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowLeft01Icon, Undo02Icon, HistoryIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { About } from "@/features/chats/beside/about";
import { useAskHere } from "@/features/chats/beside/use-ask-here";
import { AboutLine } from "@/features/chats/box-chips";
import { useNow } from "@/features/chats/use-now";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { momentTitle } from "@/lib/time";
import { ChangeFace, type ThingChange } from "./thing-history";

/*
 * The two things every History has around a change that is picked: what stands on top of it on the
 * page, and the line to ask about it under the list.
 */

/** On top of the change a page shows: what it was, who and when, and beside it what can be done about it. */
export function ChangeHead({
  change,
  title = change.title,
  note,
  onBack,
  className,
  children,
}: {
  change: Pick<ThingChange, "by" | "at" | "title">;
  /** When it is known more exactly than `change.title`. */
  title?: string;
  /** More about who made it: "on Alex's Mac". */
  note?: string | null;
  /** Back to the list, where that isn't beside the page. */
  onBack?: () => void;
  className?: string;
  /** Its buttons: `UndoButton`, "Go back to this version". */
  children?: ReactNode;
}) {
  const now = new Date(useNow(60_000));
  const back = useRef<HTMLButtonElement>(null);
  const hasList = onBack === undefined;
  // The list went away with the cursor in it.
  useEffect(() => {
    if (!hasList) back.current?.focus({ preventScroll: true });
  }, [hasList]);
  return (
    <header className={cn("flex min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2.5 border-b border-border py-3.5", className)}>
      {onBack ? <HeaderButton ref={back} label="All changes" icon={ArrowLeft01Icon} onClick={onBack} /> : null}
      <ChangeFace by={change.by} />
      <div className="flex min-w-44 flex-1 flex-col">
        <h2 dir="auto" className="line-clamp-2 text-[15px] leading-5 font-semibold wrap-anywhere">
          {title}
        </h2>
        <p className="truncate text-[12px] leading-4 text-muted-foreground">
          <bdi>{change.by.text}</bdi> · {momentTitle(change.at, now)}
          {note ? (
            <>
              {" · "}
              <bdi>{note}</bdi>
            </>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 empty:hidden">{children}</div>
    </header>
  );
}

/** "Undo just this", the same wherever a change can be undone. */
export function UndoButton({ children = "Undo just this", ...button }: ComponentProps<typeof Button>) {
  return (
    <Button variant="outline" {...button}>
      <HugeiconsIcon icon={Undo02Icon} strokeWidth={1.75} />
      {children}
    </Button>
  );
}

/** What someone typed about a thing and didn't send yet, by the person and the thing's id: the list goes away, the words don't. */
const typed = new Map<string, string>();

const clock = <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} className="size-3.5" />;

/**
 * The line under the list: a question about the change that is picked. It goes to the chat, which takes
 * its place back for it, as if it was typed there.
 */
export function AskAboutChange({
  about,
  thing,
  chatId,
  focusId,
  onFailed,
}: {
  /** The change. */
  about: About;
  /** What the question is about once × took the change off: the file, the design. */
  thing: About;
  /** The chat that asked for the change, when it is the reader's own. It is asked when no chat is on screen. */
  chatId?: string | null;
  /** The folder a new chat works in. */
  focusId?: string | null;
  /** The question couldn't go, and the chat has its place back: show the list again. Its words are still there. */
  onFailed: () => void;
}) {
  const ask = useAskHere();
  const { workspace, me } = useActiveWorkspace();
  const kept = `${me.user.id} ${thing.id}`;
  const [words, setWords] = useState(() => typed.get(kept) ?? "");
  const [sending, setSending] = useState(false);
  // Taken off one after the other, as in the chat's own box: the change, then the thing.
  const [off, setOff] = useState<{ change: string; both: boolean } | null>(null);
  const change = JSON.stringify([about.id, about.parts, about.label]);
  const now = off?.change !== change ? about : off.both ? null : thing;

  async function send() {
    setSending(true);
    try {
      await ask({ text: words.trim(), about: now ?? undefined, chatId, ...(focusId ? { focusId } : {}) });
      typed.delete(kept);
    } catch (error) {
      toast.error("Your question didn't go out", { description: error instanceof Error ? error.message : undefined });
      onFailed();
    }
  }

  return (
    <div className="@container/composer flex flex-col rounded-[20px] border border-line-raised bg-card focus-within:border-border-focus">
      {now ? (
        <div className="px-2 pt-2.5">
          <AboutLine about={now === about ? { ...about, icon: about.icon ?? clock } : now} workspaceId={workspace.id} onClear={() => setOff({ change, both: now !== about })} />
        </div>
      ) : null}
      <AskHere
        value={words}
        onChange={(next) => {
          if (next) typed.set(kept, next);
          else typed.delete(kept);
          setWords(next);
        }}
        onSend={() => void send()}
        sending={sending}
        placeholder={(now === about ? about.placeholder : now?.placeholder) ?? (now === about ? "Ask about this change" : "Ask about it")}
        label="Ask"
        className="max-w-none rounded-[20px] border-0 bg-transparent shadow-none"
      />
    </div>
  );
}
