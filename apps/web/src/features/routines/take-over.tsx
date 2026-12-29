import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { SoftPanel } from "@otterflo/ui/components/soft-panel";
import { DollarCircleIcon, HugeiconsIcon, InboxIcon, PauseIcon, Shield01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { whoPays } from "./details";
import type { Routine } from "./types";

/** What changes when an owner or admin makes someone else's routine theirs, before they do. */
export function TakeOver({ routine, busy, onCancel, onConfirm }: { routine: Routine; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const { workspace } = useActiveWorkspace();
  const points: ReadonlyArray<{ icon: IconSvgElement; text: string }> = [
    { icon: Shield01Icon, text: "Its runs can open what you can open, and nothing else." },
    { icon: DollarCircleIcon, text: `What they cost is charged to ${whoPays(routine, "you", workspace.name)}.` },
    { icon: InboxIcon, text: "What it asks and why it pauses come to your Inbox." },
    { icon: PauseIcon, text: "It stays paused until you turn it on." },
  ];
  return (
    <ShortcutScope className="flex">
      <SoftPanel title={`Take over ${routine.name}?`} as="h2" className="min-w-0 flex-1 px-4 py-4">
        <ul className="flex flex-col gap-2">
          {points.map(({ icon, text }) => (
            <li key={text} className="flex items-start gap-2.5">
              <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 wrap-anywhere">{text}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-40 flex-1 text-muted-foreground">After this, only you can change what it does.</p>
          <Button variant="ghost" shortcut="escape" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button autoFocus shortcut="mod+enter" loading={busy} onClick={onConfirm}>
            Take over
          </Button>
        </div>
      </SoftPanel>
    </ShortcutScope>
  );
}
