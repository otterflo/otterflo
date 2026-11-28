import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Secrets (contracts/secrets.md): `secrets`, environment variables a workspace keeps for its runs,
 * with their values sealed, where they work and which runs may use them; `secret_uses`, the audit
 * trail of which runs got which secret.
 */
export class Secrets1795413661600 implements MigrationInterface {
    name = 'Secrets1795413661600'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "secrets" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "name" text NOT NULL, "scope_kind" text NOT NULL, "team_id" uuid, "subpath" text, "mount_id" uuid, "repo" text, "scope_key" text NOT NULL, "uses" jsonb NOT NULL, "routine_ids" jsonb, "value_sealed" text NOT NULL, "created_by" uuid, "updated_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "last_used_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "chk_secrets_scope_kind_in_workspace_folder_repo" CHECK ("scope_kind" IN ('workspace', 'folder', 'repo')), CONSTRAINT "pk_secrets_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_secrets_workspace_id" ON "secrets" ("workspace_id") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_secrets_workspace_id_name_scope_key" ON "secrets" ("workspace_id", "name", "scope_key")`);
        await queryRunner.query(`ALTER TABLE "secrets" ADD CONSTRAINT "fk_secrets_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "secrets" ADD CONSTRAINT "fk_secrets_team_id" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "secrets" ADD CONSTRAINT "fk_secrets_created_by" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "secrets" ADD CONSTRAINT "fk_secrets_updated_by" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);

        await queryRunner.query(`CREATE TABLE "secret_uses" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "secret_id" uuid NOT NULL, "name" text NOT NULL, "run_id" uuid NOT NULL, "use" text NOT NULL, "approval_id" uuid, "used_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_secret_uses_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_secret_uses_run_id" ON "secret_uses" ("run_id") `);
        await queryRunner.query(`CREATE INDEX "idx_secret_uses_secret_id_used_at" ON "secret_uses" ("secret_id", "used_at" DESC)`);
        await queryRunner.query(`ALTER TABLE "secret_uses" ADD CONSTRAINT "fk_secret_uses_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "secret_uses"`);
        await queryRunner.query(`DROP TABLE "secrets"`);
    }

}
