// The host's command for suspended workspaces (contracts/product-api.md, "Suspended workspaces"),
// run from the API image when the web app or sign-in is down. src/cli.ts wires it to Postgres.
// Framework-free.
import {
  findWorkspace,
  insertSuspension,
  liftSuspension,
  listSuspensions,
  MAX_REASON_LENGTH,
  OPERATOR_NAME,
  type Query,
  type SuspensionPerson,
  type SuspensionView,
  suspensionLogLine,
} from './suspensions.js';

export const USAGE = `Usage:
  node dist/cli.js workspaces suspend <id or slug> --reason "<why>" [--by <email>]
  node dist/cli.js workspaces resume <id or slug> [--by <email>]
  node dist/cli.js workspaces suspensions [--all]

Suspending stops the workspace's runs, ends its sessions and turns its cloud machines off; the
running API does that within 30 seconds. Its data is left alone. --by names a person with an
account here as who did it; without it, "${OPERATOR_NAME}".`;

export type Command =
  | { kind: 'suspend'; workspace: string; reason: string; by: string | null }
  | { kind: 'resume'; workspace: string; by: string | null }
  | { kind: 'list'; all: boolean }
  | { kind: 'help' };

/** A usage error: exit code 2. */
export class UsageError extends Error {}

/** `workspaces suspend|resume|suspensions …`, or a UsageError saying what's wrong. */
export function parseCommand(argv: readonly string[]): Command {
  const flags = new Map<string, string | true>();
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') return { kind: 'help' };
    if (arg === '--all') {
      flags.set('all', true);
    } else if (arg === '--reason' || arg === '--by') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${arg} needs a value.`);
      flags.set(arg.slice(2), value);
      i++;
    } else if (arg.startsWith('--reason=') || arg.startsWith('--by=')) {
      const [name, ...rest] = arg.slice(2).split('=');
      flags.set(name!, rest.join('='));
    } else if (arg.startsWith('-')) {
      throw new UsageError(`Unknown option ${arg}.`);
    } else {
      words.push(arg);
    }
  }
  const [group, action, workspace, ...extra] = words;
  if (!group) return { kind: 'help' };
  if (group !== 'workspaces') throw new UsageError(`Unknown command ${group}.`);
  const by = typeof flags.get('by') === 'string' ? (flags.get('by') as string).trim() || null : null;
  if (action === 'suspensions') {
    if (workspace !== undefined) throw new UsageError('suspensions takes no workspace.');
    return { kind: 'list', all: flags.get('all') === true };
  }
  if (action !== 'suspend' && action !== 'resume') throw new UsageError(`Unknown action ${action ?? '(none)'}: suspend, resume or suspensions.`);
  if (!workspace || extra.length) throw new UsageError(`${action} takes one workspace: its id or slug.`);
  if (action === 'resume') return { kind: 'resume', workspace, by };
  const reason = typeof flags.get('reason') === 'string' ? (flags.get('reason') as string).trim() : '';
  if (!reason) throw new UsageError('suspend needs --reason "<why>".');
  if (reason.length > MAX_REASON_LENGTH) throw new UsageError(`--reason takes at most ${MAX_REASON_LENGTH} characters.`);
  return { kind: 'suspend', workspace, reason, by };
}

export interface CommandOutput {
  /** Lines for stdout: each suspension as one JSON object. */
  lines: string[];
  /** For stderr: what was refused. */
  error?: string;
  /** 0 done, 1 refused. */
  code: 0 | 1;
}

/** Who did it: the account `--by` names, or the server's operator. */
async function personOf(query: Query, by: string | null): Promise<SuspensionPerson | string> {
  if (!by) return { userId: null, name: OPERATOR_NAME };
  const rows = await query(`SELECT "id", "name", "email" FROM "users" WHERE lower("email") = lower($1)`, [by]);
  const row = rows[0];
  if (!row) return `No account here has the address ${by}.`;
  return { userId: String(row.id), name: String(row.name || row.email) };
}

const line = (view: SuspensionView) => JSON.stringify(view);

/** Runs a parsed command against the database. */
export async function runCommand(command: Exclude<Command, { kind: 'help' }>, query: Query): Promise<CommandOutput> {
  if (command.kind === 'list') return { lines: (await listSuspensions(query, command.all)).map(line), code: 0 };
  const workspace = await findWorkspace(query, command.workspace);
  if (!workspace) return { lines: [], error: `No workspace has the id or slug ${command.workspace}.`, code: 1 };
  const by = await personOf(query, command.by);
  if (typeof by === 'string') return { lines: [], error: by, code: 1 };
  if (command.kind === 'suspend') {
    const view = await insertSuspension(query, { workspaceId: workspace.id, reason: command.reason, by, source: 'host' });
    if (!view) return { lines: [], error: `${workspace.name} is suspended already.`, code: 1 };
    return { lines: [suspensionLogLine('workspace.suspended', view), line(view)], code: 0 };
  }
  const view = await liftSuspension(query, workspace.id, by, 'host');
  if (!view) return { lines: [], error: `${workspace.name} isn't suspended.`, code: 1 };
  return { lines: [suspensionLogLine('workspace.resumed', view), line(view)], code: 0 };
}
