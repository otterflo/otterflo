import { useId, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Cancel01Icon, HugeiconsIcon, PencilEdit01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ACCENT_CHOICES } from "./brand";
import { ColorRow } from "./color-row";
import { logoPicture } from "./company";
import { keptFindings, valueOf, type FindingsDraft } from "./findings";
import { LogoTile } from "./logo-tile";
import { sourceLine } from "./lookup";
import { doneOnEnter, leaveOnEscape, SETUP_FIELD, SETUP_FIELD_WRONG } from "./setup-parts";
import type { Finding, FindingKind, FindingValue } from "./types";

/** The longest line about a company this page takes. */
const LINE_MOST = 200;

/** Logo at the left over three rows; on a phone it is smaller, with the name beside it and the rest below. */
const GRID = "grid grid-cols-[88px_minmax(0,1fr)] gap-x-4 sm:grid-cols-[148px_minmax(0,1fr)] sm:gap-x-6";

/**
 * What the company looks like: its logo, name, line and colors, as they were found or typed, each to
 * be changed in place. Nothing here is saved until the person continues.
 */
export function CompanyParts({
  findings,
  draft,
  known,
  choose,
  nameProblem,
  addressProblem,
  address,
  lineRef,
  nameRef,
  onNameLeft,
  onContinue,
  onValue,
  onRemove,
  onLogo,
}: {
  findings: readonly Finding[];
  draft: FindingsDraft;
  /** The name shows as text with a pencil. Else it is a field to type in. */
  known: boolean;
  /** No color was found: the first of the ones to choose from counts until another is picked. */
  choose: boolean;
  nameProblem: string | null;
  /** Why the workspace can't have the address that was typed. */
  addressProblem: string | null;
  /** The workspace's address, to change it. */
  address: ReactNode;
  lineRef: Ref<HTMLInputElement>;
  nameRef: Ref<HTMLInputElement>;
  /** Somebody was in the name's field and went on. */
  onNameLeft: () => void;
  /** ⌘↵ in the small window beside the name, which the page's own keys don't reach. */
  onContinue: () => void;
  onValue: (value: FindingValue) => void;
  onRemove: (kind: FindingKind, value?: FindingValue) => void;
  onLogo: (file: File) => void;
}) {
  const kept = keptFindings(findings, draft);
  const name = valueOf(kept, "name");
  const logo = valueOf(kept, "logo");
  const colors = valueOf(kept, "colors")?.colors ?? [];
  const line = valueOf(kept, "description");
  const place = valueOf(kept, "enrichment");
  const short = name?.shortName.trim() || name?.name.trim() || "";
  const foundAt = (kind: FindingKind) => sourceLine(kept.find((finding) => finding.kind === kind)?.source ?? null);

  return (
    <div className={GRID}>
      <LogoTile
        name={short}
        color={colors[0] ?? null}
        picture={logo ? logoPicture(logo) : null}
        found={foundAt("logo")}
        onPick={onLogo}
        onRemove={() => onRemove("logo")}
        className="sm:row-span-4"
      />
      <NameRow
        value={name}
        typed={draft.edits.name !== undefined}
        known={known}
        found={foundAt("name")}
        problem={nameProblem}
        addressProblem={addressProblem}
        address={address}
        inputRef={nameRef}
        onLeave={onNameLeft}
        onContinue={onContinue}
        onChange={onValue}
      />
      <FoundIn line={foundAt("description")} className="max-sm:col-span-2 max-sm:mt-4">
        <span className={cn(SETUP_FIELD, "flex h-[46px] rounded-[11px]")}>
          <input
            ref={lineRef}
            aria-label="What your company does"
            aria-description={foundAt("description") ?? undefined}
            placeholder={`What does ${short && short.length <= 40 ? short : "your company"} do?`}
            maxLength={LINE_MOST}
            value={line?.value ?? ""}
            onChange={(event) => onValue({ kind: "description", value: event.target.value })}
            onKeyDownCapture={leaveOnEscape}
            dir="auto"
            className="h-full min-w-0 flex-1 rounded-[inherit] bg-transparent px-[13px] text-md outline-none placeholder:text-muted-foreground"
          />
        </span>
      </FoundIn>
      <FoundIn line={foundAt("colors")} className="mt-5 max-sm:col-span-2 max-sm:mt-4">
        <ColorRow
          colors={colors}
          choose={choose ? ACCENT_CHOICES[0] : null}
          onChange={(next) => onValue({ kind: "colors", colors: next, accent: next[0]! })}
          onRemove={(index) => {
            const left = colors.filter((_, at) => at !== index);
            onRemove("colors", left.length ? { kind: "colors", colors: left, accent: left[0]! } : undefined);
          }}
        />
      </FoundIn>
      {place ? (
        <div className="flex min-w-0 items-center gap-1 pt-3 text-xs text-muted-foreground max-sm:col-span-2 sm:col-start-2">
          <FoundIn line={foundAt("enrichment")} className="min-w-0 truncate">
            {place.text}
          </FoundIn>
          <Button variant="ghost" size="icon-sm" aria-label="Remove its size and place" onClick={() => onRemove("enrichment")}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Where its parts will be, while the website is read. */
export function CompanyPartsWaiting() {
  const gray = "animate-pulse bg-muted motion-reduce:animate-none";
  return (
    <div aria-hidden className={GRID}>
      <span className={cn(gray, "aspect-square w-full rounded-[20px] sm:row-span-3")} />
      <span className={cn(gray, "my-1 mb-3.5 h-[26px] w-40 max-w-full rounded-lg max-sm:self-center")} />
      <span className={cn(gray, "h-[46px] rounded-[11px] max-sm:col-span-2 max-sm:mt-4")} />
      <span className="mt-5 flex gap-2 max-sm:col-span-2 max-sm:mt-4">
        {Array.from({ length: 4 }, (_, index) => (
          <span key={index} className={cn(gray, "size-[38px] rounded-[11px] max-sm:size-11")} />
        ))}
      </span>
    </div>
  );
}

/** The name: as text with a pencil, or a field for whoever fills it in by hand. The pencil also has the short name and the workspace's address. */
function NameRow({
  value,
  typed,
  known,
  found,
  problem,
  addressProblem,
  address,
  inputRef,
  onLeave,
  onContinue,
  onChange,
}: {
  value: Extract<FindingValue, { kind: "name" }> | null;
  /** By the person, not found. */
  typed: boolean;
  known: boolean;
  found: string | null;
  problem: string | null;
  addressProblem: string | null;
  address: ReactNode;
  inputRef: Ref<HTMLInputElement>;
  onLeave: () => void;
  onContinue: () => void;
  onChange: (value: FindingValue) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const name = value?.name ?? "";
  const shortName = value?.shortName ?? "";
  const long = name.length > 45;
  // While the short name is only the name again, it goes along with it.
  const rename = (next: string) => onChange({ kind: "name", name: next, shortName: shortName === name ? next : shortName });
  const done = (event: KeyboardEvent) => doneOnEnter(event, () => setOpen(false), onContinue);
  const pencil = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={known ? "Change the name and address" : "Short name and address"} className="shrink-0 max-sm:size-11">
            <HugeiconsIcon icon={PencilEdit01Icon} strokeWidth={1.5} className="size-4" />
          </Button>
        }
      />
      {/* The pencil is right behind a name that is known, and at the end of the field of one that is typed. */}
      <PopoverContent align={known ? "start" : "end"} className="w-[340px] max-w-[calc(100vw-32px)] gap-3.5 p-3.5" aria-label="Name and address">
        {known ? (
          <Field className="gap-1.5">
            <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
            <Input id={`${id}-name`} size="lg" autoComplete="organization" maxLength={100} value={name} onChange={(event) => rename(event.target.value)} onKeyDown={done} className="max-sm:h-11 max-sm:text-md" />
          </Field>
        ) : null}
        <Field className="gap-1.5">
          <FieldLabel htmlFor={`${id}-short`}>Short name</FieldLabel>
          <Input
            id={`${id}-short`}
            size="lg"
            autoComplete="off"
            maxLength={64}
            placeholder={name || undefined}
            value={shortName}
            onChange={(event) => onChange({ kind: "name", name, shortName: event.target.value })}
            onKeyDown={done}
            className="max-sm:h-11 max-sm:text-md"
          />
        </Field>
        <Field className="gap-1.5">
          <FieldLabel htmlFor="workspace-address">Address</FieldLabel>
          <div onKeyDown={done}>{address}</div>
        </Field>
      </PopoverContent>
    </Popover>
  );
  const problems = problem || addressProblem ? <FieldError className="pt-1">{problem ?? addressProblem}</FieldError> : null;

  if (known) {
    return (
      <div className="min-w-0 max-sm:self-center sm:mb-2.5">
        <div className="flex min-h-[34px] items-center gap-1.5">
          {/* A long name shows two lines, and all of it in the browser's own tooltip. */}
          <FoundIn line={long ? null : found} className="min-w-0">
            <span
              dir="auto"
              title={long ? name : undefined}
              className={cn("line-clamp-2 text-[26px] leading-8 font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]", !name.trim() && "text-muted-foreground")}
            >
              {name.trim() || "No name"}
            </span>
          </FoundIn>
          {pencil}
        </div>
        {problems}
      </div>
    );
  }
  return (
    <div className="min-w-0 max-sm:self-center sm:mb-2.5">
      <span className={cn(SETUP_FIELD, "flex h-[46px] items-center rounded-[11px] pr-1.5", problem && SETUP_FIELD_WRONG)}>
        <input
          ref={inputRef}
          aria-label="Company name"
          placeholder="Company name"
          autoComplete="organization"
          maxLength={100}
          value={name}
          aria-invalid={problem ? true : undefined}
          // The short name of another name goes with it. One they gave themselves stays.
          onChange={(event) => onChange({ kind: "name", name: event.target.value, shortName: typed ? shortName : "" })}
          onBlur={onLeave}
          onKeyDownCapture={leaveOnEscape}
          dir="auto"
          className="h-full min-w-0 flex-1 rounded-[inherit] bg-transparent pl-[13px] text-md font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground"
        />
        {pencil}
      </span>
      {problems}
    </div>
  );
}

/**
 * Where something was found, when the pointer rests on it. Never while somebody types in it. It is the
 * same element without a line, so that a field in it isn't made anew when one comes.
 */
function FoundIn({ line, className, children }: { line: string | null; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open && line !== null} onOpenChange={(next, { reason }) => setOpen(next && reason !== "trigger-focus")}>
      <TooltipTrigger delay={500} render={<div className={className}>{children}</div>} />
      {line ? <TooltipContent>{line}</TooltipContent> : null}
    </Tooltip>
  );
}
