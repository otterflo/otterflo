import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden } from '../../common/lib/errors.js';
import type { AccountSettingsDto, UpdateAccountSettingsDto } from '../dto/settings.dto.js';
import { UserSettings } from '../entities/user-settings.entity.js';
import { DEFAULT_VIEW, type View } from '../lib/view.js';

/** A person's own account settings. No row means every default. Signed-in people only. */
@Injectable()
export class AccountSettingsService {
  constructor(@InjectRepository(UserSettings) private readonly settings: Repository<UserSettings>) {}

  async get(actor: Actor): Promise<AccountSettingsDto> {
    if (actor.apiKey) throw forbidden('Account settings are for the signed-in person, not an API key.');
    const row = await this.settings.findOneBy({ userId: actor.userId });
    return {
      suggestToColleagues: row?.suggestToColleagues ?? true,
      defaultEffort: row?.defaultEffort ?? null,
      view: row?.view ?? DEFAULT_VIEW,
    };
  }

  /** The view for `GET /v1/me`. An API key and a run see no screens: always the default. */
  async viewOf(actor: Actor): Promise<View> {
    if (actor.apiKey || actor.run) return DEFAULT_VIEW;
    return (await this.get(actor)).view;
  }

  async update(actor: Actor, input: UpdateAccountSettingsDto): Promise<AccountSettingsDto> {
    if (actor.apiKey) throw forbidden('Account settings are for the signed-in person, not an API key.');
    // Each field alone: an upsert writes only the ones sent, so a change to one never resets another.
    const changes: Partial<Pick<UserSettings, 'suggestToColleagues' | 'defaultEffort' | 'view'>> = {};
    if (input.suggestToColleagues !== undefined) changes.suggestToColleagues = input.suggestToColleagues;
    if (input.defaultEffort !== undefined) changes.defaultEffort = input.defaultEffort;
    if (input.view !== undefined) changes.view = input.view;
    if (Object.keys(changes).length) await this.settings.upsert({ userId: actor.userId, ...changes }, ['userId']);
    return this.get(actor);
  }
}
