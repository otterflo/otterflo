import { describe, expect, it } from 'vitest';
import { FIXED_RULES, mcpServerNames, planPermissions, toolRef } from '../permissions.js';

const otterflo = [{ name: 'otterflo' }];

/** OpenCode's own evaluation: the last rule whose action and resource match wins; none means ask. */
function evaluate(rules: { action: string; resource: string; effect: string }[], action: string, resource = 'x'): string {
  const match = (value: string, pattern: string) =>
    new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's').test(value);
  return [...rules].reverse().find((rule) => match(action, rule.action) && match(resource, rule.resource))?.effect ?? 'ask';
}

describe('planPermissions', () => {
  it('maps Allowed, Ask and Off with the default first', () => {
    const { permissions } = planPermissions({ '*': 'ask', shell: 'allowed', edit: 'off', write_file: 'ask' }, otterflo);
    expect(permissions[0]).toEqual({ action: '*', resource: '*', effect: 'ask' });
    expect(evaluate(permissions, 'shell')).toBe('allow');
    expect(evaluate(permissions, 'edit', '/workspace/a.md')).toBe('deny');
    expect(evaluate(permissions, 'otterflo_write_file')).toBe('ask');
    expect(evaluate(permissions, 'otterflo_read_file')).toBe('ask');
    expect(evaluate(permissions, 'webfetch')).toBe('ask');
  });

  it('asks for everything when the rules have no default', () => {
    expect(planPermissions({}, []).permissions[0]).toEqual({ action: '*', resource: '*', effect: 'ask' });
  });

  it('lets glob, grep and skill follow read unless they are set', () => {
    const { permissions } = planPermissions({ '*': 'ask', read: 'allowed', grep: 'off' }, []);
    expect(evaluate(permissions, 'read')).toBe('allow');
    expect(evaluate(permissions, 'glob')).toBe('allow');
    expect(evaluate(permissions, 'skill')).toBe('allow');
    expect(evaluate(permissions, 'grep')).toBe('deny');
  });

  it('accepts other names for shell and edit', () => {
    const { permissions } = planPermissions({ bash: 'allowed', write: 'off' }, []);
    expect(evaluate(permissions, 'shell')).toBe('allow');
    expect(evaluate(permissions, 'edit')).toBe('deny');
  });

  it('lets a qualified MCP rule win over a bare one', () => {
    const servers = [{ name: 'otterflo' }, { name: 'github' }];
    const { permissions } = planPermissions({ '*': 'allowed', create_issue: 'ask', 'github:create_issue': 'off', 'otterflo:*': 'ask' }, servers);
    expect(evaluate(permissions, 'github_create_issue')).toBe('deny');
    expect(evaluate(permissions, 'otterflo_create_issue')).toBe('ask');
    expect(evaluate(permissions, 'otterflo_list_files')).toBe('ask');
    expect(evaluate(permissions, 'github_list_repos')).toBe('allow');
  });

  it('always turns off the tools that make no sense in a run, even when everything is allowed', () => {
    const { permissions } = planPermissions({ '*': 'allowed' }, otterflo);
    for (const action of ['execute', 'browser', 'question', 'subagent', 'opencode_session_move']) {
      expect(evaluate(permissions, action)).toBe('deny');
    }
    expect(evaluate(permissions, 'external_directory')).toBe('allow');
    // They come after the run's own rules, so no rule can turn them back on.
    const firstFixed = permissions.findIndex((rule) => rule === FIXED_RULES[0] || (rule.action === 'external_directory' && rule.effect === 'allow'));
    expect(permissions.slice(firstFixed, firstFixed + FIXED_RULES.length)).toEqual(FIXED_RULES);
    expect(permissions.slice(0, firstFixed).some((rule) => rule.action === 'execute')).toBe(false);
  });

  it('lets tools that only read run when there is no rule at all, and asks for the rest', () => {
    const { permissions } = planPermissions({}, otterflo);
    expect(evaluate(permissions, 'read')).toBe('allow');
    expect(evaluate(permissions, 'grep')).toBe('allow');
    expect(evaluate(permissions, 'otterflo_read_file')).toBe('allow');
    expect(evaluate(permissions, 'otterflo_write_file')).toBe('ask');
    expect(evaluate(permissions, 'shell')).toBe('ask');
    // A default rule covers reads too.
    expect(evaluate(planPermissions({ '*': 'ask' }, otterflo).permissions, 'otterflo_read_file')).toBe('ask');
  });

  it("keeps the run's config out of the agent's file tools", () => {
    const { permissions } = planPermissions({ '*': 'allowed' }, []);
    expect(evaluate(permissions, 'read', '/etc/otterflo/opencode.json')).toBe('deny');
    expect(evaluate(permissions, 'edit', '/etc/otterflo/opencode.json')).toBe('deny');
    expect(evaluate(permissions, 'read', '/workspace/notes.md')).toBe('allow');
  });

  it('adds no path rule for a tool that is off, so it stays hidden', () => {
    const { permissions } = planPermissions({ '*': 'allowed', edit: 'off' }, []);
    const lastEdit = [...permissions].reverse().find((rule) => rule.action === 'edit');
    expect(lastEdit).toEqual({ action: 'edit', resource: '*', effect: 'deny' });
  });

  it('mirrors denies as policies, lifting them where a later rule allows', () => {
    const { policies } = planPermissions({ '*': 'off', shell: 'ask' }, []);
    expect(policies[0]).toEqual({ action: 'tool.use', resource: '*', effect: 'deny' });
    expect(policies[1]).toEqual({ action: 'tool.use', resource: 'shell:*', effect: 'allow' });
    expect(policies).toContainEqual({ action: 'tool.use', resource: 'subagent:*', effect: 'deny' });
    // Policies never allow anything before a deny.
    expect(planPermissions({ '*': 'allowed' }, []).policies[0]).toEqual({ action: 'tool.use', resource: 'execute:*', effect: 'deny' });
  });

  it('ignores values that are not rules', () => {
    const { permissions } = planPermissions({ shell: 'yes' as never, '*': 'maybe' as never }, []);
    expect(evaluate(permissions, 'shell')).toBe('ask');
    expect(permissions[0]).toEqual({ action: '*', resource: '*', effect: 'ask' });
  });
});

describe('mcpServerNames', () => {
  it('normalizes names and keeps them unique and off OpenCode’s own prefixes', () => {
    const names = mcpServerNames([{ name: 'otterflo' }, { name: 'my server' }, { name: 'my_server' }, { name: 'opencode' }]);
    expect([...names.values()]).toEqual(['otterflo', 'my_server', 'my_server-2', 'opencode-mcp']);
  });
});

describe('toolRef', () => {
  it('names sandbox tools, MCP tools and the rest', () => {
    expect(toolRef('shell', otterflo)).toEqual({ ruleKey: 'shell', tool: { name: 'shell', server: 'sandbox' } });
    expect(toolRef('write', otterflo)).toEqual({ ruleKey: 'edit', tool: { name: 'write', server: 'sandbox' } });
    expect(toolRef('otterflo_write_file', otterflo)).toEqual({ ruleKey: 'write_file', tool: { name: 'write_file', server: 'otterflo' } });
    expect(toolRef('mystery', otterflo)).toEqual({ ruleKey: 'mystery', tool: { name: 'mystery', server: 'opencode' } });
  });
});
