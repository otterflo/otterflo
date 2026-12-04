import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The one-time rename of designs made before 2026-12-03 (contracts/design.md, "The one-time
 * rename") in a person's own My files, which Otterflo never reaches: it is done as the person, with
 * their own access, after their signed-in session next gets a storage token.
 * `my_files_design_renames` holds one row per person who has My files now (anyone else has no
 * design from before there), and records when it ran. The lease keeps two tokens at once from
 * renaming together; `following` holds renames made whose references and files aren't seen to yet,
 * so a rename cut short still finishes on the next token.
 */
export class MyFilesDesignRenames1796335679100 implements MigrationInterface {
    name = 'MyFilesDesignRenames1796335679100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "my_files_design_renames" ("workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "done_at" TIMESTAMP WITH TIME ZONE, "lease_until" TIMESTAMP WITH TIME ZONE, "renamed" integer NOT NULL DEFAULT 0, "kept" integer NOT NULL DEFAULT 0, "following" jsonb NOT NULL DEFAULT '[]', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_my_files_design_renames_workspace_id_user_id" PRIMARY KEY ("workspace_id", "user_id"))`);
        await queryRunner.query(`ALTER TABLE "my_files_design_renames" ADD CONSTRAINT "fk_my_files_design_renames_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "my_files_design_renames" ADD CONSTRAINT "fk_my_files_design_renames_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`INSERT INTO "my_files_design_renames" ("workspace_id", "user_id") SELECT "workspace_id", "user_id" FROM "person_roots"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "my_files_design_renames" DROP CONSTRAINT "fk_my_files_design_renames_user_id"`);
        await queryRunner.query(`ALTER TABLE "my_files_design_renames" DROP CONSTRAINT "fk_my_files_design_renames_workspace_id"`);
        await queryRunner.query(`DROP TABLE "my_files_design_renames"`);
    }

}
