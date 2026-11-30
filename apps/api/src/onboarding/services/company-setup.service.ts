import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import type { Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { mediaTypeFor } from '../../mcp/lib/paths.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { WorkspacesService } from '../../workspaces/services/workspaces.service.js';
import { type ConfirmCompanyDto, LOGO_UPLOAD_BYTES, LOGO_UPLOAD_TYPES } from '../dto/onboarding.dto.js';
import type { OnboardingStateDto } from '../dto/onboarding-views.dto.js';
import { WorkspaceBranding } from '../entities/workspace-branding.entity.js';
import { WorkspaceOnboarding } from '../entities/workspace-onboarding.entity.js';
import { BRAND_FOLDER, COMPANY_FOLDER, colorsMd, plainCompanyMd, tokensJson } from '../lib/company-files.js';
import type { ConfirmedCompany } from '../lib/onboarding-types.js';
import { CompanyLookupService } from './company-lookup.service.js';
import { OnboardingFilesService } from './onboarding-files.service.js';
import { OnboardingViewerService } from './onboarding-viewer.service.js';
import { OnboardingService } from './onboarding.service.js';

const MARKDOWN = mediaTypeFor('company.md');
const JSON_TYPE = mediaTypeFor('tokens.json');
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};
/** The avatar is served at most this large. */
const AVATAR_BYTES = 2 * 1024 * 1024;

/** Whether bytes are what their media type says: a dropped file's type is the browser's guess. */
function looksLike(bytes: Buffer, mediaType: string): boolean {
  if (mediaType === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mediaType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8;
  if (mediaType === 'image/gif') return bytes.subarray(0, 4).toString('latin1') === 'GIF8';
  if (mediaType === 'image/webp') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  if (mediaType === 'image/svg+xml') return /<svg[\s>]/i.test(bytes.subarray(0, 4096).toString('utf8'));
  return false;
}

/**
 * Confirming the company (contracts/onboarding.md, "Company"): the workspace, its onboarding
 * record, `General/Company` written as the person, the avatar, and the company knowledge run when
 * the workspace has a model.
 */
@Injectable()
export class CompanySetupService {
  private readonly logger = new Logger(CompanySetupService.name);
  private readonly apiUrl: string;

  constructor(
    @InjectRepository(WorkspaceOnboarding) private readonly records: Repository<WorkspaceOnboarding>,
    @InjectRepository(WorkspaceBranding) private readonly branding: Repository<WorkspaceBranding>,
    @InjectRepository(Workspace) private readonly workspaceRows: Repository<Workspace>,
    private readonly workspaces: WorkspacesService,
    private readonly access: WorkspaceAccessService,
    private readonly lookups: CompanyLookupService,
    private readonly viewers: OnboardingViewerService,
    private readonly files: OnboardingFilesService,
    private readonly onboarding: OnboardingService,
    private readonly redis: RedisService,
    @InjectEnv() env: Env,
  ) {
    this.apiUrl = env.API_PUBLIC_URL;
  }

  async confirm(req: Request, res: Response, actor: Actor, input: ConfirmCompanyDto): Promise<OnboardingStateDto> {
    const viewer = await this.viewers.fromActor(actor);
    // A slug the workspace can't have is refused before anything is fetched or made; creating it
    // checks again, and the database has the last word.
    if (input.slug) await this.workspaces.assertSlugFree(input.slug, null);
    const claimed = input.lookupId ? await this.lookups.claim(input.lookupId, viewer) : null;
    const findings = claimed?.profile.findings ?? null;

    // A lookup makes one workspace: two confirms at once can't both use it.
    const lock = claimed ? `otterflo:onboarding:lookup-claim:${claimed.lookup.id}` : null;
    if (lock) {
      const taken = await this.redis.client.set(lock, actor.userId, 'PX', 120_000, 'NX').catch(() => {
        throw unavailable('Try again in a moment.');
      });
      if (taken !== 'OK') throw conflict('That lookup is making a workspace already.');
    }
    try {
      const logo = await this.logoOf(input, claimed?.profile ?? null);
      const company: ConfirmedCompany = {
        name: input.name,
        shortName: input.shortName ?? input.name.slice(0, 64),
        domain: claimed?.lookup.domain ?? null,
        website: claimed?.profile.website ?? null,
        description: input.description === undefined ? (findings?.description?.value ?? null) : input.description,
        businessType: input.businessType ?? findings?.businessType.value ?? 'other',
        colors: (input.colors ?? findings?.colors.map((color) => color.hex) ?? []).map((hex) => hex.toUpperCase()),
        tools: findings ? (input.tools ? findings.tools.filter((tool) => input.tools!.includes(tool.id)) : findings.tools) : [],
        enrichment: findings?.enrichment && input.enrichment !== false ? findings.enrichment : null,
        blank: !claimed,
        lookupId: claimed?.lookup.id ?? null,
        files: [],
        logoPath: null,
      };

      const workspace = await this.workspaces.create(req, res, actor, { name: company.shortName, ...(input.slug ? { slug: input.slug } : {}) });
      if (claimed) await this.lookups.markUsed(claimed.lookup.id, workspace.id);
      const record = await this.records.save(
        this.records.create({
          workspaceId: workspace.id,
          startedBy: actor.userId,
          lookupId: claimed?.lookup.id ?? null,
          step: 'company',
          steps: { company: 'confirmed', teams: 'pending', people: 'pending', tools: 'pending' },
          company,
          pages: claimed?.profile.pages ?? [],
          choices: { teams: [], sourceId: null, uploads: null },
          signedUpAt: viewer.createdAt,
          firstAnswerAt: null,
          finishedAt: null,
        }),
      );

      await this.files.guard(async () => {
        const files = await this.files.as(actor, workspace.id);
        const folder = `/General/${COMPANY_FOLDER}`;
        await files.write(`${folder}/company.md`, Buffer.from(plainCompanyMd(company)), MARKDOWN);
        company.files.push(`${folder}/company.md`);
        if (logo) {
          const path = `${folder}/${BRAND_FOLDER}/logo.${EXTENSIONS[logo.mediaType] ?? 'png'}`;
          const node = await files.write(path, logo.bytes, logo.mediaType);
          company.files.push(path);
          company.logoPath = path;
          await this.branding.upsert({ workspaceId: workspace.id, avatarNodeId: node.id, avatarMediaType: logo.mediaType, colors: company.colors }, ['workspaceId']);
          // Better Auth's `organization.logo`: where clients find the avatar.
          await this.workspaceRows.update({ id: workspace.id }, { logo: `${this.apiUrl}/v1/workspaces/${workspace.id}/avatar` });
        } else {
          await this.branding.upsert({ workspaceId: workspace.id, avatarNodeId: null, avatarMediaType: null, colors: company.colors }, ['workspaceId']);
        }
        await files.write(`${folder}/${BRAND_FOLDER}/colors.md`, Buffer.from(colorsMd(company)), MARKDOWN);
        company.files.push(`${folder}/${BRAND_FOLDER}/colors.md`);
        // The brand kit's own file, beside colors.md (contracts/design.md, "The brand kit").
        const logoFile = company.logoPath ? company.logoPath.slice(company.logoPath.lastIndexOf('/') + 1) : null;
        await files.write(`${folder}/${BRAND_FOLDER}/tokens.json`, Buffer.from(tokensJson(company, logoFile)), JSON_TYPE);
        company.files.push(`${folder}/${BRAND_FOLDER}/tokens.json`);
      });
      record.company = company;
      await this.records.save(record);

      // With a model (included ones count), the built-in agent writes company.md and voice.md from
      // the pages now, and the first result starts at once, so the first answer comes early.
      if (await this.onboarding.modelUsable(workspace.id)) {
        if (record.pages.length) {
          await this.onboarding.knowledgeRun(actor, record).catch((error) => this.logger.warn(`The knowledge run of ${workspace.id} didn't start: ${String(error)}`));
        }
        await this.onboarding.firstResultRun(actor, record).catch((error) => this.logger.warn(`The first result of ${workspace.id} didn't start: ${String(error)}`));
      }
      return this.onboarding.view(record);
    } finally {
      if (lock) await this.redis.client.del(lock).catch(() => undefined);
    }
  }

  /** The logo the person confirmed: the lookup's pick, one of its candidates, or a file they dropped. */
  private async logoOf(input: ConfirmCompanyDto, profile: { logo: Buffer | null; logoMediaType: string | null; findings: { logo: { url: string } | null; logoCandidates: Array<{ url: string }> } } | null) {
    const logo = input.logo;
    if (!logo) return null;
    const given = [logo.from, logo.url, logo.data].filter((value) => value !== undefined).length;
    if (given !== 1) throw invalid('logo takes one of from, url or data.');
    if (logo.from === 'lookup') {
      if (!profile?.logo || !profile.logoMediaType) throw invalid('The lookup found no logo.');
      return { bytes: profile.logo, mediaType: profile.logoMediaType };
    }
    if (logo.url) {
      const known = profile && (profile.findings.logo?.url === logo.url || profile.findings.logoCandidates.some((candidate) => candidate.url === logo.url));
      if (!known) throw invalid('Pick one of the lookup’s logo candidates, or drop a file.');
      return this.lookups.fetchImage(logo.url);
    }
    const mediaType = logo.mediaType;
    if (!mediaType || !(LOGO_UPLOAD_TYPES as readonly string[]).includes(mediaType)) throw invalid(`A dropped logo needs its mediaType: ${LOGO_UPLOAD_TYPES.join(', ')}.`);
    const bytes = Buffer.from(logo.data!, 'base64');
    if (!bytes.length) throw invalid('The dropped logo is empty.');
    if (bytes.length > LOGO_UPLOAD_BYTES) throw invalid('The logo can be at most 1 MB.');
    if (!looksLike(bytes, mediaType)) throw invalid(`The dropped file isn't ${mediaType}.`);
    return { bytes, mediaType };
  }

  /** The workspace's avatar, for its members. */
  async avatar(actor: Actor, workspaceId: string): Promise<{ bytes: Buffer; mediaType: string }> {
    if (actor.run) throw forbidden('Avatars are for people.');
    await this.access.membership(actor, workspaceId);
    const row = await this.branding.findOneBy({ workspaceId });
    if (!row?.avatarNodeId || !row.avatarMediaType) throw notFound('This workspace has no avatar.');
    try {
      const files = await this.files.as(actor, workspaceId);
      const content = await files.read(row.avatarNodeId, AVATAR_BYTES);
      return { bytes: content.bytes, mediaType: row.avatarMediaType };
    } catch (error) {
      if (error instanceof FileTooLargeError || (error instanceof StorageError && (error.status === 404 || error.status === 403))) {
        throw notFound('This workspace has no avatar.');
      }
      if (error instanceof StorageError && error.unavailable) throw unavailable('The avatar is unavailable for a moment.');
      throw error;
    }
  }
}
