import { useEffect, useRef, useState } from "react";

/** What a field wrote into the address and hasn't seen there yet, and the last of it. */
export interface Written {
  all: Set<string>;
  last: string;
}

/** What the field says once the address has `now`: null keeps what is in it, which is newer. */
export function fieldFrom(written: Written, now: string): string | null {
  const isOwn = written.all.has(now);
  if (!isOwn || now === written.last) written.all.clear();
  return isOwn ? null : now;
}

/**
 * What is typed into a page's search field. The address has it too, so it is still there when someone comes
 * back to the page, and a link that changes the address changes the field. `keep` writes the address, which is a
 * moment behind while someone types: the field never waits for it, and never takes back an older word from it.
 */
export function useFind(inAddress: string | undefined, keep: (text: string) => void): [string, (text: string) => void] {
  const [text, setText] = useState(inAddress ?? "");
  const now = inAddress ?? "";
  const written = useRef<Written>({ all: new Set(), last: now });
  useEffect(() => {
    const next = fieldFrom(written.current, now);
    if (next !== null) setText(next);
  }, [now]);
  const type = (next: string) => {
    setText(next);
    const kept = next.trim() ? next : "";
    if (kept !== now) written.current.all.add(kept);
    written.current.last = kept;
    keep(kept);
  };
  return [text, type];
}
