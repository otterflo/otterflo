import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid } from '../../common/lib/errors.js';
import {
  CreateSkillDto,
  ImportSkillsDto,
  PatchSkillDto,
  PatchSkillSettingsDto,
  PutWorkspaceSkillFileDto,
  RecentQueryDto,
  RestoreSkillDto,
  SkillDetailDto,
  SkillDto,
  SkillReasonDto,
  SkillsQueryDto,
  UpdateSkillVersionDto,
  UsesQueryDto,
} from '../dto/skills.dto.js';
import { parseMultipart, UPLOAD_LIMITS } from '../lib/skill-upload.js';
import { SkillImportsService } from '../services/skill-imports.service.js';
import { SkillToolsService } from '../services/skill-tools.service.js';
import { SkillsService } from '../services/skills.service.js';

/** The body of a multipart request, read whole up to the upload's limit (the JSON parser leaves it alone). */
async function rawBody(req: Request, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw invalid(`An upload holds at most ${Math.round(limit / 1024 / 1024)} MiB.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** A wildcard path's segments, as Express 5 gives them, joined. */
const joined = (path: string | string[]) => (Array.isArray(path) ? path.join('/') : path);

/**
 * Skills (contracts/skills.md, "REST"): the Guide's Skills, the skill page, New skill, imports
 * from GitHub and uploads, Recently changed, Ask first's cards and Settings › Skills.
 */
@ApiTags('Skills')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id/skills')
export class SkillsController {
  constructor(
    private readonly skills: SkillsService,
    private readonly imports: SkillImportsService,
    private readonly tools: SkillToolsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The skills you can open, by part: the workspace’s, each team folder’s with its projects, your own' })
  parts(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: SkillsQueryDto) {
    return this.skills.parts(actor, id, query);
  }

  @Post()
  @ApiOperation({ summary: 'Make a skill: a folder with its SKILL.md, in a team folder, a project, your Private or the workspace' })
  @ApiOkResponse({ type: SkillDto })
  create(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: CreateSkillDto): Promise<SkillDto> {
    return this.skills.create(actor, id, body);
  }

  @Get('recent')
  @ApiOperation({ summary: "Recently changed: agents' and imports' changes in the last days, with Undo" })
  recent(@CurrentActor() actor: Actor, @Param('id') id: string, @Query() query: RecentQueryDto) {
    return this.skills.recent(actor, id, query.days ?? 7);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Settings › Skills' })
  settings(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.skills.settings(actor, id);
  }

  @Patch('settings')
  @ApiOperation({ summary: 'Change Settings › Skills (owners and admins)' })
  patchSettings(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PatchSkillSettingsDto) {
    return this.skills.patchSettings(actor, id, body);
  }

  @Get('changes')
  @ApiOperation({ summary: "Ask first's cards: agents' changes waiting for someone who can edit the place" })
  changes(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.skills.changes(actor, id);
  }

  @Post('changes/:changeId/add')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add an agent’s suggested change' })
  async add(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('changeId') changeId: string) {
    return this.tools.applyChange(actor, await this.skills.workspaceIdOf(actor, id), changeId);
  }

  @Post('changes/:changeId/dismiss')
  @HttpCode(204)
  @ApiOperation({ summary: 'Not now: the card goes' })
  dismiss(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('changeId') changeId: string): Promise<void> {
    return this.skills.dismiss(actor, id, changeId);
  }

  @Post('reindex')
  @HttpCode(202)
  @ApiOperation({ summary: "Read every skill folder again (owners and admins)" })
  reindex(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<void> {
    return this.skills.reindex(actor, id);
  }

  @Post('import')
  @HttpCode(202)
  @ApiOperation({ summary: "Import a repository's skills from GitHub" })
  importGithub(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ImportSkillsDto) {
    return this.imports.importGithub(actor, id, body.from.github, { scope: body.scope, teamId: body.teamId ?? null, projectId: body.projectId ?? null });
  }

  @Post('upload')
  @HttpCode(202)
  @ApiOperation({ summary: 'Upload a skill folder, or a .zip of skills (multipart: scope, teamId, projectId, and file or files[])' })
  async upload(@CurrentActor() actor: Actor, @Param('id') id: string, @Req() req: Request) {
    const type = req.headers['content-type'] ?? '';
    if (!/^multipart\/form-data/i.test(type)) throw invalid('Send the upload as multipart/form-data.');
    const body = await rawBody(req, UPLOAD_LIMITS.bytes + 1024 * 1024);
    return this.imports.upload(actor, id, parseMultipart(body, type));
  }

  @Get('imports/:importId')
  @ApiOperation({ summary: "An import's progress and what it made" })
  importStatus(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('importId') importId: string) {
    return this.imports.status(actor, id, importId);
  }

  @Get('workspace/:skillId/files/*path')
  @ApiOperation({ summary: "A file of one of the workspace's own skills" })
  workspaceFile(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Param('path') path: string | string[]) {
    return this.skills.workspaceFile(actor, id, skillId, joined(path));
  }

  @Put('workspace/:skillId/files/*path')
  @ApiOperation({ summary: "Save a file of one of the workspace's own skills (owners and admins)" })
  putWorkspaceFile(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Param('path') path: string | string[], @Body() body: PutWorkspaceSkillFileDto) {
    return this.skills.putWorkspaceFile(actor, id, skillId, joined(path), body);
  }

  @Get(':skillId')
  @ApiOperation({ summary: 'One skill, with its instructions, its front matter as read and its findings' })
  @ApiOkResponse({ type: SkillDetailDto })
  get(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string): Promise<SkillDetailDto> {
    return this.skills.get(actor, id, skillId);
  }

  @Get(':skillId/uses')
  @ApiOperation({ summary: "A skill's usage history, newest first" })
  uses(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Query() query: UsesQueryDto) {
    return this.skills.uses(actor, id, skillId, query);
  }

  @Get(':skillId/versions')
  @ApiOperation({ summary: "SKILL.md's versions, with who made each and why" })
  versions(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string) {
    return this.skills.versions(actor, id, skillId);
  }

  @Patch(':skillId')
  @ApiOperation({ summary: "Change a skill's title, description or instructions" })
  @ApiOkResponse({ type: SkillDto })
  patch(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Body() body: PatchSkillDto): Promise<SkillDto> {
    return this.skills.patch(actor, id, skillId, body);
  }

  @Post(':skillId/turn-off')
  @HttpCode(200)
  @ApiOperation({ summary: 'Turn a skill off: agents never see it' })
  turnOff(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Body() body: SkillReasonDto): Promise<SkillDto> {
    return this.skills.setState(actor, id, skillId, false, body.reason);
  }

  @Post(':skillId/turn-on')
  @HttpCode(200)
  @ApiOperation({ summary: 'Turn a skill on (a held one: "Turn on anyway", recording who read the findings)' })
  turnOn(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Body() body: SkillReasonDto): Promise<SkillDto> {
    return this.skills.setState(actor, id, skillId, true, body.reason);
  }

  @Post(':skillId/restore')
  @HttpCode(200)
  @ApiOperation({ summary: "Bring SKILL.md back to an earlier version (Undo of a change is this, with the version before)" })
  restore(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Body() body: RestoreSkillDto): Promise<SkillDto> {
    return this.skills.restore(actor, id, skillId, body.version);
  }

  @Post(':skillId/check-update')
  @HttpCode(200)
  @ApiOperation({ summary: "Compare a GitHub import with its branch or tag now" })
  checkUpdate(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string) {
    return this.imports.checkUpdate(actor, id, skillId);
  }

  @Post(':skillId/update')
  @HttpCode(200)
  @ApiOperation({ summary: 'Import the newer commit Check for updates offered' })
  update(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string, @Body() body: UpdateSkillVersionDto) {
    return this.imports.update(actor, id, skillId, body.version);
  }

  @Delete(':skillId')
  @HttpCode(204)
  @ApiOperation({ summary: "Delete a skill: its folder goes to Files' trash" })
  remove(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('skillId') skillId: string): Promise<void> {
    return this.skills.remove(actor, id, skillId);
  }
}

/** The skill lines of a chat or a task (contracts/skills.md, "SkillNote"). */
@ApiTags('Skills')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class SkillNotesController {
  constructor(private readonly skills: SkillsService) {}

  @Get('chats/:chatId/skill-notes')
  @ApiOperation({ summary: 'The skill lines in a chat: saved, improved, and saved for you' })
  chat(@CurrentActor() actor: Actor, @Param('chatId') chatId: string) {
    return this.skills.notes(actor, { chatId });
  }

  @Get('tasks/:taskId/skill-notes')
  @ApiOperation({ summary: "The skill lines in a task's activity" })
  task(@CurrentActor() actor: Actor, @Param('taskId') taskId: string) {
    return this.skills.notes(actor, { taskId });
  }

  @Get('workspaces/:id/inbox/skills')
  @ApiOperation({ summary: "Ask first's skill cards, for the Inbox" })
  inbox(@CurrentActor() actor: Actor, @Param('id') id: string) {
    return this.skills.changes(actor, id);
  }
}
