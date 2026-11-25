import { HugeiconsIcon, Mail01Icon } from "@otterflo/ui/lib/icons";
import { emailDomain, isPersonalDomain } from "@/features/onboarding/email";
import { slugify } from "@/features/onboarding/workspace-form";
import { SlugCheckLine, SlugInput } from "./address-field";
import { localSlugProblem, type SlugCheckState } from "./slug-check";

/*
 * Onboarding's workspace address (W91c): picked from the person's email domain
 * (`priya@fernway.co` → `fernway`), or from the company's name on a personal address, and theirs
 * to edit. Checked as they type; the API makes one from the name when the pick is taken.
 */

/** Second-level labels under a country's domain: `fernway.co.uk` is Fernway's, not "co"'s. */
const SHARED_SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "ltd", "plc"]);

/** The company's name in an email domain: `eng.fernway.com` → `fernway`; null on a personal one. */
export function domainSlug(email: string): string | null {
  const domain = emailDomain(email);
  if (!domain || isPersonalDomain(domain)) return null;
  const labels = domain.split(".");
  if (labels.length < 2) return null;
  let index = labels.length - 2;
  if (labels.length >= 3 && labels[labels.length - 1]!.length === 2 && SHARED_SECOND_LEVEL.has(labels[index]!)) index -= 1;
  const slug = slugify(labels[index]!);
  return localSlugProblem(slug) ? null : slug;
}

/** The address onboarding suggests: from the email domain, else from the name. */
export function suggestedSlug(email: string, name: string): string {
  return domainSlug(email) ?? slugify(name);
}

/** What the company step sends: what they typed; the suggestion only when it's free; else nothing. */
export function slugToSend(value: { slug: string; edited: boolean }, check: SlugCheckState): string | undefined {
  if (value.edited) return value.slug || undefined;
  return check.kind === "available" ? value.slug : undefined;
}

/** A blocked address: one they typed that breaks the rules or is taken. */
export function slugBlocks(value: { slug: string; edited: boolean }, check: SlugCheckState): boolean {
  return value.edited && (check.kind === "problem" || check.kind === "empty");
}

export function OnboardingAddressField({
  email,
  value,
  check,
  onChange,
}: {
  email: string;
  value: { slug: string; edited: boolean };
  check: SlugCheckState;
  onChange: (slug: string) => void;
}) {
  const fromEmail = !value.edited && domainSlug(email) === value.slug;
  const takenSuggestion = !value.edited && check.kind === "problem";
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className="relative">
        <SlugInput id="workspace-address" value={value.slug} invalid={value.edited && check.kind === "problem"} onChange={onChange} />
        {!takenSuggestion ? (
          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2">
            <SlugCheckLine check={check} />
          </span>
        ) : null}
      </div>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <HugeiconsIcon icon={Mail01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
        {takenSuggestion
          ? `${value.slug} is taken. Pick another, or we'll make one from the name.`
          : fromEmail
            ? `From your email, ${email} · edit it any time`
            : "Every link to your workspace carries it · edit it any time"}
      </span>
    </div>
  );
}
