import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parseChangeEntry } from '../../../activity/lib/change-events.js';
import { keyWorkspaceId } from '../../../api-keys/services/api-keys.service.js';
import { fromAuthError } from '../../../auth/lib/auth-call.js';
import { invitationTeamIds } from '../../../invitations/services/invitations.service.js';
import { teamMembershipKey } from '../../../teams/services/teams.service.js';
import { slugify, withSuffix } from '../../../workspaces/lib/slug.js';
import { primaryRole } from '../../../workspaces/services/workspace-access.service.js';
import { AppError, conflict, notFound, toErrorBody } from '../errors.js';

describe('toErrorBody', () => {
  it('maps every kind of error to a contract code', () => {
    expect(toErrorBody(notFound('Workspace not found.'))).toEqual({ status: 404, code: 'not_found', message: 'Workspace not found.', details: undefined });
    expect(toErrorBody(conflict('Taken.', { current: 3 }))).toMatchObject({ status: 409, code: 'conflict', details: { current: 3 } });
    expect(toErrorBody(new BadRequestException(['a must be set', 'b must be set']))).toMatchObject({ status: 400, code: 'invalid', message: 'a must be set; b must be set' });
    expect(toErrorBody(new NotFoundException('Cannot GET /x'))).toMatchObject({ status: 404, code: 'not_found' });
    expect(toErrorBody({ status: 413, expose: true, type: 'entity.too.large' })).toMatchObject({ status: 413, code: 'invalid', message: 'The request body is too large.' });
    expect(toErrorBody({ name: 'APIError', statusCode: 401, body: { message: 'Invalid password' } })).toMatchObject({ status: 401, code: 'unauthorized', message: 'Invalid password' });
    expect(toErrorBody(new Error('database exploded'))).toEqual({ status: 500, code: 'internal', message: 'Something went wrong.' });
  });

  it('turns Better Auth "already exists" errors into conflicts', () => {
    const error = fromAuthError({ name: 'APIError', statusCode: 400, body: { code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION', message: 'Already a member' } });
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('conflict');
    expect(fromAuthError(new Error('plain'))).toBeInstanceOf(Error);
  });
});

describe('helpers', () => {
  it('makes slugs', () => {
    expect(slugify('Café Northwind & Co!')).toBe('cafe-northwind-co');
    expect(slugify('!!!')).toBe('workspace');
    expect(withSuffix('northwind')).toMatch(/^northwind-[0-9a-f]{4}$/);
  });

  it('reads roles, key workspaces and invitation teams', () => {
    expect(primaryRole('member,admin')).toBe('admin');
    expect(primaryRole('owner')).toBe('owner');
    expect(primaryRole(null)).toBe('member');
    const workspaceId = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
    expect(keyWorkspaceId(JSON.stringify({ workspaceId }))).toBe(workspaceId);
    expect(keyWorkspaceId(JSON.stringify(JSON.stringify({ workspaceId })))).toBe(workspaceId);
    expect(keyWorkspaceId('{"workspaceId":"nope"}')).toBeNull();
    expect(keyWorkspaceId(null)).toBeNull();
    expect(invitationTeamIds('a,b')).toEqual(['a', 'b']);
    expect(invitationTeamIds(null)).toEqual([]);
  });

  it("computes Better Auth's team membership key", () => {
    // base64url(SHA-256('["team","user"]')), no padding.
    expect(teamMembershipKey('team', 'user')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(teamMembershipKey('team', 'user')).toBe(teamMembershipKey('team', 'user'));
    expect(teamMembershipKey('team', 'user')).not.toBe(teamMembershipKey('user', 'team'));
  });

  it('parses change events from stream entries', () => {
    const event = { seq: 3, workspaceId: '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41', kind: 'create' };
    expect(parseChangeEntry(['event', JSON.stringify(event)])).toEqual(event);
    expect(parseChangeEntry(['other', 'x', 'event', JSON.stringify(event)])).toEqual(event);
    expect(parseChangeEntry(['event', '{"seq":0,"workspaceId":"0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41"}'])).toBeNull();
    expect(parseChangeEntry(['event', 'not json'])).toBeNull();
    expect(parseChangeEntry([])).toBeNull();
  });
});
