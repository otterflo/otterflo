import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { composing } from "@/lib/composing";
import { at } from "@/lib/links";
import { useTaskTeams } from "@/lib/api/use-teams";
import { usePageAbout } from "@/features/chats/beside/about";
import { useEscape } from "@/features/tasks/page-keys";
import { PageTop } from "@/shell/page-top";
import { NewRoutineForm } from "./form-page";
import type { NewRoutineSearch } from "./paths";
import { ALL_ROUTINES } from "./routine-here";
import { StartHere } from "./start-here";
import { useOpensWhatIsMade } from "./use-made-here";
import { useStartFolder } from "./use-start-folder";

/** A new routine: a page that asks what it should do, or its settings when they start from something. */
export function NewRoutinePage() {
  const search = useSearch({ strict: false }) as NewRoutineSearch;
  return search.template || search.proposal ? <NewRoutineForm /> : <AskForRoutine />;
}

function AskForRoutine() {
  const search = useSearch({ strict: false }) as NewRoutineSearch;
  const navigate = useNavigate();
  const page = useRef<HTMLDivElement>(null);
  const { byId } = useTaskTeams();
  const { isAsked, teamId, project } = useStartFolder(search);
  const team = isAsked && teamId ? byId.get(teamId) : undefined;
  const folder = project?.name ?? team?.name;
  const focusId = isAsked ? (project?.nodeId ?? team?.rootId) : undefined;
  usePageAbout(null, focusId);
  useOpensWhatIsMade(page, true);
  useEscape(page, [
    () => {
      void navigate({ ...at.routines(), search: search.team ? { team: search.team } : {} });
      return true;
    },
  ]);

  // Whoever comes here wants to say what it should do. The line is there once the folders are.
  const isIn = useRef(false);
  useEffect(() => {
    const line = isIn.current ? null : page.current?.querySelector("textarea");
    if (!line) return;
    isIn.current = true;
    line.focus();
  });

  return (
    <ShortcutScope page className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop>
        <Crumbs items={[ALL_ROUTINES, { label: "New routine" }]} />
      </PageTop>
      <div
        ref={page}
        className="min-h-0 flex-1 overflow-y-auto"
        onKeyDown={(event) => {
          // The first Escape leaves the line, the next one the page.
          if (event.key !== "Escape" || composing(event.nativeEvent) || !(event.target instanceof HTMLTextAreaElement)) return;
          event.preventDefault();
          event.stopPropagation();
          event.target.blur();
        }}
      >
        <StartHere title={folder ? `What should run on its own in ${folder}?` : "What should run on its own?"} search={search} focusId={focusId} />
      </div>
    </ShortcutScope>
  );
}
