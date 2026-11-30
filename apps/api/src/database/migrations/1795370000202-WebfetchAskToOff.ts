import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * webfetch takes Allowed or Off only (a sandbox can't ask before each connection), and runs treat
 * an Ask for it as Off. Rules stored as `ask` before the API refused it, the workspace's and
 * people's own, say so: they become `off`.
 */
export class WebfetchAskToOff1795370000202 implements MigrationInterface {
    name = 'WebfetchAskToOff1795370000202'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE "tool_rules" SET "rule" = 'off', "updated_at" = now() WHERE "tool" = 'webfetch' AND "rule" = 'ask'`);
    }

    public async down(): Promise<void> {
        // Nothing to undo: Ask was never a rule webfetch could follow, and Off is what it meant.
    }

}
