import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { SIGNUP_GATE } from '../../auth/lib/auth.tokens.js';
import { allowedEntry, type SignupGate } from '../../auth/lib/signup-gate.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import type { AddSignupAllowedDto, SignupAllowedDto, SignupSettingsDto } from '../dto/signups.dto.js';
import { SignupAllowlistEntry } from '../entities/signup-allowlist-entry.entity.js';

/** The longest list server admins keep: a domain covers a whole company. */
export const MAX_ALLOWED = 1_000;

/**
 * Who may sign up (contracts/product-api.md, "Sign-ups"): the settings, and the list server admins
 * keep beside them. Server admins only, signed in in a browser. A change reaches this instance's
 * gate at once and the others' within ALLOWLIST_REFRESH_MS.
 */
@Injectable()
export class SignupAllowlistService {
  constructor(
    @InjectRepository(SignupAllowlistEntry) private readonly entries: Repository<SignupAllowlistEntry>,
    @Inject(SIGNUP_GATE) private readonly gate: SignupGate,
    private readonly cloud: CloudService,
    @InjectEnv() private readonly env: Env,
  ) {}

  async view(actor: Actor): Promise<SignupSettingsDto> {
    await this.admin(actor, 'See who may sign up');
    const rows = await this.entries.find({ relations: { adder: true }, order: { createdAt: 'DESC' } });
    return {
      mode: this.gate.mode,
      waitlistUrl: this.env.SIGNUP_WAITLIST_URL ?? null,
      fromSettings: { emails: [...this.env.SIGNUP_ALLOWED_EMAILS], domains: [...this.env.SIGNUP_ALLOWED_DOMAINS] },
      allowed: rows.map(toDto),
    };
  }

  async add(actor: Actor, body: AddSignupAllowedDto): Promise<SignupAllowedDto> {
    await this.admin(actor, 'Change who may sign up');
    const entry = allowedEntry(body.value);
    if (!entry) throw invalid(`"${body.value}" is neither an email address nor a domain.`);
    if (await this.entries.existsBy({ value: entry.value })) throw conflict(`${entry.value} is on the list already.`);
    if ((await this.entries.count()) >= MAX_ALLOWED) throw invalid(`The list holds ${MAX_ALLOWED} entries at most. Allow a whole domain instead.`);
    const saved = await this.entries
      .save(this.entries.create({ kind: entry.kind, value: entry.value, note: body.note?.trim() || null, addedBy: actor.userId }))
      .catch((error: unknown) => {
        // Two admins adding the same entry at once: the unique index answers.
        if ((error as { driverError?: { code?: string } }).driverError?.code === '23505') throw conflict(`${entry.value} is on the list already.`);
        throw error;
      });
    await this.gate.refresh();
    saved.adder = { id: actor.userId, name: actor.name, email: actor.email } as SignupAllowlistEntry['adder'];
    return toDto(saved);
  }

  async remove(actor: Actor, entryId: string): Promise<void> {
    await this.admin(actor, 'Change who may sign up');
    const missing = notFound('That entry is not on the list.');
    if (!isUuid(entryId)) throw missing;
    const result = await this.entries.delete({ id: entryId });
    if (!result.affected) throw missing;
    await this.gate.refresh();
  }

  /** A server admin (SERVER_ADMIN_EMAILS, else the oldest workspace's owners), signed in in a browser. */
  private async admin(actor: Actor, what: string): Promise<void> {
    if (actor.apiKey || actor.run) throw forbidden(`${what} needs a server admin signed in, in a browser: not an API key.`);
    if (!(await this.cloud.isServerAdmin(actor))) throw forbidden(`Only server admins can ${what.charAt(0).toLowerCase()}${what.slice(1)}.`);
  }
}

function toDto(row: SignupAllowlistEntry): SignupAllowedDto {
  return {
    id: row.id,
    kind: row.kind,
    value: row.value,
    note: row.note,
    addedBy: row.addedBy ? { userId: row.addedBy, name: row.adder ? displayName(row.adder) : 'Former member' } : null,
    createdAt: row.createdAt,
  };
}
