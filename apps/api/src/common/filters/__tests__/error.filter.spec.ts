import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../lib/errors.js';
import { ErrorFilter, routePattern } from '../error.filter.js';

function hostFor(url: string, route?: { path: string }) {
  const res = { headersSent: false, status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn() };
  const req = { method: 'GET', originalUrl: url, url, baseUrl: '', route };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) };
  return { res, host: host as never };
}

describe('ErrorFilter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('logs a 5xx by its path, never its query string', () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { res, host } = hostFor('/v1/invitations/preview?token=secret-token&code=123456');
    new ErrorFilter().catch(new Error('boom'), host);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(error).toHaveBeenCalledTimes(2);
    expect(error.mock.calls[1]![0]).toBe('GET /v1/invitations/preview failed');
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret-token');
  });

  it("writes the alarm's line first: the route's pattern and the error's class, never the path or the message", () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { host } = hostFor('/v1/workspaces/0b9c/files/Finance/payroll.xlsx', { path: '/v1/workspaces/:id/files/*' });
    new ErrorFilter().catch(new TypeError("Cannot read properties of undefined (reading 'name')"), host);
    const line = String(error.mock.calls[0]![0]);
    expect(line).toBe(
      'metric=api_error {"event":"api.error","method":"GET","route":"/v1/workspaces/:id/files/*","status":500,"error":"TypeError"}',
    );
    expect(line).not.toContain('payroll');
    expect(line).not.toContain('Cannot read');
  });

  it('writes no alarm line for a deliberate answer with its own code, nor for a 4xx', () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    new ErrorFilter().catch(new AppError('storage_unavailable', 'The file service is unreachable.', 503), hostFor('/v1/files').host);
    new ErrorFilter().catch(new AppError('not_found', 'Not found.', 404), hostFor('/v1/files').host);
    expect(error).not.toHaveBeenCalled();
  });

  it('hands an unhandled 5xx to error tracking, and nothing it answered on purpose', () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const reports = { unhandled: vi.fn() };
    const failure = new TypeError('boom');
    const { host } = hostFor('/v1/files?token=secret-token', { path: '/v1/files' });
    new ErrorFilter(reports).catch(failure, host);
    expect(reports.unhandled).toHaveBeenCalledTimes(1);
    expect(reports.unhandled.mock.calls[0]![0]).toBe(failure);
    expect(reports.unhandled.mock.calls[0]![2]).toBe(500);
    new ErrorFilter(reports).catch(new AppError('storage_unavailable', 'The file service is unreachable.', 503), hostFor('/v1/files').host);
    new ErrorFilter(reports).catch(new AppError('not_found', 'Not found.', 404), hostFor('/v1/files').host);
    expect(reports.unhandled).toHaveBeenCalledTimes(1);
  });

  it('names a request no route matched', () => {
    expect(routePattern({ route: undefined, baseUrl: '' } as never)).toBe('(no route)');
    expect(routePattern({ route: { path: '/v1/me' }, baseUrl: '' } as never)).toBe('/v1/me');
  });
});
