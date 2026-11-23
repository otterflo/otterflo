import { isSandboxRuleKey, ruleFor } from '@otterflo/sandbox';
import type { ApiClient } from '../api-client.js';
import type { Harness, HarnessRun, Rule } from '../harness.js';
import type { Logger } from '../log.js';
import { type DevKeys, modelKey, RunError } from '../models/model.js';
import { OTTERFLO_SERVER } from '../otterflo/tools.js';
import type { RunContext } from '../protocol.js';
import type { ModelProxy, ProxyRoute } from '../proxy/model-proxy.js';
import type { AgentKind } from './types.js';

/** Where the agent works in its sandbox. The sandbox images use it as their working directory. */
export const SANDBOX_WORKDIR = '/workspace';

export interface HarnessKindOptions {
  /** Model calls from the sandbox go through it, so no real key enters the sandbox. */
  proxy: ModelProxy;
  /** For the run's storage tokens, when the harness copies the folder in and saves files back. */
  api: Pick<ApiClient, 'storageToken'>;
  devKeys?: DevKeys;
  /** The Otterflo MCP endpoint as sandboxes reach it. Default: the context's `mcp.url`. */
  mcpUrl?: string;
  /** The storage service as this worker reaches it. Default: the context's `storageUrl`. */
  storageUrl?: string;
  /** Where Anthropic calls go. Default the Anthropic API. */
  anthropicUrl?: string;
  /**
   * The networks sandboxes may get. `egress` is the server's ceiling (SANDBOX_EGRESS). A worker
   * on the host has no network per sandbox, so its sandboxes always use egress. Default: no egress.
   */
  networks?: 'egress-only' | { egress: boolean };
  log?: Logger;
}

/**
 * The sandbox's network for a run. Its internet access follows the run's `webfetch` rule:
 * Allowed means egress, Ask or Off none. The server's SANDBOX_EGRESS is the ceiling.
 */
export function sandboxNetwork(rules: Record<string, Rule>, networks: HarnessKindOptions['networks'] = { egress: false }): 'internal' | 'egress' {
  if (networks === 'egress-only') return 'egress';
  return networks.egress && webfetchAllowed(rules) ? 'egress' : 'internal';
}

/**
 * Whether the model provider may reach the web for the run (its web search and fetch tools): the
 * run's `webfetch` rule is Allowed and the server lets sandboxes reach the internet.
 */
export function providerWebAllowed(rules: Record<string, Rule>, networks: HarnessKindOptions['networks'] = { egress: false }): boolean {
  return webfetchAllowed(rules) && (networks === 'egress-only' || networks.egress);
}

function webfetchAllowed(rules: Record<string, Rule>): boolean {
  return ruleFor({ ruleKey: 'webfetch', tool: { name: 'webfetch', server: 'sandbox' } }, rules) === 'allowed';
}

const LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  mistral: 'Mistral',
  google: 'Google',
  'openai-compatible': 'OpenAI-compatible',
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** A storage token is reused until it has this long left (tokens live 10 minutes). */
const TOKEN_MARGIN_MS = 2 * 60_000;

/**
 * The run's storage tokens, one at a time: the storage client asks for one with every request,
 * and copying a folder in makes many.
 */
export function storageTokens(fetchToken: () => Promise<{ token: string; expiresAt: string }>): () => Promise<string> {
  let current: { token: string; until: number } | null = null;
  let pending: Promise<string> | null = null;
  return async () => {
    if (current && current.until - Date.now() > TOKEN_MARGIN_MS) return current.token;
    pending ??= fetchToken()
      .then((fresh) => {
        const until = Date.parse(fresh.expiresAt);
        current = { token: fresh.token, until: Number.isFinite(until) ? until : Date.now() + TOKEN_MARGIN_MS * 2 };
        return fresh.token;
      })
      .finally(() => (pending = null));
    return pending;
  };
}

/**
 * Where the proxy sends a run's model calls: the provider's API, with the workspace's key or
 * the development key. Throws RunError, with a message for the person, when there is no way.
 */
export function proxyRoute(
  model: RunContext['model'],
  devKeys: DevKeys = {},
  anthropicUrl = 'https://api.anthropic.com',
  fastModel?: RunContext['fastModel'],
): ProxyRoute {
  const route = baseRoute(model, devKeys, anthropicUrl);
  // The fast model shares the run's provider, key and endpoint.
  return fastModel && fastModel.provider === model.provider && fastModel.id !== model.id ? { ...route, fastModel: fastModel.id } : route;
}

function baseRoute(model: RunContext['model'], devKeys: DevKeys, anthropicUrl: string): ProxyRoute {
  const label = LABELS[model.provider] ?? model.provider;
  const apiKey = modelKey(model, devKeys);
  const needKey = () => {
    if (!apiKey) throw new RunError(`There is no ${label} key for this workspace. An owner or admin can add ${label} under model providers.`);
    return apiKey;
  };
  switch (model.provider) {
    case 'anthropic':
      return { api: 'anthropic', provider: model.provider, baseUrl: anthropicUrl, apiKey: needKey(), model: model.id };
    case 'openai':
      return { api: 'openai', provider: model.provider, baseUrl: model.baseUrl ?? 'https://api.openai.com/v1', apiKey: needKey(), model: model.id };
    case 'mistral':
      return { api: 'openai', provider: model.provider, baseUrl: 'https://api.mistral.ai/v1', apiKey: needKey(), model: model.id };
    case 'openai-compatible':
      if (!model.baseUrl) throw new RunError('This OpenAI-compatible provider has no address. Add it again with its base URL.');
      return { api: 'openai', provider: model.provider, baseUrl: model.baseUrl, apiKey, model: model.id };
    default:
      throw new RunError(`Coding agents can't use ${label} models on this server yet. Pick an Anthropic, OpenAI, Mistral or OpenAI-compatible model.`);
  }
}

/**
 * The rules the harness applies itself. The sandbox's own tools (shell, edit, …) and `*` keep
 * their rules: only the harness can hold those. The Otterflo MCP tools are enforced by the
 * API's MCP server for the run's token, which holds calls under Ask for an approval, so the
 * agent doesn't ask first (that would make two cards); tools that are Off stay off here too.
 */
export function harnessRules(rules: Record<string, Rule>): Record<string, Rule> {
  const out: Record<string, Rule> = {};
  for (const [key, rule] of Object.entries(rules)) {
    if (key === '*' || isSandboxRuleKey(key)) out[key] = rule;
    else if (rule === 'off') out[`${OTTERFLO_SERVER}:${key}`] = 'off';
  }
  out[`${OTTERFLO_SERVER}:*`] = 'allowed';
  return out;
}

/**
 * Runs a coding harness (any id from the agent registry) through the same seam as the built-in
 * agent. The harness makes the run's sandbox, copies the run's folder in, runs the agent and
 * saves the changed files back. The worker gives it:
 * - its model through the proxy (a per-run token and base URL; the real key stays here), and
 *   the fast model for its small, quick calls,
 * - its sandbox's network: the internet only when the run's `webfetch` rule is Allowed and the
 *   server allows egress,
 * - the Otterflo MCP server with the run's token, which enforces the run's rules for MCP tools,
 * - the rules for the sandbox's own tools, and approvals that wait in this process,
 * - the budget, which the worker enforces: the time budget (approval waits don't count, including
 *   calls the MCP server holds) and the cost of the calls the proxy counted.
 * A harness waits for approvals in this process, so a worker restart ends its run.
 */
export function harnessKind(harness: Harness, options: HarnessKindOptions): AgentKind {
  return {
    harness: harness.id,
    async run(segment) {
      const { ctx } = segment;
      if (segment.mode.type === 'resume') {
        return { type: 'failed', error: `${ctx.run.agent.name} can't pick up a run after a worker restart yet. Start it again.` };
      }
      let route: ProxyRoute;
      try {
        route = proxyRoute(ctx.model, options.devKeys, options.anthropicUrl, ctx.fastModel);
      } catch (error) {
        return { type: 'failed', error: error instanceof RunError ? error.message : String(error) };
      }
      const storageUrl = options.storageUrl ?? ctx.storageUrl;
      if (ctx.folder && !storageUrl) return { type: 'failed', error: 'The worker does not know where the storage service is, so it cannot copy the files in.' };

      const proxied = options.proxy.open({
        runId: ctx.run.id,
        route,
        onUsage: (usage, model) => segment.modelStep(usage, model),
        refusal: () => {
          if (segment.overBudget()) return `This run reached its spending limit of ${money(ctx.budget.maxCostCents)}, so Otterflo stopped its model calls.`;
          return segment.signal.aborted ? 'This run has stopped, so Otterflo stopped its model calls.' : null;
        },
        // Each call reserves its worst case against what is left of the run's budget.
        budget: { spentCents: () => segment.usage().costCents, maxCents: ctx.budget.maxCostCents, stop: () => segment.stopAtCostLimit() },
        web: providerWebAllowed(ctx.rules, options.networks),
      });
      try {
        const run: HarnessRun = {
          runId: ctx.run.id,
          instruction: ctx.instruction,
          workdir: SANDBOX_WORKDIR,
          // The proxy token stands in for the key; the base URL is the proxy's.
          model: {
            provider: ctx.model.provider,
            id: ctx.model.id,
            apiKey: proxied.token,
            baseUrl: proxied.baseUrl,
            ...(route.fastModel ? { fastId: route.fastModel } : {}),
          },
          mcpServers: [{ name: OTTERFLO_SERVER, url: options.mcpUrl ?? ctx.mcp.url, headers: { Authorization: `Bearer ${ctx.mcp.token}` } }],
          rules: harnessRules(ctx.rules),
          // The worker enforces the budget (see above), so the harness keeps no limits of its own.
          budget: { maxCostCents: 0, maxMinutes: 0 },
          ...(ctx.folder && storageUrl
            ? { files: { storageUrl, folder: ctx.folder, token: storageTokens(() => options.api.storageToken(ctx.run.id)) } }
            : {}),
          network: sandboxNetwork(ctx.rules, options.networks),
        };
        const result = await harness.run(run, {
          onEvent(event) {
            if (event.type === 'message.delta') segment.text(event.text);
            else if (event.type === 'step.started') segment.stepStarted({ stepId: event.stepId, tool: event.tool, title: event.title });
            else segment.stepFinished({ stepId: event.stepId, status: event.status, summary: event.summary });
          },
          requestApproval: (request) => segment.requestApproval(request),
          signal: segment.signal,
        });
        // Tokens and cost come from the proxy, which saw every call; the agent's own count is not added.
        segment.changed(result.changedFiles);
        segment.conflicted(result.conflicts ?? []);
        segment.notSaved({
          ...(result.skipped ? { skipped: result.skipped } : {}),
          ...(result.deleted ? { deleted: result.deleted } : {}),
          ...(result.saveError ? { saveError: result.saveError } : {}),
        });
        // Said after the summary however the run ends: the summary keeps only its first paragraph.
        segment.noted(result.notes ?? []);
        if (segment.signal.aborted || result.status === 'stopped') return { type: 'stopped' };
        if (result.status === 'failed') return { type: 'failed', error: result.summary || `${ctx.run.agent.name} failed.` };
        return { type: 'finished', summary: result.summary };
      } finally {
        options.proxy.close(proxied.token);
      }
    },
  };
}
