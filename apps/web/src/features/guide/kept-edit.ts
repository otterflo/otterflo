import { useMemo } from "react";
import { useTabWords } from "@/lib/tab-words";

/** A text being edited: what it was when somebody began, and what they have written since. */
export interface KeptEdit<Base> {
  base: Base;
  words: string;
}

/** An edit in the Guide that waits for its person: another page, or loading this one again, doesn't end it. */
export function useKeptEdit<Base>(key: string): [KeptEdit<Base> | null, (edit: KeptEdit<Base> | null) => void] {
  const [kept, keep] = useTabWords(key);
  const edit = useMemo(() => {
    try {
      const read = JSON.parse(kept ?? "null") as KeptEdit<Base> | null;
      return typeof read?.words === "string" && read.base ? read : null;
    } catch {
      return null;
    }
  }, [kept]);
  return [edit, (next) => keep(next && JSON.stringify(next))];
}
