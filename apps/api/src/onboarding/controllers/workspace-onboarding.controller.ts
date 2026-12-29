import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { invalid } from '../../common/lib/errors.js';
import {
  ChangeCompanyDto,
  ConfirmTeamsDto,
  DatabaseRulesDto,
  MarkStepDto,
  OnboardingDatabaseDto,
  PutDomainJoinDto,
  SetStepDto,
  UploadsDto,
} from '../dto/onboarding.dto.js';
import {
  ConfirmedTeamsDto,
  DomainJoinDto,
  JoinedDto,
  OnboardingStateDto,
  PeopleDto,
  TeamSuggestionsDto,
  UploadsFolderDto,
} from '../dto/onboarding-views.dto.js';
import { STEPS, type Step } from '../lib/onboarding-types.js';
import { CompanyChangesService } from '../services/company-changes.service.js';
import { CompanySetupService } from '../services/company-setup.service.js';
import { DomainJoinService } from '../services/domain-join.service.js';
import { OnboardingStepsService } from '../services/onboarding-steps.service.js';
import { OnboardingService } from '../services/onboarding.service.js';
import { sendImage } from '../lib/send-image.js';

@ApiTags('Onboarding')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspaces/:id')
export class WorkspaceOnboardingController {
  constructor(
    private readonly onboarding: OnboardingService,
    private readonly steps: OnboardingStepsService,
    private readonly company: CompanySetupService,
    private readonly companyChanges: CompanyChangesService,
    private readonly domainJoin: DomainJoinService,
  ) {}

  @Get('onboarding')
  @ApiOperation({ summary: 'The workspace’s onboarding', description: 'Owners and admins.' })
  @ApiOkResponse({ type: OnboardingStateDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The workspace had none.' })
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<OnboardingStateDto> {
    return this.onboarding.get(actor, id);
  }

  @Patch('onboarding')
  @ApiOperation({ summary: 'Go back to a step reached already' })
  @ApiOkResponse({ type: OnboardingStateDto })
  setStep(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: SetStepDto): Promise<OnboardingStateDto> {
    return this.onboarding.setStep(actor, id, body.step);
  }

  @Patch('onboarding/company')
  @ApiOperation({
    summary: 'Change the company while setup is open',
    description:
      'Owners and admins, signed in. Its name and address, logo, colors, line and type: give what changes, the rest stays. All of it lands or none does. ' +
      'company.md is written again until the built-in agent has started on it.',
  })
  @ApiOkResponse({ type: OnboardingStateDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'A member, or an API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'The workspace had no onboarding.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The address is taken, onboarding has finished, or someone else is changing the company right now.' })
  changeCompany(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ChangeCompanyDto): Promise<OnboardingStateDto> {
    return this.companyChanges.change(actor, id, body);
  }

  @Post('onboarding/steps/:step')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark a step done or skipped', description: 'The company step can be marked done once confirmed, never skipped.' })
  @ApiOkResponse({ type: OnboardingStateDto })
  markStep(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('step') step: string, @Body() body: MarkStepDto): Promise<OnboardingStateDto> {
    if (!(STEPS as readonly string[]).includes(step)) throw invalid(`step must be one of ${STEPS.join(', ')}.`);
    return this.onboarding.markStep(actor, id, step as Step, body.status);
  }

  @Post('onboarding/knowledge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start the company knowledge run', description: 'The built-in agent writes company.md and voice.md from the pages the lookup read.' })
  @ApiOkResponse({ type: OnboardingStateDto })
  @ApiConflictResponse({ type: ErrorResponse, description: '`no_model`, one is running, or there is no website.' })
  knowledge(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<OnboardingStateDto> {
    return this.onboarding.startKnowledge(actor, id);
  }

  @Get('onboarding/teams')
  @ApiOperation({ summary: 'Teams suggested by the business type' })
  @ApiOkResponse({ type: TeamSuggestionsDto })
  teamSuggestions(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<TeamSuggestionsDto> {
    return this.steps.teamSuggestions(actor, id);
  }

  @Post('onboarding/teams')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create the chosen teams', description: 'Through the teams code, with their starter folders and files. A name that exists is kept.' })
  @ApiOkResponse({ type: ConfirmedTeamsDto })
  confirmTeams(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: ConfirmTeamsDto): Promise<ConfirmedTeamsDto> {
    return this.steps.confirmTeams(actor, id, body);
  }

  @Get('onboarding/people')
  @ApiOperation({ summary: 'Colleagues already on Otterflo, and domain join', description: 'Verified accounts on the caller’s verified domain that aren’t in the workspace.' })
  @ApiOkResponse({ type: PeopleDto })
  people(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<PeopleDto> {
    return this.steps.people(actor, id);
  }

  @Post('onboarding/database')
  @ApiOperation({ summary: 'Connect a database', description: 'Creates and tests a source, and lists the columns that look personal or secret, with what Everyone gets.' })
  @ApiCreatedResponse({ description: '`{ source, check, personal, columns }`' })
  database(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: OnboardingDatabaseDto) {
    return this.steps.database(actor, id, body);
  }

  @Post('onboarding/database/:sourceId/rules')
  @HttpCode(200)
  @ApiOperation({ summary: 'Apply the database’s rules as confirmed', description: 'Everyone (General) on the recommended rules: secrets hidden, personal columns masked, the rest visible; `columns` overrides.' })
  @ApiOkResponse({ description: 'The rules, as GET /v1/plugins/databases/:databaseId/rules.' })
  databaseRules(@CurrentActor() actor: Actor, @Param('id') id: string, @Param('sourceId') sourceId: string, @Body() body: DatabaseRulesDto) {
    return this.steps.databaseRules(actor, id, sourceId, body);
  }

  @Post('onboarding/uploads')
  @HttpCode(200)
  @ApiOperation({ summary: 'The folder for uploads', description: 'Makes <team>/Uploads (General by default); upload into it with the storage flow.' })
  @ApiOkResponse({ type: UploadsFolderDto })
  uploads(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: UploadsDto): Promise<UploadsFolderDto> {
    return this.steps.uploads(actor, id, body.teamId);
  }

  @Post('onboarding/finish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Finish onboarding, once', description: 'With a model, starts the first result in a new chat; without, it is skipped.' })
  @ApiOkResponse({ type: OnboardingStateDto })
  @ApiConflictResponse({ type: ErrorResponse, description: 'It finished already.' })
  finish(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<OnboardingStateDto> {
    return this.onboarding.finish(actor, id);
  }

  @Get('domain-join')
  @ApiOperation({ summary: 'Domain join: its domain, switch and joins', description: 'Owners and admins, signed in.' })
  @ApiOkResponse({ type: DomainJoinDto })
  getDomainJoin(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<DomainJoinDto> {
    return this.domainJoin.get(actor, id);
  }

  @Put('domain-join')
  @ApiOperation({ summary: 'Turn domain join on or off', description: 'On: for the caller’s own verified, non-personal email domain.' })
  @ApiOkResponse({ type: DomainJoinDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: '`email_unverified`, a member, or an API key.' })
  putDomainJoin(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PutDomainJoinDto): Promise<DomainJoinDto> {
    return this.domainJoin.put(actor, id, body.enabled);
  }

  @Post('join')
  @ApiOperation({ summary: 'Join by your verified email domain', description: 'As a member, in General. 404 unless domain join is on for exactly your verified domain.' })
  @ApiCreatedResponse({ type: JoinedDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Already a member.' })
  join(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<JoinedDto> {
    return this.domainJoin.join(actor, id);
  }

  @Get('avatar')
  @ApiOperation({ summary: 'The workspace’s avatar', description: 'Members. Sandboxed, so an SVG runs nothing.' })
  @ApiOkResponse({ description: 'The image.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No avatar.' })
  async avatar(@CurrentActor() actor: Actor, @Param('id') id: string, @Res() res: Response): Promise<void> {
    sendImage(res, await this.company.avatar(actor, id), 'private, max-age=300');
  }
}
