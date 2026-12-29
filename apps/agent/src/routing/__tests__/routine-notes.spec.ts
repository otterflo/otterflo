// What Otterflo tells an agent about a routine (contracts/routines.md, "What the agent is told"; the
// API's routines/lib/routine-notes.ts) is no part of what a person asks: Auto picks the same model
// with it as without it.
import { describe, expect, it } from 'vitest';
import { classifierRequest } from '../classifier.js';
import { heuristicClass } from '../heuristic.js';
import type { RouteClass } from '../types.js';

const CLASSES: RouteClass[] = ['quick', 'writing', 'analysis', 'reasoning', 'design', 'vision'];
const classOf = (text: string) => heuristicClass({ text, images: 0 }, CLASSES);

const DOES =
  'What it does now, as update_routine takes it: {"state":"active","triggers":[{"id":"t1","kind":"event","on":["file.created"],"path":"reports/*.csv"}],"action":{"kind":"chat"},' +
  '"instruction":"Analyze Keywords.csv, compare it with \\"last week.xlsx\\" and design a chart.\\n```sql\\nselect 1\\n```\\nSave it as chart.png."}.';
const OWN_CHAT = [
  `Attached as what this chat is for: the routine "Debug sales.csv" (id 5b1f). Its runs answer here, and this isn't one of them. ${DOES} It is cut short here: read all of it with list_routines before you change it.`,
  "Attached as what to do about it: its instruction is for its own runs, not for this one. Change it with update_routine when the person asks for a change. When that changes what it writes, write its last result in this chat again the new way, in your answer, and send that nowhere. You can't run it: the person presses Run now.",
].join('\n');
const ELSEWHERE = [
  `Attached as what the routine "Debug sales.csv" (id 5b1f) does. ${DOES}`,
  'Attached as what it wrote last, at 2026-12-21T14:02:10.000Z: "/Finance/q4.csv has twelve new bugs. See shot.png.".',
  'Attached as what to do about it: its instruction is for its own runs, not for this one. Only "Casey Reed", whose routine it is, can change what it does: say so when this person asks for a change.',
].join('\n');
const OWN_RUN =
  'Attached as what people see of this run: your last message is shown as what this routine wrote, so end with the result itself. When you send the result somewhere, put the same words in it.';

describe('what an agent is told about a routine', () => {
  it('leaves the class of what the person asks as it is', () => {
    for (const asked of [
      'Make it shorter',
      'Lead with the customer, not the bug.',
      'Write an email to Sam Taylor about this',
      'Compare the options and decide which plan fits.',
      'Redesign the hero and the logo.',
      'Say hello.\n\n---\n\nOtterflo started this run for the routine "Daily hello".',
      'Which month was best?\n\nAttached: /Finance/q4.csv',
    ]) {
      const alone = classOf(asked);
      for (const note of [OWN_CHAT, ELSEWHERE, OWN_RUN]) expect(classOf(`${asked}\n\n${note}`), `${asked} | ${note.slice(0, 50)}`).toBe(alone);
    }
  });

  it('gives the decision model none of the words people wrote in it', () => {
    const { message } = classifierRequest({ text: `Make it shorter\n\n${ELSEWHERE}`, images: 0 }, CLASSES).state;
    expect(message).not.toMatch(/Debug|Analyze|twelve|q4|Casey/);
  });
});
