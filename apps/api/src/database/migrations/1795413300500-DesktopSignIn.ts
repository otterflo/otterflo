import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Desktop sign-in (contracts/desktop.md, "Signing in"). `desktop_grants` holds the browser's yes
 * for one device: the SHA-256 of a single-use code, the PKCE challenge (one grant per link), the
 * device name, and when the code expires and was used. `sessions.desktop_device` marks the
 * sessions desktop sign-in makes, the only ones that work as bearer tokens.
 */
export class DesktopSignIn1795413300500 implements MigrationInterface {
    name = 'DesktopSignIn1795413300500'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "desktop_grants" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "code_hash" text NOT NULL, "challenge" text NOT NULL, "user_id" uuid NOT NULL, "device" text NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "used_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "pk_desktop_grants_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "idx_desktop_grants_code_hash" ON "desktop_grants"  ("code_hash") `);
        await queryRunner.query(`CREATE UNIQUE INDEX "idx_desktop_grants_challenge" ON "desktop_grants"  ("challenge") `);
        await queryRunner.query(`CREATE INDEX "idx_desktop_grants_created_at" ON "desktop_grants"  ("created_at") `);
        await queryRunner.query(`ALTER TABLE "sessions" ADD "desktop_device" text`);
        await queryRunner.query(`ALTER TABLE "desktop_grants" ADD CONSTRAINT "fk_desktop_grants_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "desktop_grants" DROP CONSTRAINT "fk_desktop_grants_user_id"`);
        await queryRunner.query(`ALTER TABLE "sessions" DROP COLUMN "desktop_device"`);
        await queryRunner.query(`DROP INDEX "public"."idx_desktop_grants_created_at"`);
        await queryRunner.query(`DROP INDEX "public"."idx_desktop_grants_challenge"`);
        await queryRunner.query(`DROP INDEX "public"."idx_desktop_grants_code_hash"`);
        await queryRunner.query(`DROP TABLE "desktop_grants"`);
    }

}
