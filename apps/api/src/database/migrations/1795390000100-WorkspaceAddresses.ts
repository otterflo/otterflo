import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Workspace addresses (contracts/product-api.md, "Workspace addresses" and "Asking to join"):
 * - `workspace_slugs`: every slug each workspace has had, its current one included, backfilled
 *   from `workspaces.slug`. A slug is never freed: there is no foreign key, so not even deleting
 *   a workspace frees its slugs.
 * - `workspaces_slug_history`, a trigger on `workspaces`: every new slug, by any path (Better
 *   Auth's createOrganization included), goes into `workspace_slugs`, and a slug another
 *   workspace has or had is refused with `unique_violation` (23505). A workspace may take an old
 *   slug of its own back.
 * - `workspace_join_requests`: people asking to join a workspace they found by its address; one
 *   pending request per person and workspace. A pending request is expired once past
 *   `expires_at` (30 days), whether or not the row says so yet.
 */
export class WorkspaceAddresses1795390000100 implements MigrationInterface {
    name = 'WorkspaceAddresses1795390000100'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "workspace_slugs" ("slug" text NOT NULL, "workspace_id" uuid NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_workspace_slugs_slug" PRIMARY KEY ("slug"))`);
        await queryRunner.query(`CREATE INDEX "idx_workspace_slugs_workspace_id" ON "workspace_slugs" ("workspace_id") `);
        await queryRunner.query(`INSERT INTO "workspace_slugs" ("slug", "workspace_id", "created_at") SELECT "slug", "id", "created_at" FROM "workspaces" ON CONFLICT ("slug") DO NOTHING`);
        await queryRunner.query(`
            CREATE FUNCTION "workspace_slug_history"() RETURNS trigger LANGUAGE plpgsql AS $$
            DECLARE
                "holder" uuid;
            BEGIN
                IF TG_OP = 'UPDATE' AND NEW."slug" IS NOT DISTINCT FROM OLD."slug" THEN
                    RETURN NEW;
                END IF;
                INSERT INTO "workspace_slugs" ("slug", "workspace_id") VALUES (NEW."slug", NEW."id") ON CONFLICT ("slug") DO NOTHING;
                SELECT s."workspace_id" INTO "holder" FROM "workspace_slugs" s WHERE s."slug" = NEW."slug";
                IF "holder" IS DISTINCT FROM NEW."id" THEN
                    RAISE EXCEPTION 'The address "%" belongs to another workspace.', NEW."slug"
                        USING ERRCODE = 'unique_violation', CONSTRAINT = 'pk_workspace_slugs_slug';
                END IF;
                RETURN NEW;
            END
            $$`);
        await queryRunner.query(`CREATE TRIGGER "workspaces_slug_history" BEFORE INSERT OR UPDATE OF "slug" ON "workspaces" FOR EACH ROW EXECUTE FUNCTION "workspace_slug_history"()`);

        await queryRunner.query(`CREATE TABLE "workspace_join_requests" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "workspace_id" uuid NOT NULL, "user_id" uuid NOT NULL, "status" text NOT NULL DEFAULT 'pending', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "answered_at" TIMESTAMP WITH TIME ZONE, "answered_by" uuid, CONSTRAINT "chk_works_join_reque_status_in_pending_approved_denied_expired" CHECK ("status" IN ('pending', 'approved', 'denied', 'expired')), CONSTRAINT "pk_workspace_join_requests_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_workspace_join_requests_workspace_id_user_id_pending" ON "workspace_join_requests" ("workspace_id", "user_id") WHERE "status" = 'pending'`);
        await queryRunner.query(`CREATE INDEX "idx_workspace_join_requests_created_at_user_id" ON "workspace_join_requests" ("user_id", "created_at") `);
        await queryRunner.query(`CREATE INDEX "idx_workspace_join_requests_status_workspace_id" ON "workspace_join_requests" ("workspace_id", "status") `);
        await queryRunner.query(`ALTER TABLE "workspace_join_requests" ADD CONSTRAINT "fk_workspace_join_requests_workspace_id" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_join_requests" ADD CONSTRAINT "fk_workspace_join_requests_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "workspace_join_requests" ADD CONSTRAINT "fk_workspace_join_requests_answered_by" FOREIGN KEY ("answered_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "workspace_join_requests" DROP CONSTRAINT "fk_workspace_join_requests_answered_by"`);
        await queryRunner.query(`ALTER TABLE "workspace_join_requests" DROP CONSTRAINT "fk_workspace_join_requests_user_id"`);
        await queryRunner.query(`ALTER TABLE "workspace_join_requests" DROP CONSTRAINT "fk_workspace_join_requests_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_join_requests_status_workspace_id"`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_join_requests_created_at_user_id"`);
        await queryRunner.query(`DROP INDEX "public"."uq_workspace_join_requests_workspace_id_user_id_pending"`);
        await queryRunner.query(`DROP TABLE "workspace_join_requests"`);
        await queryRunner.query(`DROP TRIGGER "workspaces_slug_history" ON "workspaces"`);
        await queryRunner.query(`DROP FUNCTION "workspace_slug_history"()`);
        await queryRunner.query(`DROP INDEX "public"."idx_workspace_slugs_workspace_id"`);
        await queryRunner.query(`DROP TABLE "workspace_slugs"`);
    }

}
