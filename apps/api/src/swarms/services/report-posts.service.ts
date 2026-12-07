import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { displayName } from '../../auth/lib/actor.js';
import type { MessageReport } from '../../chats/entities/chat-message.entity.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { isGoingStatus, type RunStatus } from '../../runs/lib/run-types.js';
import { useKey } from '../../sharing/lib/source-uses.js';
import { HelperUsesService } from '../../sharing/services/helper-uses.service.js';
import type { SwarmHelper } from '../entities/swarm-helper.entity.js';
import type { Swarm } from '../entities/swarm.entity.js';
import { reports, reportText } from '../lib/report-posts.js';
import type { HelperResult } from '../lib/swarm-types.js';

/** A helper run that ended, as `SwarmsService.helperEnded` has it. */
export interface EndedHelperRun {
  swarm: Swarm;
  helper: SwarmHelper;
  run: Run;
  result: HelperResult;
}

interface LeadRow {
  kind: string;
  chat_id: string | null;
  status: RunStatus;
  started_by: string;
  name: string | null;
  email: string | null;
  chat_deleted_at: Date | null;
}

/**
 * Reports as posts (contracts/agent-swarms.md, "A lead that stays"): when a helper's run ends while
 * its lead, a chat run, is still going, the run's report goes into the lead's chat as a message
 * (`source` `report`, `runId` the lead's), once per run. It carries what that helper's runs used as
 * its own uses (contracts/chat-sharing.md, "Results of the agents a run started"), so the chat's
 * hidden parts show it only to readers who could see the helper's task and open what it used. A
 * report isn't the lead reading the result: only `run.woken` and `get_helper_result` count as that.
 */
@Injectable()
export class ReportPostsService {
  private readonly logger = new Logger(ReportPostsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly helperUses: HelperUsesService,
  ) {}

  /**
   * Posts the report of a helper run that ended, before `helper.ended` is written, so a client that
   * reads the chat's messages again on that event finds it. Returns the message's id, or null when
   * none was posted. Never throws: a report that can't be posted never keeps the helper's end back.
   */
  async post(ended: EndedHelperRun): Promise<string | null> {
    try {
      return await this.write(ended);
    } catch (error) {
      this.logger.warn(`Helper ${ended.helper.taskId} of swarm ${ended.swarm.id}: its report was not posted: ${String(error)}`);
      return null;
    }
  }

  /**
   * What a helper's runs that ended used, its task's team folder first, as its report and its lead's
   * `helper.ended` record them (contracts/chat-sharing.md, "Hidden parts"): a reader sees what it
   * brought back only when they could open all of it. Null when its folder or uses can't be told.
   */
  async usesOf(swarm: Pick<Swarm, 'leadRunId'>, helper: Pick<SwarmHelper, 'teamId' | 'taskId'>) {
    if (!swarm.leadRunId || !helper.teamId) return null;
    const [team] = (await this.dataSource.query(`SELECT "name", "root_id" FROM "teams" WHERE "id" = $1`, [helper.teamId])) as Array<{ name: string; root_id: string | null }>;
    const uses = await this.helperUses.ofLead(swarm.leadRunId, helper.taskId);
    if (!team?.root_id || !uses?.found) return null;
    return { team, roots: [...new Set([team.root_id, ...uses.roots])], uses };
  }

  /** `helper.ended`'s record of what the helper used (`roots`, `sourceUses`, `pluginUses`), never sent on; none when it can't be told. */
  async endedUses(swarm: Pick<Swarm, 'leadRunId'>, helper: Pick<SwarmHelper, 'teamId' | 'taskId'>): Promise<Record<string, unknown>> {
    try {
      const used = await this.usesOf(swarm, helper);
      return used ? { roots: used.roots, sourceUses: used.uses.sources.map(({ sourceId, audienceId, levelsId }) => ({ sourceId, audienceId, levelsId })), pluginUses: used.uses.accounts } : {};
    } catch (error) {
      // Without a record, readers count every folder its lead's person can open (fail closed).
      this.logger.warn(`Helper ${helper.taskId}: what it used wasn't recorded on helper.ended: ${String(error)}`);
      return {};
    }
  }

  private async write({ swarm, helper, run, result }: EndedHelperRun): Promise<string | null> {
    if (!swarm.leadRunId) return null;
    const [lead] = (await this.dataSource.query(
      `SELECT r."kind", r."chat_id", r."status", r."started_by", u."name", u."email", c."deleted_at" AS "chat_deleted_at"
       FROM "runs" r LEFT JOIN "chats" c ON c."id" = r."chat_id" LEFT JOIN "users" u ON u."id" = r."started_by"
       WHERE r."id" = $1`,
      [swarm.leadRunId],
    )) as LeadRow[];
    // The helper's run stopped because its lead did (a stop or an end cascaded): nobody waits for its report.
    const cascaded = (await this.dataSource.query(
      `SELECT 1 FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.stopped' AND "data"->>'reason' IN ('lead_stopped', 'lead_ended') LIMIT 1`,
      [run.id],
    )) as unknown[];
    const facts = {
      lead: lead ? { kind: lead.kind, chatId: lead.chat_id, going: isGoingStatus(lead.status), chatDeleted: !!lead.chat_deleted_at } : null,
      stoppedBy: helper.stoppedBy,
      cascade: cascaded.length > 0,
    };
    if (!lead || !reports(facts)) return null;

    // What the helper's runs used, its task's team folder first: the report hides by it (fail closed:
    // a helper whose folder or uses can't be told gets no report).
    const used = await this.usesOf(swarm, helper);
    if (!used) return null;
    const { team, roots, uses } = used;

    const report: MessageReport = {
      helper: helper.taskId,
      runId: run.id,
      status: result.status,
      task: { id: helper.taskId, title: helper.title, team: team.name },
    };
    const inserted = (await this.dataSource.query(
      `INSERT INTO "chat_messages" ("chat_id", "role", "content", "attachments", "author_name", "author_agent", "author_user_id", "run_id",
         "source", "model", "source_roots", "source_uses", "plugin_uses", "report", "report_run_id")
       VALUES ($1, 'assistant', $2, '[]', $3, $4, $5, $6, 'report', $7, $8::uuid[], $9::text[], $10::uuid[], $11, $12)
       ON CONFLICT ("report_run_id") WHERE "report_run_id" IS NOT NULL DO NOTHING
       RETURNING "id"`,
      [
        lead.chat_id,
        reportText(result),
        displayName({ name: lead.name ?? '', email: lead.email ?? '' }),
        JSON.stringify({ id: helper.agent.id, name: helper.agent.name }),
        lead.started_by,
        swarm.leadRunId,
        run.model ? JSON.stringify({ provider: run.model.provider, id: run.model.id }) : null,
        roots,
        uses.sources.map(useKey),
        uses.accounts,
        JSON.stringify(report),
        run.id,
      ],
    )) as Array<{ id: string }>;
    const id = inserted[0]?.id ?? null;
    // A new part of the conversation, as a post is: the chat moves up its readers' lists.
    if (id) await this.dataSource.query(`UPDATE "chats" SET "updated_at" = now() WHERE "id" = $1`, [lead.chat_id]);
    return id;
  }
}
