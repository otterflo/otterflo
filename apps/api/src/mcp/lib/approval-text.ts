// What an approval card says for a tool call the MCP server holds: a short title ("Save
// plan.md"), one plain sentence ("OpenCode wants to save /General/plan.md.") and the input with
// secrets removed. The agent worker words the cards it makes the same way
// (apps/agents/src/otterflo/titles.ts and redact.ts). Framework-free.

type Args = Record<string, unknown>;

const SECRET_KEY = /(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i;
const MAX_STRING = 2_000;
const MAX_ITEMS = 50;
const MAX_DEPTH = 6;

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (Number.isFinite(value) ? (value as number) : null);
const clip = (text: string, max = 80) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** "/General/notes/Q4 roadmap.md" → "Q4 roadmap.md". */
function fileName(path: string | null): string {
  if (!path || path === '/') return 'the team folders';
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

/** "write_file" → "Write file". */
function humanize(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

export function approvalTitle(tool: string, args: Args): string {
  const path = str(args.path);
  switch (tool) {
    case 'write_file':
      return clip(`Save ${fileName(path)}`);
    case 'restore_version':
      return clip(`Restore ${fileName(path)} to version ${num(args.version) ?? '?'}`);
    case 'read_file':
      return clip(`Read ${fileName(path)}`);
    case 'list_files':
      return clip(path && path !== '/' ? `List ${fileName(path)}` : 'List the team folders');
    case 'search_files':
      return clip(`Search for "${str(args.query) ?? ''}"`);
    case 'list_versions':
      return clip(`List versions of ${fileName(path)}`);
    case 'create_task':
      return clip(`Create task "${str(args.title) ?? 'untitled'}"`);
    case 'update_task':
      return clip(`Update task ${str(args.id) ?? ''}`.trim());
    case 'get_task':
      return clip(`Read task ${str(args.id) ?? ''}`.trim());
    case 'list_tasks':
      return 'List tasks';
    case 'next_task':
      return 'Find the next task';
    default:
      return clip(humanize(tool));
  }
}

export function approvalDetails(agentName: string, tool: string, args: Args): string {
  const path = str(args.path);
  switch (tool) {
    case 'write_file':
      return `${agentName} wants to save ${path ?? 'a file'}.`;
    case 'restore_version':
      return `${agentName} wants to restore ${path ?? 'a file'} to version ${num(args.version) ?? '?'}.`;
    case 'create_task':
      return `${agentName} wants to create the task "${str(args.title) ?? 'untitled'}".`;
    case 'update_task':
      return `${agentName} wants to update ${str(args.id) ?? 'a task'}.`;
    default:
      return `${agentName} wants to use ${humanize(tool)}.`;
  }
}

function clean(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (${value.length} characters in all)` : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '…';
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((item) => clean(item, depth + 1));
    return value.length > MAX_ITEMS ? [...items, `… ${value.length - MAX_ITEMS} more`] : items;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, SECRET_KEY.test(key) ? '[removed]' : clean(item, depth + 1)]),
  );
}

/** A copy of a tool's input that is safe to show and store: secrets removed, long values cut. */
export function redactInput(input: unknown): Record<string, unknown> {
  const cleaned = clean(input ?? {}, 0);
  return cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? (cleaned as Record<string, unknown>) : { value: cleaned };
}
