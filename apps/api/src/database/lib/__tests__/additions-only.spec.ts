// The database only gets additions, so the frozen version keeps running on it: going back is a deploy
// and nothing else. This reads every newer migration as text, the API's and the storage service's,
// and fails on what the frozen version could trip over. scripts/frozen-database.sh is the other
// half: the frozen version's own end-to-end suite on the database these migrations make. That one
// finds what no text shows, such as a new column whose name makes an old query ambiguous.
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { refusals, type Refusal } from '../additions-only.js';
import { migrationTimestamp } from '../migration-state.js';

/** The frozen version, and the last and the count of its migrations. */
const FROZEN = {
  tag: 'v0.33.3',
  api: { last: 1797740000000, count: 128, deletesFrom: undefined },
  // Its source deletes from these alone, so a new table may point at any other without saying ON DELETE.
  storage: { last: 10, count: 10, deletesFrom: ['chunk_claims', 'chunk_tombstones', 'chunks', 'live_rooms', 'redis_outbox', 'repo_folders'].map((table) => `storage.${table}`) },
};

/**
 * Migrations that do more than add, by name (`1797750000000-NewThing`, `0011_new_thing`), and why
 * the frozen version keeps working all the same. The reason says what it does with the change: which
 * of its statements meet it, and what they get.
 */
const ALLOWED: Record<string, string> = {};

const API = new URL('../../migrations/', import.meta.url);
const STORAGE = new URL('../../../../../storage/migrations/', import.meta.url);
const WORKFLOW = new URL('../../../../../../.github/workflows/frozen-database.yml', import.meta.url);

interface Found {
  file: string;
  number: number;
  /** What it sends the database going up, and what of it can't be read. */
  sql: string[];
  unread: Refusal[];
}

/** Every file in a folder that its service runs, in the order it runs them. */
function migrations(folder: URL, runs: RegExp, number: (file: string) => string | null | undefined, read: (file: string, text: string) => Pick<Found, 'sql' | 'unread'>): Found[] {
  return readdirSync(folder)
    .filter((file) => runs.test(file))
    .map((file) => ({ file, number: Number(number(file) ?? Number.NaN), ...read(file, readFileSync(new URL(file, folder), 'utf8')) }))
    .sort((a, b) => a.number - b.number);
}
const api = () => migrations(API, /\.[tj]s$/, migrationTimestamp, sentBy);
const storage = () => migrations(STORAGE, /\.sql$/, (file) => /^(\d+)_\w+\.sql$/.exec(file)?.[1], (_file, text) => ({ sql: [text], unread: [] }));

const nameOf = (file: string) => file.replace(/\.\w+$/, '');
const refusedOf = (found: Found[], frozen: { deletesFrom?: readonly string[] }) => [...found.flatMap((one) => one.unread), ...refusals(found, frozen.deletesFrom)];
const told = ({ file, statement, why }: Refusal) => `${file}\n    ${statement.length > 400 ? `${statement.slice(0, 400)}…` : statement}\n    ${why}`;

describe.each([
  ["the API's", api, FROZEN.api],
  ["the storage service's", storage, FROZEN.storage],
] as const)("%s migrations", (_whose, all, frozen) => {
  const newer = () => all().filter(({ number }) => !(number <= frozen.last));

  it(`only add to the database after ${FROZEN.tag}'s`, () => {
    const left = refusedOf(newer(), frozen).filter(({ file }) => !(nameOf(file) in ALLOWED));
    if (left.length) expect.fail(`${FROZEN.tag} has to keep running on this database, and could trip over:\n\n${left.map(told).join('\n\n')}\n`);
  });

  it(`have numbers after ${FROZEN.tag}'s last, so that none goes unseen`, () => {
    expect(all().filter(({ number }) => Number.isNaN(number)).map(({ file }) => file)).toEqual([]);
    expect(all().filter(({ number }) => number <= frozen.last)).toHaveLength(frozen.count);
  });
});

it('ALLOWED has only migrations that need it, and says why', () => {
  const refused = new Set([...refusedOf(api(), FROZEN.api), ...refusedOf(storage(), FROZEN.storage)].map(({ file }) => nameOf(file)));
  for (const [name, reason] of Object.entries(ALLOWED)) {
    expect(refused, `${name} isn't refused, or isn't there: take it out of ALLOWED`).toContain(name);
    expect(reason.split(' ').length, `${name}'s reason doesn't say what ${FROZEN.tag} does with the change`).toBeGreaterThan(5);
  }
});

it('the frozen version is the one whose suites run on this database', () => {
  expect(/^ {2}FROZEN_TAG: (\S+)$/m.exec(readFileSync(WORKFLOW, 'utf8'))?.[1]).toBe(FROZEN.tag);
});

/** Migrations, by what they do. The tables `runs`, `chats` and `teams` are the frozen version's, with these columns of `runs`: title, chat_id, team_id, status, meta, size, room, created_at, archived_at. */
const ADDITIONS: Array<[what: string, ...sql: string[]]> = [
  ['a new table', `CREATE TABLE "apps" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "name" text NOT NULL, CONSTRAINT "pk_apps" PRIMARY KEY ("id"), CONSTRAINT "chk_apps_name" CHECK ("name" <> ''))`],
  [
    'anything done to a new table',
    `CREATE TABLE apps (id uuid PRIMARY KEY, team_id uuid NOT NULL REFERENCES teams (id) ON DELETE CASCADE)`,
    `ALTER TABLE "apps" ADD "slug" text NOT NULL, ADD "run_id" uuid, ADD CONSTRAINT "uq_apps_slug" UNIQUE ("slug"), ALTER COLUMN "team_id" DROP NOT NULL, DROP COLUMN "id"`,
    `ALTER TABLE "apps" ADD CONSTRAINT "fk_apps_run" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    `CREATE UNIQUE INDEX "uq_apps_lower_slug" ON "apps" (lower("slug"), COALESCE("team_id", '00000000-0000-0000-0000-000000000000'::uuid))`,
    `CREATE FUNCTION "apps_changed"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE "apps" SET "slug" = NEW."slug"; RETURN NEW; END; $$`,
    `CREATE TRIGGER "apps_changed" AFTER INSERT ON "apps" FOR EACH ROW EXECUTE FUNCTION "apps_changed"()`,
    `INSERT INTO "apps" ("slug", "team_id") SELECT lower(t."key"), t."id" FROM "teams" t WHERE t."id" = ANY($1::uuid[]) ON CONFLICT ("slug") DO UPDATE SET "slug" = EXCLUDED."slug"`,
    `UPDATE "apps" SET "slug" = 'a'`,
    `DELETE FROM "apps" WHERE "slug" = 'a'`,
    `DROP TRIGGER "apps_changed" ON "apps"`,
    `ALTER TABLE "apps" RENAME COLUMN "slug" TO "address"`,
    `ALTER TABLE "apps" RENAME TO "team_apps"`,
    `DROP TABLE "team_apps"`,
  ],
  ['a column that may be null', `ALTER TABLE "runs" ADD "app_id" uuid`, `ALTER TABLE runs ADD COLUMN note text NULL, ADD COLUMN "check" jsonb`],
  ['a column with a default', `ALTER TABLE "runs" ADD "kind" text NOT NULL DEFAULT 'chat'`, `ALTER TABLE "runs" ADD "seen_at" TIMESTAMP WITH TIME ZONE DEFAULT now(), ADD "tags" text[] NOT NULL DEFAULT ARRAY['a', 'b']::text[], ADD "marks" text[]`, `ALTER TABLE "runs" DROP COLUMN "marks"`],
  [
    'NOT NULL on a new column, while it has a default',
    `ALTER TABLE "runs" ADD "kind" text`,
    `ALTER TABLE "runs" ALTER COLUMN "kind" SET DEFAULT 'chat'`,
    `ALTER TABLE "runs" ALTER COLUMN "kind" SET NOT NULL`,
    `ALTER TABLE "runs" ALTER COLUMN "kind" DROP NOT NULL`,
    `ALTER TABLE "runs" ALTER COLUMN "kind" DROP DEFAULT`,
  ],
  ['a check on a new column with a default', `ALTER TABLE "runs" ADD "kind" text NOT NULL DEFAULT 'chat'`, `ALTER TABLE "runs" ADD CONSTRAINT "chk_runs_kind" CHECK ("kind" IN ('chat', 'task') AND "kind" IS NOT NULL)`],
  ['a check that lets null through', `ALTER TABLE "runs" ADD "note" text CHECK (char_length("note") <= 280), ADD "ended" text, ADD CONSTRAINT "chk_runs_ended" CHECK ("ended" IS NULL OR "ended" IS NOT NULL AND "ended"::date > '2020-01-01'::date)`],
  ['a check of the new columns between them', `ALTER TABLE "runs" ADD "pinned_at" timestamptz, ADD "hidden_at" timestamptz`, `ALTER TABLE "runs" ADD CHECK ("pinned_at" IS NULL OR "hidden_at" IS NULL)`],
  ['a unique key on a new column that stays null', `ALTER TABLE "runs" ADD "slug" text UNIQUE, ADD "team" uuid`, `CREATE UNIQUE INDEX "uq_runs_team_slug" ON "runs" ("team", lower("slug")) WHERE "slug" IS NOT NULL`, `ALTER TABLE "runs" ALTER COLUMN "slug" TYPE varchar(80)`],
  ['a foreign key from a new column', `ALTER TABLE "runs" ADD "from_chat_id" uuid REFERENCES "chats" ("id") ON DELETE SET NULL`],
  ['a foreign key to a new table', `CREATE TABLE "apps" ("id" uuid PRIMARY KEY)`, `ALTER TABLE "runs" ADD "app_id" uuid`, `ALTER TABLE "runs" ADD CONSTRAINT "fk_runs_app" FOREIGN KEY ("app_id") REFERENCES "apps"("id") ON DELETE SET NULL`],
  [
    'a constraint of its own that it changes, and a column',
    `ALTER TABLE "runs" ADD "kind" text CONSTRAINT "chk_runs_kind" CHECK ("kind" IN ('chat'))`,
    `ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_kind", ADD CONSTRAINT "chk_runs_kind" CHECK ("kind" IN ('chat', 'task'))`,
    `ALTER TABLE "runs" RENAME CONSTRAINT "chk_runs_kind" TO "chk_runs_what"`,
    `ALTER TABLE "runs" DROP CONSTRAINT "chk_runs_what"`,
    `ALTER TABLE "runs" ALTER COLUMN "kind" TYPE jsonb USING to_jsonb("kind")`,
    `ALTER TABLE "runs" RENAME COLUMN "kind" TO "what"`,
    `ALTER TABLE "runs" DROP COLUMN "what"`,
  ],
  [
    'a plain index on a table that existed',
    `CREATE INDEX "idx_runs_chat_id" ON "runs" ("chat_id", lower("title"), "created_at" DESC) WHERE "status" IN ('queued', 'running')`,
    `CREATE INDEX IF NOT EXISTS runs_meta ON public.runs USING gin (meta jsonb_path_ops)`,
    `CREATE INDEX runs_size ON runs (chat_id, (meta ->> 'kind'), (title || '')) INCLUDE (size) WHERE size > 0 AND chat_id <> '00000000-0000-0000-0000-000000000000'::uuid`,
    `DROP INDEX "public"."idx_runs_chat_id"`,
  ],
  ['a comment', `COMMENT ON COLUMN "runs"."title" IS 'What it''s about; DROP TABLE "runs"'`],
  ['reads', `SELECT "chat_id", count(*) FROM "runs" WHERE "title" IS NOT NULL GROUP BY "chat_id"`, `SELECT "id" FROM "runs" FOR UPDATE`, `SELECT "id" FROM "runs" FOR NO KEY UPDATE`, `WITH old AS (SELECT "id" FROM "runs") SELECT * FROM old AS k("id")`],
  ['an extension and a type of its own', `CREATE EXTENSION IF NOT EXISTS "pg_trgm"`, `CREATE TYPE "shade" AS ENUM ('light')`, `ALTER TYPE "shade" ADD VALUE 'dark'`, `DROP TYPE "shade"`],
  ['words that only look like more, in comments, strings and names', `-- DROP TABLE "runs";\n/* UPDATE "runs" /* SET */ "a" = 1; */ ALTER TABLE "runs" ADD "drop table" text DEFAULT 'UPDATE; -- it''s' ; ALTER TABLE "runs" ADD "b" text DEFAULT E'\\'; DROP TABLE "runs"; \\''`],
  ['the storage schema', `ALTER TABLE storage.nodes ADD COLUMN color text;\nCREATE TABLE storage.marks (node_id uuid PRIMARY KEY REFERENCES storage.nodes (id) ON DELETE CASCADE);\nCREATE INDEX marks_node ON storage.marks (node_id);\nDROP INDEX storage.marks_node;`],
];

const REFUSED: Array<[why: string, ...sql: string[]]> = [
  // Gone, or under another name.
  ['It drops the table runs', `DROP TABLE "runs"`],
  ['It drops the table runs', `CREATE TABLE "apps" ("id" uuid)`, `DROP TABLE IF EXISTS "apps", "runs" CASCADE`],
  ['It drops the column runs.title', `ALTER TABLE "runs" DROP COLUMN "title"`],
  ['It drops the column runs.title', `ALTER TABLE ONLY runs DROP IF EXISTS title`],
  ['It drops the constraint runs.uq_runs_title', `ALTER TABLE "runs" DROP CONSTRAINT IF EXISTS "uq_runs_title"`],
  ['It drops the index idx_runs', `DROP INDEX "public"."idx_runs"`],
  ['It drops the index idx_runs', `CREATE INDEX IF NOT EXISTS "idx_runs" ON "runs" ("title")`, `DROP INDEX "idx_runs"`],
  ['It drops the type mood', `DROP TYPE "mood"`],
  ['It drops the function runs_changed', `DROP FUNCTION "runs_changed"()`],
  ['It drops the trigger runs.changed', `DROP TRIGGER "changed" ON "runs"`],
  ['It drops what the frozen version may use', `DROP SCHEMA "storage" CASCADE`],
  ['It renames the table runs', `ALTER TABLE "runs" RENAME TO "jobs"`],
  ['It renames the column runs.title', `ALTER TABLE "runs" RENAME COLUMN "title" TO "name"`],
  ['It renames the column runs.title', `ALTER TABLE "runs" RENAME "title" TO "name"`],
  ['It renames the constraint runs.uq_runs_title', `ALTER TABLE "runs" RENAME CONSTRAINT "uq_runs_title" TO "uq_jobs_title"`],
  ['It renames the index idx_runs', `ALTER INDEX "idx_runs" RENAME TO "idx_jobs"`],
  ['It renames the type mood', `ALTER TYPE "mood" RENAME TO "moods"`],
  ['It changes the type mood', `ALTER TYPE "mood" ADD VALUE 'glad'`],
  // A column it had, that isn't what it was.
  ['It changes the column runs.title', `ALTER TABLE "runs" ALTER COLUMN "title" TYPE varchar(80)`],
  ['It changes the column runs.title', `ALTER TABLE "runs" ALTER "title" SET DATA TYPE jsonb USING "title"::jsonb`],
  ['It changes the column runs.title', `ALTER TABLE "runs" ALTER COLUMN "title" SET NOT NULL`],
  ['It changes the column runs.title', `ALTER TABLE "runs" ALTER COLUMN "title" DROP NOT NULL`],
  ['It changes the column runs.title', `ALTER TABLE "runs" ALTER COLUMN "title" SET DEFAULT 'New'`],
  ['It changes the column runs.title', `ALTER TABLE "runs" ALTER COLUMN "title" DROP DEFAULT`],
  ['may write a null to runs.title', `ALTER TABLE "runs" ADD CONSTRAINT "nn" NOT NULL "title"`],
  // Its rows.
  ['It updates rows of runs', `UPDATE "runs" SET "title" = 'x'`],
  ['It updates rows of runs', `ALTER TABLE "runs" ADD "note" text`, `UPDATE ONLY public.runs SET note = title`],
  ['It deletes rows of runs', `DELETE FROM "runs" WHERE "id" = $1`],
  ['It adds rows of runs', `INSERT INTO "runs" ("id") VALUES ($1)`],
  ['It deletes rows of runs', `CREATE TABLE "old_runs" ("id" uuid)`, `WITH gone AS (DELETE FROM "runs" RETURNING "id") INSERT INTO "old_runs" SELECT "id" FROM gone`],
  ['It empties a table', `TRUNCATE "runs"`],
  // What its inserts leave out.
  [`inserts leave runs.kind out`, `ALTER TABLE "runs" ADD "kind" text NOT NULL`],
  [`inserts leave runs.kind out`, `ALTER TABLE "runs" ADD COLUMN "note" text, ADD COLUMN "kind" text NOT NULL`],
  [`inserts leave runs.kind out`, `ALTER TABLE "runs" ADD "kind" text NOT NULL DEFAULT NULL`],
  [`inserts leave runs.kind out`, `ALTER TABLE "runs" ADD "kind" text DEFAULT 'chat' NOT NULL`, `ALTER TABLE "runs" ALTER COLUMN "kind" DROP DEFAULT`],
  [`inserts leave runs.kind out`, `ALTER TABLE "runs" ADD "kind" text NOT NULL DEFAULT 'chat'`, `ALTER TABLE "runs" ALTER COLUMN "kind" SET DEFAULT NULL`],
  [`inserts leave runs.kind out`, `ALTER TABLE "runs" ADD "kind" text`, `ALTER TABLE "runs" ALTER COLUMN "kind" SET NOT NULL`],
  [`inserts leave runs.kind out`, `ALTER TABLE "runs" ADD "kind" text`, `ALTER TABLE "runs" ADD CONSTRAINT "nn" NOT NULL "kind"`],
  ["this can't tell that it lets that through", `ALTER TABLE "runs" ADD "kind" text CHECK ("kind" IS NOT NULL)`],
  ["this can't tell that it lets that through", `ALTER TABLE "runs" ADD "task" uuid, ADD "chat" uuid`, `ALTER TABLE "runs" ADD CONSTRAINT "chk_one" CHECK (("task" IS NULL) <> ("chat" IS NULL))`],
  ["this can't tell that it lets that through", `ALTER TABLE "runs" ADD "task" uuid, ADD "chat" uuid`, `ALTER TABLE "runs" ADD CONSTRAINT "chk_one" CHECK (num_nonnulls("task", "chat") = 1)`],
  ["this can't tell that it lets that through", `ALTER TABLE "runs" ADD "done" boolean, ADD "result" text`, `ALTER TABLE "runs" ADD CONSTRAINT "chk" CHECK ("done" IS TRUE OR "result" IS NOT NULL)`],
  ["this can't tell that it lets that through", `ALTER TABLE "runs" ADD "kind" text DEFAULT 'chat', ADD "result" text`, `ALTER TABLE "runs" ADD CONSTRAINT "chk" CHECK ("kind" IS NULL OR "result" IS NOT NULL)`],
  ["this can't tell that it lets that through", `ALTER TABLE "runs" ADD "kind" text CHECK (CASE WHEN "kind" = 'chat' THEN true ELSE false END)`],
  ["this can't tell that it lets that through", `ALTER TABLE "runs" ADD CHECK (now() < '2030-01-01')`],
  ['is worked out for each row', `ALTER TABLE "runs" ADD "words" tsvector GENERATED ALWAYS AS (to_tsvector('simple', "title")) STORED`],
  ['It calls next_number()', `ALTER TABLE "runs" ADD "number" int DEFAULT next_number()`],
  ['It calls next_number()', `ALTER TABLE "runs" ADD "number" int`, `ALTER TABLE "runs" ALTER COLUMN "number" SET DEFAULT next_number()`],
  // Rows it could write, that a new rule forbids.
  ['writes runs.title and doesn', `ALTER TABLE "runs" ADD CONSTRAINT "chk" CHECK ("title" <> '')`],
  ['writes runs.title and doesn', `ALTER TABLE "runs" ADD "note" text, ADD CHECK ("note" IS NULL OR title IS NOT NULL)`],
  ['writes runs.title and doesn', `CREATE UNIQUE INDEX "uq" ON "runs" ("title")`],
  ['writes runs.title and doesn', `CREATE UNIQUE INDEX "uq" ON "runs" (lower("title"))`],
  ['writes runs.team_id and doesn', `ALTER TABLE "runs" ADD "slug" text, ADD CONSTRAINT "uq" UNIQUE ("team_id", "slug")`],
  ['writes runs.archived_at and doesn', `ALTER TABLE "runs" ADD "slug" text`, `CREATE UNIQUE INDEX "uq" ON "runs" ("slug") WHERE "archived_at" IS NULL`],
  ['writes runs.room and doesn', `ALTER TABLE "runs" ADD CONSTRAINT "ex" EXCLUDE USING gist ("room" WITH =)`],
  ['writes runs.chat_id and doesn', `ALTER TABLE "runs" ADD CONSTRAINT "fk" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE`],
  ['writes no such key', `ALTER TABLE "runs" ADD "key" uuid PRIMARY KEY DEFAULT gen_random_uuid()`],
  // Its own rows against each other: the same default in all of them, or a null that counts as a value.
  ["they'd collide", `ALTER TABLE "runs" ADD "slug" text NOT NULL DEFAULT '' UNIQUE`],
  ["they'd collide", `ALTER TABLE "runs" ADD "slug" text`, `CREATE UNIQUE INDEX "uq" ON "runs" (COALESCE("slug", ''))`],
  ["they'd collide", `ALTER TABLE "runs" ADD "slug" text`, `CREATE UNIQUE INDEX "uq" ON "runs" ("slug") NULLS NOT DISTINCT`],
  ["they'd collide", `ALTER TABLE "runs" ADD "slug" text`, `ALTER TABLE "runs" ADD CONSTRAINT "uq" UNIQUE NULLS NOT DISTINCT ("slug")`],
  ['a default that has to be in the other table', `ALTER TABLE "runs" ADD "from_chat_id" uuid DEFAULT '00000000-0000-0000-0000-000000000000' REFERENCES "chats"("id") ON DELETE SET NULL`],
  ['holds because the frozen version leaves it null', `ALTER TABLE "runs" ADD "slug" text UNIQUE`, `ALTER TABLE "runs" ALTER COLUMN "slug" SET DEFAULT ''`],
  ['holds because the frozen version leaves it null', `ALTER TABLE "runs" ADD "from_chat_id" uuid REFERENCES "chats"("id") ON DELETE CASCADE`, `ALTER TABLE "runs" ALTER COLUMN "from_chat_id" SET DEFAULT gen_random_uuid()`],
  // Its deletes.
  ['that reaches runs fails', `CREATE TABLE "apps" ("run_id" uuid NOT NULL REFERENCES "runs" ("id"))`],
  ['that reaches runs fails', `CREATE TABLE "apps" ("run_id" uuid, CONSTRAINT "fk" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE NO ACTION ON UPDATE CASCADE)`],
  ['that reaches chats fails', `ALTER TABLE "runs" ADD "from_chat_id" uuid`, `ALTER TABLE "runs" ADD CONSTRAINT "fk" FOREIGN KEY ("from_chat_id") REFERENCES "chats"("id") ON DELETE RESTRICT`],
  ['that reaches runs fails', `CREATE TABLE "apps" ("run_id" uuid)`, `ALTER TABLE "apps" ADD CONSTRAINT "fk" FOREIGN KEY ("run_id") REFERENCES "runs"("id")`],
  ['that reaches runs fails', `CREATE TABLE "apps" ("id" uuid)`, `ALTER TABLE "apps" ADD "run_id" uuid REFERENCES "runs"("id")`],
  ['that reaches apps fails', `CREATE TABLE "apps" ("id" uuid PRIMARY KEY, "team_id" uuid REFERENCES "teams" ("id") ON DELETE CASCADE)`, `CREATE TABLE "app_files" ("app_id" uuid NOT NULL REFERENCES "apps" ("id"))`],
  // Run by its own statements.
  ['Its trigger runs when the frozen version writes to runs', `CREATE TRIGGER "t" AFTER INSERT OR UPDATE OF "title" ON "runs" FOR EACH ROW EXECUTE FUNCTION "f"()`],
  ["changes what the frozen version's statements on runs do", `CREATE RULE "r" AS ON DELETE TO "runs" DO INSTEAD NOTHING`],
  ['It replaces a function', `CREATE OR REPLACE FUNCTION "workspace_slug_history"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$`],
  ['works out can fail', `CREATE INDEX "idx" ON "runs" ((("meta" ->> 'size')::int))`],
  ['works out can fail', `CREATE INDEX "idx" ON "runs" ((CAST("title" AS int)))`],
  ['works out can fail', `CREATE INDEX "idx" ON "runs" (("size" * 1000))`],
  ['works out can fail', `CREATE INDEX "idx" ON "runs" ("title") WHERE ("meta" ->> 'size')::int > 0`],
  ['works out can fail', `CREATE INDEX "idx" ON "runs" USING gin (to_tsvector('simple', "title"))`],
  // There already, perhaps.
  ['With IF NOT EXISTS', `CREATE TABLE IF NOT EXISTS "apps" ("id" uuid)`],
  ['With IF NOT EXISTS', `ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "note" text`],
  // What it can't read, or see through.
  ["can't read it", `DO $$ BEGIN DROP TABLE "runs"; END $$`],
  ["can't read it", `CREATE TABLE "old_runs" AS (SELECT * FROM "runs")`],
  ["can't read it", `CREATE TABLE "old_runs" () INHERITS ("runs")`],
  ["can't read it", `CREATE TABLE "old_runs" PARTITION OF "runs" DEFAULT`],
  ["can't read it", `CREATE INDEX ON "runs" ("title")`],
  ["can't read it", `ALTER TABLE "runs" ENABLE ROW LEVEL SECURITY`],
  ["can't read it", `ALTER TABLE "runs" ADD "kind" text`, `ALTER TABLE "runs" ALTER COLUMN "kind" SET STATISTICS 100`],
  ["can't read it", `ALTER TABLE "runs" ADD "chat" uuid REFERENCES "chats"("id") ON DELETE CASCADE NOT DEFERRABLE`],
  ["can't read it", `ALTER TABLE "runs" ADD "slug" text UNIQUE NULLS NOT DISTINCT`],
  ["can't read it", `SELECT "id" INTO "runs_too" FROM "runs"`],
  ["can't read it", `SELECT "r".delete AS "gone" FROM "runs" "r"`],
  ["can't read it", `SET search_path TO "storage"`],
  ["can't read it", `CREATE VIEW "v" AS SELECT 1`],
  ["can't read it", `GRANT ALL ON "runs" TO PUBLIC`],
  ["can't read it", `VACUUM "runs"`],
  ["can't read it", `ALTER TABLE "runs" ADD "note" text DEFAULT 'never ends`],
  ["can't read it", `ALTER TABLE "runs" ADD "note" text /* never ends`],
  ["can't read it", `CREATE INDEX "idx" ON "runs" ("title"`],
  ["can't read it", `ALTER TABLE "runs" ADD CONSTRAINT "chk"`],
  ["can't read it", `DROP TRIGGER "changed"`],
  ["can't read it", `DROP TABLE $1`],
  ['It calls setval()', `SELECT setval('runs_id_seq', 1)`],
  ['It calls tidy()', `CREATE TABLE "apps" ("id" uuid)`, `INSERT INTO "apps" ("id") SELECT "public"."tidy"("id") FROM "runs"`],
];

describe('the rules', () => {
  it.each(ADDITIONS)('let through %s', (_what, ...sql) => {
    expect(refusals([{ file: 'one', sql }])).toEqual([]);
    // One statement a migration, too: what an earlier one made is a later one's to change.
    expect(refusals(sql.map((statement, i) => ({ file: `${i}`, sql: [statement] })))).toEqual([]);
  });

  it.each(REFUSED)('%s: %s', (why, ...sql) => {
    // The last statement is what's wrong, and that's the one named.
    const file = `${sql.length}`;
    expect(refusals(sql.map((statement, i) => ({ file: `${i + 1}`, sql: [statement] })))).toEqual([{ file, statement: sql.at(-1)!.replace(/\s+/g, ' '), why: expect.stringContaining(why) }]);
  });

  it("ask for ON DELETE only where the frozen version's deletes reach, when that is known", () => {
    const sql = ['nodes', 'chunks'].map((table) => `CREATE TABLE storage.${table}_seen (id uuid PRIMARY KEY REFERENCES storage.${table} (id))`);
    expect(refusals([{ file: '0011_seen.sql', sql }], ['storage.chunks']).map(({ statement }) => statement)).toEqual([sql[1]]);
    expect(refusals([{ file: '0011_seen.sql', sql }])).toHaveLength(2);
  });

  it('go through every statement of a text, and name the one', () => {
    expect(refusals([{ file: '0011_a.sql', sql: [`ALTER TABLE runs ADD a text;\n\nDROP TABLE\n  runs;\nUPDATE chats SET b = 1;`] }])).toEqual([
      { file: '0011_a.sql', statement: 'DROP TABLE runs', why: expect.stringContaining('drops the table runs') },
      { file: '0011_a.sql', statement: 'UPDATE chats SET b = 1', why: expect.stringContaining('updates rows of chats') },
    ]);
  });
});

const migration = (up: string, around = '', method = '') => `import { TABLES as OTHERS } from './others.js';
${around}
export class A1797750000000 implements MigrationInterface {
  name = 'A1797750000000'
  public async up(queryRunner: QueryRunner): Promise<void> {
    ${up}
  }
  public async down(queryRunner: QueryRunner): Promise<void> {
    await this.undo(queryRunner);
    for (let i = 0; i < 2; i++) await queryRunner.query(OTHERS[i]!);
  }
  private async undo(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(\`DROP TABLE "apps"\`);
  }
  ${method}
}`;

describe('reading a migration', () => {
  it.each<[what: string, up: string, around: string, sql: string[], method?: string]>([
    ['plain statements', 'await queryRunner.query(`A`); await queryRunner.query("B", [1]);', '', ['A', 'B']],
    ['rows read first', 'const rows: Array<{ id: string }> = await queryRunner.query(`A`); if (!rows.length) return; for (const row of rows) { const key = row.id.slice(1); await queryRunner.query(`B $1`, [key]); }', '', ['A', 'B $1']],
    ['every branch', "if (await queryRunner.query('A')) await queryRunner.query('B'); else { await queryRunner.query('C'); } try { await queryRunner.query('D'); } catch { await queryRunner.query('E'); } finally { await queryRunner.query('F'); }", '', ['A', 'B', 'C', 'D', 'E', 'F']],
    ['a loop over a list', "for (const [from, to] of PAIRS) await queryRunner.query(`${from} ${to}`); for (const { table } of [{ table: 'c' }]) await queryRunner.query(table);", "const PAIRS: Array<[string, string]> = [['a', 'b'], ['b', 'c']];", ['a b', 'b c', 'c']],
    ['lists made into others', "await Promise.all(TABLES.map((table) => queryRunner.query(`A ${table}`))); await queryRunner.query([...TABLES, 'c'].map(quoted).join(', '));", "const TABLES = ['a', \"b'\"] as const; const quoted = (value: string) => `'${value.replace(/'/g, \"''\")}'`;", ['A a', "A b'", "'a', 'b''', 'c'"]],
    [
      'a method given the runner',
      "await this.addTo(queryRunner, ['runs', 'chats']); await this.addTo(queryRunner, ['teams'], 'color');",
      '',
      ['ALTER TABLE "runs" ADD "note" text', 'ALTER TABLE "chats" ADD "note" text', 'ALTER TABLE "teams" ADD "color" text'],
      'private async addTo(db: QueryRunner, tables: string[], column = "note"): Promise<void> { for (const table of tables) await db.query(`ALTER TABLE "${table}" ADD "${column}" text`); }',
    ],
    [
      'functions of its own',
      "const log = async (what: string, params: unknown[] = []) => { await queryRunner.query(`${what} $${params.length + 1}`, [...params, what]); }; await log('A'); await log(twice('B'), [1, 2]);",
      "const twice = (of: string) => { const one = suffix(of); return one + one; }; function suffix(of: string) { return of + '!'; }",
      ['A $1', 'B!B! $3'],
    ],
    ['a function given to one from elsewhere', 'const rows = await queryRunner.query(`A`); await Promise.all(rows.map((row: { id: string }) => queryRunner.query(`B $1`, [row.id])));', '', ['A', 'B $1']],
    [
      'the rest of a list, and of the arguments',
      "const add = async (what: string, ...tables: string[]) => { for (const table of tables) await queryRunner.query(`${what} ${table}`); }; const [, ...others] = ['a', 'b', 'c']; for (const table of others) await add('A', table, 'd');",
      '',
      ['A b', 'A d', 'A c', 'A d'],
    ],
    ['a choice', "const add = (isNew: boolean) => queryRunner.query(isNew ? 'A' : 'B'); await add(true); await add(false);", '', ['A', 'B']],
  ])('%s', (_what, up, around, sql, method) => {
    expect(sentBy('a.ts', migration(up, around, method))).toEqual({ sql, unread: [] });
  });

  it.each<[string, string, string, string]>([
    ['another way to change the database', "await queryRunner.dropTable('runs');", '', 'only queryRunner.query(…)'],
    ['another way to its connection', "await queryRunner.manager.query('DROP TABLE runs');", '', 'the query runner'],
    ['SQL from somewhere else', 'await queryRunner.query(`DROP TABLE "${OTHERS[0]}"`);', '', 'all of this SQL'],
    ['SQL from the environment', 'await queryRunner.query(process.env.SQL!);', '', 'all of this SQL'],
    ['SQL from the rows', 'for (const row of await queryRunner.query(`A`)) await queryRunner.query(`DROP TABLE ${row.name}`);', '', 'all of this SQL'],
    ['SQL that hangs on the rows', "const rows = await queryRunner.query('A'); await queryRunner.query(rows.length ? 'B' : 'DROP TABLE runs');", '', 'all of this SQL'],
    ['a list with the rows in it', "const [row] = await queryRunner.query('A'); await queryRunner.query(['DROP TABLE', row.name].join(' '));", '', 'all of this SQL'],
    ['the length of a list with others in it', 'await queryRunner.query(`SELECT ${[...OTHERS].length}`);', '', 'all of this SQL'],
    ["an object with others' fields in it", "const sql = { a: 'A', ...OTHERS }; await queryRunner.query(sql.a);", '', 'all of this SQL'],
    ['the rest of an object', "const { a, ...b } = { a: 'A', b: 'B' }; await queryRunner.query(`${b}`);", '', 'all of this SQL'],
    ['a function that gives back one thing or another', "const sql = (isNew: boolean) => { if (isNew) return 'A'; return 'DROP TABLE runs'; }; await queryRunner.query(sql(false));", '', 'all of this SQL'],
    ['a function that may give nothing back', "const sql = (isNew: boolean) => { if (isNew) return 'A'; }; await queryRunner.query(`${sql(false)}`);", '', 'all of this SQL'],
    ['a list that changes', "const list = ['A']; list.push('DROP TABLE runs'); for (const sql of list) await queryRunner.query(sql);", '', 'all of this SQL'],
    ['a list that changes under another name', "const list = ['A']; const same = list; same.push('DROP TABLE runs'); for (const sql of list) await queryRunner.query(sql);", '', 'may change'],
    ['a list that others are given', "fill(LIST); for (const sql of LIST) await queryRunner.query(sql);", "const LIST = ['A'];", 'may change'],
    ['a name that changes', "let sql = 'A'; sql = 'DROP TABLE runs'; await queryRunner.query(sql);", '', 'all of this SQL'],
    ['names that swap', "let a = 'A', b = 'DROP TABLE runs'; [a, b] = [b, a]; await queryRunner.query(a);", '', 'all of this SQL'],
    ['a number that counts', 'let i = 1; i++; await queryRunner.query(`A ${i}`);', '', 'all of this SQL'],
    ['the runner under another name', "const db = queryRunner; await db.query('DROP TABLE runs');", '', 'the query runner'],
    ['the runner given away', 'await dropAll(queryRunner);', '', 'the query runner'],
    ['the runner given away in an object', 'await dropAll({ queryRunner });', '', 'the query runner'],
    ['arguments out of a list', "const add = (table: string, column = 'a') => queryRunner.query(`ALTER TABLE ${table} ADD ${column} text`); await add('b', ...OTHERS);", '', "can't follow"],
    ['a function that calls itself', 'const again = (): unknown => again(); again();', '', 'calls itself'],
    ['the runner without its name', "await arguments[0].query('DROP TABLE runs');", '', 'the query runner'],
    ['another connection', "await dataSource.query('DROP TABLE runs');", '', 'gets here'],
    ['a function it never sees called', "setTimeout(later); async function later() { await db.query('DROP TABLE runs'); }", 'let db: QueryRunner;', 'gets here'],
    ['a loop that counts', "for (let i = 0; i < 2; i++) await queryRunner.query('A');", '', "can't follow"],
  ])('fails on %s', (_what, up, around, why) => {
    expect(sentBy('a.ts', migration(up, around)).unread.map((one) => one.why).join('\n')).toContain(why);
  });

  it('fails on a file with no up(queryRunner) to read', () => {
    for (const code of [
      'export const a = 1;',
      'export class A { async down(q: QueryRunner) {} }',
      "export class A { async up({ query }: QueryRunner) { await query('DROP TABLE runs'); } }",
      "export class A { async up(q: QueryRunner) { await q.dropTable('runs'); } }\nexport class B { async up(q: QueryRunner) {} }",
    ]) {
      expect(sentBy('a.ts', code).unread, code).not.toEqual([]);
    }
  });

  it("reads all of the frozen version's, and refuses what they did besides adding", () => {
    const frozen = api().filter(({ number }) => number <= FROZEN.api.last);
    expect(frozen.flatMap((one) => one.unread)).toEqual([]);
    expect(frozen.reduce((count, one) => count + one.sql.length, 0)).toBeGreaterThan(1000);
    // Each as if it came right after the release, on tables that are all there already.
    const refused = (file: string) => refusals(frozen.filter((one) => one.file.startsWith(file))).map(({ why }) => why).join('\n');
    expect(refused('1797740000000')).toContain('It changes the column lookup_settings.monthly_cap_cents');
    expect(refused('1797740000000')).toContain('It updates rows of lookup_settings');
    expect(refused('1795400000100')).toContain('It renames the table automations');
    expect(refused('1795390000100')).toContain('Its trigger runs when the frozen version writes to workspaces');
  });
});

/** What this reader knows of a value: a text, a number, a list, an object's fields, a function of the file's own, the query runner. The rest is undefined. */
type Value = string | number | boolean | Value[] | Map<string, Value> | Own | typeof RUNNER | undefined;
interface Own {
  node: ts.FunctionLikeDeclaration;
  scope: Scope;
}
const RUNNER = { isRunner: true } as const;

class Scope {
  private readonly values = new Map<string, Value>();
  constructor(private readonly outer?: Scope) {}
  get(name: string): Value {
    return this.values.has(name) ? this.values.get(name) : this.outer?.get(name);
  }
  set(name: string, value: Value): void {
    this.values.set(name, value);
  }
}

const isOwn = (value: Value): value is Own => typeof value === 'object' && 'node' in value;
const isHeld = (value: Value): value is Value[] | Map<string, Value> => Array.isArray(value) || value instanceof Map;
const CHANGES = new Set(['add', 'clear', 'copyWithin', 'delete', 'fill', 'pop', 'push', 'reverse', 'set', 'shift', 'sort', 'splice', 'unshift']);
/** Statements that send nothing. Functions and classes are read where they're called. */
const QUIET = new Set([
  ts.SyntaxKind.BreakStatement,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.ContinueStatement,
  ts.SyntaxKind.EmptyStatement,
  ts.SyntaxKind.EnumDeclaration,
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.ImportDeclaration,
  ts.SyntaxKind.InterfaceDeclaration,
  ts.SyntaxKind.TypeAliasDeclaration,
]);

/**
 * The SQL that a migration's `up` sends, in order, worked out from its text: every branch taken, a
 * loop over a list gone through item by item, a loop over rows once, and the file's own functions
 * followed. What it can't work out is in `unread`, and so is any use of the query runner but
 * `query(…)`: nothing goes by unseen.
 */
function sentBy(file: string, code: string): { sql: string[]; unread: Refusal[] } {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const module = new Scope();
  const methods = new Map<string, Own>();
  const changed = namesThatChange(source);
  const followed = new Set<ts.Node>();
  let sql: string[] = [];
  let unread: Refusal[] = [];
  let returned: Value[] = [];
  let depth = 0;

  const cannot = (node: ts.Node, why: string): undefined => void unread.push({ file, statement: node.getText(source).replace(/\s+/g, ' ').slice(0, 300), why });
  const isRunner = (node: ts.Node, scope: Scope) => ts.isIdentifier(node) && scope.get(node.text) === RUNNER;

  /** Names a value, or the parts of it. */
  function bind(name: ts.BindingName, value: Value, scope: Scope, isFresh = false): void {
    if (ts.isIdentifier(name)) {
      if (changed.has(name.text) && isHeld(value) && !isFresh) cannot(name.parent, 'Under this name the list or object may change.');
      scope.set(name.text, changed.has(name.text) ? undefined : value);
      return;
    }
    if (value === RUNNER) cannot(name.parent, 'It takes the query runner apart.');
    name.elements.forEach((element, i) => {
      if (ts.isOmittedExpression(element)) return;
      const key = element.propertyName ?? element.name;
      const part = Array.isArray(value) ? (element.dotDotDotToken ? value.slice(i) : value[i]) : value instanceof Map && ts.isIdentifier(key) && !element.dotDotDotToken ? value.get(key.text) : undefined;
      bind(element.name, part, scope);
    });
  }

  function valueOf(node: ts.Node, scope: Scope): Value {
    if (ts.isParenthesizedExpression(node) || ts.isAwaitExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) return valueOf(node.expression, scope);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) return node.kind === ts.SyntaxKind.TrueKeyword;
    if (ts.isIdentifier(node)) return isRunner(node, scope) || node.text === 'arguments' ? cannot(node.parent, 'It hands on the query runner, where this check loses sight of it.') : scope.get(node.text);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return { node, scope };
    if (ts.isTemplateExpression(node)) {
      const parts = node.templateSpans.map((span) => [valueOf(span.expression, scope), span.literal.text] as const);
      return parts.every(([part]) => typeof part === 'string' || typeof part === 'number') ? node.head.text + parts.map(([part, text]) => `${String(part)}${text}`).join('') : undefined;
    }
    if (ts.isArrayLiteralExpression(node)) {
      const items = node.elements.map((element) => (ts.isSpreadElement(element) ? valueOf(element.expression, scope) : [valueOf(element, scope)]));
      return items.every((item) => Array.isArray(item)) ? items.flat() : undefined;
    }
    if (ts.isObjectLiteralExpression(node)) {
      const fields = node.properties.map((property) => {
        if (ts.isPropertyAssignment(property) && !ts.isComputedPropertyName(property.name)) return [property.name.getText(source), valueOf(property.initializer, scope)] as const;
        ts.forEachChild(property, (child) => void valueOf(child, scope));
        return null;
      });
      return fields.every((field) => field !== null) ? new Map(fields) : undefined;
    }
    if (ts.isConditionalExpression(node)) {
      const which = valueOf(node.condition, scope);
      const [yes, no] = [valueOf(node.whenTrue, scope), valueOf(node.whenFalse, scope)];
      return typeof which === 'boolean' ? (which ? yes : no) : undefined;
    }
    if (ts.isBinaryExpression(node)) {
      const [left, right] = [valueOf(node.left, scope), valueOf(node.right, scope)];
      if (node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return undefined;
      if (typeof left === 'number' && typeof right === 'number') return left + right;
      return (typeof left === 'string' || typeof left === 'number') && (typeof right === 'string' || typeof right === 'number') ? `${left}${right}` : undefined;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const of = valueOf(node.expression, scope);
      if (of instanceof Map) return of.get(node.name.text);
      return Array.isArray(of) && node.name.text === 'length' ? of.length : undefined;
    }
    if (ts.isCallExpression(node)) return called(node, scope);
    ts.forEachChild(node, (child) => void valueOf(child, scope));
    return undefined;
  }

  function called(node: ts.CallExpression, scope: Scope): Value {
    const on = ts.isPropertyAccessExpression(node.expression) ? node.expression : null;
    if (on && isRunner(on.expression, scope)) {
      followed.add(node.expression);
      const [text] = node.arguments.map((argument) => valueOf(argument, scope));
      if (on.name.text !== 'query') return cannot(node, 'This check reads only queryRunner.query(…).');
      if (typeof text !== 'string') return cannot(node, "This check can't tell all of this SQL from the file: write it out, and pass values as $1.");
      sql.push(text);
      return undefined;
    }
    const isThis = on?.expression.kind === ts.SyntaxKind.ThisKeyword;
    const of = on && !isThis ? valueOf(on.expression, scope) : undefined;
    const own = isThis ? methods.get(on!.name.text) : on ? undefined : valueOf(node.expression, scope);
    const given = node.arguments.map((argument): Value => (isOwn(own) && isRunner(argument, scope) ? RUNNER : valueOf(argument, scope)));
    if (isOwn(own)) return node.arguments.some(ts.isSpreadElement) ? cannot(node, "This check can't follow arguments out of a list: write them one by one.") : run(own, given);
    const [first, second] = given;
    if (Array.isArray(of) && (on!.name.text === 'map' || on!.name.text === 'forEach') && isOwn(first)) return of.map((item, i) => run(first, [item, i]));
    if (Array.isArray(of) && on!.name.text === 'join') return of.every((item) => typeof item === 'string') && typeof first === 'string' ? of.join(first) : undefined;
    const pattern = node.arguments[0];
    if (typeof of === 'string' && on!.name.text === 'replace' && pattern && ts.isRegularExpressionLiteral(pattern) && typeof second === 'string') {
      const end = pattern.text.lastIndexOf('/');
      return of.replace(new RegExp(pattern.text.slice(1, end), pattern.text.slice(end + 1)), second);
    }
    // A function from elsewhere: it may call the ones it's given, with who knows what, and change the lists.
    for (const [i, one] of given.entries()) {
      if (isOwn(one)) run(one, one.node.parameters.map(() => undefined));
      else if (isHeld(one) && ts.isIdentifier(node.arguments[i]!)) cannot(node, 'A function outside this file may change the list or object.');
    }
    return undefined;
  }

  /** What one of the file's own functions gives back, having sent what it sends. */
  function run({ node, scope }: Own, given: Value[]): Value {
    if (!node.body) return undefined;
    if (depth > 20) return cannot(node, "It calls itself, which this check can't follow.");
    const inner = new Scope(scope);
    node.parameters.forEach((parameter, i) => {
      const one = i < given.length ? given[i] : parameter.initializer && valueOf(parameter.initializer, inner);
      bind(parameter.name, parameter.dotDotDotToken ? given.slice(i) : one, inner);
    });
    const outside = returned;
    returned = [];
    depth++;
    if (ts.isBlock(node.body)) statements(node.body.statements, inner);
    else returned.push(valueOf(node.body, inner));
    depth--;
    const [first, ...more] = returned;
    returned = outside;
    // Only a function that ends in its one return gives back what can be told.
    const last = ts.isBlock(node.body) ? node.body.statements.at(-1) : null;
    return !more.length && (last === null || (last && ts.isReturnStatement(last))) ? first : undefined;
  }

  function statements(list: ts.NodeArray<ts.Statement>, scope: Scope): void {
    for (const one of list) if (ts.isFunctionDeclaration(one) && one.name) scope.set(one.name.text, { node: one, scope });
    for (const one of list) statement(one, scope);
  }

  function statement(node: ts.Statement, scope: Scope): void {
    if (QUIET.has(node.kind)) return;
    if (ts.isExpressionStatement(node) || ts.isThrowStatement(node)) return void valueOf(node.expression, scope);
    if (ts.isReturnStatement(node)) return void returned.push(node.expression && valueOf(node.expression, scope));
    if (ts.isBlock(node)) return statements(node.statements, new Scope(scope));
    if (ts.isVariableStatement(node)) {
      for (const { name, initializer } of node.declarationList.declarations) {
        const isFresh = !!initializer && (ts.isArrayLiteralExpression(initializer) || ts.isObjectLiteralExpression(initializer));
        bind(name, initializer && valueOf(initializer, scope), scope, isFresh);
      }
      return;
    }
    if (ts.isIfStatement(node)) {
      valueOf(node.expression, scope);
      statement(node.thenStatement, scope);
      if (node.elseStatement) statement(node.elseStatement, scope);
      return;
    }
    if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
      const list = valueOf(node.expression, scope);
      for (const item of Array.isArray(list) ? list : [undefined]) {
        const inner = new Scope(scope);
        bind(node.initializer.declarations[0]!.name, item, inner);
        statement(node.statement, inner);
      }
      return;
    }
    if (ts.isTryStatement(node)) {
      for (const block of [node.tryBlock, node.catchClause?.block, node.finallyBlock]) if (block) statement(block, scope);
      return;
    }
    cannot(node, "This check can't follow this kind of statement: for (const … of …) and if are the ones it knows.");
  }

  statements(source.statements, module);
  const classes = source.statements.filter(ts.isClassDeclaration);
  for (const member of classes.flatMap((one) => [...one.members])) {
    if (ts.isMethodDeclaration(member)) methods.set(member.name.getText(source), { node: member, scope: module });
  }
  const down = methods.get('down');
  if (classes.length !== 1 || !methods.has('up')) cannot(source, 'This check reads one class a file, with an up(queryRunner).');
  else run(methods.get('up')!, [RUNNER]);

  // What only `down` calls is followed as well, to tell it from what nothing calls. It's never sent going up.
  const [up, missed] = [sql, unread];
  [sql, unread] = [[], []];
  if (down) run(down, [RUNNER]);
  [sql, unread] = [up, missed];
  const unseen = (node: ts.Node): void => {
    if (node === down?.node) return;
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'query' && !followed.has(node)) cannot(node.parent, 'Nothing this check can follow from up() gets here.');
    ts.forEachChild(node, unseen);
  };
  unseen(source);
  return { sql, unread };
}

/** The names a file changes after it sets them, anywhere in it: assigned again, counted up, or a list or an object with something put in or taken out. */
function namesThatChange(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const change = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) names.add(node.text);
    else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)) change(node.expression);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      change(node.left);
      // [a, b] = …: every name in it.
      if (ts.isArrayLiteralExpression(node.left) || ts.isObjectLiteralExpression(node.left)) namesIn(node.left).forEach((name) => names.add(name));
    }
    if (ts.isPostfixUnaryExpression(node) || (ts.isPrefixUnaryExpression(node) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator))) change(node.operand);
    // A copy, as in [...list].reverse(), has no name and changes nothing.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && CHANGES.has(node.expression.name.text)) change(node.expression.expression);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

function namesIn(node: ts.Node): string[] {
  const names: string[] = ts.isIdentifier(node) ? [node.text] : [];
  ts.forEachChild(node, (child) => void names.push(...namesIn(child)));
  return names;
}
