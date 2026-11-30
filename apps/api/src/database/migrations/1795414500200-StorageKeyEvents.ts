import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * The storage key's backups (contracts/cloud-services.md, "Encryption on the server";
 * contracts/object-storage.md, "For Settings › Otterflo Cloud"): every download of the key file by
 * a server admin (`exported`), and their word that they kept a copy outside the server (`kept`),
 * which ends Settings' backup banner for that key version. Never the key.
 */
export class StorageKeyEvents1795414500200 implements MigrationInterface {
    name = 'StorageKeyEvents1795414500200'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "storage_key_events" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "kind" text NOT NULL, "user_id" uuid, "user_name" text NOT NULL, "key_version" integer, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "chk_storage_key_events_kind" CHECK ("kind" IN ('exported', 'kept')), CONSTRAINT "pk_storage_key_events_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_storage_key_events_created_at" ON "storage_key_events" ("created_at")`);
        await queryRunner.query(`ALTER TABLE "storage_key_events" ADD CONSTRAINT "fk_storage_key_events_user_id" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "storage_key_events"`);
    }

}
