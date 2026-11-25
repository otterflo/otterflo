import { Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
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
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AddressCheckDto, AddressDto, CheckAddressQueryDto, JoinRequestDto } from '../dto/workspace-addresses.dto.js';
import { ADDRESS_LOOKUPS_PER_MINUTE, JOIN_REQUESTS_PER_DAY } from '../lib/join-requests.js';
import { AddressRateLimited } from '../services/address-rate-limit.service.js';
import { JoinRequestsService } from '../services/join-requests.service.js';
import { WorkspaceAddressesService } from '../services/workspace-addresses.service.js';

const BUDGET = `At most ${ADDRESS_LOOKUPS_PER_MINUTE} checks and resolves together a minute per person, then 429 with Retry-After.`;

/** A 429's `Retry-After`, for the errors that carry one. */
async function withRetryAfter<T>(res: Response, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AddressRateLimited) res.setHeader('Retry-After', String(error.retryAfterSeconds));
    throw error;
  }
}

/** Workspace addresses and asking to join (contracts/product-api.md, "Workspace addresses", "Asking to join"). */
@ApiTags('Workspaces')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1/workspace-addresses')
export class WorkspaceAddressesController {
  constructor(
    private readonly addresses: WorkspaceAddressesService,
    private readonly requests: JoinRequestsService,
  ) {}

  // Before `:slug`, so `check` is never read as an address (it is reserved too).
  @Get('check')
  @ApiOperation({
    summary: 'Check a workspace address',
    description:
      'Whether a slug can be a workspace\'s address, as someone types it: `reason` is `invalid`, `reserved` or `taken` (another workspace ' +
      `has or had it). With \`workspaceId\`, that workspace's own slugs, now or before, count as available. Signed in only. ${BUDGET}`,
  })
  @ApiOkResponse({ type: AddressCheckDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: '`workspaceId` is not a workspace the caller is in.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  check(@CurrentActor() actor: Actor, @Query() query: CheckAddressQueryDto, @Res({ passthrough: true }) res: Response): Promise<AddressCheckDto> {
    return withRetryAfter(res, () => this.addresses.check(actor, query.slug, query.workspaceId));
  }

  @Get(':slug')
  @ApiOperation({
    summary: 'Resolve a workspace address',
    description:
      "For the web app's /w/{slug} pages. `currentSlug` is the workspace's slug now (different for an old one). A member gets the " +
      "workspace as GET /v1/me lists it; anyone else gets `workspace: null` and their newest request to join it. It never opens anything. " +
      `Signed in only. ${BUDGET}`,
  })
  @ApiOkResponse({ type: AddressDto })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No workspace has or had the slug, or it is not a slug.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  resolve(@CurrentActor() actor: Actor, @Param('slug') slug: string, @Res({ passthrough: true }) res: Response): Promise<AddressDto> {
    return withRetryAfter(res, () => this.addresses.resolve(actor, slug));
  }

  @Post(':slug/join-requests')
  @ApiOperation({
    summary: 'Ask to join a workspace',
    description:
      "Asks the owners and admins of the workspace with this address (current or old) to let the caller in; each gets an email and a " +
      '`join_request` item in their Inbox. One pending request per person and workspace: asking again answers it with 200. ' +
      `After a denial, again 7 days later. At most ${JOIN_REQUESTS_PER_DAY} new requests a day per person. Signed in only.`,
  })
  @ApiCreatedResponse({ type: JoinRequestDto, description: 'A new request.' })
  @ApiOkResponse({ type: JoinRequestDto, description: 'The pending request asked before.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'An API key.' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'No workspace has or had the slug.' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'The caller is a member already, or was denied less than 7 days ago.' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse, description: '`rate_limited`, with `Retry-After`.' })
  async ask(@CurrentActor() actor: Actor, @Param('slug') slug: string, @Res({ passthrough: true }) res: Response): Promise<JoinRequestDto> {
    const { created, request } = await withRetryAfter(res, () => this.requests.ask(actor, slug));
    res.status(created ? 201 : 200);
    return request;
  }
}
