import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * My files (contracts/product-api.md, "My files and From chats"): each person's own private share
 * root in a workspace (`person_roots`), and whether a chat run may reach it (`runs.my_files`).
 */
export class MyFiles1796100000000 implements MigrationInterface {
    name = 'MyFiles1796100000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "person_roots" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "root_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_person_roots_user_id_workspace_id" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "idx_person_roots_root_id" ON "person_roots"  ("root_id") `);
        await queryRunner.query(`ALTER TABLE "runs" ADD "my_files" boolean NOT NULL DEFAULT false`);
        await queryRunner.query(`ALTER TABLE "person_roots" ADD CONSTRAINT "fk_person_roots_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "person_roots" ADD CONSTRAINT "fk_person_roots_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "person_roots" DROP CONSTRAINT "fk_person_roots_user_id"`);
        await queryRunner.query(`ALTER TABLE "person_roots" DROP CONSTRAINT "fk_person_roots_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "runs" DROP COLUMN "my_files"`);
        await queryRunner.query(`DROP INDEX "public"."idx_person_roots_root_id"`);
        await queryRunner.query(`DROP TABLE "person_roots"`);
    }

}
