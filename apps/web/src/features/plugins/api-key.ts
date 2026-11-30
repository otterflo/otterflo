/*
 * Connecting with a pasted key (contracts/plugins.md, "With a key"): Stripe's restricted keys, as
 * plain functions. The dialog draws the form (./connect-dialog.tsx); the key goes to Otterflo
 * Cloud only, and the API answers its refusals with the connect service's reason.
 */
import { isApiError } from "@/lib/http/errors";
import type { CatalogEntry } from "./types";

/** An entry that connects with a pasted key, not a sign-in (Stripe). One that has both signs in. */
export function isKeyProvider(entry: Pick<CatalogEntry, "authMethods">): boolean {
  return entry.authMethods.includes("api_key") && !entry.authMethods.includes("oauth");
}

/** What the form says for a provider's key: its name, what it starts with, and the three steps. */
export interface KeyCopy {
  label: string;
  placeholder: string;
  hint: string;
  steps: [string, string, string];
  /** What the dialog's line says the key is. */
  kind: string;
}

export function keyCopy(provider: string, name: string): KeyCopy {
  if (provider === "stripe") {
    return {
      label: "Restricted key",
      placeholder: "rk_live_…",
      hint: "It starts with rk_live_ or rk_test_. Never your secret key.",
      steps: ["Make a key", "Pick its access", "Paste it here"],
      kind: "a restricted key you make for Otterflo",
    };
  }
  return { label: "API key", placeholder: "", hint: `A key you make in ${name} for Otterflo.`, steps: ["Make a key", "Pick its access", "Paste it here"], kind: "a key you make for Otterflo" };
}

/** Why the key can't go yet, in the form's words; null when it can. Stripe's full keys never leave the page. */
export function keyProblem(provider: string, text: string): string | null {
  const key = text.trim();
  if (!key) return "Paste the key.";
  if (!/^[\x21-\x7e]{16,512}$/.test(key)) return "Paste the whole key: it has no spaces.";
  if (provider === "stripe" && /^(sk|pk)_(live|test)_/.test(key)) {
    return "That’s a secret or publishable key. Paste a restricted key: it starts with rk_live_ or rk_test_.";
  }
  return null;
}

/** The connect service's reasons that are about the key itself: they go under the field. */
const KEY_REASONS = new Set(["key_rejected", "restricted_key_required", "key_not_supported"]);

/** Where a refusal goes: under the key (its own reasons, or the API's `field`), or the dialog's line. */
export function keyError(error: unknown): { field: "apiKey" | null; message: string } {
  const message = error instanceof Error ? error.message : "Couldn't connect. Try again.";
  if (!isApiError(error)) return { field: null, message };
  const body = (error.body as { error?: { field?: unknown; reason?: unknown } } | undefined)?.error;
  if (body?.field === "apiKey" || (typeof body?.reason === "string" && KEY_REASONS.has(body.reason))) return { field: "apiKey", message };
  return { field: null, message };
}
