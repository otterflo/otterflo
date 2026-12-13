import type { ReactNode, RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Popover, PopoverClose, PopoverContent, PopoverTitle } from "@otterflo/ui/components/popover";
import { Cancel01Icon, HugeiconsIcon, MouseLeftClick01Icon } from "@otterflo/ui/lib/icons";

/*
 * "Table keys" (W69c): a card of the table's keys, from Table keys in the ··· of the bar above
 * the sheet (First Light, "File header (unified)"), under that button.
 */

const chip = "h-5 min-w-5 rounded-[5px] border-border bg-transparent px-[5px] text-foreground shadow-[0_1px_0_var(--color-border)]";

function Key({ keys, children }: { keys?: string; children?: ReactNode }) {
  return (
    <Kbd keys={keys} className={chip}>
      {children}
    </Kbd>
  );
}

function Or() {
  return <span className="text-xs text-muted-foreground">/</span>;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-7.5 shrink-0 items-center gap-1 px-2">
      <span className="flex-1 text-sm text-foreground">{label}</span>
      {children}
    </div>
  );
}

export function TableKeysCard({ open, onOpenChange, anchor }: { open: boolean; onOpenChange: (open: boolean) => void; anchor: RefObject<HTMLElement | null> }) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={anchor} align="end" className="w-79 rounded-lg p-1 pb-2">
        <div className="flex h-8 shrink-0 items-center gap-2 pr-0.5 pl-2">
          <PopoverTitle className="flex-1">Table keys</PopoverTitle>
          <PopoverClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
          </PopoverClose>
        </div>
        <Row label="Edit cell">
          <Key keys="enter" />
          <Or />
          <Kbd className={`${chip} gap-1 pr-1.5 pl-[5px]`} aria-label="Double-click">
            <HugeiconsIcon icon={MouseLeftClick01Icon} strokeWidth={1.75} className="size-[11px]" />
            ×2
          </Kbd>
        </Row>
        <Row label="Cancel edit">
          <Key keys="escape" />
        </Row>
        <Row label="Next / previous cell">
          <Key>Tab</Key>
          <Or />
          <Key>⇧Tab</Key>
        </Row>
        <Row label="Move">
          <Key keys="arrowleft" />
          <Key keys="arrowup" />
          <Key keys="arrowdown" />
          <Key keys="arrowright" />
        </Row>
        <Row label="Jump to edge">
          <Key keys="mod+arrowup" />
          <Or />
          <Key keys="mod+arrowdown" />
        </Row>
        <Row label="Undo / redo">
          <Key keys="mod+z" />
          <Or />
          <Key keys="shift+mod+z" />
        </Row>
        <Row label="Copy / paste">
          <Key keys="mod+c" />
          <Or />
          <Key keys="mod+v" />
        </Row>
        <Row label="Clear cells">
          <Key>Delete</Key>
        </Row>
      </PopoverContent>
    </Popover>
  );
}
