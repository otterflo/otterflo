import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Local sessions' approval cards (contracts/agents-anywhere.md, "Attribution"): a card is a run's,
 * a connected agent's or an API key's, exactly one, with the agent's label for the Inbox.
 */

export class McpLocalSessions1795918102471 implements MigrationInterface {
    name = 'McpLocalSessions1795918102471'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "approvals" ADD "connection_id" uuid`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD "api_key_id" uuid`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD "agent" jsonb`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_run_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" ALTER COLUMN "run_id" DROP NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_approvals_connection_id" ON "approvals"  ("connection_id") `);
        await queryRunner.query(`CREATE INDEX "idx_approvals_api_key_id" ON "approvals"  ("api_key_id") `);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "chk_approvals_num_nonnulls_run_id_connection_id_api_key_id_1" CHECK (num_nonnulls("run_id", "connection_id", "api_key_id") = 1)`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_connection_id" FOREIGN KEY ("connection_id") REFERENCES "agent_connections"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_api_key_id" FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_api_key_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_connection_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "fk_approvals_run_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP CONSTRAINT "chk_approvals_num_nonnulls_run_id_connection_id_api_key_id_1"`);
        await queryRunner.query(`DROP INDEX "public"."idx_approvals_api_key_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_approvals_connection_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" ALTER COLUMN "run_id" SET NOT NULL`);
        await queryRunner.query(`ALTER TABLE "approvals" ADD CONSTRAINT "fk_approvals_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "agent"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "api_key_id"`);
        await queryRunner.query(`ALTER TABLE "approvals" DROP COLUMN "connection_id"`);
    }

}
