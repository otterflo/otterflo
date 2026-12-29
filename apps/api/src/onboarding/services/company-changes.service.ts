import { basename } from 'node:path/posix';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, invalid } from '../../common/lib/errors.js';
import { safeText } from '../../common/lib/safe-text.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { mediaTypeFor } from '../../mcp/lib/paths.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { WorkspacesService } from '../../workspaces/services/workspaces.service.js';
import type { ChangeCompanyDto } from '../dto/onboarding.dto.js';
import type { OnboardingStateDto } from '../dto/onboarding-views.dto.js';
import { WorkspaceBranding } from '../entities/workspace-branding.entity.js';
import { BRAND_FOLDER, COMPANY_FOLDER, colorsMd, mergeTokens, plainCompanyMd, replaceDraft, tokensJson } from '../lib/company-files.js';
import { droppedLogo, type LogoFile, logoFileName } from '../lib/logo-file.js';
import type { ConfirmedCompany } from '../lib/onboarding-types.js';
import { OnboardingFilesService, type PersonFiles } from './onboarding-files.service.js';
import { OnboardingViewerService } from './onboarding-viewer.service.js';
import { OnboardingService } from './onboarding.service.js';
import { pendingFile, PendingChangesService } from './pending-changes.service.js';

const COMPANY_FILE = 'company.md';
const COLORS_FILE = `${BRAND_FOLDER}/colors.md`;
const TOKENS_FILE = `${BRAND_FOLDER}/tokens.json`;
/** A larger file isn't as setup wrote it: it stays as it is. */
const TEXT_BYTES = 1024 * 1024;
/** Tries at a change whose files someone else saves or deletes at the same moment. */
const TRIES = 3;

/** One of the files setup writes from the company: its text before and after, and how one someone has worked on follows. */
interface OwnFile {
  /** Its path in the company folder. */
  name: string;
  was: string;
  will: string;
  follow: (text: string, was: string, will: string) => string | null;
}

/** A file a change writes: a new one, or a new version over the one read. */
interface FileWrite {
  path: string;
  nodeId: string | null;
  version: number;
  bytes: Buffer;
  mediaType: string;
}

/**
 * Changing the company while setup is open (contracts/onboarding.md, "Company"): its name and
 * address, its logo, its colors, its line and type. All of a change lands or none of it does.
 */
@Injectable()
export class CompanyChangesService {
  private readonly logger = new Logger(CompanyChangesService.name);
  private readonly apiUrl: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(WorkspaceBranding) private readonly branding: Repository<WorkspaceBranding>,
    @InjectRepository(Workspace) private readonly workspaceRows: Repository<Workspace>,
    private readonly workspaces: WorkspacesService,
    private readonly access: WorkspaceAccessService,
    private readonly viewers: OnboardingViewerService,
    private readonly files: OnboardingFilesService,
    private readonly onboarding: OnboardingService,
    private readonly pending: PendingChangesService,
    @InjectEnv() env: Env,
  ) {
    this.apiUrl = env.API_PUBLIC_URL;
  }

  async change(actor: Actor, workspaceId: string, input: ChangeCompanyDto): Promise<OnboardingStateDto> {
    await this.viewers.fromActor(actor);
    await this.access.requireAdmin(actor, workspaceId, 'change the company');
    await this.onboarding.record(actor, workspaceId, { open: true });
    if (Object.values(input).every((value) => value === undefined)) {
      throw invalid('Give at least one of name, shortName, slug, description, businessType, colors and logo.');
    }
    const logo = input.logo ? droppedLogo(input.logo) : input.logo;
    await this.files.guard(async () => {
      for (let tries = 1; ; tries++) {
        try {
          return await this.make(actor, workspaceId, input, logo);
        } catch (error) {
          // Someone saved or deleted one of the files between our read and our write: nothing landed, so read them again.
          if (!(error instanceof StorageError && (error.status === 409 || error.status === 404))) throw error;
          if (tries === TRIES) throw conflict('Someone else is changing the company’s files right now. Try again in a moment.');
        }
      }
    });
    return this.onboarding.get(actor, workspaceId);
  }

  /** One try at a change. Throws when any part of it fails: no row is changed then, and the files it wrote go back (`PendingChangesService.drop`). */
  private async make(actor: Actor, workspaceId: string, input: ChangeCompanyDto, logo: LogoFile | null | undefined): Promise<void> {
    const change = await this.pending.begin(actor, workspaceId);
    let writes: FileWrite[] = [];
    try {
      const before = change.company;
      const after: ConfirmedCompany = {
        ...before,
        name: input.name === undefined ? before.name : safeText(input.name),
        shortName: input.shortName === undefined ? before.shortName : safeText(input.shortName),
        description: input.description === undefined ? before.description : safeText(input.description ?? '') || null,
        businessType: input.businessType ?? before.businessType,
        colors: input.colors?.map((hex) => hex.toUpperCase()) ?? before.colors,
      };
      // The address first: one the workspace can't have is refused before a file is written.
      const workspace = await this.workspaceRows.findOneByOrFail({ id: workspaceId });
      const renamed = await this.workspaces.changesOf(workspace, { name: input.shortName === undefined ? undefined : after.shortName, slug: input.slug });

      const files = await this.files.as(actor, workspaceId);
      writes = await this.planFiles(files, workspaceId, before, after, logo, change.agentStarted);
      const written: StorageNode[] = [];
      for (const { path, nodeId, version, bytes, mediaType } of writes) {
        // Noted before each: a slow one never outlives the note.
        await this.pending.note(change, writes.map(pendingFile));
        written.push(nodeId ? await files.save(nodeId, version, bytes, mediaType) : await files.add(path, bytes, mediaType));
      }

      const brand = await this.branding.findOneBy({ workspaceId });
      const node = logo ? written[0]! : null;
      // The address says which logo it is, so no browser shows the old one from its cache.
      if (node) after.logoVersion = node.id.slice(0, 8);
      if (logo === null) delete after.logoVersion;
      await this.dataSource.transaction(async (tx) => {
        const avatar = node && `${this.apiUrl}/v1/workspaces/${workspaceId}/avatar?v=${after.logoVersion}`;
        await this.workspaces.writeChanges(workspaceId, { ...renamed, ...(logo === undefined ? {} : { logo: avatar }) }, tx);
        // Its row is missing when storage failed while the company was confirmed.
        if (!brand || input.colors || logo !== undefined) {
          const picture = logo === undefined ? {} : { avatarNodeId: node?.id ?? null, avatarMediaType: logo?.mediaType ?? null };
          await tx.getRepository(WorkspaceBranding).upsert({ workspaceId, colors: after.colors, ...picture }, ['workspaceId']);
        }
        await this.pending.land(tx, change, after);
      });
      if (logo !== undefined && brand?.avatarNodeId && before.logoPath) {
        await this.deleteLogo(files, brand.avatarNodeId, basename(before.logoPath)).catch((error) => this.logger.warn(`The old logo of ${workspaceId} stays in its folder: ${String(error)}`));
      }
    } catch (error) {
      await this.pending.drop(actor, change, writes.map(pendingFile), error);
      throw error;
    }
  }

  /**
   * The files a change writes, a new logo first, and the company's list of them on `after`. A file
   * someone has worked on keeps their words; one that isn't there (storage failed while the company
   * was confirmed) is written now. company.md is the built-in agent's once it has started on it.
   */
  private async planFiles(
    files: PersonFiles,
    workspaceId: string,
    before: ConfirmedCompany,
    after: ConfirmedCompany,
    logo: LogoFile | null | undefined,
    agentStarted: boolean,
  ): Promise<FileWrite[]> {
    // Paths in the company folder: `brand/logo.png` of `/General/Company/brand/logo.png`.
    const known = before.files.map((path) => path.split('/').slice(3).join('/'));
    const oldLogo = before.logoPath && basename(before.logoPath);
    const folder = await this.folderOf(files, workspaceId);
    const logoName = logo ? logoFileName(logo.mediaType, await files.names(`${folder}/${BRAND_FOLDER}`, 'logo')) : logo === null ? null : oldLogo;
    const own: OwnFile[] = [
      ...(agentStarted ? [] : [{ name: COMPANY_FILE, was: plainCompanyMd(before), will: plainCompanyMd(after), follow: replaceDraft }]),
      { name: COLORS_FILE, was: colorsMd(before), will: colorsMd(after), follow: replaceDraft },
      { name: TOKENS_FILE, was: tokensJson(before, oldLogo), will: tokensJson(after, logoName), follow: mergeTokens },
    ];
    const due = own.filter((file) => file.was !== file.will || !known.includes(file.name));
    const texts = await Promise.all(due.map((file) => this.writeOf(files, `${folder}/${file.name}`, file)));

    const logoPath = logoName && `${BRAND_FOLDER}/${logoName}`;
    const listed = [COMPANY_FILE, logoPath, COLORS_FILE, TOKENS_FILE].filter((name) => name && (name === logoPath || known.includes(name) || due.some((file) => file.name === name)));
    after.files = listed.map((name) => `${folder}/${name}`);
    after.logoPath = logoPath && `${folder}/${logoPath}`;
    const picture = logo ? [{ path: after.logoPath!, nodeId: null, version: 0, bytes: logo.bytes, mediaType: logo.mediaType }] : [];
    return [...picture, ...texts.filter((write) => write !== null)];
  }

  /** What a change writes in one of setup's own files; null when nothing in it changes, or it isn't setup's any more. */
  private async writeOf(files: PersonFiles, path: string, file: OwnFile): Promise<FileWrite | null> {
    const mediaType = mediaTypeFor(path);
    const node = await files.resolve(path);
    if (!node) return { path, nodeId: null, version: 0, bytes: Buffer.from(file.will), mediaType };
    if (node.kind === 'folder') return null;
    const read = await files.read(node.id, TEXT_BYTES).catch((error: unknown) => {
      if (error instanceof FileTooLargeError) return null;
      throw error;
    });
    if (!read) return null;
    const text = read.bytes.toString('utf8');
    const next = file.follow(text, file.was, file.will);
    if (next === null || next === text) return null;
    return { path, nodeId: node.id, version: read.version ?? node.version ?? 1, bytes: Buffer.from(next), mediaType };
  }

  /** The company folder, in General by the name it has now: an admin can rename it. */
  private async folderOf(files: PersonFiles, workspaceId: string): Promise<string> {
    const general = await files.node(await this.onboarding.generalRoot(workspaceId));
    if (!general) throw conflict('This workspace has no General folder.');
    return `${general.path}/${COMPANY_FOLDER}`;
  }

  /** Deletes the logo a change replaced, so the brand folder holds one, unless someone has worked on it, renamed it or moved it. */
  private async deleteLogo(files: PersonFiles, nodeId: string, name: string): Promise<void> {
    const node = await files.node(nodeId);
    if (node?.version === 1 && node.path.endsWith(`/${COMPANY_FOLDER}/${BRAND_FOLDER}/${name}`)) await files.remove(nodeId);
  }
}
