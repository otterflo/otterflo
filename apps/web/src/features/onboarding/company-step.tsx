import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Spinner } from "@otterflo/ui/components/spinner";
import { TeamSquare } from "@otterflo/ui/components/team-square";
import {
  ArrowRight02Icon,
  Briefcase01Icon,
  Building03Icon,
  Cancel01Icon,
  Database01Icon,
  Globe02Icon,
  HugeiconsIcon,
  Image01Icon,
  PaintBoardIcon,
  PencilEdit02Icon,
  Tick02Icon,
  TextAlignLeftIcon,
  TextIcon,
  Upload01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { isEditableTarget, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { BrandAvatar, normalizeHex } from "./brand";
import { BUSINESS_TYPES, businessTypeLabel, teamsFor } from "./business-types";
import { logoFileProblem, logoFromFile } from "./company";
import { websiteDomain, websiteProblem } from "./email";
import {
  confirmLabel,
  editFinding,
  isEdited,
  isRemoved,
  removeFinding,
  revertEdit,
  shownValue,
  undoLastRemove,
  undoRemove,
  type FindingsDraft,
} from "./findings";
import { DashedArrow, HeadingChip, SourceChip, StepFooter, StepHeading } from "./frame";
import { lookupSummary, pagePath } from "./lookup";
import { LookupChecklist } from "./lookup-checklist";
import type { BusinessType, Finding, FindingKind, FindingSource, FindingValue, Lookup } from "./types";

const CARDS: Record<FindingKind, { label: string; icon: IconSvgElement; wide: boolean }> = {
  name: { label: "Name", icon: TextIcon, wide: false },
  logo: { label: "Logo", icon: Image01Icon, wide: false },
  colours: { label: "Brand colours", icon: PaintBoardIcon, wide: false },
  business_type: { label: "Business type", icon: Briefcase01Icon, wide: false },
  description: { label: "What you do", icon: TextAlignLeftIcon, wide: true },
  enrichment: { label: "Size and place", icon: Building03Icon, wide: true },
};

/**
 * W55, "We set up Fernway": each finding as a card with where it came from. The person edits or
 * removes any of them (Undo, or ⌘Z, brings one back) before confirming; nothing is applied until
 * then. "Start blank" leaves the findings for the plain form.
 */
export function CompanyStep({
  lookup,
  findings,
  draft,
  onDraftChange,
  onConfirm,
  onStartBlank,
  onOtherWebsite,
  busy,
  error,
  address,
  addressBlocked = false,
}: {
  /** The workspace's address field (W91c). */
  address?: ReactNode;
  addressBlocked?: boolean;
  lookup: Lookup;
  findings: readonly Finding[];
  draft: FindingsDraft;
  onDraftChange: (draft: FindingsDraft) => void;
  onConfirm: () => void;
  onStartBlank: () => void;
  onOtherWebsite: (website: string) => Promise<void>;
  busy: boolean;
  error: string | null;
}) {
  const ready = lookup.status === "done" && lookup.findings !== null;
  const [otherSite, setOtherSite] = useState<string | null>(null);

  // ⌘Z brings back the finding removed last, unless the person is typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableTarget(event.target) || !matchesShortcut(event, "mod+z") || draft.removed.length === 0) return;
      event.preventDefault();
      onDraftChange(undoLastRemove(draft));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [draft, onDraftChange]);

  const domain = lookup.domain ?? "your site";
  const name = findings.find((finding) => finding.kind === "name");
  const shortName = name && !isRemoved(draft, "name") ? (shownValue(draft, name) as Extract<FindingValue, { kind: "name" }>).shortName : null;
  const logo = findings.find((finding) => finding.kind === "logo");
  const logoUrl = logo && !isRemoved(draft, "logo") ? (shownValue(draft, logo) as Extract<FindingValue, { kind: "logo" }>).previewUrl : null;
  const colours = findings.find((finding) => finding.kind === "colours");
  const accent = colours && !isRemoved(draft, "colours") ? (shownValue(draft, colours) as Extract<FindingValue, { kind: "colours" }>).accent : null;
  const descriptionPages = lookup.findings?.pages.map((page) => pagePath(page.url)) ?? [];

  return (
    <>
      <StepHeading
        title={ready && shortName ? `We set up ${shortName}` : `Reading ${domain}`}
        subtitle={ready ? `From ${domain}. Edit or remove anything before you confirm.` : "What it finds shows here in a moment."}
        chip={
          ready ? (
            <HeadingChip icon={Tick02Icon} iconClassName="text-success">
              {lookupSummary(lookup)}
            </HeadingChip>
          ) : (
            <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-agent-tint px-2 text-xs text-agent-foreground">
              <Spinner className="size-3" />
              {lookupSummary(lookup)}
            </span>
          )
        }
      />

      {ready ? (
        <div className="flex flex-wrap gap-3">
          {findings.map((finding) => (
            <FindingCard
              key={finding.kind}
              finding={finding}
              draft={draft}
              brand={{ name: shortName ?? domain, logoUrl, accent }}
              pages={descriptionPages}
              onEdit={(value) => onDraftChange(editFinding(draft, finding, value))}
              onRemove={() => onDraftChange(removeFinding(draft, finding.kind))}
              onUndo={() => onDraftChange(isRemoved(draft, finding.kind) ? undoRemove(draft, finding.kind) : revertEdit(draft, finding.kind))}
            />
          ))}
        </div>
      ) : (
        <LookupChecklist lookup={lookup} domain={domain} />
      )}

      {ready && address ? (
        <div className="flex items-center gap-4 rounded-xl border border-border px-3.5 py-3 max-sm:flex-col max-sm:items-stretch max-sm:gap-2">
          <label htmlFor="workspace-address" className="w-30 shrink-0 text-sm font-medium">
            Address
          </label>
          {address}
        </div>
      ) : null}

      {otherSite !== null ? (
        <OtherWebsite
          value={otherSite}
          onChange={setOtherSite}
          onCancel={() => setOtherSite(null)}
          onSubmit={async (website) => {
            await onOtherWebsite(website);
            setOtherSite(null);
          }}
        />
      ) : null}

      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      <StepFooter
        icon={Globe02Icon}
        note={
          <>
            Wrong company?
            <button type="button" onClick={() => setOtherSite("")} className="font-medium text-link outline-none hover:underline focus-visible:underline">
              Use another website
            </button>
          </>
        }
      >
        <Button variant="ghost" size="lg" shortcut="escape" disabled={busy} onClick={onStartBlank}>
          Start blank
        </Button>
        <Button size="lg" shortcut="mod+enter" disabled={!ready || addressBlocked} loading={busy} onClick={onConfirm}>
          {confirmLabel(findings, draft)}
        </Button>
      </StepFooter>
    </>
  );
}

function OtherWebsite({
  value,
  onChange,
  onCancel,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: (website: string) => Promise<void>;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      noValidate
      className="flex flex-col gap-1.5 rounded-xl border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const issue = websiteProblem(value);
        if (issue) return setProblem(issue);
        setBusy(true);
        void onSubmit(websiteDomain(value)!)
          .catch((error: unknown) => setProblem(error instanceof Error ? error.message : "Couldn't read that site."))
          .finally(() => setBusy(false));
      }}
    >
      <div className="flex items-center gap-2">
        <HugeiconsIcon icon={Globe02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          autoFocus
          aria-label="Your company's website"
          placeholder="fernway.com"
          value={value}
          aria-invalid={problem ? true : undefined}
          onChange={(event) => {
            onChange(event.target.value);
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              onCancel();
            }
          }}
        />
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="outline" loading={busy}>
          Read it
          <Kbd variant="quiet" size="sm">
            ↵
          </Kbd>
        </Button>
      </div>
      {problem ? <FieldError>{problem}</FieldError> : null}
    </form>
  );
}

/** Where a finding came from, as a chip: the page's path, the logo, the domain or enrichment. */
function Source({ source, pages }: { source: FindingSource; pages?: readonly string[] }) {
  if (source.kind === "enrichment") return <SourceChip icon={Database01Icon}>Enrichment</SourceChip>;
  if (pages && pages.length > 0) return <SourceChip>{pages.join(", ")}</SourceChip>;
  const url = "url" in source ? source.url : undefined;
  const label = source.kind === "logo" ? "logo" : url ? pagePath(url) : "domain";
  return (
    <span title={"signal" in source && source.signal ? source.signal : undefined}>
      <SourceChip>{label}</SourceChip>
    </span>
  );
}

function FindingCard({
  finding,
  draft,
  brand,
  pages,
  onEdit,
  onRemove,
  onUndo,
}: {
  finding: Finding;
  draft: FindingsDraft;
  brand: { name: string; logoUrl: string | null; accent: string | null };
  pages: readonly string[];
  onEdit: (value: FindingValue) => void;
  onRemove: () => void;
  onUndo: () => void;
}) {
  const meta = CARDS[finding.kind];
  const [editing, setEditing] = useState(false);
  const value = shownValue(draft, finding);
  const width = meta.wide ? "w-full" : "w-full sm:w-[calc(50%-6px)]";
  const source = <Source source={finding.source} pages={finding.kind === "description" ? pages : undefined} />;

  if (isRemoved(draft, finding.kind)) {
    return (
      <div className={cn("flex h-10 min-w-0 shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-border-focus bg-sidebar pr-3 pl-3.5", width)}>
        <HugeiconsIcon icon={meta.icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-xs font-medium text-muted-foreground">{meta.label}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground line-through">{summary(value)}</span>
        <span className="flex-1" />
        {meta.wide ? source : null}
        <span className="shrink-0 text-xs text-muted-foreground">Removed</span>
        <button type="button" onClick={onUndo} className="shrink-0 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          Undo
        </button>
      </div>
    );
  }

  const pencil = finding.kind === "name" || finding.kind === "colours" || finding.kind === "business_type";
  return (
    <section aria-label={meta.label} className={cn("flex min-w-0 shrink-0 flex-col gap-2.5 rounded-xl border border-border pt-3 pr-3 pb-3.5 pl-3.5", width)}>
      <div className="flex h-6 shrink-0 items-center gap-1.5">
        <HugeiconsIcon icon={meta.icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="truncate text-xs font-medium text-muted-foreground">{meta.label}</h2>
        {isEdited(draft, finding.kind) ? (
          <button type="button" onClick={onUndo} className="shrink-0 text-2xs text-link outline-none hover:underline focus-visible:underline">
            Edited · Undo
          </button>
        ) : null}
        <span className="flex-1" />
        {source}
        {pencil ? (
          <Button variant="ghost" size="icon-sm" aria-label={`Edit ${meta.label.toLowerCase()}`} aria-pressed={editing} onClick={() => setEditing((open) => !open)}>
            <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.75} />
          </Button>
        ) : finding.kind === "logo" ? (
          <LogoUpload onPicked={onEdit} />
        ) : null}
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${meta.label.toLowerCase()}`} onClick={onRemove}>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
        </Button>
      </div>
      <FindingBody value={value} editing={editing} brand={brand} onEdit={onEdit} onDone={() => setEditing(false)} />
    </section>
  );
}

/** The upload button on the logo card: a dropped file replaces the lookup's pick. */
function LogoUpload({ onPicked }: { onPicked: (value: FindingValue) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <label
      title={problem ?? "Upload another logo"}
      className={cn(
        "relative flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-colors hover:bg-accent hover:text-foreground has-focus-visible:bg-accent has-focus-visible:text-foreground",
        problem ? "text-destructive" : "text-muted-foreground",
      )}
    >
      <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
        aria-label="Upload another logo"
        className="absolute inset-0 cursor-pointer opacity-0"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const issue = logoFileProblem(file);
          setProblem(issue);
          if (issue) return;
          void logoFromFile(file).then(({ data, mediaType, previewUrl }) => onPicked({ kind: "logo", choice: { data, mediaType }, previewUrl }));
        }}
      />
    </label>
  );
}

/** One line for a removed card. */
function summary(value: FindingValue): string {
  switch (value.kind) {
    case "name":
      return value.name;
    case "logo":
      return "From the site";
    case "colours":
      return value.colours.join(" · ");
    case "business_type":
      return value.label;
    case "description":
      return value.value;
    case "enrichment":
      return value.text;
  }
}

function FindingBody({
  value,
  editing,
  brand,
  onEdit,
  onDone,
}: {
  value: FindingValue;
  editing: boolean;
  brand: { name: string; logoUrl: string | null; accent: string | null };
  onEdit: (value: FindingValue) => void;
  onDone: () => void;
}) {
  const enter = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onDone();
    }
  };
  switch (value.kind) {
    case "name":
      return editing ? (
        <div className="flex flex-col gap-1.5">
          <Input autoFocus aria-label="Company name" maxLength={100} value={value.name} onChange={(event) => onEdit({ ...value, name: event.target.value })} onKeyDown={enter} />
          <div className="flex items-center gap-1.5">
            <span className="w-20 shrink-0 text-xs text-muted-foreground">Short name</span>
            <Input aria-label="Short name" maxLength={64} value={value.shortName} onChange={(event) => onEdit({ ...value, shortName: event.target.value })} onKeyDown={enter} />
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="truncate text-[17px] leading-5.5 font-semibold tracking-[-0.01em]">{value.name || "No name"}</span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Short name
            <span className="flex h-5 items-center rounded-sm border border-border px-1.5 font-medium text-foreground">{value.shortName}</span>
          </span>
        </div>
      );
    case "logo":
      return (
        <div className="flex h-12.5 shrink-0 items-center gap-2.5">
          <BrandAvatar name={brand.name} accent={brand.accent} logoUrl={value.previewUrl} size={44} />
          <DashedArrow className="w-10 shrink-0" />
          <span className="flex h-7 min-w-0 items-center gap-1.75 rounded-md border border-border bg-background pr-2 pl-1.25">
            <BrandAvatar name={brand.name} accent={brand.accent} logoUrl={value.previewUrl} size={18} />
            <span className="truncate text-sm font-semibold">{brand.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">Workspace</span>
          </span>
        </div>
      );
    case "colours":
      return <ColoursBody value={value} editing={editing} onEdit={onEdit} />;
    case "business_type": {
      const teams = teamsFor(value.value);
      return (
        <div className="flex h-12.5 shrink-0 items-center gap-2">
          {editing ? (
            <Select
              value={value.value}
              items={Object.fromEntries(BUSINESS_TYPES.map((type) => [type.value, type.label]))}
              onValueChange={(next) => {
                onEdit({ ...value, value: next as BusinessType, label: businessTypeLabel(String(next)) });
                onDone();
              }}
            >
              <SelectTrigger aria-label="Business type" className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BUSINESS_TYPES.map((type) => (
                  <SelectItem key={type.value} value={type.value}>
                    {type.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Tag>{value.label}</Tag>
          )}
          <DashedArrow className="min-w-6 flex-1" />
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span aria-hidden className="flex gap-0.75">
              {teams.map((team) => (
                <TeamSquare key={team.name} color={team.color} size={14} />
              ))}
            </span>
            <span className="text-2xs text-muted-foreground">{teams.length} teams, next step</span>
          </div>
        </div>
      );
    }
    case "description":
      return (
        <>
          <label className="flex h-8.5 shrink-0 items-center gap-2 rounded-lg border border-input bg-field pr-2 pl-3 transition-colors has-[input:focus-visible]:border-border-focus">
            <input
              aria-label="What you do"
              maxLength={200}
              value={value.value}
              onChange={(event) => onEdit({ ...value, value: event.target.value })}
              className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            Goes in
            <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} aria-hidden className="size-3" />
            <span className="flex h-5 items-center rounded-sm border border-border px-1.5 text-foreground">company.md</span>
            <span className="flex h-5 items-center rounded-sm border border-border px-1.5 text-foreground">voice.md</span>
            with a model
          </div>
        </>
      );
    case "enrichment":
      return <p className="text-sm">{value.text}</p>;
  }
}

function ColoursBody({ value, editing, onEdit }: { value: Extract<FindingValue, { kind: "colours" }>; editing: boolean; onEdit: (value: FindingValue) => void }) {
  const [hex, setHex] = useState(value.accent);
  const accent = normalizeHex(value.accent) ?? "#4A12E0";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-12.5 shrink-0 items-start gap-2.5">
        {value.colours.slice(0, 4).map((colour) => {
          const selected = colour.toUpperCase() === accent;
          return (
            <button
              key={colour}
              type="button"
              aria-pressed={selected}
              aria-label={selected ? `${colour}, the accent` : `Use ${colour} as the accent`}
              onClick={() => onEdit({ ...value, accent: colour })}
              className="group/swatch flex flex-col items-center gap-1 outline-none"
            >
              <span
                className="flex size-8.5 items-center justify-center rounded-md transition-[filter] group-hover/swatch:brightness-95 group-focus-visible/swatch:brightness-90 dark:shadow-[inset_0_0_0_1px_var(--border)]"
                style={{ backgroundColor: colour }}
              >
                {selected ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.75} className="size-3.5 text-white" /> : null}
              </span>
              <span className={cn("text-2xs leading-3 group-focus-visible/swatch:text-foreground", selected ? "font-medium text-foreground" : "text-muted-foreground")}>
                {selected ? "Accent" : colour}
              </span>
            </button>
          );
        })}
        <span className="flex-1" />
        <div aria-hidden className="flex w-24 shrink-0 flex-col gap-1 rounded-md border border-border bg-sidebar p-1.25 max-sm:hidden">
          <span className="flex h-4 items-center gap-1.25 rounded-[4px] px-1.25" style={{ backgroundColor: `${accent}1F` }}>
            <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: accent }} />
            <span className="text-[10px] leading-3 font-medium" style={{ color: accent }}>
              General
            </span>
          </span>
          <span className="flex h-3.5 items-center gap-1.25 px-1.25">
            <span className="size-2 shrink-0 rounded-[2px] bg-border" />
            <span className="h-1 w-10 rounded-[2px] bg-border" />
          </span>
        </div>
      </div>
      {editing ? (
        <div className="flex items-center gap-2">
          <span aria-hidden className="size-3 shrink-0 rounded-[3px] border border-border" style={{ backgroundColor: normalizeHex(hex) ?? "transparent" }} />
          <Input
            aria-label="Accent colour"
            value={hex}
            className="w-28"
            onChange={(event) => {
              setHex(event.target.value);
              const next = normalizeHex(event.target.value);
              if (next) onEdit({ ...value, accent: next, colours: value.colours.some((c) => c.toUpperCase() === next) ? value.colours : [next, ...value.colours.slice(0, 3)] });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="flex h-5.5 shrink-0 items-center rounded-sm border border-border bg-muted px-2 text-xs font-medium">{children}</span>;
}
