// A source's status from the runner's connection test (contracts/data-sources.md, "Connection
// test"). It refuses a superuser, a replication role and a session that isn't read-only, and warns
// about a role that can write or create: every query runs in BEGIN READ ONLY. Framework-free.
import { fingerprintComment } from './setup-script.js';
import type { Enforcement, RunnerCheck, SourceCheck } from './source-types.js';

/** A login with write rights is allowed: every query still runs in `BEGIN READ ONLY`. */
export const LOGIN_CAN_WRITE = 'This login can write. Every query still runs read-only.';

/** The same for an audience's role under database roles. */
export const roleCanWrite = (role: string) => `The role ${role} can write. Every query still runs read-only.`;

export function statusFrom(
  check: RunnerCheck,
  options: { enforcement: Enforcement; roles: string[]; fingerprint: string | null; tables: number },
): SourceCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  const user = check.user;
  if (!check.transactionReadOnly) problems.push(`Transactions of ${user} aren't read-only, even inside BEGIN READ ONLY.`);
  if (check.superuser) problems.push(`${user} is a superuser. Connect with a role that can only read.`);
  if (check.replication) problems.push(`${user} has the replication right. Connect with a role that can only read.`);
  if (check.writable.count > 0) warnings.push(LOGIN_CAN_WRITE);
  if (check.create.database) warnings.push(`${user} can create schemas in the database.`);
  if (check.create.schemas.length) warnings.push(`${user} can create tables in ${check.create.schemas.join(', ')}.`);
  if (check.createDb) warnings.push(`${user} can create databases.`);
  if (check.createRole) warnings.push(`${user} can create roles.`);

  if (options.enforcement === 'database') {
    for (const role of options.roles) {
      const found = check.roles.find((checked) => checked.role === role);
      if (!found?.exists) {
        problems.push(`The role ${role} doesn't exist. Run the setup script.`);
        continue;
      }
      if (!found.canSet) problems.push(`${user} can't switch to ${role}. Run the setup script.`);
      if (found.superuser) problems.push(`${role} is a superuser. Run the setup script.`);
      if (found.writable.count > 0) warnings.push(roleCanWrite(role));
      if (!found.schema.exists || found.schema.views === 0) {
        problems.push(`The schema ${role} has no views. Run the setup script.`);
      } else if (options.fingerprint && found.schema.comment !== fingerprintComment(options.fingerprint)) {
        warnings.push(`The views in ${role} are out of date. Run the setup script again.`);
      }
    }
  }

  const status = problems.length ? 'refused' : warnings.length ? 'warning' : 'ready';
  const message = problems[0] ?? warnings[0] ?? `Connected as ${user}, read-only.`;
  return { status, message, problems, warnings, serverVersion: check.serverVersion, tables: options.tables };
}
