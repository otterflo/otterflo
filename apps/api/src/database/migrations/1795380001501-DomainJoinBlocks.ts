import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Domain join blocks (contracts/onboarding.md, "Domain join"): someone an owner or admin removed
 * from a workspace can't come back through domain join until they are invited again. Leaving on
 * their own records nothing.
 */
export class DomainJoinBlocks1795380001501 implements MigrationInterface {
    name = 'DomainJoinBlocks1795380001501'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "workspace_join_blocks" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "blocked_by" uuid, "blocked_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_workspace_join_blocks_user_id_workspace_id" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "workspace_join_blocks" ADD CONSTRAINT "fk_workspace_join_blocks_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_join_blocks" ADD CONSTRAINT "fk_workspace_join_blocks_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_join_blocks" ADD CONSTRAINT "fk_workspace_join_blocks_blocked_by" FOREIGN KEY ("blocked_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "workspace_join_blocks" DROP CONSTRAINT "fk_workspace_join_blocks_blocked_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_join_blocks" DROP CONSTRAINT "fk_workspace_join_blocks_user_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_join_blocks" DROP CONSTRAINT "fk_workspace_join_blocks_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_join_blocks"`);
    }

}
