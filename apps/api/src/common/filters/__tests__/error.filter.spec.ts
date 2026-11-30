import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorFilter } from '../error.filter.js';

function hostFor(url: string) {
  const res = { headersSent: false, status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn() };
  const req = { method: 'GET', originalUrl: url, url };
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
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toBe('GET /v1/invitations/preview failed');
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret-token');
  });
});
