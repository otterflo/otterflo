// The API image's commands for the server's operator, run on the host: `node dist/cli.js --help`.
// Today: suspending and resuming a workspace when the web app or sign-in is down (contracts/
// product-api.md, "Suspended workspaces"). It reads DATABASE_URL, and IAM database auth's settings
// (docs/self-hosting/database.md), and nothing else; the running API instances do the rest.
import pg from 'pg';
import { iamAuthFromEnvironment, pgConnection } from './database/lib/database-connection.js';
import { parseCommand, runCommand, USAGE, UsageError } from './workspaces/lib/suspension-command.js';

async function main(): Promise<number> {
  let command;
  try {
    command = parseCommand(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}\n`);
    return 2;
  }
  if (command.kind === 'help') {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    process.stderr.write('DATABASE_URL is not set.\n');
    return 2;
  }
  const client = new pg.Client({ ...pgConnection(url, iamAuthFromEnvironment(process.env)), application_name: 'otterflo-api-cli' });
  try {
    await client.connect();
  } catch (error) {
    process.stderr.write(`Postgres can't be reached: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  try {
    const output = await runCommand(command, async (sql, params) => (await client.query(sql, params)).rows);
    for (const line of output.lines) process.stdout.write(`${line}\n`);
    if (output.error) process.stderr.write(`${output.error}\n`);
    return output.code;
  } catch (error) {
    process.stderr.write(`${error instanceof UsageError || error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  } finally {
    await client.end().catch(() => undefined);
  }
}

process.exitCode = await main();
