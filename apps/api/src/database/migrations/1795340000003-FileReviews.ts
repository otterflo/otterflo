import { MigrationInterface, QueryRunner } from "typeorm";

/** What each person kept or rewound of an agent's changes to a file. */
export class FileReviews1795340000003 implements MigrationInterface {
    name = 'FileReviews1795340000003'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "file_reviews" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "node_id" uuid NOT NULL, "version" integer NOT NULL, "decision" text NOT NULL, "agent" jsonb, "rewound_to" integer, "decided_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_file_reviews_version_1" CHECK ("version" >= 1), CONSTRAINT "chk_file_reviews_decision_in_kept_rewound" CHECK ("decision" IN ('kept', 'rewound')), CONSTRAINT "pk_file_reviews_node_id_user_id_workspace_id" PRIMARY KEY ("workspace_id", "user_id", "node_id"))`);
        await queryRunner.query(`ALTER TABLE "file_reviews" ADD CONSTRAINT "fk_file_reviews_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "file_reviews" ADD CONSTRAINT "fk_file_reviews_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "file_reviews" DROP CONSTRAINT "fk_file_reviews_user_id"`);
        await queryRunner.query(`ALTER TABLE "file_reviews" DROP CONSTRAINT "fk_file_reviews_workspace_id"`);
        await queryRunner.query(`DROP TABLE "file_reviews"`);
    }

}
