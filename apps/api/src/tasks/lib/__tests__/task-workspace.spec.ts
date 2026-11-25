import { describe, expect, it } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import { namedTaskWorkspace, onlyWorkspace } from '../task-workspace.js';

const FERNWAY = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const HARBOR = '7d3f1a52-1c9e-4b7a-8f20-5e6d4c3b2a10';
const key = { id: '22222222-2222-4222-8222-222222222222', name: 'Laptop', workspaceId: FERNWAY };

const errorOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof AppError ? { status: error.getStatus(), code: error.code, message: error.message } : error;
  }
  return null;
};

describe('the workspace of a task request', () => {
  it('uses an API key’s or run token’s own workspace, unless one is named', () => {
    expect(namedTaskWorkspace({ apiKey: key }, undefined)).toBe(FERNWAY);
    // A key named another workspace: the membership check answers 404, as before.
    expect(namedTaskWorkspace({ apiKey: key }, HARBOR)).toBe(HARBOR);
    expect(namedTaskWorkspace({ apiKey: { ...key, id: 'run:33333333-3333-4333-8333-333333333333' } }, undefined)).toBe(FERNWAY);
  });

  it("uses a session's workspaceId, and never its active workspace", () => {
    expect(namedTaskWorkspace({ apiKey: null }, HARBOR)).toBe(HARBOR);
    // Without one, the person's memberships decide.
    expect(namedTaskWorkspace({ apiKey: null }, undefined)).toBeNull();
  });

  it("uses a person's only workspace, and asks for workspaceId from someone in several", () => {
    expect(onlyWorkspace([FERNWAY])).toBe(FERNWAY);
    expect(errorOf(() => onlyWorkspace([FERNWAY, HARBOR]))).toEqual({ status: 400, code: 'invalid', message: "Pass workspaceId: you're in more than one workspace." });
    expect(errorOf(() => onlyWorkspace([]))).toMatchObject({ status: 404, code: 'not_found' });
  });
});
