import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { forbidden, unauthorized } from '../../common/lib/errors.js';
import type { DeviceDto, DevicesDto } from '../dto/devices.dto.js';
import { deviceKey, deviceName } from '../lib/device-name.js';

/**
 * Where a person is signed in, for Settings · Account: their live sessions, one device per user
 * agent (two sessions in one browser are one device), and the desktop app per device it was
 * signed in on ("the Otterflo app on Priya's Mac"). Only their own, with no tokens, session
 * ids or addresses, so unlike Better Auth's `/list-sessions` it needs no fresh sign-in.
 * "Sign out other devices" is Better Auth's `/revoke-other-sessions`.
 */
@Injectable()
export class DevicesService {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async list(req: Request, actor: Actor): Promise<DevicesDto> {
    if (actor.apiKey) throw forbidden('Devices are listed for a signed-in person, not an API key.');
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session || session.user.id !== actor.userId) throw unauthorized();
    const rows: Array<{ id: string; user_agent: string | null; desktop_device: string | null; updated_at: Date; created_at: Date }> =
      await this.dataSource.query(
        `SELECT "id", "user_agent", "desktop_device", "updated_at", "created_at" FROM "sessions"
         WHERE "user_id" = $1 AND "expires_at" > now()`,
        [actor.userId],
      );
    const devices = new Map<string, DeviceDto>();
    for (const row of rows) {
      const key = deviceKey(row.user_agent, row.desktop_device);
      const seen = new Date(Math.max(new Date(row.updated_at).getTime(), new Date(row.created_at).getTime()));
      const device = devices.get(key) ?? { name: deviceName(row.user_agent, row.desktop_device), lastActiveAt: seen, current: false };
      if (seen > device.lastActiveAt) device.lastActiveAt = seen;
      if (row.id === session.session.id) device.current = true;
      devices.set(key, device);
    }
    const list = [...devices.values()].sort(
      (a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt.getTime() - a.lastActiveAt.getTime() || a.name.localeCompare(b.name),
    );
    return { count: list.length, devices: list };
  }
}
