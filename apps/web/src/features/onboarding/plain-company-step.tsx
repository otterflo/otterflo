import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { ArrowRight02Icon, HugeiconsIcon, PlugSocketIcon, Tick02Icon, Upload01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ACCENT_CHOICES, BrandAvatar, normalizeHex, textOn } from "./brand";
import { BUSINESS_TYPES, teamsFor } from "./business-types";
import { logoFileProblem, logoFromFile, plainCompanyInput, plainNameProblem } from "./company";
import { StepFooter, StepHeading } from "./frame";
import type { BusinessType, CompanyInput } from "./types";

export interface PlainForm {
  name: string;
  accent: string;
  businessType: BusinessType;
  logo: { data: string; mediaType: string; previewUrl: string } | null;
}

export const emptyPlainForm = (name = ""): PlainForm => ({ name, accent: "#4A12E0", businessType: "other", logo: null });

/**
 * W63, "Set up your workspace": the plain form, for a company with no website, a site that
 * couldn't be read, or Start blank. Name, logo, accent colour and business type; the company files
 * start from these basics.
 */
export function PlainCompanyStep({
  form,
  onChange,
  onSubmit,
  onBack,
  reason,
  busy,
  error,
  address,
  addressBlocked = false,
}: {
  /** The workspace's address field (W91c). */
  address?: ReactNode;
  addressBlocked?: boolean;
  form: PlainForm;
  onChange: (form: PlainForm) => void;
  onSubmit: (input: CompanyInput) => void;
  /** Back to the findings, when there are some. */
  onBack: (() => void) | null;
  /** Why the plain form: no website, or the lookup's error. */
  reason: string;
  busy: boolean;
  error: string | null;
}) {
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const [logoProblem, setLogoProblem] = useState<string | null>(null);
  const [hex, setHex] = useState(form.accent);
  const [dragging, setDragging] = useState(false);
  const teams = teamsFor(form.businessType);

  function pickLogo(file: File | undefined) {
    if (!file) return;
    const issue = logoFileProblem(file);
    setLogoProblem(issue);
    if (!issue) void logoFromFile(file).then((logo) => onChange({ ...form, logo }));
  }

  function submit() {
    const problem = plainNameProblem(form.name);
    setNameProblem(problem);
    if (problem) return;
    onSubmit(plainCompanyInput({ ...form, logo: form.logo ? { data: form.logo.data, mediaType: form.logo.mediaType } : null }));
  }

  return (
    <>
      <StepHeading title="Set up your workspace" subtitle={reason} />
      <div className="flex flex-col rounded-xl border border-border">
        <Row label="Name" htmlFor="plain-name">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Input
              id="plain-name"
              size="lg"
              autoFocus
              maxLength={100}
              placeholder="Fernway Software"
              value={form.name}
              aria-invalid={nameProblem ? true : undefined}
              onChange={(event) => {
                onChange({ ...form, name: event.target.value });
                setNameProblem(null);
              }}
            />
            {nameProblem ? <FieldError>{nameProblem}</FieldError> : null}
          </div>
        </Row>
        {address ? <Row label="Address" htmlFor="workspace-address">{address}</Row> : null}
        <Row label="Logo">
          <label
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              pickLogo(event.dataTransfer.files[0]);
            }}
            className={cn(
              "relative flex h-16 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border border-dashed px-3 transition-colors has-focus-visible:border-muted-foreground",
              dragging ? "border-primary bg-tint" : "border-border-focus bg-sidebar",
            )}
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-background">
              {form.logo ? (
                <BrandAvatar name={form.name || "?"} logoUrl={form.logo.previewUrl} size={24} />
              ) : (
                <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.75} aria-hidden className="size-4.5 text-muted-foreground" />
              )}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-medium">{form.logo ? "Logo added. Drop another to replace it" : "Drop a logo or click"}</span>
              <span className={cn("text-xs", logoProblem ? "text-destructive" : "text-muted-foreground")}>{logoProblem ?? "SVG or PNG. Becomes the workspace avatar."}</span>
            </span>
            {!form.logo ? (
              <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground max-sm:hidden">
                <BrandAvatar name={form.name || "?"} accent={form.accent} size={24} />
                Until then
              </span>
            ) : null}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              aria-label="Logo"
              className="absolute inset-0 cursor-pointer opacity-0"
              onChange={(event) => {
                pickLogo(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>
        </Row>
        <Row label="Accent colour">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Accent colour">
            {ACCENT_CHOICES.map((colour) => {
              const selected = normalizeHex(form.accent) === colour;
              return (
                <button
                  key={colour}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={colour}
                  onClick={() => {
                    onChange({ ...form, accent: colour });
                    setHex(colour);
                  }}
                  className="flex size-6.5 shrink-0 items-center justify-center rounded-sm outline-none transition-[filter] hover:brightness-95 focus-visible:brightness-90 dark:shadow-[inset_0_0_0_1px_var(--border)]"
                  style={{ backgroundColor: colour }}
                >
                  {selected ? <HugeiconsIcon icon={Tick02Icon} strokeWidth={3} className="size-3" style={{ color: textOn(colour) }} /> : null}
                </button>
              );
            })}
            <span className="flex-1" />
            <label className="flex h-7.5 w-27.5 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 has-[input:focus-visible]:border-border-focus">
              <span aria-hidden className="size-3 shrink-0 rounded-[3px]" style={{ backgroundColor: normalizeHex(hex) ?? "transparent" }} />
              <input
                aria-label="Accent colour, hex"
                value={hex}
                onChange={(event) => {
                  setHex(event.target.value);
                  const next = normalizeHex(event.target.value);
                  if (next) onChange({ ...form, accent: next });
                }}
                className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none"
              />
            </label>
          </div>
        </Row>
        <Row label="Business type" last>
          <Select
            value={form.businessType}
            items={Object.fromEntries(BUSINESS_TYPES.map((type) => [type.value, type.label]))}
            onValueChange={(next) => onChange({ ...form, businessType: next as BusinessType })}
          >
            <SelectTrigger aria-label="Business type" size="lg" className="w-55">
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
          <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="text-xs text-muted-foreground">{teams.length} starter teams, no model needed</span>
        </Row>
      </div>

      <div className="flex items-center gap-3 rounded-xl border border-dashed border-border-focus px-3.5 py-3">
        <div aria-hidden className="flex gap-1.5">
          {["company", "voice"].map((name) => (
            <span key={name} className="flex flex-col items-center gap-1">
              <span className="flex h-9 w-7.5 items-center justify-center rounded-[4px] border border-dashed border-border-focus">
                <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={2} className="size-3 text-muted-foreground" />
              </span>
              <span className="text-2xs text-muted-foreground">{name}</span>
            </span>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">company.md starts with these basics</span>
          <span className="text-xs text-muted-foreground">With a model and your website, Otterflo writes it in full, and voice.md. Or write them yourself.</span>
        </div>
      </div>

      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      <StepFooter icon={PlugSocketIcon} note="Company files need a model, in Settings · Models.">
        {onBack ? (
          <Button variant="ghost" size="lg" shortcut="escape" disabled={busy} onClick={onBack}>
            Use the findings
          </Button>
        ) : null}
        <Button size="lg" shortcut="mod+enter" loading={busy} disabled={addressBlocked} onClick={submit}>
          Create workspace
        </Button>
      </StepFooter>
    </>
  );
}

function Row({ label, htmlFor, last = false, children }: { label: string; htmlFor?: string; last?: boolean; children: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-4 px-3.5 py-3 max-sm:flex-col max-sm:items-stretch max-sm:gap-2", !last && "border-b border-border")}>
      <label htmlFor={htmlFor} className="w-30 shrink-0 text-sm font-medium">
        {label}
      </label>
      <div className="flex min-w-0 flex-1 items-center gap-4">{children}</div>
    </div>
  );
}
