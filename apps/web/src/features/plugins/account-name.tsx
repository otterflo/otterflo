import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@otterflo/ui/components/input";
import { isApiError } from "@/lib/http/errors";
import { defaultNameQuery } from "./api";
import { Labeled } from "./window-parts";
import type { OwnerChoice } from "./types";

/*
 * An account's own name (contracts/plugins.md, "Account names"): what people call it ("Sam's
 * LinkedIn", "Acme support inbox") and how agents pick it, as the connect dialogs ask for it. The API
 * checks every name and says what's wrong.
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
  const hint = value === null && suggested.data?.taken ? "You have one by this name, so its handle is added once it connects." : "Agents find it by this name.";
  return (
    <Labeled label="Name" htmlFor={id} error={error} hint={hint} className={className}>
      <Input
        id={id}
        autoComplete="off"
        maxLength={ACCOUNT_NAME_MAX * 2}
        value={shown}
        placeholder={suggested.isPending ? "" : "Acme support inbox"}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </Labeled>
  );
}
