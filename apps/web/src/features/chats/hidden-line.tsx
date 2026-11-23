import { HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";

/**
 * A part of a shared chat the reader can't see (contracts/chat-sharing.md, "Hidden parts"): an
 * agent's message or an approval card, with the folders it drew on. An interim line until the
 * hidden states have their own board; it never shows the part's content.
 */
export function HiddenLine({ sources }: { sources: readonly string[] | undefined }) {
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      Hidden{sources?.length ? `: used ${sources.join(", ")}` : ""}
    </p>
  );
}
