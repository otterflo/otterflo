import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * generate_image's calls (contracts/spend.md, "Images"): what each held and cost, settled once,
 * as search answers and memory's extraction calls are. No prompt, image or path.
 */
export class ImageGenerations1796609000000 implements MigrationInterface {
    name = 'ImageGenerations1796609000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "image_generations" ("id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "team_id" uuid, "run_id" uuid, "model" jsonb NOT NULL, "size" text NOT NULL, "status" text NOT NULL DEFAULT 'generating', "month" date NOT NULL, "included" boolean NOT NULL DEFAULT false, "included_day" date, "worst_cents" numeric(16,4) NOT NULL DEFAULT '0', "held_cents" numeric(16,4) NOT NULL DEFAULT '0', "spent_cents" numeric(16,4) NOT NULL DEFAULT '0', "cost_cents" numeric(16,4), "input_tokens" integer NOT NULL DEFAULT '0', "output_tokens" integer NOT NULL DEFAULT '0', "image_tokens" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "settled_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_image_generations_status" CHECK ("status" IN ('generating', 'finished', 'failed', 'canceled')), CONSTRAINT "chk_image_generations_size" CHECK ("size" IN ('1K', '2K', '4K')), CONSTRAINT "pk_image_generations_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_image_generations_month_workspace_id" ON "image_generations" ("workspace_id", "month")`);
        await queryRunner.query(`CREATE INDEX "idx_image_generations_unsettled" ON "image_generations" ("workspace_id", "created_at") WHERE "settled_at" IS NULL`);
        await queryRunner.query(`ALTER TABLE "image_generations" ADD CONSTRAINT "fk_image_generations_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "image_generations" ADD CONSTRAINT "fk_image_generations_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "image_generations"`);
    }
}
