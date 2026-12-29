import { expandId } from "@/lib/links";

/** The longest name shown for a page that isn't there. */
const MAX_NAME = 80;

/**
 * What to call a page that isn't there: the last part of its address, as text, without the id at its
 * end ("/w/acme/f/january-plan-4f0e…" is "january-plan"). Only the last part: the ones before it may be
 * names of folders the person can't see. Undefined when it says nothing to a person.
 */
export function missingName(address: string): string | undefined {
  const last = address.split(/[?#]/, 1)[0]!.split("/").findLast(Boolean) ?? "";
  let text = last;
  try {
    text = decodeURIComponent(last);
  } catch {
    // Not a well-formed address: it stays as it was typed.
  }
  if (expandId(text)) return undefined;
  const name = Array.from(
    text
      .replace(/-[0-9a-f]{32}$/i, "")
      .replace(/[\s\p{Cc}]+/gu, " ")
      .trim(),
  );
  return (name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).join("").trimEnd()}…` : name.join("")) || undefined;
}
