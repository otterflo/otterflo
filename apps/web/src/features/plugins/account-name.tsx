import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Field, FieldError, FieldLabel } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { cn } from "@otterflo/ui/lib/utils";
import { isApiError } from "@/lib/http/errors";
import { defaultNameQuery, useUpdateAccount } from "./api";
import type { Account, OwnerChoice } from "./types";

/*
 * An account's own name (contracts/plugins.md, "Account names"): what people call it ("Sam's
 * LinkedIn", "Acme support inbox") and how agents pick it. The connect dialogs' Name field and the
 * account page's Rename. The API checks every name and says what's wrong.
 */

/** The longest name the API takes. */
export const ACCOUNT_NAME_MAX = 60;

/** The API's words about a name (`field: "name"`: empty, too long, two lines, taken), or null for any other error. */
export function nameError(error: unknown): string | null {
  if (!isApiError(error)) return null;
  const body = (error.body as { error?: { field?: unknown } } | undefined)?.error;
  return body?.field === "name" && error instanceof Error ? error.message : null;
}

/**
 * What a connect sends: the name only when the person changed the one it starts with. Left out,
 * the API makes the default itself, with the handle added when it is taken. A blank one goes as
 * typed, so the API says what's wrong.
 */
export function chosenName(typed: string | null, suggested: string | undefined): string | undefined {
  if (typed === null) return undefined;
  return typed.replace(/\s+/g, " ").trim() === suggested ? undefined : typed;
}

/** "Sam's LinkedIn · @sam": an account's name, then its handle when it says more. */
export function nameAndHandle(account: { name: string; handle?: string | null }): string {
  const handle = account.handle?.trim();
  return handle && handle.toLowerCase() !== account.name.trim().toLowerCase() ? `${account.name} · ${handle}` : account.name;
}

/**
 * A connect dialog's Name field: it starts with the default ("Sam's LinkedIn"); a name the person
 * types replaces it. `value` null: unchanged.
 */
export function AccountNameField({
  workspaceId,
  provider,
  owner,
  value,
  error,
  onChange,
  className,
}: {
  workspaceId: string;
  provider: string;
  owner: OwnerChoice;
  value: string | null;
  error: string | null;
  onChange: (value: string | null) => void;
  className?: string;
}) {
  const id = useId();
  const suggested = useQuery(defaultNameQuery(workspaceId, provider, owner));
  const shown = value ?? suggested.data?.name ?? "";
  const hint = error ?? (value === null && suggested.data?.taken ? "You have one by this name, so its handle is added once it connects." : "Agents find it by this name.");
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-xs font-semibold text-foreground">
        Name
      </label>
      <Input
        id={id}
        autoComplete="off"
        maxLength={ACCOUNT_NAME_MAX * 2}
        value={shown}
        placeholder={suggested.isPending ? "" : "Acme support inbox"}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className={cn("text-[12px] leading-4", error ? "text-destructive" : "text-muted-foreground")}>{hint}</span>
    </div>
  );
}

/** The account page's Rename: its name, checked by the API (one line, 1 to 60 characters, unique for the provider here). */
export function RenameAccountDialog({ account, workspaceId, open, onOpenChange }: { account: Account; workspaceId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const update = useUpdateAccount(workspaceId);
  const [name, setName] = useState(account.name);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();

  // Each time it opens, it starts from the account's name.
  useEffect(() => {
    if (!open) return;
    setName(account.name);
    setError(null);
  }, [open, account.name]);

  function submit() {
    if (name.trim() === account.name) {
      onOpenChange(false);
      return;
    }
    update.mutate(
      { accountId: account.id, patch: { name } },
      {
        onSuccess: (saved) => {
          toast.success(`Renamed to “${saved.name}”`);
          onOpenChange(false);
        },
        onError: (problem) => setError(nameError(problem) ?? (problem instanceof Error ? problem.message : "Couldn't rename it. Try again.")),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>Rename account</DialogTitle>
          <DialogDescription>
            {account.providerName} · {account.handle}. Agents find it by its name.
          </DialogDescription>
        </DialogHeader>
        <form
          id={formId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field>
            <FieldLabel htmlFor={`${formId}-name`}>Name</FieldLabel>
            <Input
              id={`${formId}-name`}
              autoFocus
              autoComplete="off"
              maxLength={ACCOUNT_NAME_MAX * 2}
              value={name}
              aria-invalid={error ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
            />
            <FieldError>{error}</FieldError>
          </Field>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
          <Button type="submit" form={formId} shortcut="mod+enter" loading={update.isPending}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
