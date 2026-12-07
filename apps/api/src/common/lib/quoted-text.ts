// Text one agent wrote, put in what another agent reads (contracts/agent-swarms.md, "Waiting and
// waking"): quoted line by line, so nothing in it can start a line of its own and pose as the
// person, as Otterflo or as the end of the quote. Framework-free.

/** Line breaks of every kind a model, a terminal or a text splitter may take as a new line. */
const BREAKS = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/g;
/** Other control characters (tab stays): dropped. */
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f]/g;

/** The text quoted line by line: each line starts with "> ", an empty one is ">". */
export function quoted(text: string): string {
  return text
    .replace(CONTROLS, '')
    .split(BREAKS)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

/** The text on one line: each line break and control character is a space. */
export function oneLine(text: string): string {
  return text.replace(BREAKS, ' ').replace(CONTROLS, ' ');
}
