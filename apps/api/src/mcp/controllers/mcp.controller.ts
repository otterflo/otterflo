import { Controller, Delete, Get, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { mcpCredentialFromHeaders } from '../../auth/lib/api-key-header.js';
import { ApiKeyAuthService } from '../../auth/services/api-key-auth.service.js';
import { ApiKeyUsageService } from '../../auth/services/api-key-usage.service.js';
import { MemberActivityService } from '../../members/services/member-activity.service.js';
import { AppError, forbidden, unauthorized } from '../../common/lib/errors.js';
import { isActiveStatus } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { TaskToolsFactory } from '../../tasks/services/task-tools.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { agentFromClientInfo, type McpClientInfo } from '../lib/agent.js';
import { McpApprovalsService } from '../services/mcp-approvals.service.js';
import { createMcpServer } from '../lib/mcp-server.js';
import { type McpSession, McpSessionsService } from '../services/mcp-sessions.service.js';
import { offResult, RunToolGate, type ToolGate } from '../lib/tool-gate.js';
import { WorkspaceFiles } from '../lib/workspace-files.js';

const SESSION_HEADER = 'mcp-session-id';
/** An approval the person already allowed, sent with the call it allows (the built-in agent on resume). */
const APPROVAL_HEADER = 'x-otterflo-approval';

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
 * "<agent> for <person>". A run token's calls follow the run's rules (src/mcp/lib/tool-gate.ts).
 *
 * Each request gets a fresh stateless transport; the session (key and agent) is kept in Redis
 * under the `Mcp-Session-Id` this endpoint issues on `initialize`.
 */
@ApiExcludeController()
@Public()
@Controller('mcp')
export class McpController {
  constructor(
    private readonly apiKeys: ApiKeyAuthService,
    private readonly access: WorkspaceAccessService,
    private readonly sessions: McpSessionsService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly taskTools: TaskToolsFactory,
    private readonly runs: RunsService,
    private readonly approvals: McpApprovalsService,
    private readonly activity: MemberActivityService,
    private readonly keyUsage: ApiKeyUsageService,
  ) {}

  @Post()
  async post(@Req() req: Request, @Res() res: Response): Promise<void> {
    const actor = await this.authenticate(res, req);
    const key = actor.apiKey!;
    const body: unknown = req.body;

    let session: McpSession | null = null;
    if (isInitialize(body)) {
      session = await this.sessions.create({
        apiKeyId: key.id,
        userId: actor.userId,
        workspaceId: key.workspaceId,
        client: clientInfoOf(body),
      });
      if (session) res.setHeader(SESSION_HEADER, session.id);
    } else {
      const sessionId = req.header(SESSION_HEADER);
      if (sessionId) {
        session = await this.sessions.get(sessionId);
        if (!session || session.apiKeyId !== key.id) {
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
    const hangUp = new AbortController();
    const gate = actor.run && usesTools(body) ? await this.gateFor(actor, req, hangUp.signal) : undefined;
    // An Off tool isn't listed; a call to one anyway gets a plain answer.
    const call = gate ? calledTool(body) : null;
    if (gate && call && gate.isOff(call.name)) {
      res.status(200).json({ jsonrpc: '2.0', id: call.id ?? null, result: offResult(call.name) });
      return;
    }
    const server = createMcpServer(
      () => this.files(actor, agent),
      () => this.taskTools.for(actor, agent, actor.apiKey!.workspaceId),
      gate,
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

  /** The rules of a run token's run, as they are now, for every tool call in this request. */
  private async gateFor(actor: Actor, req: Request, signal: AbortSignal): Promise<ToolGate> {
    const run = await this.runs.byId(actor.run!.id);
    if (!run || !isActiveStatus(run.status)) throw unauthorized('This run has ended, so its token no longer works.');
    const grant = req.header(APPROVAL_HEADER)?.trim() || null;
    return new RunToolGate({
      run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name },
      rules: await this.runs.rulesFor(run),
      approvals: this.approvals,
      grant,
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
    const sessionId = req.header(SESSION_HEADER);
    const session = sessionId ? await this.sessions.get(sessionId) : null;
    if (!session || session.apiKeyId !== actor.apiKey!.id) {
      res.status(404).json(jsonRpcError(-32001, 'Session not found'));
      return;
    }
    await this.noteUse(actor, agentFromClientInfo(session.client));
    await this.sessions.delete(session.id);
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

  /** The key's owner, still a member of the key's workspace. */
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

  /** The workspace's files as the key's owner and this agent, with a fresh storage token. */
  private async files(actor: Actor, agent: ActingAgent): Promise<WorkspaceFiles> {
    const { token } = await this.storageAccess.issue(actor, actor.apiKey!.workspaceId, agent);
    return new WorkspaceFiles(this.storage.withToken(token));
  }
}
