import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { decodeText, mediaTypeFor } from '../../mcp/lib/paths.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type ProjectRow, TaskIndexService } from './task-index.service.js';
import { type RefResolver, TaskAccessService, type TaskScope } from './task-access.service.js';
import {
  basename,
  dirname,
  isReservedProjectName,
  joinPath,
  MAX_TASK_FILE_BYTES,
  PROJECTS_FOLDER,
  projectsFolderIsFileMessage,
  reservedProjectNameMessage,
  TASKS_FOLDER,
  tooLargeMessage,
} from '../lib/task-paths.js';
import { storageProblem, type TaskStorage, TaskStorageService } from './task-storage.js';
import {
  DEFAULT_PROJECT_STATUS,
  PROJECT_FILE_NAME,
  type ProjectStatus,
  parseProjectFile,
  renderProjectFile,
  updateProjectFile,
} from '../lib/project-file.js';
import type { CreateProjectDto, ProjectDto, UpdateProjectDto } from '../dto/projects.dto.js';

const MARKDOWN = mediaTypeFor(PROJECT_FILE_NAME);
/** Saves retried when someone else saves project.md at the same moment. */
const SAVE_ATTEMPTS = 3;

/**
 * A team's tasks/ folder holds its tasks and its projects/ folder its projects, so no project may
 * take either name (contracts/tasks-api.md, "The projects folder").
 */
function checkProjectName(name: string): void {
  if (isReservedProjectName(name)) throw invalid(reservedProjectNameMessage(name));
}

/**
 * Projects: a folder in the team folder's projects/ folder, with its details in project.md and its
 * tasks in tasks/ (one elsewhere in the team folder counts too). Every change goes through the
 * storage service as the person acting.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly index: TaskIndexService,
    private readonly files: TaskStorageService,
    private readonly access: TaskAccessService,
  ) {}

  async list(actor: Actor, workspaceId: string, teamId?: string): Promise<ProjectDto[]> {
    const scope = await this.access.scope(actor, workspaceId);
    const team = teamId ? await this.access.team(scope, teamId) : null;
    const rows = await this.index.listProjects(workspaceId, scope.rootIds, team?.rootId);
    const refs = await this.access.refs(workspaceId, rows.map((row) => row.lead));
    return rows.map((row) => toProjectDto(row, refs));
  }

  async get(actor: Actor, projectId: string): Promise<ProjectDto> {
    const { row } = await this.find(actor, projectId);
    return toProjectDto(row, await this.access.refs(row.workspace_id, [row.lead]));
  }

  /**
   * Creates /<Team>/Projects/<Project>/ with project.md and an empty Tasks/ folder, and the team's
   * projects/ folder when it isn't there yet (contracts/tasks-api.md, "The projects folder"). A
   * folder in Projects/ that already exists without a project.md becomes the project.
   */
  async create(actor: Actor, workspaceId: string, input: CreateProjectDto): Promise<ProjectDto> {
    checkProjectName(input.name);
    const scope = await this.access.scope(actor, workspaceId);
    const team = await this.access.team(scope, input.teamId);
    const lead = input.lead ? await this.leadRef(scope, input.lead) : null;
    const storage = await this.files.as(actor, workspaceId);

    try {
      const root = await storage.node(team.rootId);
      if (!root) throw notFound(`The ${team.name} team folder was not found.`);
      const projects = await storage.folderIn(root, PROJECTS_FOLDER, projectsFolderIsFileMessage);
      const folder = await this.projectFolder(storage, projects, input.name);
      if (await storage.files.resolve(joinPath(folder.path, PROJECT_FILE_NAME))) {
        throw conflict(`${folder.path} is already a project.`);
      }
      const text = renderProjectFile(folder.name, {
        status: input.status ?? DEFAULT_PROJECT_STATUS,
        lead,
        targetDate: input.targetDate ?? null,
      });
      const created = await storage.files.createFile(folder.id, PROJECT_FILE_NAME, Buffer.from(text), MARKDOWN);
      await storage.folderIn(folder, TASKS_FOLDER);
      const id = await this.index.writeProject(
        {
          workspaceId,
          nodeId: created.node.id,
          rootId: created.node.rootId,
          parentId: created.node.parentId,
          path: created.node.path,
          version: created.version.version,
          updatedAt: created.node.updatedAt,
          updatedBy: created.version.createdBy,
        },
        parseProjectFile(text),
      );
      return this.get(actor, id!);
    } catch (error) {
      throw storageProblem(error, `The project "${input.name}"`);
    }
  }

  /** Changes a project. Renaming renames its folder, where it is; the rest is saved in project.md. */
  async update(actor: Actor, projectId: string, input: UpdateProjectDto): Promise<ProjectDto> {
    if (input.name !== undefined) checkProjectName(input.name);
    const { row, scope } = await this.find(actor, projectId);
    const lead = input.lead === undefined ? undefined : input.lead === null ? null : await this.leadRef(scope, input.lead);
    const storage = await this.files.as(actor, row.workspace_id);

    try {
      let file = await storage.node(row.file_node_id);
      if (!file) throw notFound(`The project's project.md was not found. It may have been moved or deleted.`);
      let folderPath = dirname(file.path);

      if (input.name !== undefined && input.name !== basename(folderPath)) {
        if (!file.parentId) throw invalid('This project has no folder.');
        let renamed: StorageNode;
        try {
          renamed = await storage.rename(file.parentId, input.name);
        } catch (error) {
          if (error instanceof StorageError && error.status === 409) {
            throw conflict(`A folder named "${input.name}" already exists next to ${folderPath}.`);
          }
          throw error;
        }
        await this.index.renameFolder(row.workspace_id, folderPath, renamed.path);
        folderPath = renamed.path;
        file = { ...file, path: joinPath(renamed.path, file.name) };
      }

      const changes = {
        name: input.name === undefined ? undefined : basename(folderPath),
        status: input.status as ProjectStatus | undefined,
        lead,
        targetDate: input.targetDate,
      };
      for (let attempt = 1; ; attempt++) {
        if ((file.size ?? 0) > MAX_TASK_FILE_BYTES) throw invalid(tooLargeMessage(file.path));
        const content = await storage.files.readContent(file.id, undefined, { maxBytes: MAX_TASK_FILE_BYTES }).catch((error: unknown) => {
          throw error instanceof FileTooLargeError ? invalid(tooLargeMessage(file!.path)) : error;
        });
        const text = decodeText(content.bytes);
        if (text === null) throw invalid(`${file.path} is not a text file.`);
        // Reading is forgiving: front matter that isn't valid YAML is rewritten cleanly.
        const next = updateProjectFile(text, changes);
        const version = content.version ?? file.version ?? 1;
        if (next === text) {
          await this.index.writeProject(this.fileRef(row.workspace_id, file, version), parseProjectFile(text));
          break;
        }
        try {
          const saved = await storage.files.saveContent(file.id, version, Buffer.from(next), MARKDOWN);
          await this.index.writeProject(
            { ...this.fileRef(row.workspace_id, saved.node, saved.version.version), updatedBy: saved.version.createdBy },
            parseProjectFile(next),
          );
          break;
        } catch (error) {
          // Someone saved project.md at the same moment: apply the change to their version.
          if (error instanceof StorageError && error.status === 409 && attempt < SAVE_ATTEMPTS) continue;
          throw error;
        }
      }
      return this.get(actor, projectId);
    } catch (error) {
      throw storageProblem(error, `The project "${row.name}"`);
    }
  }

  /** A project the caller can reach (404 otherwise). */
  async find(actor: Actor, projectId: string): Promise<{ row: ProjectRow; scope: TaskScope }> {
    const row = await this.index.findProject(projectId);
    if (!row) throw notFound('Project not found.');
    const scope = await this.access.scope(actor, row.workspace_id).catch(() => {
      throw notFound('Project not found.');
    });
    if (!this.access.canReach(scope, row.root_id)) throw notFound('Project not found.');
    return { row, scope };
  }

  /** The project folder in a team's Projects/ folder: an existing folder of that name, or a new one. */
  private async projectFolder(storage: TaskStorage, projects: StorageNode, name: string): Promise<StorageNode> {
    const existing = await storage.files.resolve(joinPath(projects.path, name));
    if (existing) {
      if (existing.kind === 'file') throw conflict(`${existing.path} is a file. Pick another name for the project.`);
      return existing;
    }
    return storage.folderIn(projects, name);
  }

  private async leadRef(scope: TaskScope, userId: string): Promise<string> {
    if (!(await this.access.isMember(scope.workspaceId, userId))) throw invalid('The lead must be a member of the workspace.');
    return `user:${userId}`;
  }

  private fileRef(workspaceId: string, node: StorageNode, version: number) {
    return {
      workspaceId,
      nodeId: node.id,
      rootId: node.rootId,
      parentId: node.parentId,
      path: node.path,
      version,
      updatedAt: node.updatedAt,
      updatedBy: node.updatedBy ?? null,
    };
  }
}

export function toProjectDto(row: ProjectRow, refs: RefResolver): ProjectDto {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    status: (row.status as ProjectStatus | null) ?? null,
    lead: refs(row.lead),
    targetDate: row.target_date,
    path: row.path,
    nodeId: row.folder_node_id,
    progress: { done: Number(row.done), total: Number(row.total) },
    error: row.error,
    icon: row.icon ?? null,
  };
}
