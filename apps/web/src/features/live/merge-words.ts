import { editsOf, type Edit } from "@/features/changes/merge-units";
import { wordsOf } from "@/features/changes/word-diff";

/*
 * One block of a page that changed outside while people in the room were writing in it: both keep
 * their words. What each side wrote goes in where it wrote it. Where both changed the very same words
 * theirs win, as in the rest of the page (./page-merge.ts), but a sentence somebody just wrote there
 * stays right behind them: no version has it yet, so nothing could bring it back.
 */

/** This many new words are a correction, which may give way. More of them are something somebody wrote. */
const FEW_WORDS = 3;

const WORD = /[\p{L}\p{N}]/u;
/** Goes right behind a word. */
const CLOSES = /^[\s.,;:!?…)\]}"'”’]/u;

/** A text in pieces: its words, the marks beside them, and what stands between; or its lines. */
function piecesOf(text: string, by: "words" | "lines"): string[] {
  if (by === "lines") return text.split(/(\r\n|\n|\r)/).filter((piece) => piece !== "");
  const pieces: string[] = [];
  let at = 0;
  for (const { start, end } of wordsOf(text)) {
    if (start > at) pieces.push(text.slice(at, start));
    pieces.push(text.slice(start, end));
    at = end;
  }
  if (at < text.length) pieces.push(text.slice(at));
  return pieces;
}

const saidIn = (pieces: readonly string[]): string[] => pieces.flatMap((piece) => wordsOf(piece).flatMap(({ text }) => (WORD.test(text) ? [text] : [])));

/** How many of the words in `pieces` stand in none of `known`. */
function newWords(pieces: readonly string[], ...known: ReadonlyArray<readonly string[]>): number {
  const left = new Map<string, number>();
  for (const word of known.flatMap(saidIn)) left.set(word, (left.get(word) ?? 0) + 1);
  let count = 0;
  for (const word of saidIn(pieces)) {
    const had = left.get(word) ?? 0;
    if (had > 0) left.set(word, had - 1);
    else count++;
  }
  return count;
}

/** Whether `text` has more words that `known` lacks than a correction would. */
export const isWriting = (text: string, known: string): boolean => newWords([text], [known]) > FEW_WORDS;

interface Side {
  pieces: readonly string[];
  edits: readonly Edit[];
}

/** A side's edits; two with nothing but a space or a mark between them are one. */
function sideOf(base: readonly string[], pieces: readonly string[]): Side {
  const edits: Edit[] = [];
  for (const edit of editsOf(base, pieces)) {
    const last = edits.at(-1);
    if (last && !base.slice(last.to, edit.from).some((piece) => WORD.test(piece))) edits[edits.length - 1] = { from: last.from, to: edit.to, start: last.start, end: edit.end };
    else edits.push(edit);
  }
  return { pieces, edits };
}

const wrote = ({ pieces }: Side, { start, end }: Edit) => pieces.slice(start, end);
const holds = (whole: readonly string[], part: readonly string[]) => part.length > 0 && whole.join("").includes(part.join(""));

/** Edits about the same pieces of the base. */
interface Meeting {
  theirs: Edit[];
  ours: Edit[];
}

const meet = (a: Edit, b: Edit) => a.from < b.to && b.from < a.to;

function meetingsOf(theirs: Side, ours: Side): Meeting[] {
  let meetings: Meeting[] = theirs.edits.map((edit) => ({ theirs: [edit], ours: [] }));
  for (const our of ours.edits) {
    const met = meetings.filter((each) => each.theirs.some((their) => meet(their, our)));
    if (met.length === 0) meetings.push({ theirs: [], ours: [our] });
    else {
      meetings = meetings.filter((each) => !met.includes(each));
      meetings.push({ theirs: met.flatMap((each) => each.theirs), ours: [...met.flatMap((each) => each.ours), our] });
    }
  }
  return meetings;
}

const spaceBetween = (before: string, after: string) => (before === "" || after === "" || /\s$/.test(before) || CLOSES.test(after) ? "" : " ");

/** The block with what both sides wrote in it. `theirs` and `ours` both differ from `base`. */
export function mergeWords(base: string, theirs: string, ours: string, by: "words" | "lines" = "words"): string {
  if (theirs === base || ours === theirs) return ours;
  if (ours === base) return theirs;
  const B = piecesOf(base, by);
  const T = sideOf(B, piecesOf(theirs, by));
  const O = sideOf(B, piecesOf(ours, by));

  interface Step {
    from: number;
    to: number;
    text: string;
    /** Words of ours that go behind what theirs made of the same place. */
    kept: string;
  }
  const steps: Step[] = [];
  for (const { theirs: their, ours: our } of meetingsOf(T, O)) {
    const all = [...their, ...our];
    const from = Math.min(...all.map((edit) => edit.from));
    const to = Math.max(...all.map((edit) => edit.to));
    // What stands there by theirs: their edits, and the base between them.
    let at = from;
    const text: string[] = [];
    for (const edit of their.length > 0 ? their : our) {
      text.push(...B.slice(at, edit.from), ...wrote(their.length > 0 ? T : O, edit));
      at = edit.to;
    }
    text.push(...B.slice(at, to));
    const kept = their.length === 0 ? [] : our.filter((edit) => !holds(text, wrote(O, edit)) && newWords(wrote(O, edit), B.slice(edit.from, edit.to), text) > FEW_WORDS);
    steps.push({ from, to, text: text.join(""), kept: kept.map((edit) => wrote(O, edit).join("")).reduce((all, each) => all + spaceBetween(all, each) + each, "") });
  }
  // At one place what is put in goes before what is replaced there, and theirs before ours, whose writer goes on at the end.
  const place = new Map(steps.map((step, index) => [step, index]));
  steps.sort((a, b) => a.from - b.from || a.to - b.to || place.get(a)! - place.get(b)!);

  let out = "";
  let at = 0;
  steps.forEach((step, index) => {
    out += B.slice(at, step.from).join("");
    at = step.to;
    const next = steps[index + 1];
    if (step.from === step.to && next && next.from === step.from && next.to === step.to) {
      // Both wrote at the same place: once, where one has all of what the other wrote.
      if (next.text.includes(step.text)) return;
      if (step.text.includes(next.text)) next.text = "";
    }
    out += step.text;
    if (!step.kept) return;
    out += spaceBetween(out, step.kept) + step.kept;
    out += spaceBetween(out, B[at] ?? "");
  });
  return out + B.slice(at).join("");
}
