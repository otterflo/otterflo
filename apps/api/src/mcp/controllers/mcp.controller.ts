import { Controller, Delete, Get, Logger, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  type AuthInfo,
  type CallToolResult,
  createMcpHandler,
  createRequestStateCodec,
  isLegacyRequest,
  type McpServer,
  type McpServerFactory,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { mcpResource, workspaceResource } from '../../agent-connections/lib/mcp-resources.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { mcpCredentialFromHeaders } from '../../auth/lib/api-key-header.js';
import { workspaceLinks, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { Keyring } from '../../encryption/lib/keyring.js';
import { rotatingRequestStateCodec } from '../lib/rotating-state-codec.js';
import { ApiKeyAuthService } from '../../auth/services/api-key-auth.service.js';
import { ApiKeyUsageService } from '../../auth/services/api-key-usage.service.js';
import { RoutineToolsService } from '../../routines/services/routine-tools.service.js';
import { ChatPostsService } from '../../chats/services/chat-posts.service.js';
import { ChatToolsService } from '../../chats/services/chat-tools.service.js';
import { CommentToolsService } from '../../comments/services/comment-tools.service.js';
import { artboardDeleteRule, deletesArtboard } from '../../design/lib/artboard-delete.js';
import { DesignToolsService } from '../../design/services/design-tools.service.js';
import { DesignDataToolsService } from '../../design-data/services/design-data-tools.service.js';
import { DesignScreenshotToolsService } from '../../design-export/services/design-screenshot-tools.service.js';
import { DocumentToolsService } from '../../documents/services/document-tools.service.js';
import { MemberActivityService } from '../../members/services/member-activity.service.js';
import { AppError, forbidden, notFound, unauthorized } from '../../common/lib/errors.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { DEFAULT_RUN_MODE } from '../../runs/lib/run-types.js';
import type { SearchToolset } from '../../search/lib/mcp-tools.js';
import { SearchToolsFactory } from '../../search/services/search-tools.js';
import { SourceToolsService } from '../../sources/services/source-tools.service.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { TaskToolsFactory } from '../../tasks/services/task-tools.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { WorkspaceMapToolset } from '../../workspace-map/lib/mcp-tools.js';
import { WorkspaceMapToolsFactory } from '../../workspace-map/services/workspace-map-tools.js';
import { agentFromClientInfo, type McpClientInfo } from '../lib/agent.js';
import { looksLikeJwt } from '../lib/jwt.js';
import { type CardState, LocalToolGate, localOffMessage, progressFor } from '../lib/local-gate.js';
import {
  agentLabel,
  bearerChallenge,
  callDigest,
  clientMetaOf,
  deniedResult,
  expiredResult,
  LOCAL_CARD_SECONDS,
  localHoldSeconds,
  resourceMetadataUrl,
  SIGN_IN_MESSAGE,
  replacedResult,
  waitingResult,
} from '../lib/local-session.js';
import type { CheckApproval } from '../lib/mcp-server.js';
import { parseMcpBody } from '../lib/mcp-body.js';
import { McpConnectionsService, TokenRejected } from '../services/mcp-connections.service.js';
import type { PostToolset } from '../../chats/lib/post-tools.js';
import { createMcpServer } from '../lib/mcp-server.js';
import { normalizePath, ToolError } from '../lib/paths.js';
import { once, type RunTeam, type TaskToolset, teamScopedTasks } from '../lib/run-scope.js';
import { type CallRule, type CallRules, composeCallRules, offResult, offUnder, ruleOfCall, RunToolGate, stricterRule, type ToolGate } from '../lib/tool-gate.js';
import { approvalTitle } from '../lib/approval-text.js';
import { ownAccountSentence, sharedWriteDetails, sharedWriteOf } from '../../sharing/lib/shared-writes.js';
import { OwnAccountUsesService } from '../../sharing/services/own-account-uses.service.js';
import { providerName } from '../../plugins/services/plugin-accounts.service.js';
import { ScopedWorkspaceFiles, WorkspaceFiles, type WriteGuard } from '../lib/workspace-files.js';
import { sendWebResponse, toWebRequest } from '../lib/web-http.js';
import { listsOrCalls, streamsProgress } from '../lib/protocol.js';
import { type LocalSession, McpApprovalsService } from '../services/mcp-approvals.service.js';
import { type McpSession, McpSessionsService, SESSION_TTL_SECONDS } from '../services/mcp-sessions.service.js';
import { RunCallCache } from '../services/run-call-cache.service.js';
import { RunScopeService } from '../services/run-scope.service.js';
import { bearerToken, RUN_LEASE_HEADER, RUN_LEASE_PREFIX } from '../../runners/lib/runner-tokens.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import { guardRepoFolders } from '../../github/lib/repo-folder-guard.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import { GithubToolsService } from '../../github/services/github-tools.service.js';
import { CHANGE_PLUGIN_RULES } from '../../plugins/lib/plugin-rule-tool.js';
import { type PluginCaller, PluginCallsService } from '../../plugins/services/plugin-calls.service.js';
import { PluginRuleToolsService } from '../../plugins/services/plugin-rule-tools.service.js';
import { InstructionToolsService } from '../../instructions/services/instruction-tools.service.js';
import { MemoryToolsService } from '../../memory/services/memory-tools.service.js';
import { machineTokenRefusal } from '../../machines/lib/anthropic-tokens.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { SuspensionGate } from '../../workspaces/services/suspension-gate.service.js';
import { suspendedChangeMessage } from '../../workspaces/lib/suspensions.js';
import { seesImages } from '../../model-providers/lib/model-catalog.js';
import { RepoFileToolsService, type RepoToolContext, withRepoGrep, withRepoReads } from '../../github/services/repo-file-tools.service.js';
import { HelperToolsService, WAIT_HOLD_SECONDS } from '../../swarms/services/helper-tools.service.js';
import { StandingLeadsService } from '../../swarms/services/standing-leads.service.js';
import { localCaller, runCaller } from '../../swarms/lib/helper-caller.js';
import { isPlanPath, mayBePlanPath } from '../../swarms/lib/plan-file.js';
import { HELPER_TOOL_NAMES, type HelperToolset } from '../../swarms/lib/helper-tools.js';
import { SKILL_TOOL_NAMES } from '../../skills/lib/skill-tools.js';
import { RECALL_TOOL, REMEMBER_TOOL } from '../../memory/lib/memory-tools.js';
import { IMAGE_TOOL_NAMES } from '../../images/lib/image-tools.js';
import type { ActionDone } from '../../runs/lib/action-notices.js';
import { ImageToolsService } from '../../images/services/image-tools.service.js';
import { SkillToolsService } from '../../skills/services/skill-tools.service.js';
import { SkillsService } from '../../skills/services/skills.service.js';
import { DecisionCardsService } from '../../decision-cards/services/decision-cards.service.js';
import { PlansService } from '../../plans/services/plans.service.js';
import { WEB_TOOL_NAMES } from '../../web-tools/lib/web-tools.js';
import { WebToolsService } from '../../web-tools/services/web-tools.service.js';
import { LOOKUP_TOOL_NAMES } from '../../lookups/lib/lookup-tools.js';
import { LookupsService } from '../../lookups/services/lookups.service.js';

const SESSION_HEADER = 'mcp-session-id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a request lists or calls tools, so the run's rules are needed (batches might). */
function usesTools(body: unknown): boolean {
  if (Array.isArray(body)) return true;
  const method = body && typeof body === 'object' ? (body as { method?: unknown }).method : undefined;
  return typeof method === 'string' && method.startsWith('tools/');
}

/** An `initialize` request: its answer carries the server's instructions. */
function initializes(body: unknown): boolean {
  const message = body && typeof body === 'object' && !Array.isArray(body) ? (body as { method?: unknown }) : null;
  return message?.method === 'initialize';
}

/** The `tools/call` requests in a message or a batch, by their JSON-RPC ids. */
function toolCalls(body: unknown): Array<{ id: unknown }> {
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  return messages
    .filter((message): message is { method?: unknown; id?: unknown } => !!message && typeof message === 'object')
    .filter((message) => message.method === 'tools/call')
    .map((message) => ({ id: message.id ?? null }));
}

/** The memory tools: their switch is read only for a request that lists or calls them. */
const MEMORY_TOOL_NAMES = [REMEMBER_TOOL, RECALL_TOOL] as const;

/** Whether a path may be a standing lead's plan file (`/Private/plans/…`, or `/My files/plans/…` from before), before its chat's title is read. */
const mayBePlan = (path: unknown) => typeof path === 'string' && mayBePlanPath(path);

/** The tool a single `tools/call` request names. */
function calledTool(body: unknown): { id: unknown; name: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const message = body as { method?: unknown; id?: unknown; params?: { name?: unknown } };
  return message.method === 'tools/call' && typeof message.params?.name === 'string' ? { id: message.id, name: message.params.name } : null;
}

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

const logger = new Logger('McpController');

/** What one request's server is built from: the controller's closures for this caller. */
type BuildServer = (era: 'legacy' | 'modern') => McpServer;

/**
 * The 2026-07-28 handler (contracts/agents-anywhere.md, "Protocol versions"). Each request's server
 * comes from the request itself (`authInfo.extra.build`), so it acts for that caller only. 2025-11-25
 * requests are served beside it, statelessly (`serveLegacy`).
 */
const serverForRequest: McpServerFactory = (ctx) => {
  const build = ctx.authInfo?.extra?.build as BuildServer | undefined;
  if (!build) throw new Error('No server for this request.');
  return build(ctx.era);
};

/**
 * The paths the MCP server answers on. `/mcp` is public. `/internal/mcp` is for the sandbox gateway
 * (and sandboxes of a runner on the host): public proxies never route `/internal`.
 */
export const PUBLIC_MCP_PATH = 'mcp';
/** A workspace's own address (contracts/agents-anywhere.md, "The server's addresses"): what pointer files name. */
export const WORKSPACE_MCP_PATH = 'mcp/w/:workspaceId';
export const INTERNAL_MCP_PATH = 'internal/mcp';
/**
 * The relay path for remote runners' sandboxes (contracts/remote-runners.md): public, but a run token
 * works there only with its own run's lease, from the runner the run was sent to.
 */
export const RUNNER_MCP_PATH = 'v1/runner/mcp';

/** Whether a request came in on the internal path, as the router matched it (any letter case). */
function onInternalPath(req: Request): boolean {
  const path = String((req.route as { path?: unknown } | undefined)?.path ?? req.path ?? '');
  return path.replace(/^\/+/, '').toLowerCase().startsWith('internal/');
}

/** Whether a request came in on the remote runners' relay path, as the router matched it. */
function onRunnerPath(req: Request): boolean {
  const path = String((req.route as { path?: unknown } | undefined)?.path ?? req.path ?? '');
  return path.replace(/^\/+/, '').toLowerCase().startsWith(RUNNER_MCP_PATH);
}

function isInitialize(body: unknown): body is { method: 'initialize'; params?: { clientInfo?: unknown } } {
  return !!body && typeof body === 'object' && !Array.isArray(body) && (body as { method?: unknown }).method === 'initialize';
}

/** `clientInfo` from an initialize request, keeping only short string fields. */
function clientInfoOf(body: { params?: { clientInfo?: unknown } }): McpClientInfo | null {
  const info = body.params?.clientInfo;
  if (!info || typeof info !== 'object') return null;
  const pick = (field: string) => {
    const value = (info as Record<string, unknown>)[field];
    return typeof value === 'string' ? value.slice(0, 200) : undefined;
  };
  return { name: pick('name'), title: pick('title'), version: pick('version') };
}

/**
 * The MCP server (Streamable HTTP) at /mcp, for workspace API keys and agent runs' tokens. It
 * acts as the key's owner, with the agent named by the client's `initialize` (`clientInfo`), or
 * as the run's person with the run's agent, so the storage service records every write as
 * "<agent> for <person>". A run token's calls follow the run's rules (src/mcp/lib/tool-gate.ts),
 * and a task run reaches its task's team only, files and tasks alike (src/mcp/lib/run-scope.ts).
 *
 * Each request gets a fresh stateless transport; the session (key and agent) is kept in Redis
 * under the `Mcp-Session-Id` this endpoint issues on `initialize`.
 *
 * The same server answers on `/internal/mcp` for the sandbox gateway. Run tokens work only there:
 * every run works in a sandbox, the built-in agent's too, so on the public `/mcp` they get 403.
 */
@ApiExcludeController()
@Public()
@Controller([PUBLIC_MCP_PATH, WORKSPACE_MCP_PATH, INTERNAL_MCP_PATH, RUNNER_MCP_PATH])
export class McpController {
  private readonly handler = createMcpHandler(serverForRequest, {
    legacy: 'reject',
    responseMode: 'auto',
    onerror: (error) => logger.warn(`MCP: ${error.message}`),
  });
  /**
   * A 2026-07-28 retry's `requestState`: the card and its call, signed (not encrypted: it carries no
   * secret) under the keyring's key for it (newest signs, any verifies), and bound to the method and
   * the session, valid for as long as the card.
   */
  private readonly cardStates;

  constructor(
    private readonly apiKeys: ApiKeyAuthService,
    private readonly access: WorkspaceAccessService,
    private readonly sessions: McpSessionsService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly taskTools: TaskToolsFactory,
    private readonly scopes: RunScopeService,
    private readonly runCache: RunCallCache,
    private readonly approvals: McpApprovalsService,
    private readonly activity: MemberActivityService,
    private readonly keyUsage: ApiKeyUsageService,
    private readonly searchTools: SearchToolsFactory,
    private readonly sourceTools: SourceToolsService,
    private readonly routineTools: RoutineToolsService,
    private readonly posts: ChatPostsService,
    private readonly runners: RunnersService,
    private readonly commentTools: CommentToolsService,
    private readonly designTools: DesignToolsService,
    private readonly designDataTools: DesignDataToolsService,
    private readonly designScreenshots: DesignScreenshotToolsService,
    private readonly mapTools: WorkspaceMapToolsFactory,
    private readonly repoMounts: RepoMountsService,
    private readonly documentTools: DocumentToolsService,
    private readonly pluginCalls: PluginCallsService,
    private readonly instructionTools: InstructionToolsService,
    private readonly memoryTools: MemoryToolsService,
    // generate_image (contracts/model-routing.md, "Images").
    private readonly imageTools: ImageToolsService,
    private readonly connections: McpConnectionsService,
    private readonly githubTools: GithubToolsService,
    private readonly chatTools: ChatToolsService,
    private readonly suspensions: SuspensionGate,
    private readonly repoFiles: RepoFileToolsService,
    // The helper tools and their gate, a standing lead's plan file, and decision cards (contracts/agent-swarms.md).
    private readonly helperTools: HelperToolsService,
    private readonly standingLeads: StandingLeadsService,
    private readonly decisionCards: DecisionCardsService,
    private readonly plans: PlansService,
    // Whether a run used a person's own account, for its writes where others read (sharing/lib/shared-writes.ts).
    private readonly ownAccounts: OwnAccountUsesService,
    // The skill tools (contracts/skills.md, "Using a skill"), and Settings › Skills for whether agents change skills.
    private readonly skillTools: SkillToolsService,
    private readonly skillSettings: SkillsService,
    // web_search and web_fetch through the web service (contracts/web-tools.md).
    private readonly webTools: WebToolsService,
    // The built-in lookups (contracts/lookups.md, "MCP tools").
    private readonly lookups: LookupsService,
    // change_plugin_rules (contracts/plugins.md, "Asked for in a chat").
    private readonly pluginRuleTools: PluginRuleToolsService,
    @InjectEnv() private readonly env: Env,
    keyring: Keyring,
  ) {
    this.cardStates = rotatingRequestStateCodec(
      keyring.macKeys('mcp-request-state'),
      (key) =>
        createRequestStateCodec<CardState>({
          key,
          ttlSeconds: LOCAL_CARD_SECONDS,
          bind: (ctx) => `${ctx.mcpReq.method}\0${String((ctx.http?.authInfo?.extra as { sessionKey?: unknown } | undefined)?.sessionKey ?? '')}`,
        }),
    );
  }

  @Post()
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    const actor = await this.authenticate(res, req);
    await this.checkPath(req, actor);
    const key = actor.apiKey!;
    // Read as bytes (mcp/lib/mcp-body.ts), parsed only now that the caller is known.
    const parsed = parseMcpBody(req.body);
    if ('invalid' in parsed) {
      res.status(400).json(jsonRpcError(-32700, 'Parse error: the request body is not JSON.'));
      return;
    }
    const body: unknown = parsed.body;
    const ttl = sessionTtl(actor);

    let session: McpSession | null = null;
    if (isInitialize(body)) {
      session = await this.sessions.create({ apiKeyId: key.id, userId: actor.userId, workspaceId: key.workspaceId, client: clientInfoOf(body) }, ttl);
      if (session) res.setHeader(SESSION_HEADER, session.id);
    } else {
      const sessionId = req.header(SESSION_HEADER);
      if (sessionId) {
        session = await this.sessions.get(sessionId, key.id, ttl);
        if (!session) {
          // Per the spec, the client starts a new session.
          res.status(404).json(jsonRpcError(-32001, 'Session not found'));
          return;
        }
        res.setHeader(SESSION_HEADER, session.id);
      }
    }

    // A suspended workspace's tools are off, in runs and outside them (contracts/product-api.md,
    // "Suspended workspaces"): every call answers why; listing them still works.
    const calls = toolCalls(body);
    if (calls.length) {
      // Read with the membership the call needs anyway (a run token's with its run), so it costs no query.
      // Someone who isn't a member is refused further on, as before.
      const membership = await this.access.membership(actor, key.workspaceId).catch(() => null);
      const refusal = !membership
        ? null
        : membership.suspended === false
          ? null
          : membership.suspended === true
            ? suspendedChangeMessage(membership.workspace.name)
            : await this.suspensions.refuseChange(key.workspaceId).then(
                () => null,
                (error: unknown) => (error instanceof AppError && error.code === 'workspace_suspended' ? error.message : Promise.reject(error)),
              );
      if (refusal) {
        const answers = calls.map((call) => ({ jsonrpc: '2.0', id: call.id, result: { isError: true, content: [{ type: 'text', text: refusal }] } }));
        res.status(200).json(Array.isArray(body) ? answers : answers[0]);
        return;
      }
    }

    // A run token names its agent, and a connection its own; an API key's agent is the MCP client
    // (2025-11-25: from `initialize`, kept in the session; 2026-07-28: from each request's `_meta`).
    const meta = clientMetaOf(body);
    const agent = actor.run?.agent ?? actor.connection?.agent ?? agentFromClientInfo(session?.client ?? meta.info);
    await this.noteUse(actor, agent);
    // A run token's run, as authenticate read it for this request; its team, rules and storage
    // access are kept for a few seconds (RunCallCache).
    const runContext = actor.run;
    const run = runContext ? once(async () => runContext.record ?? (await this.scopes.activeRun(runContext.id))) : null;
    const team = once(async () => (run ? this.runCache.teamOf(await run()) : null));
    const hangUp = new AbortController();
    // The helper tools (contracts/agent-swarms.md, "The MCP tools"): for a run that may lead, and for a local session, while helpers are on.
    // Read only for a request that lists tools or calls one of them, so other calls cost nothing more.
    const helperCaller = usesTools(body) && listsOrCalls(body, HELPER_TOOL_NAMES) ? (run ? runCaller(actor, await run()) : localCaller(actor, { id: agent.id, name: agent.name })) : null;
    // A chat run's standing-lead plan file (contracts/agent-swarms.md, "A lead that stays"): read once per request.
    const plan = once(async () => (run ? this.standingLeads.planOf(await run()) : null));
    // A local session (a connection or a key, outside any run) follows its person's rules too.
    const era = clientEra(req, body);
    // generate_image over a file that's there follows the stricter of its own rule and write_file's (contracts/model-routing.md, "Images").
    const imageRules: CallRules = async (tool, args, rules) => (tool === 'generate_image' ? this.imageOverwriteRule(() => this.files(actor, agent, team, run), args, rules) : null);
    // design_delete_nodes on a whole artboard asks a person, every time (contracts/design.md, "Agents: the design tools"). `designOpen` is set below, before any tool runs.
    const artboardRules: CallRules = (tool, args) => artboardDeleteRule(designOpen, agentLabel({ name: agent.name, device: actor.connection?.device ?? null }), tool, args);
    // A call that gives a routine more than people gave it asks a person, every time (contracts/routines.md, "A routine's own rules"). `routines` and `answered` are set below, before any tool runs.
    const routineRules: CallRules = (tool, args) => routines.rule(tool, args);
    // A change of what agents may do with an app account asks when they get more by it (contracts/plugins.md, "Asked for in a chat"). `pluginRules` is set below, before any tool runs.
    const accountRules: CallRules = async (tool, args, rules) => pluginRules?.rule(tool, args, rules) ?? null;
    const local =
      !run && usesTools(body)
        ? await this.localFor(actor, agent, era, meta, hangUp.signal, composeCallRules(helperCaller ? this.helperTools.callRules(helperCaller) : null, imageRules, artboardRules, routineRules), (args, by) =>
            answered.set(args, by),
          )
        : null;
    // A local session's wait_for_helpers holds as check_approval does: the shorter of 540 seconds and its client's tool timeout less 10.
    const waitSeconds = localHoldSeconds(actor.connection ? actor.connection.agent.id : null, !actor.connection, WAIT_HOLD_SECONDS);
    // Calls of this request its person allowed on their cards, by their arguments: a plan helper's start needs its person's own yes,
    // so does an account's looser rule, and a routine's raise goes as far as its card said.
    const answered = new WeakMap<object, { by: string; approvalId: string }>();
    const helpers: HelperToolset | undefined = helperCaller
      ? ((await this.helperTools.for(helperCaller, { holdSeconds: waitSeconds, signal: hangUp.signal, answeredFor: (args) => answered.get(args) ?? null })) ?? undefined)
      : undefined;
    // A run's per-call rules: its gate's, and generate_image's design step's (it adds to a design as design_add_asset would).
    const runRules = run && usesTools(body) ? this.runCallRules(helpers && helperCaller ? this.helperTools.callRules(helperCaller) : null, plan, run, composeCallRules(imageRules, artboardRules, routineRules, accountRules)) : null;
    const gate = run && runRules ? await this.gateFor(await run(), hangUp.signal, runRules, (_tool, args, by) => answered.set(args, by)) : (local?.gate ?? undefined);
    // Decision cards, for runs that work for their person in a conversation: never a fix run, nor one kept to one folder.
    const asks = run && usesTools(body) ? ((record: Run) => record.kind !== 'fix' && !record.writeScope)(await run()) : false;
    // An Off tool isn't listed; a call to one anyway gets a plain answer.
    const call = gate ? calledTool(body) : null;
    if (gate && call && gate.isOff(call.name)) {
      const result: CallToolResult = run ? offResult(call.name) : { isError: true, content: [{ type: 'text', text: localOffMessage(call.name) }] };
      res.status(200).json({ jsonrpc: '2.0', id: call.id ?? null, result });
      return;
    }
    // A run on a person's cloud machine: a call whose arguments hold token-shaped text is refused
    // (contracts/agent-runs.md, "A person's cloud machine", Hardening).
    const refused = run && usesTools(body) ? machineTokenRefusal(await run(), body) : null;
    if (refused) {
      res.status(200).json(refused);
      return;
    }
    // post_message: listed only for a run token whose run has posts (contracts/agent-runs.md).
    const posts = run && usesTools(body) && (await run()).posts ? () => this.postsFor(actor, agent, team, run) : undefined;
    // Items' pages in the app, as `url` in the tools' answers, so agents link what they mention:
    // the workspace's address is read once, when a tool first needs it.
    const links: WorkspaceLinksSource = once(async () => {
      const membership = await this.access.membership(actor, actor.apiKey!.workspaceId);
      return workspaceLinks(this.env.WEB_URL, membership.workspace.slug);
    });
    // The routine tools: a run a routine started can't create or change routines; a task run keeps to its team.
    const routines = this.routineTools.for(
      actor,
      run,
      async () => {
        const scope = await team();
        return scope ? { id: scope.id, name: scope.name } : null;
      },
      links,
      { id: agent.id, name: agent.name },
      (args) => answered.get(args) ?? null,
    );
    // A routine a run made or changed says so in the run, with its name for whoever may see it (contracts/agent-runs.md, "Events").
    const runId = actor.run?.id;
    if (runId) routines.onDone = (notice) => this.runCache.actionDone(runId, notice);
    // remember and recall (contracts/memory.md, "MCP tools"): listed while memory is on for the server and the workspace.
    // Read only for a request that lists or calls them, so another tool's call costs no query (as the skill tools do).
    const memoryOn = usesTools(body) && listsOrCalls(body, MEMORY_TOOL_NAMES) ? await this.memoryTools.listed(key.workspaceId) : false;
    // Whether agents may make and change skills here (Settings › Skills): read only for a request that lists or calls the skill tools.
    const skillSaves = usesTools(body) && listsOrCalls(body, SKILL_TOOL_NAMES) ? (await this.skillSettings.settingsOf(actor.apiKey!.workspaceId).catch(() => null))?.agentsSave ?? false : false;
    // The web service that serves the web tools (contracts/web-tools.md, "Which web service"): read only for a request
    // that lists or calls them, so another tool's call costs nothing more. None: the tools aren't listed.
    const webBackend = usesTools(body) && listsOrCalls(body, WEB_TOOL_NAMES) ? await this.webTools.backend() : null;
    // The built-in lookups this caller has (contracts/lookups.md, "Which lookups a caller has"): read for a request that
    // lists or calls them, and for `initialize`, whose instructions say which are off or answered by a plugin.
    const lookupsListed =
      (usesTools(body) && listsOrCalls(body, LOOKUP_TOOL_NAMES)) || initializes(body)
        ? await this.lookups
            .listedFor({ workspaceId: actor.apiKey!.workspaceId, userId: actor.userId, runId: run ? async () => (await run()).id : null, signal: hangUp.signal })
            .catch((error: unknown) => {
              logger.warn(`The built-in lookups couldn't be read: ${error instanceof Error ? error.message : String(error)}`);
              return null;
            })
        : null;
    // The design tools' context for this request: the same storage token as the file tools, so a task run reaches its team only.
    const designOpen = this.designTools.for({
      actor,
      agent,
      workspaceId: actor.apiKey!.workspaceId,
      storage: once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run))),
      writeScope: async () => (run ? ((await run()).writeScope?.path ?? null) : null),
      writeGuard: async () => this.helperWrites(run),
      links,
    });
    // generate_image (contracts/model-routing.md, "Images"): listed while the workspace can use an image model.
    // Read only for a request that lists or calls it, so another tool's call costs nothing more.
    const imagesOn = usesTools(body) && listsOrCalls(body, IMAGE_TOOL_NAMES) ? await this.imageTools.listed(key.workspaceId, run ? (await run()).model : null).catch(() => false) : false;
    // Who calls the plugin tools: the run, or a key's or a connection's person.
    const pluginCaller: PluginCaller = {
      actor,
      workspaceId: actor.apiKey!.workspaceId,
      agent: { id: agent.id, name: agent.name },
      run,
      // A run's rule, or a local session's person's; with neither (a key listing tools), allowed.
      toolRule: async () =>
        run ? ruleForTool('run_plugin_api', await this.runCache.rulesFor(await run()), false) : local ? ruleForTool('run_plugin_api', local.rules, false) : 'allowed',
      // In Ask before changes and Accept edits, drafts and organizing ask too, as every change did before Auto.
      strict: async () => this.runCache.isStrict(actor.apiKey!.workspaceId, run ? (await run()).mode : (actor.connection?.mode ?? DEFAULT_RUN_MODE)),
      // A run that plans first keeps its plugin reads, but its writes wait for its plan (contracts/agent-runs.md, "Plan first").
      planning: async () => (run ? (await run()).planStatus === 'planning' : false),
      // A run in Ask asks before every write, whatever the account's rules allow (contracts/agent-runs.md, "Ask").
      askChanges: async () => (run ? (await run()).permissionMode === 'ask' : false),
      held: run
        ? async () => {
            const record = await run();
            return { id: record.id, workspaceId: record.workspaceId, startedBy: record.startedBy, agentName: record.agent.name, harness: record.agent.harness };
          }
        : null,
      // A connection's or a key's write that asks gets a card too (contracts/agents-anywhere.md, "Rules").
      local: local?.session ?? null,
      signal: hangUp.signal,
      links,
    };
    // change_plugin_rules, for a run its person started in a chat (contracts/plugins.md, "Asked for in a chat").
    // Who sent its message is read only for a request that lists or calls it, so another tool's call costs no query.
    const pluginRules =
      run && listsOrCalls(body, [CHANGE_PLUGIN_RULES]) && (await this.pluginRuleTools.offered(await run()))
        ? this.pluginRuleTools.for({ ...pluginCaller, run }, (args) => answered.get(args) ?? null)
        : undefined;
    if (runId && pluginRules) pluginRules.onDone = (notice) => this.runCache.actionDone(runId, notice);
    const build: BuildServer = () => createMcpServer(
      () => this.files(actor, agent, team, run, links, plan),
      () => this.tasks(actor, agent, team, links, once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run)))),
      gate,
      () => this.search(actor, agent, team, run, links),
      // A task run reaches the sources in its task's team folder only (contracts/data-sources.md).
      () =>
        this.sourceTools.for(
          actor,
          async () => {
            const scope = await team();
            return scope ? { rootId: scope.rootId, name: scope.name } : null;
          },
          links,
        ),
      () => routines,
      posts,
      // The comment tools resolve paths and comments as the files tools do: a task run reaches its team only.
      () =>
        this.commentTools.for({
          actor,
          agent,
          workspaceId: actor.apiKey!.workspaceId,
          storage: once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run))),
          writeScope: async () => (run ? ((await run()).writeScope?.path ?? null) : null),
          writeGuard: async () => this.helperWrites(run),
        }),
      // The design tools (contracts/design.md).
      designOpen,
      // design_bind_data and design_unbind: the design tools' access, and a task run's sources are its team folder's only.
      () =>
        this.designDataTools.for({
          actor,
          agent,
          workspaceId: actor.apiKey!.workspaceId,
          storage: once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run))),
          writeScope: async () => (run ? ((await run()).writeScope?.path ?? null) : null),
          scope: async () => {
            const scope = await team();
            return scope ? { rootId: scope.rootId, name: scope.name } : null;
          },
        }),
      // design_screenshot, with the design tools' access.
      () =>
        this.designScreenshots.for({
          actor,
          agent,
          workspaceId: actor.apiKey!.workspaceId,
          storage: once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run))),
        }),
      // workspace_map and describe_folder: a task run reaches its task's team folder only (contracts/workspace-map.md).
      () => this.workspaceMap(actor, team, run, links),
      // read_document and convert_document: the file tools' files, so a task run reaches its team only, and
      // convert_document saves as write_file does (write scope, repo folders) (contracts/documents.md).
      () => this.documentTools.for({ files: () => this.files(actor, agent, team, run) }),
      // The plugin tools (contracts/plugins.md, "Agent tools"): accounts the run's person can use, run through
      // Otterflo; run_plugin_api applies the run's rule for it with each account's own rules.
      () => this.pluginCalls.toolsetFor(pluginCaller),
      // get_instructions and update_instructions (contracts/agents-anywhere.md, "Instructions").
      () => this.instructionTools.for({ actor, agent, run, team, signal: hangUp.signal }),
      // The GitHub tools, for every caller: a task run reaches its team's repos only.
      () =>
        this.githubTools.for({
          actor,
          workspaceId: actor.apiKey!.workspaceId,
          agent: { id: agent.id, name: agent.name },
          device: actor.connection?.device ?? null,
          run,
          team,
        }),
      // check_approval and the 2026-07-28 retries' requestState, for local sessions.
      local ? { checkApproval: local.checkApproval, requestState: { verify: this.cardStates.verify } } : undefined,
      // The chat tools: never for a run token, which works in one chat or task (contracts/product-api.md, "Pin, archive and delete").
      run ? undefined : () => this.chatTools.for(actor, links),
      helpers,
      // Decision cards, for runs only (contracts/agent-swarms.md, "Asking the person: decision cards").
      run && asks
        ? () =>
            this.decisionCards.for({
              actor,
              run,
              github: { actor, workspaceId: actor.apiKey!.workspaceId, agent: { id: agent.id, name: agent.name }, device: null, run, team },
              // A question's place is a file the run can open.
              storage: once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run))),
            })
        : undefined,
      memoryOn ? () => this.memoryTools.for({ actor, agent, run, team }) : undefined,
      // The skill tools: a run's skills are the ones it got at its start; writes go through its own storage token.
      !this.env.SKILLS_ENABLED
        ? undefined
        : {
            toolset: () =>
              this.skillTools.for({
                actor,
                agent,
                run,
                storage: async () => this.storage.withToken(await this.storageToken(actor, agent, team, run)),
                signal: hangUp.signal,
                saves: skillSaves,
              }),
            saves: skillSaves,
          },
      // propose_plan, for every run token (contracts/agent-runs.md, "Plan first"); a run that doesn't plan first hears "Not in plan mode; go ahead."
      run ? () => this.plans.for({ run, signal: hangUp.signal }) : undefined,
      // web_search and web_fetch, for every caller, charged to the run (its limit and budgets) or to the caller's person.
      webBackend
        ? () =>
            this.webTools.for(
              { workspaceId: actor.apiKey!.workspaceId, userId: actor.userId, runId: run ? async () => (await run()).id : null, signal: hangUp.signal },
              webBackend,
            )
        : undefined,
      // generate_image: as the caller, with its file tools' files and its design tools' asset work; charged to the run or the person.
      imagesOn
        ? () =>
            this.imageTools.for({
              actor,
              workspaceId: actor.apiKey!.workspaceId,
              run,
              files: once(() => this.files(actor, agent, team, run, links, plan)),
              design: {
                open: designOpen,
                // design_add_asset's rule, through the run's per-call checks as its gate makes them, decides whether the image goes
                // into the design too. A card its person answered for this call already named the design (approval-text.ts) and
                // said who'd see it (shared-writes.ts): it isn't asked again.
                rule: async (path, call) => {
                  if (run && runRules) {
                    const rules = await this.runCache.rulesFor(await run());
                    return ruleOfCall('design_add_asset', false, rules, await runRules('design_add_asset', { path }, rules), answered.has(call));
                  }
                  return { rule: local ? ruleForTool('design_add_asset', local.rules, false) : 'allowed' };
                },
              },
              // An image saveTo couldn't take is kept in the run's own place only when saving there wouldn't ask first.
              ...(run ? { ownAsks: async () => (await this.ownAccountWrite(await run(), 'generate_image', {}))?.details ?? null } : {}),
              ...(run ? { notice: (notice: ActionDone) => void run().then((record) => this.runCache.actionDone(record.id, notice)) } : {}),
              signal: hangUp.signal,
            })
        : undefined,
      // The built-in lookups: each listed one a tool of its own, charged to the run or the person.
      lookupsListed ? { toolset: lookupsListed.toolset, listed: lookupsListed.listed, instructions: lookupsListed.instructions } : undefined,
      pluginRules,
    );
    res.on('close', () => {
      // The agent hung up before the answer: a call held for an approval stops waiting.
      if (!res.writableFinished) hangUp.abort();
    });
    const request = toWebRequest(req, hangUp.signal);
    const authInfo: AuthInfo = { token: '', clientId: '', scopes: [], extra: { build, sessionKey: actor.connection?.id ?? actor.apiKey?.id ?? '' } };
    if (await isLegacyRequest(request, body)) {
      await serveLegacy(res, request, body, authInfo, build('legacy'));
      return;
    }
    await sendWebResponse(res, await this.handler.fetch(request, { authInfo, parsedBody: body }));
  }

  /**
   * A local session's gate and check_approval (contracts/agents-anywhere.md, "A local session is the
   * person's"): its person's rules with the connection's mode (a key's: Ask before changes), its
   * cards held for as long as its client waits.
   */
  private async localFor(
    actor: Actor,
    agent: ActingAgent,
    era: 'legacy' | 'modern',
    meta: ReturnType<typeof clientMetaOf>,
    signal: AbortSignal,
    /** The per-call rules: the helper tools', when the session gets them, an image's and a routine's. */
    callRules?: CallRules,
    /** Hears which card let a call through, at once or by check_approval, with the call's own arguments. */
    onAnswered: (args: Record<string, unknown>, answered: { by: string; approvalId: string }) => void = () => undefined,
  ): Promise<{ gate: LocalToolGate; checkApproval: CheckApproval; session: LocalSession; rules: Record<string, ToolRuleValue> }> {
    const workspaceId = actor.apiKey!.workspaceId;
    const connection = actor.connection ?? null;
    const session: LocalSession = {
      workspaceId,
      userId: actor.userId,
      personName: displayName(actor),
      connectionId: connection?.id ?? null,
      apiKeyId: connection ? null : actor.apiKey!.id,
      agent: { id: agent.id, name: agent.name, device: connection?.device ?? null },
      holdSeconds: localHoldSeconds(connection ? connection.agent.id : null, !connection, this.approvals.timeoutSeconds),
    };
    const rulesNow = () => this.runCache.rulesForPerson(workspaceId, actor.userId, connection?.mode ?? DEFAULT_RUN_MODE);
    const rules = await rulesNow();
    // The card's page names the workspace by its address: read only for a client that opens links.
    const slug =
      era === 'modern' && meta.url
        ? await this.access.membership(actor, workspaceId).then((membership) => membership.workspace.slug).catch(() => workspaceId)
        : workspaceId;
    const web = this.env.WEB_URL.replace(/\/+$/, '');
    const gate = new LocalToolGate({
      session,
      rules,
      rulesNow,
      approvals: this.approvals,
      signal,
      era,
      client: era === 'modern' ? meta : { form: false, url: false },
      codec: this.cardStates,
      cardUrl: (approvalId) => `${web}/w/${slug}/approvals/${approvalId}`,
      // delete_chat's card names its chat and who else loses it (contracts/product-api.md, "Pin, archive and delete").
      describe: async (tool, args) => (tool === 'delete_chat' ? this.chatTools.deleteCard(actor, agentLabel(session.agent), args.chatId) : null),
      ...(callRules ? { callRules } : {}),
      onAnswered,
    });
    const checkApproval: CheckApproval = async (approvalId, runCall, ctx) => {
      const card = await this.approvals.localCard(session, approvalId);
      if (!card?.expiresAt) return { isError: true, content: [{ type: 'text', text: `There's no approval card ${approvalId} of yours to wait on here.` }] };
      if (card.plugin) {
        // A write to an app account: the API sends it once allowed; this answers what it did.
        const outcome = await this.approvals.holdLocal({ session, approvalId, expiresAt: card.expiresAt, signal, progress: progressFor(ctx, session.personName) });
        if (outcome.status === 'allowed' || outcome.status === 'used') return pluginResult(await this.pluginCalls.localCardResult(approvalId));
        if (outcome.status === 'denied') return deniedResult(card.tool, outcome.message);
        if (outcome.status === 'waiting') return waitingResult({ approvalId, person: session.personName, tool: card.tool, expiresAt: outcome.expiresAt });
        if (outcome.status === 'gone') return { isError: true, content: [{ type: 'text', text: 'The wait was ended before anyone answered.' }] };
        if (outcome.status === 'replaced') return replacedResult(outcome.by);
        return { isError: true, content: [{ type: 'text', text: `Nobody answered the card in time, so ${card.tool} did not run.` }] };
      }
      // Before the card's answer is used up, so it still counts if the tool is turned on again.
      const off = await gate.offByNow(card.tool);
      if (off) return off;
      if (card.notKept) {
        // Too large to keep for check_approval (MAX_KEPT_CALL_BYTES): it runs as itself, called again.
        return { isError: true, content: [{ type: 'text', text: `That ${card.tool} call was too large for Otterflo to keep, so check_approval can't run it. Call ${card.tool} again as it was: the person's answer to a new card lets it through.` }] };
      }
      if (!card.callDigest || card.callDigest !== callDigest(card.tool, card.args)) {
        return { isError: true, content: [{ type: 'text', text: `The call that card was for can't be run any more. Call ${card.tool} again to ask again.` }] };
      }
      const outcome = await this.approvals.holdLocal({ session, approvalId, expiresAt: card.expiresAt, signal, progress: progressFor(ctx, session.personName) });
      switch (outcome.status) {
        case 'allowed': {
          const offSince = await gate.offByNow(card.tool);
          if (offSince) return offSince;
          onAnswered(card.args, { by: actor.userId, approvalId });
          return (await runCall(card.tool, card.args)) as CallToolResult;
        }
        case 'used':
          return { isError: true, content: [{ type: 'text', text: `That approval's ${card.tool} ran already: a card lets one call through.` }] };
        case 'denied':
          return deniedResult(card.tool, outcome.message);
        case 'waiting':
          return waitingResult({ approvalId, person: session.personName, tool: card.tool, expiresAt: outcome.expiresAt });
        case 'gone':
          return { isError: true, content: [{ type: 'text', text: 'The wait was ended before anyone answered.' }] };
        default:
          return expiredResult(card.tool);
      }
    };
    return { gate, checkApproval, session, rules };
  }

  /**
   * Run tokens work on the internal path (the sandbox gateway), and on the remote runners' relay
   * path with their own run's lease (`Otterflo-Run-Lease`) only. API keys don't belong on the relay.
   */
  private async checkPath(req: Request, actor: Actor): Promise<void> {
    if (!onRunnerPath(req)) {
      refuseSandboxOnPublicPath(req, actor);
      return;
    }
    if (!actor.run) throw forbidden('This path is for remote runners relaying their runs. Send API keys to /mcp.');
    const lease = bearerToken(`Bearer ${req.header(RUN_LEASE_HEADER) ?? ''}`, RUN_LEASE_PREFIX);
    const opened = lease ? await this.runners.authenticateLease(lease, actor.run.id).catch(() => null) : null;
    if (!opened || opened.ended) {
      throw forbidden("A run token works here only with its own run's lease, from the runner the run was sent to: Otterflo-Run-Lease: ofrl_….");
    }
  }

  /** post_message for a run with posts: its chat, or a comment on its task, with what the run reaches. */
  private postsFor(actor: Actor, agent: ActingAgent, team: () => Promise<RunTeam | null>, run: () => Promise<Run>): PostToolset {
    return {
      post: async (input) =>
        this.posts
          .for(await run(), {
            resolve: async (path) => this.storage.withToken(await this.storageToken(actor, agent, team, run)).resolve(path),
            comment: async (taskId, text) => {
              await this.tasks(actor, agent, team).update({ id: taskId, comment: text });
            },
          })
          .post(input),
    };
  }

  /** The rules of a run token's run, as they are now, for every tool call in this request. */
  private async gateFor(
    run: Run,
    signal: AbortSignal,
    callRules?: CallRules,
    onAnswered?: (tool: string, args: Record<string, unknown>, answered: { by: string; approvalId: string }) => void,
  ): Promise<ToolGate> {
    // A run that plans first lists the tools it gets once its plan is approved, and the gate refuses the ones that change things meanwhile (contracts/agent-runs.md, "Plan first").
    const planning = run.planStatus === 'planning';
    const rulesNow = () => this.runCache.rulesFor(planning ? ({ ...run, planStatus: 'approved' } as Run) : run);
    return new RunToolGate({
      run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
      rules: await rulesNow(),
      rulesNow,
      planning,
      // Ask: every change asks, on any server's tool, by readOnlyHint (contracts/agent-runs.md, "Ask").
      asks: run.permissionMode === 'ask',
      approvals: this.approvals,
      signal,
      // open_pull_request runs from the run's own task's or chat's branch, and comment_on_pull_request and the
      // review tools on that branch's pull request (contracts/github.md, "The push rule"; contracts/pull-request-review.md, "Agent tools").
      ownBranch: (tool, args) => (tool === 'open_pull_request' ? this.githubTools.isOwnBranch(run, args) : this.githubTools.isOwnPullRequest(run, args)),
      ...(callRules ? { callRules } : {}),
      ...(onAnswered ? { onAnswered } : {}),
    });
  }

  /**
   * A run's per-call rules (CallRule): the helper tools' (a start checked and carded, some always
   * asking; a follow-up following start_helpers'), `ask_to_merge` following `merge_pull_request` (Off
   * refuses it; otherwise its card is the ask), and a standing lead's plan file, which write_file keeps
   * without asking unless it is Off, in a chat that isn't shared (contracts/agent-swarms.md,
   * "Approvals", "Asking the person", "A lead that stays").
   */
  private runCallRules(helperRules: CallRules | null, plan: () => Promise<string | null>, run: () => Promise<Run>, toolRules?: CallRules): CallRules {
    return async (tool, args, rules): Promise<CallRule | null> => {
      if (tool === 'ask_to_merge') return { rule: offUnder(rules, tool) ? 'off' : 'allowed' };
      // Updating a pull request's branch by rebase rewrites it: the stricter of its own rule and git_force_push's
      // (contracts/pull-request-review.md, "Agent tools"), as a push that rewrites follows git_push and git_force_push.
      if (tool === 'update_pull_request_branch' && args.method === 'rebase') {
        let own = ruleForTool(tool, rules, false);
        if (own === 'ask' && rules[tool] === undefined && rules['*'] === undefined && (await this.githubTools.isOwnPullRequest(await run(), args).catch(() => false))) own = 'allowed';
        const rule = stricterRule(own, ruleForTool('git_force_push', rules, false));
        return { rule, ...(rule === 'ask' ? { alwaysAsk: true } : {}) };
      }
      // Its own chat's plan file only (keyed by the chat's id), and only for that chat's lead while the chat isn't shared;
      // anywhere else, the plan file follows write_file's rule, as any write does.
      if (tool === 'write_file' && mayBePlan(args.path)) {
        const path = await plan();
        if (path && isPlanPath(args.path as string, path) && (await this.standingLeads.writesPlanFreely(await run()))) {
          return { rule: offUnder(rules, tool) ? 'off' : 'allowed' };
        }
      }
      const helper = (helperRules ? await helperRules(tool, args, rules) : null) ?? (toolRules ? await toolRules(tool, args, rules) : null);
      // A whole artboard's delete asks with its own card, and shows no one anything.
      if (helper?.refusal || deletesArtboard(tool, args)) return helper;
      const own = await this.ownAccountWrite(await run(), tool, args);
      if (!own) return helper;
      // It asks, whatever its rule (Off still holds), with a card that says why; a helper start keeps its own card's parts,
      // and a routine's raise its words, before why.
      const details = helper?.card?.card?.kind === 'routine' ? `${helper.card.details} ${own.details}` : own.details;
      return { ...helper, alwaysAsk: true, card: helper?.card ? { ...helper.card, details } : own };
    };
  }

  /**
   * generate_image saving over a file that's there makes a new version of someone's file: it follows the
   * stricter of its own rule and write_file's. Null when saveTo names no file that is there (a path the caller
   * can't read writes nothing: the tool refuses it).
   */
  private async imageOverwriteRule(files: () => Promise<WorkspaceFiles>, args: Record<string, unknown>, rules: Record<string, ToolRuleValue>): Promise<CallRule | null> {
    const saveTo = typeof args.saveTo === 'string' && args.saveTo.trim() ? args.saveTo.trim() : null;
    if (!saveTo) return null;
    const node = await (await files()).nodeAt(saveTo).catch(() => null);
    if (node?.kind !== 'file') return null;
    return { rule: stricterRule(ruleForTool('generate_image', rules, false), ruleForTool('write_file', rules, false)) };
  }

  /**
   * A write where others can read, once the run used its person's own account (decided 2026-12-08:
   * sharing someone's private context with others asks first, sharing/lib/shared-writes.ts): the
   * card's words, or null when the call writes only where its person reads, or the run used no
   * such account. Read at each call, so a turn that used one asks from its next write on.
   */
  private async ownAccountWrite(run: Run, tool: string, args: Record<string, unknown>): Promise<{ title: string; details: string } | null> {
    const ctx = { chatId: run.chatId ?? null, chatShared: false, taskId: run.kind === 'task' ? (run.taskId ?? null) : null };
    // Most calls write nowhere others read: find that out before reading anything.
    const maybe = sharedWriteOf(tool, args, { ...ctx, chatShared: true });
    if (!maybe) return null;
    const used = await this.ownAccounts.ofRun(run.id);
    if (!used.length) return null;
    const chatShared = run.chatId ? await this.ownAccounts.chatShared(run.chatId, run.startedBy) : false;
    const what = sharedWriteOf(tool, args, { ...ctx, chatShared });
    if (!what) return null;
    return { title: approvalTitle(tool, args), details: sharedWriteDetails(ownAccountSentence(used, providerName), what) };
  }

  /** Where a run's writes may go beyond its folder (a helper's scope, a lead's working helpers'): for the design and comment tools. */
  private async helperWrites(run: (() => Promise<Run>) | null): Promise<WriteGuard | null> {
    if (!run) return null;
    const guard = await this.scopes.writesOf(await run());
    // The folder a run is kept to is the tools' own writeScope already.
    if (!guard) return null;
    const { folder: _folder, ...rest } = guard;
    return Object.keys(rest).length ? rest : null;
  }

  /** No server-to-client stream: everything is request and response. */
  @Get()
  get(@Res() res: Response): void {
    res.setHeader('Allow', 'POST, DELETE');
    res.status(405).json(jsonRpcError(-32000, 'Method not allowed. Send JSON-RPC messages with POST.'));
  }

  /** Ends a session. */
  @Delete()
  async remove(@Req() req: Request, @Res() res: Response): Promise<void> {
    const actor = await this.authenticate(res, req);
    await this.checkPath(req, actor);
    const sessionId = req.header(SESSION_HEADER);
    const session = sessionId ? await this.sessions.get(sessionId, actor.apiKey!.id, sessionTtl(actor)) : null;
    if (!session) {
      res.status(404).json(jsonRpcError(-32001, 'Session not found'));
      return;
    }
    await this.noteUse(actor, agentFromClientInfo(session.client));
    await this.sessions.delete(session.id, actor.apiKey!.id);
    res.status(200).end();
  }

  /**
   * A key's use: its owner is active in the key's workspace, and the key was last used by this
   * agent (the MCP client). Run tokens count for neither.
   */
  private async noteUse(actor: Actor, agent: ActingAgent): Promise<void> {
    if (actor.run || !actor.apiKey) return;
    // A connection's use is its own `last_used_at` (McpConnectionsService); its person is active.
    if (actor.connection) {
      await this.activity.touch(actor.apiKey.workspaceId, actor.userId);
      return;
    }
    await Promise.all([
      this.activity.touch(actor.apiKey.workspaceId, actor.userId),
      this.keyUsage.record(actor.apiKey.id, agent),
    ]);
  }

  /**
   * Who calls (contracts/agents-anywhere.md, "The server's addresses"): a workspace API key's owner,
   * an agent run (run token), or an agent signed in with OAuth (an access token for this address).
   * Without a credential, or with a token that doesn't work, the public addresses answer `401`
   * with where to sign in (`resource_metadata`), readable by browser-based clients.
   */
  private async authenticate(res: Response, req: Request): Promise<Actor> {
    const internal = onInternalPath(req) || onRunnerPath(req);
    const workspaceId = typeof req.params?.workspaceId === 'string' ? req.params.workspaceId : null;
    if (workspaceId !== null && !UUID.test(workspaceId)) throw notFound('Not found.');
    const challenge = (invalidToken: boolean) => {
      if (internal) {
        res.setHeader('WWW-Authenticate', `Bearer realm="otterflo"${invalidToken ? ', error="invalid_token"' : ''}`);
        return;
      }
      res.setHeader('WWW-Authenticate', bearerChallenge(resourceMetadataUrl(this.env.API_PUBLIC_URL, workspaceId), invalidToken));
      // Browser-based clients (the MCP Inspector) read the challenge too ("Decided", 11c).
      if (!res.getHeader('Access-Control-Allow-Origin')) res.setHeader('Access-Control-Allow-Origin', '*');
      const exposed = String(res.getHeader('Access-Control-Expose-Headers') ?? '');
      if (!/www-authenticate/i.test(exposed)) res.setHeader('Access-Control-Expose-Headers', exposed ? `${exposed},WWW-Authenticate` : 'WWW-Authenticate');
    };

    const key = mcpCredentialFromHeaders(req.headers);
    if (!key) {
      const authorization = req.header('authorization') ?? '';
      const bearer = /^bearer\s+/i.test(authorization) ? authorization.replace(/^bearer\s+/i, '').trim() : null;
      if (!internal && bearer && looksLikeJwt(bearer)) {
        const resource = { url: workspaceId ? workspaceResource(this.env.API_PUBLIC_URL, workspaceId) : mcpResource(this.env.API_PUBLIC_URL), workspaceId };
        try {
          return await this.connections.authenticate(bearer, resource);
        } catch (error) {
          if (error instanceof TokenRejected) {
            challenge(true);
            throw unauthorized(error.message);
          }
          throw error;
        }
      }
      challenge(!!bearer);
      throw unauthorized(internal ? 'Send a run token: Authorization: Bearer ofr_…' : SIGN_IN_MESSAGE);
    }
    let actor: Actor;
    try {
      actor = await this.apiKeys.authenticateMcp(key);
    } catch (error) {
      if (error instanceof AppError && error.getStatus() === 401) challenge(true);
      throw error;
    }
    await this.access.membership(actor, actor.apiKey!.workspaceId).catch(() => {
      throw forbidden("This API key's owner is no longer a member of its workspace.");
    });
    // A workspace's address takes that workspace's keys only.
    if (workspaceId && !actor.run && actor.apiKey!.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) {
      throw forbidden("This API key is for another workspace. Use that workspace's own address, or /mcp.");
    }
    return actor;
  }

  /**
   * The workspace's files as the key's owner and this agent, with a fresh storage token (a run's
   * is kept for a few seconds). A task run's token reaches its team's folder only.
   */
  private async files(
    actor: Actor,
    agent: ActingAgent,
    team: () => Promise<RunTeam | null>,
    run: (() => Promise<Run>) | null,
    links?: WorkspaceLinksSource,
    plan?: () => Promise<string | null>,
  ): Promise<WorkspaceFiles> {
    const session = this.storage.withToken(await this.storageToken(actor, agent, team, run));
    // A run kept to one folder (onboarding's company knowledge run) changes files there only; a fix run, its one file; a
    // helper, its scope; a lead, nothing a working helper holds (contracts/agent-swarms.md, "Scope"). The scopes are read
    // at the first write, so reads cost nothing more.
    const record = run ? await run() : null;
    const folder = record?.writeScope ?? null;
    const files = record
      ? new ScopedWorkspaceFiles(session, {
          ...(folder ? { folder: { path: folder.path, ...(folder.file ? { file: true } : {}) } } : {}),
          extra: once(async () => {
            const { folder: _folder, ...rest } = (await this.scopes.writesOf(record)) ?? {};
            return Object.keys(rest).length ? rest : null;
          }),
        })
      : new WorkspaceFiles(session);
    // Files' and folders' pages in the app, as `url` in listings, reads and writes.
    if (links) files.links = links;
    // Base64 transfers run a few at a time for each key, a run's token being its own (file-bytes.ts).
    files.transferKey = actor.apiKey!.id;
    // A run whose model can't see images gets an image's details only (contracts/agent-runs.md, "Images in a run").
    if (record) files.seesImages = seesImages(record.model);
    // A run's restore says so in the run, with Undo ("Done · Undo", contracts/agent-runs.md, "Events").
    if (record) files.onDone = (notice) => this.runCache.actionDone(record.id, notice);
    // A chat run reads and writes its standing-lead plan file in its person's My files, that one file only (contracts/agent-swarms.md, "A lead that stays").
    if (run && plan && record?.kind === 'chat') this.withPlanFile(files, plan, actor, run);
    // Inside a repo folder git owns the files (contracts/github.md, "Repo mounts"): writes are refused there, and
    // reads go to the repo, read only ("Agents' file tools in a repo folder"). Who can't open the folder gets
    // storage's answers, as for any path there.
    const context = this.repoContext(actor, team, run);
    const guarded = guardRepoFolders(files, async (path) => {
      const asked = normalizePath(path);
      if (!(await this.repoFiles.reached(context, asked))) return null;
      return this.repoMounts.refusalFor(actor.apiKey!.workspaceId, asked, run ? await run() : null);
    });
    return withRepoReads(guarded, this.repoFiles, context);
  }

  /**
   * The plan file through the person's My files (StandingLeadsService.planFiles), for reads, writes
   * and versions of that one path; every other path as it was. A write records the plan for the chat list.
   */
  private withPlanFile(files: WorkspaceFiles, plan: () => Promise<string | null>, actor: Actor, run: () => Promise<Run>): void {
    const mine = once(async () => {
      const record = await run();
      const own = new WorkspaceFiles(await this.standingLeads.planFiles(actor, record.workspaceId));
      own.seesImages = files.seesImages;
      own.links = files.links;
      return own;
    });
    // The plan's path, when this path is it; the chat's title is read only for a path under /Private/plans/.
    const planAt = async (path: string) => {
      if (!mayBePlan(path)) return null;
      const planned = await plan();
      return planned && isPlanPath(path, planned) ? planned : null;
    };
    const read = files.readFile.bind(files);
    const readBase64 = files.readBase64.bind(files);
    const write = files.writeFile.bind(files);
    const versions = files.listVersions.bind(files);
    files.readFile = async (input) => ((await planAt(input.path)) ? (await mine()).readFile(input) : read(input));
    // read_file as base64 reads the plan where read_file does (fetch_file, contracts/builtin-agent.md).
    files.readBase64 = async (input) => ((await planAt(input.path)) ? (await mine()).readBase64(input) : readBase64(input));
    files.listVersions = async (input) => ((await planAt(input.path)) ? (await mine()).listVersions(input) : versions(input));
    files.writeFile = async (input) => {
      const path = await planAt(input.path);
      if (!path) return write(input);
      const saved = await (await mine()).writeFile({ ...input, path });
      await this.standingLeads.planWritten(await run(), path).catch((error: unknown) => logger.warn(`Run's plan file not recorded: ${String(error)}`));
      return saved;
    };
  }

  /** Who reads a repo folder for this request: the person, a task run's branch and team folder. */
  private repoContext(actor: Actor, team: () => Promise<RunTeam | null>, run: (() => Promise<Run>) | null): RepoToolContext {
    return {
      actor,
      workspaceId: actor.apiKey!.workspaceId,
      run: async () => (run ? await run() : null),
      teamRootId: async () => (await team())?.rootId ?? null,
    };
  }

  /** A storage token as the key's owner and this agent (a run's is kept for a few seconds); a task run's reaches its team's folder only. */
  private async storageToken(
    actor: Actor,
    agent: ActingAgent,
    team: () => Promise<RunTeam | null>,
    run: (() => Promise<Run>) | null,
  ): Promise<string> {
    const scope = await team();
    const onlyRoots = scope ? [scope.rootId] : undefined;
    const access = run
      ? await this.runCache.storageFor(await run(), actor, agent, onlyRoots)
      : await this.storageAccess.issue(actor, actor.apiKey!.workspaceId, agent, {
          ...(onlyRoots ? { onlyRoots } : {}),
          // A connection's versions show "Claude Code on Alex's Mac" (contracts/agents-anywhere.md, "Attribution").
          ...(actor.connection?.device ? { device: actor.connection.device } : {}),
        });
    if (scope && !Object.keys(access.roots).length) {
      throw new ToolError(`${displayName(actor)} can no longer reach the ${scope.name} folder, so this run can't either.`);
    }
    return access.token;
  }

  /** search and grep_files as the key's owner, or the run's person with what the run reaches (contracts/search.md). */
  private search(
    actor: Actor,
    agent: ActingAgent,
    team: () => Promise<RunTeam | null>,
    run: (() => Promise<Run>) | null,
    links?: WorkspaceLinksSource,
  ): SearchToolset {
    // grep_files in a repo folder scans the repo (contracts/github.md, "Agents' file tools in a repo folder").
    return withRepoGrep(this.searchToolset(actor, agent, team, run, links), this.repoFiles, this.repoContext(actor, team, run));
  }

  private searchToolset(
    actor: Actor,
    agent: ActingAgent,
    team: () => Promise<RunTeam | null>,
    run: (() => Promise<Run>) | null,
    links?: WorkspaceLinksSource,
  ): SearchToolset {
    return this.searchTools.for({
      actor,
      workspaceId: actor.apiKey!.workspaceId,
      links,
      reach: async () => {
        if (!run) return null;
        const record = await run();
        const scope = await team();
        if (record.kind === 'task') {
          if (!scope) throw new ToolError(`${record.taskId ?? 'This task'}'s file was not found, so this run has no folder to search.`);
          return { kind: 'task', rootId: scope.rootId, teamName: scope.name };
        }
        return { kind: 'chat', chatId: record.chatId };
      },
      storageToken: () => this.storageToken(actor, agent, team, run),
    });
  }

  /** workspace_map and describe_folder as the key's owner, or the run's person with what the run reaches. */
  private workspaceMap(actor: Actor, team: () => Promise<RunTeam | null>, run: (() => Promise<Run>) | null, links?: WorkspaceLinksSource): WorkspaceMapToolset {
    return this.mapTools.for({
      actor,
      workspaceId: actor.apiKey!.workspaceId,
      links,
      reach: async () => {
        if (!run) return null;
        const record = await run();
        if (record.kind !== 'task') return { kind: 'chat', chatId: record.chatId };
        const scope = await team();
        if (!scope) throw new ToolError(`${record.taskId ?? 'This task'}'s file was not found, so this run has no folder to map.`);
        return { kind: 'task', rootId: scope.rootId, teamName: scope.name };
      },
    });
  }

  /** The task tools as the key's owner and this agent; a task run's, kept to its team. */
  private tasks(
    actor: Actor,
    agent: ActingAgent,
    team: () => Promise<RunTeam | null>,
    links?: WorkspaceLinksSource,
    /** The file tools' storage token: get_task's linked designs are the ones it opens (contracts/icons-and-design-links.md). */
    storage?: () => Promise<StorageSession>,
  ): TaskToolset {
    const workspaceId = actor.apiKey!.workspaceId;
    const tools = this.taskTools.for(actor, agent, workspaceId, links, storage);
    if (!actor.run) return tools;
    // A run's task made or changed says so in the run, with Undo ("Done · Undo", contracts/agent-runs.md, "Events").
    const runId = actor.run.id;
    tools.onDone = (notice) => this.runCache.actionDone(runId, notice);
    return teamScopedTasks(tools, team, (taskId) => this.scopes.rootOfTask(workspaceId, taskId));
  }
}

/**
 * A 2025-11-25 request, served statelessly on a fresh server: a JSON answer, or Server-Sent Events
 * for a call that asked for progress (a held call sends it while it waits).
 */
async function serveLegacy(res: Response, request: globalThis.Request, body: unknown, authInfo: AuthInfo, server: McpServer): Promise<void> {
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: !streamsProgress(body) });
  try {
    await server.connect(transport);
    await sendWebResponse(res, await transport.handleRequest(request, { authInfo, parsedBody: body }));
  } finally {
    void transport.close();
    void server.close();
  }
}

/**
 * A run's sandbox reaches the MCP server only through the sandbox gateway, on the internal path.
 * A run token on the public `/mcp` (from a sandbox with the internet, say) gets 403.
 */
function refuseSandboxOnPublicPath(req: Request, actor: Actor): void {
  if (actor.run && !onInternalPath(req)) {
    throw forbidden(
      'This run works in a sandbox, so it reaches the MCP server through the sandbox gateway only, not the public /mcp. ' +
        'Set SANDBOX_MCP_URL to the gateway (or to the API\'s /internal/mcp for a runner on the host).',
    );
  }
}

/** How long a session lives past its last use: a run token's no longer than the token. */
function sessionTtl(actor: Actor): number {
  if (!actor.run) return SESSION_TTL_SECONDS;
  const left = Math.ceil((actor.run.expiresAt.getTime() - Date.now()) / 1000);
  return Math.max(1, Math.min(SESSION_TTL_SECONDS, left));
}

/**
 * Which protocol a request speaks: 2026-07-28 requests carry `MCP-Protocol-Version: 2026-07-28`
 * and their client's `_meta`; anything else is 2025-11-25 or older.
 */
function clientEra(req: Request, body: unknown): 'legacy' | 'modern' {
  const header = req.header('mcp-protocol-version') ?? '';
  const meta = body && typeof body === 'object' && !Array.isArray(body) ? (body as { params?: { _meta?: Record<string, unknown> } }).params?._meta : undefined;
  return header >= '2026-07-28' || (meta && typeof meta['io.modelcontextprotocol/protocolVersion'] === 'string' && String(meta['io.modelcontextprotocol/protocolVersion']) >= '2026-07-28')
    ? 'modern'
    : 'legacy';
}

/** A write card's outcome as check_approval answers it. */
function pluginResult(outcome: Record<string, unknown>): CallToolResult {
  return { ...(outcome.status === 'failed' ? { isError: true } : {}), content: [{ type: 'text', text: JSON.stringify(outcome, null, 2) }] };
}
