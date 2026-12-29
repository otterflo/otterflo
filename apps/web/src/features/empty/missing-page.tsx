import { useContext, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { CommandPaletteContext } from "@/shell/command-palette-state";
import { MissingPicture } from "./pictures";

/** Said of everything that isn't there. */
export const MISSING = "It was deleted, or moved somewhere you can’t open.";

/**
 * A page for what isn't there: a file, a task, a design, any address nobody knows. It says the same
 * whether the thing was deleted, is someone else's or never existed, because any other words would give
 * away that it does. So never pass a reason, a folder or an owner.
 *
 * Under the words is a button that searches for `name` (`missingName` reads it from the address).
 * Another `action` takes its place, and outside a workspace, where there is no search, there is none.
 */
export function MissingPage({
  name,
  note = MISSING,
  action,
}: {
  /** What to search for, and nothing the person didn't type or open themselves. */
  name?: string;
  /** Only for a page that isn't in a workspace, such as an address with a typo. */
  note?: ReactNode;
  action?: ReactNode;
}) {
  const palette = useContext(CommandPaletteContext);
  const search = palette ? (
    <Button size="page" onClick={() => palette.open(name, { search: true })}>
      <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} data-icon="inline-start" />
      Search for it
    </Button>
  ) : null;
  return <EmptyState picture={<MissingPicture />} title="This page isn’t here anymore" as="h1" note={note} action={action ?? search} />;
}
