import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../../common/lib/errors.js';
import type { Env } from '../../../config/lib/env.js';
import type { BrowserErrorReportDto } from '../../dto/error-reports.dto.js';
import { ErrorReportsController } from '../error-reports.controller.js';

const env = { API_PUBLIC_URL: 'https://api.otterflo.example', WEB_URL: 'https://app.otterflo.example', CORS_ORIGINS: [] } as unknown as Env;
const body: BrowserErrorReportDto = { source: 'error', name: 'TypeError', message: 'x is undefined', stack: null, route: '/w/$workspace', workspaceId: 'ws_acme' };

function controller(enabled: boolean, session: { user: { id: string } } | null = null) {
  const reports = { enabled, browser: vi.fn() };
  const getSession = vi.fn(async () => session);
  return { reports, getSession, controller: new ErrorReportsController(reports as never, { api: { getSession } } as never, env) };
}

const req = (headers: Record<string, string> = {}, ip = '192.0.2.1') => ({ headers, ip }) as never;

describe('ErrorReportsController', () => {
  it('says whether error tracking is on, and answers 404 to a report while it is off', async () => {
    const off = controller(false);
    expect(off.controller.settings()).toEqual({ enabled: false });
    const refused = await off.controller.send(req(), body).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AppError);
    expect((refused as AppError).getStatus()).toBe(404);
    expect(off.reports.browser).not.toHaveBeenCalled();
    expect(off.getSession).not.toHaveBeenCalled();
  });

  it("relays a signed-in person's report with their id and the workspace they had open", async () => {
    const on = controller(true, { user: { id: 'user_alex' } });
    await on.controller.send(req({ cookie: 'session=x', origin: 'https://app.otterflo.example' }), body);
    expect(on.reports.browser).toHaveBeenCalledWith(
      { source: 'error', name: 'TypeError', message: 'x is undefined', stack: null, route: '/w/$workspace' },
      { userId: 'user_alex', workspaceId: 'ws_acme' },
    );
  });

  it("keeps no workspace for someone signed out, and asks for no session without a cookie", async () => {
    const on = controller(true);
    await on.controller.send(req(), body);
    expect(on.getSession).not.toHaveBeenCalled();
    expect(on.reports.browser).toHaveBeenCalledWith(expect.anything(), { userId: null, workspaceId: null });
  });

  it('refuses another site, and drops reports past the limit without an error', async () => {
    const on = controller(true);
    const refused = await on.controller.send(req({ origin: 'https://evil.example' }), body).catch((error: unknown) => error);
    expect((refused as AppError).getStatus()).toBe(403);
    for (let i = 0; i < 25; i += 1) await on.controller.send(req({}, '198.51.100.7'), body);
    expect(on.reports.browser).toHaveBeenCalledTimes(20);
  });
});
