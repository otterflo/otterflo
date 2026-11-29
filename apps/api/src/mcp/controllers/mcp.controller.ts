import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { mcpCredentialFromHeaders } from '../../auth/lib/api-key-header.js';
import { ApiKeyAuthService } from '../../auth/services/api-key-auth.service.js';
import { ApiKeyUsageService } from '../../auth/services/api-key-usage.service.js';
import { RoutineToolsService } from '../../routines/services/routine-tools.service.js';
import { ChatPostsService } from '../../chats/services/chat-posts.service.js';
import { CommentToolsService } from '../../comments/services/comment-tools.service.js';
import { DesignToolsService } from '../../design/services/design-tools.service.js';
import { DesignDataToolsService } from '../../design-data/services/design-data-tools.service.js';
import { DesignScreenshotToolsService } from '../../design-export/services/design-screenshot-tools.service.js';
import { DocumentToolsService } from '../../documents/services/document-tools.service.js';
import { MemberActivityService } from '../../members/services/member-activity.service.js';
import { AppError, forbidden, unauthorized } from '../../common/lib/errors.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { SearchToolset } from '../../search/lib/mcp-tools.js';
import { SearchToolsFactory } from '../../search/services/search-tools.js';
import { SourceToolsService } from '../../sources/services/source-tools.service.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { TaskToolsFactory } from '../../tasks/services/task-tools.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { WorkspaceMapToolset } from '../../workspace-map/lib/mcp-tools.js';
import { WorkspaceMapToolsFactory } from '../../workspace-map/services/workspace-map-tools.js';
import { agentFromClientInfo, type McpClientInfo } from '../lib/agent.js';
import type { PostToolset } from '../../chats/lib/post-tools.js';
import { createMcpServer } from '../lib/mcp-server.js';
import { normalizePath, ToolError } from '../lib/paths.js';
import { once, type RunTeam, type TaskToolset, teamScopedTasks } from '../lib/run-scope.js';
import { offResult, RunToolGate, type ToolGate } from '../lib/tool-gate.js';
import { ScopedWorkspaceFiles, WorkspaceFiles } from '../lib/workspace-files.js';
import { McpApprovalsService } from '../services/mcp-approvals.service.js';
import { type McpSession, McpSessionsService, SESSION_TTL_SECONDS } from '../services/mcp-sessions.service.js';
import { RunCallCache } from '../services/run-call-cache.service.js';
import { RunScopeService } from '../services/run-scope.service.js';
import { bearerToken, RUN_LEASE_HEADER, RUN_LEASE_PREFIX } from '../../runners/lib/runner-tokens.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import { guardRepoFolders } from '../../github/lib/repo-folder-guard.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import { PluginCallsService } from '../../plugins/services/plugin-calls.service.js';
import { InstructionToolsService } from '../../instructions/services/instruction-tools.service.js';
import { machineTokenRefusal } from '../../machines/lib/anthropic-tokens.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';

const SESSION_HEADER = 'mcp-session-id';

/** Whether a request lists or calls tools, so the run's rules are needed (batches might). */
function usesTools(body: unknown): boolean {
  if (Array.isArray(body)) return true;
  const method = body && typeof body === 'object' ? (body as { method?: unknown }).method : undefined;
  return typeof method === 'string' && method.startsWith('tools/');
}

/** The tool a single `tools/call` request names. */
function calledTool(body: unknown): { id: unknown; name: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const message = body as { method?: unknown; id?: unknown; params?: { name?: unknown } };
  return message.method === 'tools/call' && typeof message.params?.name === 'string' ? { id: message.id, name: message.params.name } : null;
}

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

/**
 * The paths the MCP server answers on. `/mcp` is public. `/internal/mcp` is for the sandbox gateway
 * (and sandboxes of a runner on the host): public proxies never route `/internal`.
 */
export const PUBLIC_MCP_PATH = 'mcp';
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
@Controller([PUBLIC_MCP_PATH, INTERNAL_MCP_PATH, RUNNER_MCP_PATH])
export class McpController {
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
  ) {}

  @Post()
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    const actor = await this.authenticate(res, req);
    await this.checkPath(req, actor);
    const key = actor.apiKey!;
    const body: unknown = req.body;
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

    // A run token names its agent; an API key's agent is the MCP client.
    const agent = actor.run?.agent ?? agentFromClientInfo(session?.client);
    await this.noteUse(actor, agent);
    // A run token's run, as authenticate read it for this request; its team, rules and storage
    // access are kept for a few seconds (RunCallCache).
    const runContext = actor.run;
    const run = runContext ? once(async () => runContext.record ?? (await this.scopes.activeRun(runContext.id))) : null;
    const team = once(async () => (run ? this.runCache.teamOf(await run()) : null));
    const hangUp = new AbortController();
    const gate = run && usesTools(body) ? await this.gateFor(await run(), hangUp.signal) : undefined;
    // An Off tool isn't listed; a call to one anyway gets a plain answer.
    const call = gate ? calledTool(body) : null;
    if (gate && call && gate.isOff(call.name)) {
      res.status(200).json({ jsonrpc: '2.0', id: call.id ?? null, result: offResult(call.name) });
      return;
    }
    // A run on a person's cloud machine: a call whose arguments hold token-shaped text is refused
    // (contracts/agent-runs.md, "A person's cloud machine", Hardening).
    const refused = run && usesTools(body) ? machineTokenRefusal(await run(), body) : null;
    if (refused) {
      res.status(200).json(refused);
      return;
    }
    const server = createMcpServer(
      () => this.files(actor, agent, team, run),
      () => this.tasks(actor, agent, team),
      gate,
      () => this.search(actor, agent, team, run),
      // A task run reaches the sources in its task's team folder only (contracts/data-sources.md).
      () => this.sourceTools.for(actor, async () => {
        const scope = await team();
        return scope ? { rootId: scope.rootId, name: scope.name } : null;
      }),
      // A run a routine started can't create or change routines; a task run keeps to its team.
      () => this.routineTools.for(actor, run, async () => {
        const scope = await team();
        return scope ? { id: scope.id, name: scope.name } : null;
      }),
      // post_message: listed only for a run token whose run has posts (contracts/agent-runs.md).
      run && usesTools(body) && (await run()).posts ? () => this.postsFor(actor, agent, team, run) : undefined,
      // The comment tools resolve paths and comments as the files tools do: a task run reaches its team only.
      () =>
        this.commentTools.for({
          actor,
          agent,
          workspaceId: actor.apiKey!.workspaceId,
          storage: once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run))),
          writeScope: async () => (run ? ((await run()).writeScope?.path ?? null) : null),
        }),
      // The design tools (contracts/design.md): the same storage token as the file tools, so a task run reaches its team only.
      this.designTools.for({
        actor,
        agent,
        workspaceId: actor.apiKey!.workspaceId,
        storage: once(async () => this.storage.withToken(await this.storageToken(actor, agent, team, run))),
        writeScope: async () => (run ? ((await run()).writeScope?.path ?? null) : null),
      }),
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
      () => this.workspaceMap(actor, team, run),
      // read_document and convert_document: the file tools' files, so a task run reaches its team only, and
      // convert_document saves as write_file does (write scope, repo folders) (contracts/documents.md).
      () => this.documentTools.for({ files: () => this.files(actor, agent, team, run) }),
      // The plugin tools (contracts/plugins.md, "Agent tools"): accounts the run's person can use, run through
      // Otterflo; run_plugin_api applies the run's rule for it with each account's own rules.
      () =>
        this.pluginCalls.toolsetFor({
          actor,
          workspaceId: actor.apiKey!.workspaceId,
          agent: { id: agent.id, name: agent.name },
          run,
          toolRule: async () => (run ? ruleForTool('run_plugin_api', await this.runCache.rulesFor(await run()), false) : 'allowed'),
          held: run
            ? async () => {
                const record = await run();
                return { id: record.id, workspaceId: record.workspaceId, startedBy: record.startedBy, agentName: record.agent.name, harness: record.agent.harness };
              }
            : null,
          signal: hangUp.signal,
        }),
      // get_instructions and update_instructions (contracts/agents-anywhere.md, "Instructions").
      () => this.instructionTools.for({ actor, agent, run, team, signal: hangUp.signal }),
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      // The agent hung up before the answer: a call held for an approval stops waiting.
      if (!res.writableFinished) hangUp.abort();
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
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
  private async gateFor(run: Run, signal: AbortSignal): Promise<ToolGate> {
    return new RunToolGate({
      run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
      rules: await this.runCache.rulesFor(run),
      approvals: this.approvals,
      signal,
    });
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
    await Promise.all([
      this.activity.touch(actor.apiKey.workspaceId, actor.userId),
      this.keyUsage.record(actor.apiKey.id, agent),
    ]);
  }

  /**
   * The key's owner, still a member of the key's workspace. A run token's person comes with their
   * membership, read with the run in the same request (RunTokensService); a key's is read here.
   */
  private async authenticate(res: Response, req: Request): Promise<Actor> {
    const key = mcpCredentialFromHeaders(req.headers);
    if (!key) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="otterflo"');
      throw unauthorized('Send a workspace API key: Authorization: Bearer ofk_…');
    }
    let actor: Actor;
    try {
      actor = await this.apiKeys.authenticateMcp(key);
    } catch (error) {
      if (error instanceof AppError && error.getStatus() === 401) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="otterflo", error="invalid_token"');
      }
      throw error;
    }
    await this.access.membership(actor, actor.apiKey!.workspaceId).catch(() => {
      throw forbidden("This API key's owner is no longer a member of its workspace.");
    });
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
  ): Promise<WorkspaceFiles> {
    const session = this.storage.withToken(await this.storageToken(actor, agent, team, run));
    // A run kept to one folder (onboarding's company knowledge run) changes files there only.
    const scope = run ? (await run()).writeScope : null;
    const files = scope ? new ScopedWorkspaceFiles(session, scope.path) : new WorkspaceFiles(session);
    // Inside a repo folder git owns the files (contracts/github.md, "Repo mounts").
    return guardRepoFolders(files, async (path) => this.repoMounts.refusalFor(actor.apiKey!.workspaceId, normalizePath(path), run ? await run() : null));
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
      : await this.storageAccess.issue(actor, actor.apiKey!.workspaceId, agent, onlyRoots ? { onlyRoots } : {});
    if (scope && !Object.keys(access.roots).length) {
      throw new ToolError(`${displayName(actor)} can no longer reach the ${scope.name} folder, so this run can't either.`);
    }
    return access.token;
  }

  /** search and grep_files as the key's owner, or the run's person with what the run reaches (contracts/search.md). */
  private search(actor: Actor, agent: ActingAgent, team: () => Promise<RunTeam | null>, run: (() => Promise<Run>) | null): SearchToolset {
    return this.searchTools.for({
      actor,
      workspaceId: actor.apiKey!.workspaceId,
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
  private workspaceMap(actor: Actor, team: () => Promise<RunTeam | null>, run: (() => Promise<Run>) | null): WorkspaceMapToolset {
    return this.mapTools.for({
      actor,
      workspaceId: actor.apiKey!.workspaceId,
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
  private tasks(actor: Actor, agent: ActingAgent, team: () => Promise<RunTeam | null>): TaskToolset {
    const workspaceId = actor.apiKey!.workspaceId;
    const tools = this.taskTools.for(actor, agent, workspaceId);
    return actor.run ? teamScopedTasks(tools, team, (taskId) => this.scopes.rootOfTask(workspaceId, taskId)) : tools;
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
