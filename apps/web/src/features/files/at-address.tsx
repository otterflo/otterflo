import { useEffect, useState, type ReactNode } from "react";
import { Spinner } from "@otterflo/ui/components/spinner";
import { missingName } from "@/features/empty/missing-name";
import { MissingPage } from "@/features/empty/missing-page";
import { FileTop, type Places } from "./editor/file-bar";

/*
 * Files at an address that names something (./tab-address.ts, `opensAt`), as long as that something isn't
 * in view: a quiet page until it is known what is there, and a page that says so when nothing is.
 */

/** `asking`: it isn't in the tree, which is asked once more. `there`: it is, or it was when the address was opened. */
export type Known = "asking" | "missing" | "there";

/** How long the answer to that may take. */
const ASKING_MS = 3_000;

/**
 * Whether what an address names is there; null while it isn't known, or the address names nothing
 * (`there` is undefined).
 *
 * Nobody is told that something isn't there before the tree was asked for what is new (`askAgain`): a file
 * an agent has just made may be on its way. And what is deleted while it is open was there: its tab closes and
 * the next one comes into view, so its address says nothing.
 */
export function useKnown(address: string, there: boolean | undefined, askAgain: () => Promise<unknown> | undefined): Known | null {
  const [last, setLast] = useState<{ address: string; known: Known | null }>({ address, known: null });
  let known = last.address === address ? last.known : null;
  if (last.address !== address || (there !== undefined && (known === null || (there && known !== "there")))) {
    known = there === undefined ? null : there ? "there" : "asking";
    setLast({ address, known });
  }

  const asking = known === "asking";
  useEffect(() => {
    if (!asking) return;
    let answered = false;
    const answer = () => {
      if (answered) return;
      answered = true;
      setLast((now) => (now.address === address && now.known === "asking" ? { address, known: "missing" } : now));
    };
    const late = setTimeout(answer, ASKING_MS);
    void Promise.resolve(askAgain()).then(answer, answer);
    return () => {
      answered = true;
      clearTimeout(late);
    };
  }, [asking, address]);

  return known;
}

/** Until it is known what is at the address. */
export function ComingIntoView() {
  return (
    <AtAddress places={[]}>
      <div className="flex flex-1 items-center justify-center">
        <Spinner variant="current" className="text-muted-foreground" />
      </div>
    </AtAddress>
  );
}

/** Nothing is at the address. The row on top has what the address itself calls it (`part`: its last part), never where it was. */
export function NothingThere({ part }: { part: string }) {
  const name = missingName(part);
  return (
    <AtAddress places={name ? [{ label: name }] : []}>
      <MissingPage name={name} />
    </AtAddress>
  );
}

function AtAddress({ places, children }: { places: Places; children: ReactNode }) {
  return (
    <section aria-label="Editor" data-pane="file" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <FileTop id={null} places={places} />
      {children}
    </section>
  );
}
