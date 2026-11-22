import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The index of task files and project.md files (rebuilt from the files by the tasks consumer
 * and by POST /v1/workspaces/:id/tasks/reindex), and task comments, which live only here.
 */
export class TasksAndProjects1795325239358 implements MigrationInterface {
    name = 'TasksAndProjects1795325239358'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "task_index" ("node_id" uuid NOT NULL, "workspace_id" uuid NOT NULL, "root_id" uuid NOT NULL, "parent_id" uuid, "path" text NOT NULL, "project_key" text NOT NULL, "version" integer NOT NULL, "task_id" text, "task_number" integer, "title" text NOT NULL, "status" text, "priority" text, "assignee" text, "started_by" text, "labels" text array NOT NULL DEFAULT '{}', "due" text, "rank" text, "description" text NOT NULL DEFAULT '', "error" text, "created_at" TIMESTAMP WITH TIME ZONE, "created_by" jsonb, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_by" jsonb, "indexed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_task_index_node_id" PRIMARY KEY ("node_id"))`);
        await queryRunner.query(`CREATE INDEX "idx_task_index_task_id_workspace_id" ON "task_index" ("workspace_id", "task_id") `);
        await queryRunner.query(`CREATE INDEX "idx_task_index_root_id_status_workspace_id" ON "task_index" ("workspace_id", "root_id", "status") `);
        await queryRunner.query(`CREATE INDEX "idx_task_index_project_key_workspace_id" ON "task_index" ("workspace_id", "project_key") `);
        await queryRunner.query(`CREATE TABLE "project_index" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "root_id" uuid NOT NULL, "file_node_id" uuid NOT NULL, "folder_node_id" uuid, "path" text NOT NULL, "folder_key" text NOT NULL, "version" integer NOT NULL, "name" text NOT NULL, "status" text, "lead" text, "target_date" text, "error" text, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL, "updated_by" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "indexed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "uq_project_index_file_node_id" UNIQUE ("file_node_id"), CONSTRAINT "pk_project_index_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_project_index_folder_key_workspace_id" ON "project_index" ("workspace_id", "folder_key") `);
        await queryRunner.query(`CREATE TABLE "task_comments" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "task_id" text NOT NULL, "content" text NOT NULL, "author_name" text NOT NULL, "author_agent" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "author_user_id" uuid, CONSTRAINT "pk_task_comments_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_task_comments_created_at_task_id_workspace_id" ON "task_comments" ("workspace_id", "task_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "task_index" ADD CONSTRAINT "fk_task_index_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "project_index" ADD CONSTRAINT "fk_project_index_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "task_comments" ADD CONSTRAINT "fk_task_comments_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "task_comments" ADD CONSTRAINT "fk_task_comments_author_user_id" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "task_comments" DROP CONSTRAINT "fk_task_comments_author_user_id"`);
        await queryRunner.query(`ALTER TABLE "task_comments" DROP CONSTRAINT "fk_task_comments_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "project_index" DROP CONSTRAINT "fk_project_index_workspace_id"`);
        await queryRunner.query(`ALTER TABLE "task_index" DROP CONSTRAINT "fk_task_index_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_task_comments_created_at_task_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "task_comments"`);
        await queryRunner.query(`DROP INDEX "public"."idx_project_index_folder_key_workspace_id"`);
        await queryRunner.query(`DROP TABLE "project_index"`);
        await queryRunner.query(`DROP INDEX "public"."idx_task_index_project_key_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_task_index_root_id_status_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_task_index_task_id_workspace_id"`);
        await queryRunner.query(`DROP TABLE "task_index"`);
    }

}
