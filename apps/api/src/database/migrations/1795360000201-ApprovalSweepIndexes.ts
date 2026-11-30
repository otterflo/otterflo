import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Partial indexes for the run-events leader's approval sweeps: MCP cards still pending past
 * `expires_at` (the API instance that held the call is gone), and decisions on the worker's cards
 * whose resume may not have reached it.
 */
export class ApprovalSweepIndexes1795360000201 implements MigrationInterface {
    name = 'ApprovalSweepIndexes1795360000201'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Not expressible as entity decorators (declared with synchronize: false in approval.entity.ts):
        await queryRunner.query(`CREATE INDEX "idx_approvals_mcp_pending_expires_at" ON "approvals" ("expires_at") WHERE "status" = 'pending' AND "source" = 'mcp'`);
        await queryRunner.query(
            `CREATE INDEX "idx_approvals_worker_decided_at" ON "approvals" ("decided_at") WHERE "source" = 'worker' AND "status" IN ('allowed', 'denied')`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_approvals_worker_decided_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_approvals_mcp_pending_expires_at"`);
    }

}
