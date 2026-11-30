import { MigrationInterface, QueryRunner } from "typeorm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The workspace in a key's metadata (Better Auth's JSON, stringified twice by older versions). */
function workspaceOf(metadata: string | null): string | null {
    if (!metadata) return null;
    try {
        let parsed: unknown = JSON.parse(metadata);
        if (typeof parsed === 'string') parsed = JSON.parse(parsed);
        const id = (parsed as { workspaceId?: unknown } | null)?.workspaceId;
        return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : null;
    } catch {
        return null;
    }
}

/**
 * Removing someone from a workspace now deletes their API keys for it. Keys of people removed
 * before that stayed behind: they no longer worked, but owners and admins still saw them in the
 * workspace's keys (`scope=all`). They go too.
 */
export class RevokeFormerMembersKeys1795370000201 implements MigrationInterface {
    name = 'RevokeFormerMembersKeys1795370000201'

    public async up(queryRunner: QueryRunner): Promise<void> {
        const keys: Array<{ id: string; reference_id: string; metadata: string | null }> = await queryRunner.query(
            `SELECT "id", "reference_id", "metadata" FROM "api_keys"`,
        );
        const owned = keys.flatMap((key) => {
            const workspaceId = workspaceOf(key.metadata);
            return workspaceId ? [{ id: key.id, userId: key.reference_id, workspaceId }] : [];
        });
        if (!owned.length) return;
        const stale: Array<{ id: string }> = await queryRunner.query(
            `SELECT k."id" FROM unnest($1::uuid[], $2::uuid[], $3::uuid[]) AS k("id", "user_id", "workspace_id")
             WHERE NOT EXISTS (
               SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = k."workspace_id" AND m."user_id" = k."user_id")`,
            [owned.map((key) => key.id), owned.map((key) => key.userId), owned.map((key) => key.workspaceId)],
        );
        if (stale.length) await queryRunner.query(`DELETE FROM "api_keys" WHERE "id" = ANY($1::uuid[])`, [stale.map((key) => key.id)]);
    }

    public async down(): Promise<void> {
        // Deleted keys can't come back; they stopped working when their owners left.
    }

}
