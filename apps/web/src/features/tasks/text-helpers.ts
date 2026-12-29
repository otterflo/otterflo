/*
 * Text helpers for the task screens, without React: a description's checklist.
 */

/** The description with the checkbox on `line` (1-based) ticked or cleared. */
export function toggleChecklistLine(text: string, line: number): string {
  const lines = text.split("\n");
  const current = lines[line - 1];
  if (current === undefined) return text;
  const match = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\].*)$/.exec(current);
  if (!match) return text;
  lines[line - 1] = `${match[1]}${match[2] === " " ? "x" : " "}${match[3]}`;
  return lines.join("\n");
}
