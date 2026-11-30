import { describe, expect, it } from 'vitest';
import { HOSTED_WORKSPACES_PER_PERSON, workspaceLimitMessage, workspacesPerPersonOf } from '../workspace-limits.js';

describe('workspaces per person', () => {
  it('is WORKSPACES_PER_PERSON (0: none); unset, 3 on hosted Otterflo and none self-hosted', () => {
    expect(workspacesPerPersonOf({ WORKSPACES_PER_PERSON: 5 })).toBe(5);
    expect(workspacesPerPersonOf({ WORKSPACES_PER_PERSON: 0, OTTERFLO_CLOUD_SERVICE_TOKEN: 'hosted' })).toBeNull();
    expect(workspacesPerPersonOf({ OTTERFLO_CLOUD_SERVICE_TOKEN: 'hosted' })).toBe(HOSTED_WORKSPACES_PER_PERSON);
    expect(HOSTED_WORKSPACES_PER_PERSON).toBe(3);
    expect(workspacesPerPersonOf({})).toBeNull();
  });

  it('says how many', () => {
    expect(workspaceLimitMessage(3)).toBe('You own 3 workspaces, the most one person can own on this server.');
    expect(workspaceLimitMessage(1)).toBe('You own 1 workspace, the most one person can own on this server.');
  });
});
