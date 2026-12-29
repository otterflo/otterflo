import { useEffect, useState, type Ref } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Spinner } from "@otterflo/ui/components/spinner";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import { composing } from "@/lib/composing";
import { readingLine } from "./lookup";
import { DoneMark, leaveOnEscape, SETUP_FIELD, SETUP_FIELD_WRONG, TextButton } from "./setup-parts";
import type { Lookup } from "./types";

const BOX = "flex h-14 items-center gap-3 rounded-[14px] pr-[18px] pl-4";
const WORDS = "min-w-0 flex-1 text-[18px] leading-6 font-medium";

/**
 * The company's website, over everything it says. Enter reads what is typed, and so does the button
 * that comes with a new address. The green mark says that this address was read. Escape means that
 * there is no website, but with a new address in the field it only leaves the field at first.
 */
export function WebsiteField({
  ref,
  value,
  mark,
  unread,
  invalid,
  onChange,
  onRead,
}: {
  ref: Ref<HTMLInputElement>;
  value: string;
  /** What is at its end: it is being read, it was read, or it can be read. */
  mark: "reading" | "read" | "unread" | null;
  /** Somebody typed it, and it wasn't read yet. */
  unread: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
  onRead: () => void;
}) {
  return (
    <div className={cn(SETUP_FIELD, BOX, invalid && SETUP_FIELD_WRONG)}>
      <ColorIcon name="globe" size={20} />
      <input
        ref={ref}
        aria-label="Your company's website"
        aria-describedby="company-website-note"
        aria-invalid={invalid || undefined}
        inputMode="url"
        autoComplete="url"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="go"
        placeholder="acme.example"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.metaKey || event.ctrlKey || composing(event.nativeEvent)) return;
          event.preventDefault();
          onRead();
        }}
        onKeyDownCapture={unread ? leaveOnEscape : undefined}
        className={cn(WORDS, "h-full bg-transparent outline-none placeholder:font-normal placeholder:text-muted-foreground")}
      />
      {mark === "reading" ? (
        <span className="flex size-[22px] shrink-0 items-center justify-center text-muted-foreground">
          <Spinner variant="current" className="size-4.5" />
        </span>
      ) : mark === "read" ? (
        <DoneMark />
      ) : mark === "unread" ? (
        <KeyTooltip keys="enter">
          <Button variant="secondary" onClick={onRead} className="-mr-1.5 max-sm:-mr-3 max-sm:h-11">
            Look it up
          </Button>
        </KeyTooltip>
      ) : null}
    </div>
  );
}

/** The same once the company is made from it: one website makes one company, so it can't be changed anymore. */
export function WebsiteRead({ website }: { website: string | null }) {
  return (
    <div className={cn(BOX, "border border-transparent bg-muted")}>
      <ColorIcon name="globe" size={20} />
      <span {...CUT} className={cn(WORDS, "truncate", !website && "font-normal text-muted-foreground")}>
        {website ?? "No website"}
      </span>
      {website ? <DoneMark /> : null}
    </div>
  );
}

/** After this long the person needn't wait for the website anymore. */
const LONG_MS = 10_000;

/** Whether this lookup has been running for a while in front of the person. */
function useSlow(lookupId: string | null): boolean {
  const [slow, setSlow] = useState<string | null>(null);
  useEffect(() => {
    if (!lookupId) return;
    const timer = setTimeout(() => setSlow(lookupId), LONG_MS);
    return () => clearTimeout(timer);
  }, [lookupId]);
  return lookupId !== null && slow === lookupId;
}

/** One quiet line under the field, in a place that is always kept: what is going on, what went wrong, and the other way to go on. */
export function WebsiteNote({
  reading,
  mine,
  problem,
  reason,
  onAgain,
  onMine,
  toggle,
}: {
  /** The lookup, while it runs. */
  reading: Lookup | null;
  /** They are filling it in meanwhile. */
  mine: boolean;
  /** Why what they typed isn't a website, or couldn't be read. */
  problem: string | null;
  /** Why there is something to fill in. */
  reason: string | null;
  /** Reads the same website again. */
  onAgain?: () => void;
  /** Fills it in while it is still being read. */
  onMine?: () => void;
  /** Without a website, or back to what it said. `hidden`: it shows once the field is pointed at or typed in. */
  toggle: { label: string; onClick: () => void; hidden: boolean } | null;
}) {
  const slow = useSlow(reading?.id ?? null);
  return (
    <div
      id="company-website-note"
      className={cn("flex min-h-6 flex-wrap items-center gap-x-1.5 px-1 py-1 text-xs leading-4 text-muted-foreground max-sm:gap-y-1", (problem || reason) && "pb-2.5")}
    >
      {problem ? (
        <span role="alert" className="text-destructive">
          {problem}
        </span>
      ) : reading ? (
        <span role="status">{mine ? "Still reading. It only fills in what you leave empty." : slow ? "Taking longer than usual." : readingLine(reading)}</span>
      ) : reason ? (
        <span role="status">{reason}</span>
      ) : null}
      {slow && !mine && !problem && onMine ? <TextButton onClick={onMine}>You can fill it in yourself</TextButton> : null}
      {onAgain ? <TextButton onClick={onAgain}>Try again</TextButton> : null}
      {toggle ? (
        <TextButton
          shortcut="escape"
          onClick={toggle.onClick}
          className={cn(
            "ml-auto font-normal text-muted-foreground hover:text-foreground focus-visible:text-foreground",
            toggle.hidden && "opacity-0 transition-[opacity,color] group-focus-within/website:opacity-100 group-hover/website:opacity-100 focus-visible:opacity-100",
          )}
        >
          {toggle.label}
        </TextButton>
      ) : null}
    </div>
  );
}
