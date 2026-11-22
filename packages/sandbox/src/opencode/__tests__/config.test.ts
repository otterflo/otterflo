import { describe, expect, it } from 'vitest';
import { buildConfig, buildInstructions, opencodeModel } from '../config.js';
import { planPermissions } from '../permissions.js';

const plan = planPermissions({ '*': 'ask' }, [{ name: 'otterflo' }]);
const mcpServers = [{ name: 'otterflo', url: 'http://api.otterflo.localhost:4300/mcp', headers: { Authorization: 'Bearer run-token' } }];

describe('buildConfig', () => {
  it('configures an Anthropic model with the key in the provider settings', () => {
    const config = buildConfig({ model: { provider: 'anthropic', id: 'claude-opus-5-5', apiKey: 'sk-test' }, mcpServers }, plan);
    expect(config).toMatchObject({
      model: 'anthropic/claude-opus-5-5',
      share: 'disabled',
      update: 'disable',
      snapshots: false,
      websearch: false,
      providers: { anthropic: { settings: { apiKey: 'sk-test' } } },
    });
    expect(config.policies).toEqual(
      expect.arrayContaining([
        { action: 'provider.use', resource: '*', effect: 'deny' },
        { action: 'provider.use', resource: 'anthropic', effect: 'allow' },
      ]),
    );
  });

  it('sends OpenAI through HTTP when it goes through another base URL', () => {
    const config = buildConfig({ model: { provider: 'openai', id: 'gpt-6.1-sol', baseUrl: 'https://gateway.example/v1' }, mcpServers: [] }, plan);
    expect(config.providers).toEqual({ openai: { settings: { baseURL: 'https://gateway.example/v1', transport: 'http' } } });
  });

  it('defines an openai-compatible model as a provider of its own', () => {
    const model = { provider: 'openai-compatible', id: 'qwen3-coder', baseUrl: 'http://gpu-box:8000/v1', apiKey: 'local' };
    const config = buildConfig({ model, mcpServers: [] }, plan);
    expect(opencodeModel(model)).toEqual({ providerID: 'workspace', id: 'qwen3-coder' });
    expect(config.model).toBe('workspace/qwen3-coder');
    expect(config.providers).toEqual({
      workspace: {
        name: 'Workspace model',
        package: '@opencode/ai/providers/openai-compatible',
        settings: { apiKey: 'local', baseURL: 'http://gpu-box:8000/v1' },
        models: { 'qwen3-coder': { name: 'qwen3-coder' } },
      },
    });
    expect(() => buildConfig({ model: { provider: 'openai-compatible', id: 'x' }, mcpServers: [] }, plan)).toThrow(/needs a base URL/);
  });

  it('adds each MCP server as a remote server without OAuth or Code Mode', () => {
    const config = buildConfig({ model: { provider: 'anthropic', id: 'claude-sonnet-5-5' }, mcpServers }, plan);
    expect(config.mcp).toEqual({
      servers: {
        otterflo: {
          type: 'remote',
          url: 'http://api.otterflo.localhost:4300/mcp',
          headers: { Authorization: 'Bearer run-token' },
          oauth: false,
          codemode: false,
          timeout: { startup: 30_000, catalog: 30_000, execution: 600_000 },
        },
      },
    });
    expect(config.policies).toEqual(
      expect.arrayContaining([
        { action: 'mcp.use', resource: '*', effect: 'deny' },
        { action: 'mcp.use', resource: 'otterflo', effect: 'allow' },
      ]),
    );
    expect(config.permissions).toEqual(plan.permissions);
  });
});

describe('buildInstructions', () => {
  it('tells the agent where its files come from and that no one can answer questions', () => {
    const text = buildInstructions({ workdir: '/workspace', mcpServers, files: { storageUrl: 'x', folder: '/Marketing/Spring launch', token: async () => 't' } });
    expect(text).toContain('/workspace, holds a copy of the workspace folder /Marketing/Spring launch');
    expect(text).toContain('otterflo tools');
    expect(text).toContain('Nobody can answer questions');
  });
});
