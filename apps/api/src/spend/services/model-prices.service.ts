import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { User } from '../../users/entities/user.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { ModelPrice } from '../entities/model-price.entity.js';
import type { CustomPrice } from '../lib/prices.js';
import type { ModelPriceDto, SetModelPriceDto } from '../dto/spend.dto.js';

/** Workspaces' prices for their OpenAI-compatible models (contracts/spend.md, "Model prices"). */
@Injectable()
export class ModelPricesService {
  constructor(
    @InjectRepository(ModelPrice) private readonly prices: Repository<ModelPrice>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly access: WorkspaceAccessService,
  ) {}

  async list(actor: Actor, workspaceId: string): Promise<ModelPriceDto[]> {
    await this.access.membership(actor, workspaceId);
    const rows = await this.prices.find({ where: { workspaceId }, relations: { updater: true }, order: { model: 'ASC' } });
    return rows.map((row) => this.toDto(row));
  }

  async set(actor: Actor, workspaceId: string, input: SetModelPriceDto): Promise<ModelPriceDto> {
    await this.access.requireAdmin(actor, workspaceId, 'set model prices');
    const model = input.model.trim();
    const existing = await this.prices.findOneBy({ workspaceId, provider: input.provider, model });
    const row = existing ?? this.prices.create({ workspaceId, provider: input.provider, model });
    row.inputUsdPerMTok = String(input.inputUsdPerMTok);
    row.outputUsdPerMTok = String(input.outputUsdPerMTok);
    row.cachedInputUsdPerMTok = input.cachedInputUsdPerMTok === undefined || input.cachedInputUsdPerMTok === null ? null : String(input.cachedInputUsdPerMTok);
    row.updatedBy = actor.userId;
    const saved = await this.prices.save(row);
    saved.updater = (await this.users.findOneBy({ id: actor.userId })) ?? undefined;
    return this.toDto(saved);
  }

  async remove(actor: Actor, workspaceId: string, priceId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'remove model prices');
    if (!isUuid(priceId)) throw notFound('Price not found.');
    const result = await this.prices.delete({ id: priceId, workspaceId });
    if (!result.affected) throw notFound('Price not found.');
  }

  /** The workspace's prices for one provider's models, as the run's context carries them. */
  async forProvider(workspaceId: string, provider: string): Promise<CustomPrice[]> {
    if (provider !== 'openai-compatible') return [];
    const rows = await this.prices.find({ where: { workspaceId, provider } });
    return rows.map((row) => ({
      model: row.model,
      input: Number(row.inputUsdPerMTok),
      output: Number(row.outputUsdPerMTok),
      cachedInput: row.cachedInputUsdPerMTok === null ? null : Number(row.cachedInputUsdPerMTok),
    }));
  }

  private toDto(row: ModelPrice): ModelPriceDto {
    return {
      id: row.id,
      provider: row.provider,
      model: row.model,
      inputUsdPerMTok: Number(row.inputUsdPerMTok),
      outputUsdPerMTok: Number(row.outputUsdPerMTok),
      cachedInputUsdPerMTok: row.cachedInputUsdPerMTok === null ? null : Number(row.cachedInputUsdPerMTok),
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy ? { userId: row.updatedBy, name: row.updater ? displayName(row.updater) : 'Former member' } : null,
    };
  }
}
