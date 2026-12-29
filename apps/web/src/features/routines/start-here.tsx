import { Link } from "@tanstack/react-router";
import { useRef, type ReactNode } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { Kbd } from "@otterflo/ui/components/kbd";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { HugeiconsIcon, Settings02Icon } from "@otterflo/ui/lib/icons";
import { AskFirst } from "@/features/empty/ask-first";
import { RoutinesPicture } from "@/features/empty/pictures";
import { useTaskTeams } from "@/lib/api/use-teams";
import { guideUrl } from "@/lib/guide";
import { at } from "@/lib/links";
import type { NewRoutineSearch, TemplateId } from "./paths";

/** Routines that need little more than a name, as somebody would ask for them. */
const TEMPLATES: readonly { id: TemplateId; words: string; icon: ColorIconName }[] = [
  { id: "morning-brief", words: "A brief each weekday morning", icon: "sun" },
  { id: "watch-folder", words: "Sum up every new file", icon: "folder" },
  { id: "webhook-task", words: "Make tasks from another app", icon: "tasks" },
];

/**
 * Where a routine starts: a line to ask for it in, a few to start from, and the settings for who would
 * rather fill them in. 1 to 4 open the ones under the line.
 */
export function StartHere({ title, search, focusId }: { title: string; /** What each of them takes along: the folder. */ search: NewRoutineSearch; /** The folder a chat about it works in. */ focusId?: string }) {
  const { teams } = useTaskTeams();
  return (
    <EmptyState
      as="h1"
      picture={<RoutinesPicture />}
      title={title}
      ask={<AskFirst words="Send a summary every Monday" focusId={focusId} label="What should run on its own" />}
      action={
        <div className="flex min-w-0 max-w-full flex-col items-center gap-2.5">
          {teams.length ? (
            <ul aria-label="Other ways to start" className="flex w-[282px] max-w-full flex-col">
              {TEMPLATES.map(({ id, words, icon }, index) => (
                <Start key={id} number={index + 1} icon={<ColorIcon name={icon} size={18} />} search={{ ...search, template: id }}>
                  {words}
                </Start>
              ))}
              <Start number={TEMPLATES.length + 1} icon={<HugeiconsIcon icon={Settings02Icon} strokeWidth={1.5} className="size-[18px] text-muted-foreground" />} search={{ ...search, template: "blank" }}>
                Set it up yourself
              </Start>
            </ul>
          ) : null}
          <a href={guideUrl("routines")} target="_blank" rel="noreferrer" className="rounded-md px-2 py-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground">
            How routines work
          </a>
        </div>
      }
      className="group/start min-h-full"
    />
  );
}

function Start({ number, icon, search, children }: { number: number; icon: ReactNode; search: NewRoutineSearch; children: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  useShortcut(link, String(number), () => link.current?.click());
  return (
    <li>
      <Link
        ref={link}
        {...at.newRoutine()}
        search={search}
        aria-keyshortcuts={String(number)}
        className="flex h-9 min-w-0 items-center gap-2.5 rounded-[10px] px-3.5 text-start text-sm text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <span aria-hidden className="flex shrink-0">
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate">{children}</span>
        {/* While somebody writes, the keys are letters of theirs. */}
        <Kbd aria-hidden variant="quiet" size="sm" className="group-has-[textarea:focus]/start:invisible">
          {number}
        </Kbd>
      </Link>
    </li>
  );
}
