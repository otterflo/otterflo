import { useId, useMemo, useState } from "react";
import { DropdownMenuCheckboxItem } from "@otterflo/ui/components/dropdown-menu";
import { Switch } from "@otterflo/ui/components/switch";
import { useSaveView, useView, type View } from "@/lib/theme/view";

/*
 * "More detail" at the top of the workspace menu: how much every page shows, for the person and not
 * for the workspace. It is saved like the one in the settings (lib/theme/view.ts).
 */

/**
 * Saves one choice at a time, and of those made meanwhile only the last, so a switch flipped back
 * and forth doesn't flip the pages after it once the person has stopped.
 */
export function lastChoice(save: (view: View) => Promise<void>): (view: View) => void {
  let sending = false;
  let waiting: View | null = null;
  const send = async (view: View) => {
    sending = true;
    await save(view);
    sending = false;
    const next = waiting;
    waiting = null;
    if (next !== null && next !== view) void send(next);
  };
  return (view) => {
    if (sending) waiting = view;
    else void send(view);
  };
}

/** Where the switch stands, and flipping it. Kept by what stays while the menu is closed, or a slow save would show the old place when it opens again. */
export function useMoreDetail(): { on: boolean; flip: (on: boolean) => void } {
  const view = useView();
  const { save, saving } = useSaveView();
  const choose = useMemo(() => lastChoice(save), [save]);
  // It goes where it was put at once; the pages follow with the server's answer, and a save that
  // failed puts it back.
  const [asked, setAsked] = useState<View>(view);
  const flip = (on: boolean) => {
    const next = on ? "detailed" : "simple";
    setAsked(next);
    choose(next);
  };
  return { on: (saving ? asked : view) === "detailed", flip };
}

/** The row: one item of the menu, which stays open while it is flipped. */
export function MoreDetailItem({ on, flip }: ReturnType<typeof useMoreDetail>) {
  const id = useId();
  return (
    <DropdownMenuCheckboxItem
      checked={on}
      onCheckedChange={flip}
      aria-labelledby={`${id}-name`}
      aria-describedby={`${id}-line`}
      // The switch at its right says on or off, in place of the ✓.
      className="h-[54px] justify-between gap-3 [&>[data-slot=dropdown-menu-checkbox-item-indicator]]:hidden"
    >
      <span className="flex min-w-0 flex-col">
        <span id={`${id}-name`} className="truncate font-medium">
          More detail
        </span>
        <span id={`${id}-line`} className="truncate text-[12px] leading-4 text-muted-foreground">
          Agents at work, branches, code
        </span>
      </span>
      {/* How it looks. The row is what a click, the keyboard and a screen reader find. */}
      <span aria-hidden inert className="flex shrink-0">
        <Switch checked={on} readOnly tabIndex={-1} />
      </span>
    </DropdownMenuCheckboxItem>
  );
}
