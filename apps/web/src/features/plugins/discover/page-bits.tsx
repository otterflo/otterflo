import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { buttonVariants } from "@otterflo/ui/components/button";
import { FoldRow } from "@otterflo/ui/components/fold-row";
import { Input } from "@otterflo/ui/components/input";
import { Alert02Icon, HugeiconsIcon, InformationCircleIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { composing } from "@/lib/composing";
import { at } from "@/lib/links";
import { MissingPage } from "@/features/empty/missing-page";

/* The pieces the pages about plugins share. */

/** An app, an account or a plugin that isn't there. Search doesn't have them, so it leads to the ones that are. */
export function MissingPlugin() {
  return (
    <MissingPage
      action={
        <Link {...at.plugins()} search={{}} className={buttonVariants({ size: "page" })}>
          Go to Plugins
        </Link>
      }
    />
  );
}

/** A line at the end of a page that opens the rest there is to know: "Details", "Who can use it". */
export function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col">
      <FoldRow label={label} open={open} onToggle={() => setOpen(!open)} className="-mx-2 self-start pr-3" />
      {open ? <div className="flex min-w-0 flex-col gap-2 pt-1.5 pb-5">{children}</div> : null}
    </div>
  );
}

/** What stands in the way now, under a page's head: red where it is broken, and at its right the one thing that helps. */
export function Notice({ broken = false, action, children }: { broken?: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-5 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl border border-line-raised py-2.5 pr-3 pl-4">
      <HugeiconsIcon icon={broken ? Alert02Icon : InformationCircleIcon} strokeWidth={1.75} aria-hidden className={cn("size-4 shrink-0", broken ? "text-destructive" : "text-muted-foreground")} />
      <p className="min-w-0 flex-[1_1_240px] text-sm wrap-anywhere">{children}</p>
      {action}
    </div>
  );
}

/** Looks through what the page lists. Escape empties it. */
export function FindField({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (next: string) => void }) {
  return (
    <div className="relative max-w-80 min-w-40 flex-1">
      <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value || composing(event.nativeEvent)) return;
          // For the field only: Escape can also stop an agent.
          event.preventDefault();
          event.stopPropagation();
          onChange("");
        }}
        className="pl-8"
      />
    </div>
  );
}
