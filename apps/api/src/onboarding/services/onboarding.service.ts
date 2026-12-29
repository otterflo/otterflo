import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, IsNull, type Repository } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { conflict, invalid, noModel, notFound } from '../../common/lib/errors.js';
import { includedPriced } from '../../model-providers/lib/included-models.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import type { RunWriteScope } from '../../runs/entities/run.entity.js';
import { BUILT_IN_AGENT_ID } from '../../runs/lib/agents-catalog.js';
import { modeRank } from '../../runs/lib/run-modes.js';
import type { RunMode } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { OnboardingStateDto, ResumeDto, RunRefDto } from '../dto/onboarding-views.dto.js';
import { WorkspaceOnboarding } from '../entities/workspace-onboarding.entity.js';
import { COMPANY_FOLDER, firstResultInstruction, knowledgeInstruction } from '../lib/company-files.js';
import { type OnboardingChoices, STEPS, type Step, type StepStatus, type Steps } from '../lib/onboarding-types.js';
import { CompanyLookupService } from './company-lookup.service.js';
import { DomainJoinService } from './domain-join.service.js';
import { OnboardingFilesService } from './onboarding-files.service.js';
import { OnboardingViewerService } from './onboarding-viewer.service.js';
import { PendingChangesService } from './pending-changes.service.js';

const ACTIVE = new Set(['queued', 'running', 'waiting_approval']);
const FINISHED = 'Onboarding has finished for this workspace.';

/** What a step or a run writes on the record. The company has its own way there: confirming it, and changing it. */
export type RecordChanges = Partial<
  Pick<WorkspaceOnboarding, 'step' | 'steps' | 'choices' | 'knowledgeRunId' | 'knowledgeChatId' | 'firstRunId' | 'firstChatId' | 'firstResultSkipped'>
> & {
  /** SQL for the time: the database's clock. */
  finishedAt?: () => string;
};

/** The step to show: the first not settled, else the first result. */
export function nextStep(steps: Steps): Step | 'first_result' {
  return STEPS.find((step) => steps[step] === 'pending' || steps[step] === 'confirmed') ?? 'first_result';
}

/** The steps at the end: those still open are skipped, and the company was confirmed already. */
function endedSteps(steps: Steps): Steps {
  const ended = { ...steps };
  for (const step of STEPS) {
    if (ended[step] === 'pending') ended[step] = 'skipped';
    if (ended[step] === 'confirmed') ended[step] = 'done';
  }
  return ended;
}

/**
 * A workspace's onboarding (contracts/onboarding.md, "Onboarding state"): its record and steps,
 * the company knowledge run, and the first result. Owners and admins only.
 */
@Injectable()
export class OnboardingService implements OnModuleInit {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(WorkspaceOnboarding) private readonly records: Repository<WorkspaceOnboarding>,
    private readonly access: WorkspaceAccessService,
    private readonly runs: RunsService,
    private readonly chats: ChatsService,
    private readonly settings: AgentSettingsService,
    private readonly providers: ModelProvidersService,
    private readonly lookups: CompanyLookupService,
    private readonly viewers: OnboardingViewerService,
    private readonly domainJoin: DomainJoinService,
    private readonly files: OnboardingFilesService,
    private readonly pending: PendingChangesService,
  ) {}

  onModuleInit(): void {
    // "Email to first answer" (W61): set once the first result's run ends, whichever instance stores its last event.
    this.runs.onRunEnded(async (event) => {
      if (event.kind === 'chat') await this.noteFirstAnswer(event.runId);
    });
  }

  /** The record of a workspace the caller runs (owner or admin). */
  async record(actor: Actor, workspaceId: string, options: { open?: boolean } = {}): Promise<WorkspaceOnboarding> {
    await this.access.requireAdmin(actor, workspaceId, 'see the onboarding');
    const record = await this.records.findOneBy({ workspaceId });
    if (!record) throw notFound('This workspace has no onboarding.');
    if (options.open && record.finishedAt) throw conflict(FINISHED);
    return record;
  }

  /**
   * Writes the columns `changes` gives for the record as it is now, and brings `record` up to date.
   * A record read a moment ago mustn't put back what changed since, such as another step or the
   * company, or open a finished setup again. `open`: 409 when the setup has finished meanwhile.
   */
  async write(record: WorkspaceOnboarding, changes: (now: WorkspaceOnboarding) => RecordChanges, options: { open?: boolean } = {}): Promise<WorkspaceOnboarding> {
    const { workspaceId } = record;
    const written = await this.dataSource.transaction(async (tx) => {
      const records = tx.getRepository(WorkspaceOnboarding);
      const now = await records.findOne({ where: { workspaceId }, lock: { mode: 'pessimistic_write' } });
      if (!now) throw notFound('This workspace has no onboarding.');
      if (options.open && now.finishedAt) throw conflict(FINISHED);
      await records.update({ workspaceId }, changes(now));
      return records.findOneByOrFail({ workspaceId });
    });
    return Object.assign(record, written);
  }

  async get(actor: Actor, workspaceId: string): Promise<OnboardingStateDto> {
    const record = await this.record(actor, workspaceId);
    this.pending.mend(actor, record);
    return this.view(record);
  }

  /** What to resume after a reload: who they are, the newest lookup, the newest unfinished onboarding, joinable workspaces. */
  async resume(actor: Actor): Promise<ResumeDto> {
    const viewer = await this.viewers.fromActor(actor);
    const [lookup, open, joinable] = await Promise.all([
      this.lookups.latestFor(viewer),
      this.records.find({ where: { startedBy: actor.userId, finishedAt: IsNull() }, order: { createdAt: 'DESC' }, take: 5 }),
      this.domainJoin.joinable(actor),
    ]);
    const person = { name: viewer.name, email: viewer.email, emailVerified: viewer.emailVerified, needsName: !viewer.name.trim() };
    let onboarding: OnboardingStateDto | null = null;
    for (const record of open) {
      // Only a workspace they still run.
      const membership = await this.access.membership(actor, record.workspaceId).catch(() => null);
      if (membership && membership.role !== 'member') {
        this.pending.mend(actor, record);
        onboarding = await this.view(record);
        break;
      }
    }
    return { person, lookup, onboarding, joinable };
  }

  /** Back: shows a step reached already. */
  async setStep(actor: Actor, workspaceId: string, step: Step): Promise<OnboardingStateDto> {
    const record = await this.record(actor, workspaceId, { open: true });
    const reached = STEPS.indexOf(nextStep(record.steps) as Step);
    if (reached !== -1 && STEPS.indexOf(step) > reached) throw invalid(`Finish ${nextStep(record.steps)} first.`);
    return this.view(await this.write(record, () => ({ step }), { open: true }));
  }

  /** Marks a step done or skipped and moves on. */
  async markStep(actor: Actor, workspaceId: string, step: Step, status: 'done' | 'skipped'): Promise<OnboardingStateDto> {
    const record = await this.record(actor, workspaceId, { open: true });
    if (step === 'company' && status === 'skipped') throw invalid('The company step can’t be skipped. Start blank instead.');
    return this.view(await this.settle(record, step, status));
  }

  /** Settles a step, with what was chosen in it, and points `step` at the next one. */
  async settle(
    record: WorkspaceOnboarding,
    step: Step,
    status: StepStatus,
    chosen: (choices: OnboardingChoices) => Partial<OnboardingChoices> = () => ({}),
  ): Promise<WorkspaceOnboarding> {
    return this.write(
      record,
      (now) => {
        const steps = { ...now.steps, [step]: status };
        return { steps, step: nextStep(steps), choices: { ...now.choices, ...chosen(now.choices) } };
      },
      { open: true },
    );
  }

  /** Whether the workspace's default model has a key: a provider of its own, or the deployment's included models. */
  async modelUsable(workspaceId: string): Promise<boolean> {
    const { defaultModel } = await this.settings.resolved(workspaceId);
    // Included models count when they can run: an included model without a price is refused at start.
    if (await this.providers.servesIncluded(workspaceId, defaultModel)) return includedPriced(this.providers.included!, defaultModel);
    const credentials = await this.providers.credentialsFor(workspaceId, defaultModel);
    return credentials.providerId !== null && !credentials.keyUnreadable;
  }

  /**
   * Starts the company knowledge run: the built-in agent writes company.md and voice.md from the
   * pages the lookup read, in a chat of its own, for the caller (contracts/onboarding.md).
   */
  async startKnowledge(actor: Actor, workspaceId: string): Promise<OnboardingStateDto> {
    const record = await this.record(actor, workspaceId);
    await this.knowledgeRun(actor, record);
    return this.view(record);
  }

  /** Starts the knowledge run for a record; throws when it can't start. */
  async knowledgeRun(actor: Actor, record: WorkspaceOnboarding): Promise<void> {
    if (!record.pages.length) throw conflict('There is no website to read: write company.md yourself, or start the knowledge run from a company with a website.');
    if (!(await this.modelUsable(record.workspaceId))) throw noModel('Add a model first: the company files are written by the built-in agent.');
    if (record.knowledgeRunId && ACTIVE.has(await this.runStatus(record.knowledgeRunId))) throw conflict('The company files are being written now.');
    // Accept edits, kept to General/Company, with no web (contracts/onboarding.md): its writes ask
    // nothing, and the pages it reads can't steer it anywhere else.
    const { maxRunMode } = await this.settings.resolved(record.workspaceId);
    const mode: RunMode = modeRank('accept_edits') <= modeRank(maxRunMode) ? 'accept_edits' : maxRunMode;
    const { chatId, runId } = await this.startChatRun(actor, record.workspaceId, 'Company knowledge', knowledgeInstruction(record.company, record.pages), {
      mode,
      writeScope: await this.companyScope(record.workspaceId),
    });
    await this.write(record, () => ({ knowledgeChatId: chatId, knowledgeRunId: runId }));
  }

  /**
   * Starts the first result (W61): the built-in agent reads what onboarding set up and says what it
   * learned, in a new chat, in the default mode. At Company confirm when there is a model, else at
   * `finish`. Throws when it can't start.
   */
  async firstResultRun(actor: Actor, record: WorkspaceOnboarding): Promise<void> {
    const files = await this.files.as(actor, record.workspaceId);
    const hasVoice = !!(await files.resolve(`/General/${COMPANY_FOLDER}/voice.md`).catch(() => null));
    const source = record.choices.sourceId
      ? ((await this.dataSource.query(`SELECT "name" FROM "sources" WHERE "id" = $1 AND "workspace_id" = $2`, [record.choices.sourceId, record.workspaceId])) as Array<{ name: string }>)[0]
      : undefined;
    const instruction = firstResultInstruction(record.company, {
      sourceName: source?.name ?? null,
      uploadsPath: record.choices.uploads?.path ?? null,
      hasVoice,
      pages: record.pages,
    });
    const { chatId, runId } = await this.startChatRun(actor, record.workspaceId, `What I learned about ${record.company.shortName}`, instruction);
    await this.write(record, () => ({ firstChatId: chatId, firstRunId: runId }));
  }

  /** General/Company: the one folder the company knowledge run may change. */
  private async companyScope(workspaceId: string): Promise<RunWriteScope> {
    return { rootId: await this.generalRoot(workspaceId), path: `/General/${COMPANY_FOLDER}` };
  }

  /** The root of the workspace's General folder. */
  async generalRoot(workspaceId: string): Promise<string> {
    const rows = (await this.dataSource.query(`SELECT "root_id" FROM "teams" WHERE "workspace_id" = $1 AND "is_general" LIMIT 1`, [workspaceId])) as Array<{ root_id: string }>;
    if (!rows[0]?.root_id) throw conflict('This workspace has no General folder.');
    return rows[0].root_id;
  }

  /**
   * Finishes onboarding, once. The first result started at Company confirm when there was a model;
   * else it starts now when there is one; else it is skipped.
   */
  async finish(actor: Actor, workspaceId: string): Promise<OnboardingStateDto> {
    let record = await this.record(actor, workspaceId, { open: true });
    if (record.company.pending) {
      // A change of the company that came first lands first, whole.
      await this.pending.settle(actor, workspaceId);
      record = await this.record(actor, workspaceId, { open: true });
    }
    const finished = await this.write(record, (now) => ({ finishedAt: () => 'now()', step: 'finished', steps: endedSteps(now.steps) }), { open: true });
    if (finished.firstRunId) return this.view(finished);
    if (await this.modelUsable(workspaceId)) {
      // Onboarding is finished either way: the person can ask in any chat.
      await this.firstResultRun(actor, finished).catch((error) => this.logger.warn(`The first result of workspace ${workspaceId} didn't start: ${String(error)}`));
      return this.view(finished);
    }
    return this.view(await this.write(finished, () => ({ firstResultSkipped: true })));
  }

  /** A new chat for the caller and a run of the built-in agent in it, with `instruction` as the run's own. */
  private async startChatRun(
    actor: Actor,
    workspaceId: string,
    title: string,
    instruction: string,
    options: { mode?: RunMode; writeScope?: RunWriteScope } = {},
  ): Promise<{ chatId: string; runId: string }> {
    const chat = await this.chats.create(actor, workspaceId, { title });
    // Follow-up messages in the chat go to the built-in agent too.
    await this.dataSource.query(`UPDATE "chats" SET "agent_id" = $2 WHERE "id" = $1`, [chat.id, BUILT_IN_AGENT_ID]);
    const run = await this.runs.create({
      workspaceId,
      kind: 'chat',
      startedBy: actor,
      instruction,
      agent: BUILT_IN_AGENT_ID,
      chatId: chat.id,
      mode: options.mode ?? null,
      writeScope: options.writeScope ?? null,
    });
    await this.runs.enqueue(run);
    return { chatId: chat.id, runId: run.id };
  }

  private async runStatus(runId: string): Promise<string> {
    const rows = (await this.dataSource.query(`SELECT "status" FROM "runs" WHERE "id" = $1`, [runId])) as Array<{ status: string }>;
    return rows[0]?.status ?? 'not_started';
  }

  /** Sets the first answer's time from the first result's first agent message, once. */
  private async noteFirstAnswer(runId: string): Promise<Date | null> {
    const rows = (await this.dataSource.query(
      `UPDATE "workspace_onboarding" o SET "first_answer_at" = m."at"
       FROM (SELECT min("created_at") AS "at" FROM "chat_messages" WHERE "run_id" = $1 AND "role" = 'assistant') m
       WHERE o."first_run_id" = $1 AND o."first_answer_at" IS NULL AND m."at" IS NOT NULL
       RETURNING o."first_answer_at"`,
      [runId],
    )) as [Array<{ first_answer_at: Date }>, number] | Array<{ first_answer_at: Date }>;
    const list = Array.isArray(rows[0]) ? (rows[0] as Array<{ first_answer_at: Date }>) : (rows as Array<{ first_answer_at: Date }>);
    return list[0]?.first_answer_at ?? null;
  }

  private async runRef(runId: string | null, chatId: string | null): Promise<RunRefDto> {
    if (!runId) return { status: 'not_started', runId: null, chatId };
    return { status: await this.runStatus(runId), runId, chatId };
  }

  async view(record: WorkspaceOnboarding): Promise<OnboardingStateDto> {
    if (record.firstRunId && !record.firstAnswerAt) record.firstAnswerAt = await this.noteFirstAnswer(record.firstRunId);
    const [usable, knowledge, first, [workspace]] = await Promise.all([
      this.modelUsable(record.workspaceId),
      this.runRef(record.knowledgeRunId, record.knowledgeChatId),
      this.runRef(record.firstRunId, record.firstChatId),
      this.dataSource.query(
        `SELECT w."slug", j."domain", j."enabled" FROM "workspaces" w LEFT JOIN "workspace_domain_join" j ON j."workspace_id" = w."id" WHERE w."id" = $1`,
        [record.workspaceId],
      ) as Promise<Array<{ slug: string; domain: string | null; enabled: boolean | null }>>,
    ]);
    // No model, and no knowledge run yet: it waits for one, with a website or without.
    if (knowledge.status === 'not_started' && !usable) knowledge.status = 'needs_model';
    const firstResult: RunRefDto = record.firstResultSkipped
      ? { status: 'skipped', runId: null, chatId: null, reason: 'no_model' }
      : first.status === 'not_started' && !usable
        ? { ...first, status: 'needs_model', reason: null }
        : { ...first, reason: null };
    const company = record.company;
    const seconds = record.firstAnswerAt ? Math.max(0, Math.round((record.firstAnswerAt.getTime() - record.signedUpAt.getTime()) / 1000)) : null;
    return {
      workspaceId: record.workspaceId,
      step: record.finishedAt ? 'finished' : record.step,
      steps: record.steps,
      company: {
        name: company.name,
        shortName: company.shortName,
        slug: workspace?.slug ?? '',
        domain: company.domain,
        website: company.website,
        description: company.description,
        businessType: company.businessType,
        colors: company.colors,
        logo: company.logoPath
          ? { url: `/v1/workspaces/${record.workspaceId}/avatar${company.logoVersion ? `?v=${company.logoVersion}` : ''}`, path: company.logoPath }
          : null,
        tools: company.tools,
        enrichment: company.enrichment,
        blank: company.blank,
        lookupId: company.lookupId,
        folder: `/General/${COMPANY_FOLDER}`,
        files: company.files,
        links: company.links ?? [],
      },
      knowledge,
      teams: { created: record.choices.teams ?? [] },
      people: { domain: workspace?.domain ?? null, domainJoin: workspace?.enabled ?? false },
      tools: { detected: company.tools.map((tool) => tool.id), sourceId: record.choices.sourceId ?? null, uploads: record.choices.uploads ?? null },
      firstResult,
      model: { usable },
      timer: { signedUpAt: record.signedUpAt, firstAnswerAt: record.firstAnswerAt, seconds },
      createdAt: record.createdAt,
      finishedAt: record.finishedAt,
    };
  }
}
