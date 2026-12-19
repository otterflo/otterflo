import { MigrationInterface, QueryRunner } from "typeorm";
import { baseAccountName, nameKey, pickAccountName } from "../../plugins/lib/account-names.js";

/**
 * App accounts get names of their own (contracts/plugins.md, "Account names"): "Sam's LinkedIn",
 * "Acme support inbox", unique per workspace and provider in any case, so people and agents can
 * tell several accounts of one provider apart. Accounts already here get the default a new one
 * gets, oldest first. A connect flow keeps the name its person gave until the account is saved.
 */
export class PluginAccountNames1797660000000 implements MigrationInterface {
    name = 'PluginAccountNames1797660000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD "name" text`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" ADD "name" text`);

        const rows: Array<{ id: string; workspace_id: string; provider: string; owner_kind: 'workspace' | 'person'; handle: string; owner_name: string | null; owner_email: string | null; workspace_name: string | null }> = await queryRunner.query(
            `SELECT a."id", a."workspace_id", a."provider", a."owner_kind", a."handle", u."name" AS "owner_name", u."email" AS "owner_email", w."name" AS "workspace_name"
             FROM "plugin_accounts" a JOIN "workspaces" w ON w."id" = a."workspace_id" LEFT JOIN "users" u ON u."id" = a."owner_user_id"
             ORDER BY a."created_at", a."id"`,
        );
        const taken = new Map<string, Set<string>>();
        for (const row of rows) {
            const key = `${row.workspace_id}:${row.provider}`;
            const names = taken.get(key) ?? new Set<string>();
            const base = baseAccountName({ provider: row.provider, ownerKind: row.owner_kind, ownerName: row.owner_name, ownerEmail: row.owner_email, workspaceName: row.workspace_name });
            const name = pickAccountName(base, row.handle, names);
            names.add(nameKey(name));
            taken.set(key, names);
            await queryRunner.query(`UPDATE "plugin_accounts" SET "name" = $2 WHERE "id" = $1`, [row.id, name]);
        }

        await queryRunner.query(`ALTER TABLE "plugin_accounts" ALTER COLUMN "name" SET NOT NULL`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" ADD CONSTRAINT "chk_plugin_accounts_char_length_name_between_1_and_60" CHECK (char_length("name") BETWEEN 1 AND 60)`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_plugin_accounts_name" ON "plugin_accounts" ("workspace_id", "provider", lower("name"))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."uq_plugin_accounts_name"`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" DROP CONSTRAINT "chk_plugin_accounts_char_length_name_between_1_and_60"`);
        await queryRunner.query(`ALTER TABLE "plugin_connect_flows" DROP COLUMN "name"`);
        await queryRunner.query(`ALTER TABLE "plugin_accounts" DROP COLUMN "name"`);
    }
}
