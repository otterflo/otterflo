// What an agent is told about a routine (contracts/routines.md, "What the agent is told"): in the
// routine's own run, that its last message is what the routine wrote; in a person's run in the
// routine's chat, or about the routine elsewhere, what it does now and what to do about it. Every
// line starts with `Attached as what`, so nothing in it counts when Auto picks a model
// (apps/agent, routing/heuristic.ts), and what people wrote is between quotes it can't close.
// Framework-free.
import { inQuotes, jsonInLine, nameInQuotes } from '../../common/lib/quoted-text.js';
import type { Action, RoutineState, Trigger } from './routine-types.js';

/** For a routine's own run: people see the first line of what it ends with (`wrote`), so that is the result. */
export const OWN_RUN_NOTE =
  'Attached as what people see of this run: your last message is shown as what this routine wrote, so end with the result itself. ' +
  'When you send the result somewhere, put the same words in it.';

/** The most characters of what a routine does now, and of what it wrote last. */
const NOW_MAX = 6_000;
export const LAST_MAX = 8_000;

/** A routine as a run of its person's is told it. */
export interface ToldRoutine {
  id: string;
  name: string;
  state: RoutineState;
  triggers: readonly Trigger[];
  action: Action;
  instruction: string;
  /** Its owner's name, when that isn't who the run works for. */
  ownedBy: string | null;
  /** In its own chat, or in another about it with what it wrote last, when they may read that. */
  place: { own: true } | { own: false; last: { text: string; at: Date } | null };
}

/** A trigger as update_routine takes it: those only people add are kept by their id and kind. */
function asInput(trigger: Trigger): object {
  const { id, kind } = trigger;
  if (kind === 'schedule') return { id, kind, cron: trigger.cron, timeZone: trigger.timeZone };
  if (kind === 'event') return { id, kind, on: trigger.on, ...(trigger.path ? { path: trigger.path } : {}), ...(trigger.status ? { status: trigger.status } : {}) };
  return { id, kind };
}

function doesNow({ state, triggers, action, instruction }: ToldRoutine): string {
  const now = jsonInLine({ state, triggers: triggers.map(asInput), action, instruction }, NOW_MAX);
  if (!now) return "What it does now is too long to show here: read it with list_routines.";
  return `What it does now, as update_routine takes it: ${now.json}.${now.cut ? ' It is cut short here: read all of it with list_routines before you change it.' : ''}`;
}

const whatToDo = ({ ownedBy, place }: ToldRoutine): string =>
  'Attached as what to do about it: its instruction is for its own runs, not for this one. ' +
  (ownedBy === null
    ? `Change it with update_routine when the person asks for a change. When that changes what it writes, write its last result${place.own ? ' in this chat' : ''} ` +
      "again the new way, in your answer, and send that nowhere. You can't run it: the person presses Run now."
    : `Only ${nameInQuotes(ownedBy)}, whose routine it is, can change what it does: say so when this person asks for a change.`);

/** The lines for one routine, in one note. */
export function routineNote(routine: ToldRoutine): string {
  const { place } = routine;
  const named = `the routine ${nameInQuotes(routine.name)} (id ${routine.id})`;
  const last = !place.own && place.last;
  return [
    place.own ? `Attached as what this chat is for: ${named}. Its runs answer here, and this isn't one of them. ${doesNow(routine)}` : `Attached as what ${named} does. ${doesNow(routine)}`,
    ...(last ? [`Attached as what it wrote last, at ${last.at.toISOString()}: ${inQuotes(last.text, LAST_MAX)}.`] : []),
    whatToDo(routine),
  ].join('\n');
}
