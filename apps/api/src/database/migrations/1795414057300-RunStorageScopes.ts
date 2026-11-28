import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Run tokens with the person's roots (contracts/access-token.md, "Run tokens"): a chat run's
 * narrowing, worked out once at its start, so its storage tokens keep to the share roots every
 * reader of an already shared chat could open then.
 */
export class RunStorageScopes1795414057300 implements MigrationInterface {
    name = 'RunStorageScopes1795414057300'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "run_storage_scopes" ("run_id" uuid NOT NULL, "shared" boolean NOT NULL, "roots" uuid array, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_run_storage_scopes_run_id" PRIMARY KEY ("run_id"))`);
        await queryRunner.query(`ALTER TABLE "run_storage_scopes" ADD CONSTRAINT "fk_run_storage_scopes_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "run_storage_scopes" DROP CONSTRAINT "fk_run_storage_scopes_run_id"`);
        await queryRunner.query(`DROP TABLE "run_storage_scopes"`);
    }

}
