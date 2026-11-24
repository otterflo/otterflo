import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden } from '../../common/lib/errors.js';
import type { AccountSettingsDto, UpdateAccountSettingsDto } from '../dto/settings.dto.js';
import { UserSettings } from '../entities/user-settings.entity.js';

/** A person's own account settings. No row means every default. Signed-in people only. */
@Injectable()
export class AccountSettingsService {
  constructor(@InjectRepository(UserSettings) private readonly settings: Repository<UserSettings>) {}

  async get(actor: Actor): Promise<AccountSettingsDto> {
    if (actor.apiKey) throw forbidden('Account settings are for the signed-in person, not an API key.');
    const row = await this.settings.findOneBy({ userId: actor.userId });
    return { suggestToColleagues: row?.suggestToColleagues ?? true };
  }

  async update(actor: Actor, input: UpdateAccountSettingsDto): Promise<AccountSettingsDto> {
    if (actor.apiKey) throw forbidden('Account settings are for the signed-in person, not an API key.');
    if (input.suggestToColleagues !== undefined) {
      await this.settings.upsert({ userId: actor.userId, suggestToColleagues: input.suggestToColleagues }, ['userId']);
    }
    return this.get(actor);
  }
}
