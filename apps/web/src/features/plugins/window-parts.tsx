import { useState, type ComponentProps, type ReactNode } from "react";
import { DialogDescription, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { Label } from "@otterflo/ui/components/label";
import { RadioCard, RadioCardIndicator } from "@otterflo/ui/components/radio-group";
import { HugeiconsIcon, ViewIcon, ViewOffSlashIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ProviderTile } from "./provider-tile";
import type { CatalogEntry } from "./types";

/* The pieces the windows that connect something share: whose they are, two ways to pick from, a field with its words. */

/** The app a window is about, beside what it does. */
export function AppWindowHead({ app, title, children }: { app: { provider: string; name: string; group?: CatalogEntry["group"] }; title: string; children?: ReactNode }) {
  return (
    <DialogHeader className={cn("flex-row gap-3.5", children ? "items-start" : "items-center")}>
      <ProviderTile provider={app.provider} name={app.name} group={app.group} size={40} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <DialogTitle>{title}</DialogTitle>
        {children ? <DialogDescription className="wrap-anywhere">{children}</DialogDescription> : null}
      </div>
    </DialogHeader>
  );
}

/** One of a few ways to go, with a line about it. In a `RadioGroup`. */
export function WayCard({ value, title, line, className }: { value: string; title: string; line: string; className?: string }) {
  return (
    <RadioCard value={value} className={cn("flex-row items-start gap-3 p-3.5 data-checked:bg-selected data-checked:hover:bg-selected data-checked:focus-visible:bg-selected-hover", className)}>
      <span aria-hidden className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-border-focus bg-field [[data-checked]>&]:border-primary [[data-checked]>&]:bg-primary">
        <RadioCardIndicator className="size-1.5 rounded-full bg-primary-foreground" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium wrap-anywhere text-foreground">{title}</span>
        <span className="text-xs text-muted-foreground">{line}</span>
      </span>
    </RadioCard>
  );
}

/** A field with its name over it, and under it what is wrong or what goes in there. */
export function Labeled({ label, htmlFor, error, hint, className, children }: { label: string; htmlFor?: string; error?: string | null; hint?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <FieldError>{error}</FieldError> : hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

/** A key or a password: hidden, until someone wants to see what they pasted. */
export function SecretInput({ what, ...props }: Omit<ComponentProps<typeof InputGroupInput>, "type"> & { /** "the key": what the eye shows and hides. */ what: string }) {
  const [shown, setShown] = useState(false);
  return (
    <InputGroup>
      <InputGroupInput autoComplete="new-password" spellCheck={false} {...props} type={shown ? "text" : "password"} />
      <InputGroupAddon align="end">
        <button
          type="button"
          aria-label={shown ? `Hide ${what}` : `Show ${what}`}
          aria-pressed={shown}
          onClick={() => setShown(!shown)}
          className="flex size-5 items-center justify-center rounded-sm outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
        >
          <HugeiconsIcon icon={shown ? ViewIcon : ViewOffSlashIcon} strokeWidth={1.75} className="size-4" />
        </button>
      </InputGroupAddon>
    </InputGroup>
  );
}
