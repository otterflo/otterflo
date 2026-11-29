import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Runs on Otterflo Cloud's models (contracts/cloud-services.md, "How a run uses it"): the cloud's
 * id of each run's model token, so the API revokes it when the run ends. Never the token.
 */
export class CloudModelTokens1795414702100 implements MigrationInterface {
    name = 'CloudModelTokens1795414702100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "cloud_model_tokens" ("run_id" uuid NOT NULL, "token_id" text NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_cloud_model_tokens_run_id" PRIMARY KEY ("run_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_cloud_model_tokens_expires_at" ON "cloud_model_tokens" ("expires_at")`);
        await queryRunner.query(`ALTER TABLE "cloud_model_tokens" ADD CONSTRAINT "fk_cloud_model_tokens_run_id" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "cloud_model_tokens"`);
    }

}
