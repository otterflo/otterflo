import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden } from '../../common/lib/errors.js';
import { CloudService, STORAGE_IN_USE_MS } from './cloud.service.js';

/** How long a routine counts as needing an account after its runs last used it (as Disconnect counts). */
const ROUTINE_NEEDS_DAYS = 30;

/** `GET /v1/server/cloud/uses` (W129, W129b): what this server uses Otterflo Cloud for now. */
export interface CloudUsesView {
  /** App accounts connected through Otterflo Cloud, in every workspace (not the disconnected ones). */
  accounts: number;
  /** Their providers' names, most accounts first, at most three. */
  providers: string[];
  /** Active routines whose runs used one of those accounts in the last 30 days: they pause when the accounts go. */
  routines: number;
  /** Workspaces with no model provider of their own: with `models` on, they run on Otterflo Cloud models. */
  workspacesOnCloudModels: number;
  /** GitHub through Otterflo's App: the workspaces that installed it, and the GitHub accounts. */
  github: { workspaces: number; logins: string[] };
  storage: { inUse: boolean };
}

/**
 * What linking does on this server, counted, for Settings › Otterflo Cloud: the GitHub row's
 * account and Unlink's "What stops" (contracts/cloud-services.md, "What unlinking does"). Server
 * admins only; counts and names, never anyone's account handles.
 */
@Injectable()
export class CloudUsesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
  ) {}

  async view(actor: Actor): Promise<CloudUsesView> {
    if (actor.apiKey || actor.run || !(await this.cloud.isServerAdmin(actor))) throw forbidden('Only server admins can see what this server uses Otterflo Cloud for.');
    const [accounts, routines, workspaces, github] = await Promise.all([
      this.db.query(
        `SELECT "provider", count(*)::int AS "n" FROM "plugin_accounts" WHERE "via" = 'cloud' AND "status" <> 'disconnected'
         GROUP BY "provider" ORDER BY count(*) DESC, "provider"`,
      ) as Promise<Array<{ provider: string; n: number }>>,
      this.db.query(
        `SELECT count(*)::int AS "n" FROM "routines" r
         WHERE r."state" = 'active' AND r."id" IN (
           SELECT DISTINCT c."routine_id" FROM "plugin_calls" c JOIN "plugin_accounts" a ON a."id" = c."account_id"
           WHERE a."via" = 'cloud' AND a."status" <> 'disconnected' AND c."routine_id" IS NOT NULL
             AND c."created_at" > now() - make_interval(days => $1))`,
        [ROUTINE_NEEDS_DAYS],
      ) as Promise<Array<{ n: number }>>,
      this.db.query(
        // Speech providers (dictation) serve no model: a workspace with only those still runs on the cloud's models.
        `SELECT count(*)::int AS "n" FROM "workspaces" w WHERE NOT EXISTS (SELECT 1 FROM "model_providers" p WHERE p."workspace_id" = w."id" AND p."provider" NOT IN ('elevenlabs', 'assemblyai', 'deepgram'))`,
      ) as Promise<Array<{ n: number }>>,
      this.db.query(
        `SELECT count(DISTINCT "workspace_id")::int AS "n", coalesce(array_agg(DISTINCT "account_login"), '{}') AS "logins"
         FROM "github_installations" WHERE "provider" = 'cloud'`,
      ) as Promise<Array<{ n: number; logins: string[] }>>,
    ]);
    // Loaded here, not at the top: the plugins module imports this one.
    const { providerName } = await import('../../plugins/services/plugin-accounts.service.js');
    const row = await this.cloud.link();
    return {
      accounts: accounts.reduce((sum, one) => sum + one.n, 0),
      providers: accounts.slice(0, 3).map((one) => providerName(one.provider)),
      routines: routines[0]?.n ?? 0,
      workspacesOnCloudModels: workspaces[0]?.n ?? 0,
      github: { workspaces: github[0]?.n ?? 0, logins: (github[0]?.logins ?? []).filter(Boolean).sort().slice(0, 3) },
      storage: { inUse: !!row?.storage_used_at && Date.now() - new Date(row.storage_used_at).getTime() < STORAGE_IN_USE_MS },
    };
  }
}
