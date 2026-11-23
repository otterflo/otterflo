import { AGENTS, agentForClient, clientNameKey, findAgent } from '@otterflo/agent-registry';
import { describe, expect, it } from 'vitest';
import { agentFromClientInfo } from '../agent.js';

describe("MCP clients as the registry's agents", () => {
  it('reads every name an agent goes by as that agent, and no name as two agents', () => {
    const owner = new Map<string, string>();
    for (const agent of AGENTS) {
      expect(agent.clients).toEqual(agent.mcpClientNames);
      for (const name of [agent.id, ...agent.mcpClientNames]) {
        expect(agentFromClientInfo({ name }).id, name).toBe(agent.id);
        const key = clientNameKey(name);
        expect(owner.get(key) ?? agent.id, `${name} is claimed twice`).toBe(agent.id);
        owner.set(key, agent.id);
      }
    }
  });

  it('knows what the assistants and coding agents send', () => {
    const cases: Array<[string, string]> = [
      ['openai-mcp', 'chatgpt'],
      ['openai-mcp (ChatGPT)', 'chatgpt'],
      ['claude-ai', 'claude'],
      ['Anthropic/ClaudeAI', 'claude'],
      ['muse-custom-connector', 'muse'],
      ['kimi-code', 'kimi'],
      ['dsh-mcp-client', 'deepseek'],
      ['Manus', 'manus'],
      ['Replit-Agent-MCP-Client', 'replit-agent'],
      ['openclaw-bundle-mcp', 'openclaw'],
      ['hermes-agent', 'hermes-agent'],
      ['paperclip-tool-gateway', 'paperclip'],
      ['claude-code', 'claude-code'],
      ['codex-mcp-client', 'codex'],
      ['gemini-cli-mcp-client', 'gemini-cli'],
      ['cursor-vscode', 'cursor'],
      ['Visual Studio Code', 'github-copilot'],
      ['github-copilot-developer', 'github-copilot'],
      ['antigravity-client', 'antigravity'],
      ['Q DEV CLI', 'kiro'],
      // Grok Build sends one name per server.
      ['grok-shell-otterflo', 'grok-build'],
      // The mcp-remote bridge adds its own suffix.
      ['kiro (via mcp-remote 0.1.36)', 'kiro'],
    ];
    for (const [name, id] of cases) expect(agentForClient(name)?.id, name).toBe(id);
    expect(agentFromClientInfo({ name: 'openai-mcp', version: '1.0.0' })).toEqual({ id: 'chatgpt', name: 'ChatGPT' });
  });

  it('leaves names that many products share, and unknown clients, as they are', () => {
    // The Python SDK's default, Google ADK's default and mcporter's name say nothing about the product.
    for (const name of ['mcp', 'google-adk', 'mcporter', 'grok-shell-', 'connectors-manager']) expect(agentForClient(name), name).toBeUndefined();
    expect(agentFromClientInfo({ name: 'google-adk', version: '2.14.0' })).toEqual({ id: 'google-adk', name: 'Google Adk' });
    expect(agentFromClientInfo({ name: 'Acme (via mcp-remote 0.1.2)' })).toEqual({ id: 'acme', name: 'Acme' });
  });

  it("finds the web app's assistant ids: chatgpt and grok-bot are registry ids, the others are not", () => {
    expect(findAgent('chatgpt')?.kind).toBe('mcp');
    expect(findAgent('grok-bot')?.kind).toBe('mcp');
    // claude-ai is Claude's client name, gemini-app nothing, meta-muse Muse's logo.
    for (const stale of ['claude-ai', 'gemini-app', 'meta-muse']) expect(findAgent(stale), stale).toBeUndefined();
    expect(agentForClient('claude-ai')?.id).toBe('claude');
    expect(findAgent('muse')?.logo).toBe('meta-muse');
    expect(findAgent('gemini')?.kind).toBe('mcp');
  });

  it('has the corrected sign-in and model providers', () => {
    expect(findAgent('antigravity')).toMatchObject({ personalSignIn: true, modelProviders: [] });
    expect(findAgent('github-copilot')).toMatchObject({ personalSignIn: false, modelProviders: ['anthropic', 'openai', 'openai-compatible'] });
    expect(findAgent('muse-code')).toMatchObject({ personalSignIn: true, modelProviders: [] });
    expect(findAgent('fx')).toMatchObject({ personalSignIn: false, modelProviders: ['anthropic', 'openai', 'mistral', 'openai-compatible'] });
  });
});
