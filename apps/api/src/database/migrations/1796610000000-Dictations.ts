import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Dictation's transcriptions (contracts/spend.md, "Dictation"): one row per recording sent to a
 * transcription model, with who it charges, its month, its worst case held, what it cost, its
 * length and how it ended, held and settled as search answers are. No audio and no text: the
 * recording goes from the request to the provider and is dropped.
 */
export class Dictations1796610000000 implements MigrationInterface {
    name = 'Dictations1796610000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "dictations" ("id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "model" jsonb NOT NULL, "status" text NOT NULL DEFAULT 'transcribing', "month" date NOT NULL, "included" boolean NOT NULL DEFAULT false, "included_day" date, "worst_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "cost_cents" numeric(16,4), "priced" boolean NOT NULL DEFAULT true, "seconds" numeric(10,2) NOT NULL DEFAULT '0', "input_tokens" integer NOT NULL DEFAULT '0', "output_tokens" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "settled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_dictations_status" CHECK ("status" IN ('transcribing', 'finished', 'failed', 'canceled')), CONSTRAINT "pk_dictations_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_dictations_month_workspace_id" ON "dictations" ("workspace_id", "month")`);
        await queryRunner.query(`CREATE INDEX "idx_dictations_unsettled" ON "dictations" ("workspace_id", "created_at") WHERE "settled_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "dictations" ADD CONSTRAINT "fk_dictations_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "dictations" ADD CONSTRAINT "fk_dictations_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "dictations"`);
    }
}
