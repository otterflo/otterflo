import { Body, Controller, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConsumes,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentActor } from '../../auth/decorators/current-actor.decorator.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ErrorResponse } from '../../common/dto/common.dto.js';
import { AppError, invalid } from '../../common/lib/errors.js';
import { parseMultipart } from '../../skills/lib/skill-upload.js';
import { DictationEnginesDto, DictationInfoDto, DictationResultDto, PickDictationEngineDto } from '../dto/dictation.dto.js';
import { secondsHint } from '../lib/audio.js';
import { DICTATION_LIMITS } from '../lib/transcription.js';
import { DictationService } from '../services/dictation.service.js';

/** The request's body, read whole up to `limit` bytes (the JSON parser leaves a form alone); `413` past it. */
async function readForm(req: Request, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new AppError('too_large', 'This recording is larger than 25 MB. Keep recordings under 10 minutes.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Dictation (contracts/product-api.md, "Dictation"): the composer's microphone. Recordings are
 * transcribed and dropped: neither the audio nor the text is kept.
 */
@ApiTags('Dictation')
@ApiCookieAuth()
@ApiBearerAuth()
@Controller('v1')
export class DictationController {
  constructor(private readonly dictation: DictationService) {}

  @Get('workspaces/:id/dictation')
  @ApiOperation({ summary: 'Whether recordings can be transcribed on the server', description: 'Any member may ask. `engine: null` hides server dictation.' })
  @ApiOkResponse({ type: DictationInfoDto })
  info(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<DictationInfoDto> {
    return this.dictation.info(actor, id);
  }

  @Get('workspaces/:id/dictation/engines')
  @ApiOperation({
    summary: 'The engines that transcribe dictation here',
    description: 'The workspace’s engines (its OpenAI key, its speech providers, an OpenAI-compatible transcription model), in the order they transcribe, the pick, and what transcribes now. Any member; never a key.',
  })
  @ApiOkResponse({ type: DictationEnginesDto })
  engines(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<DictationEnginesDto> {
    return this.dictation.listEngines(actor, id);
  }

  @Put('workspaces/:id/dictation/engine')
  @ApiOperation({ summary: 'Pick the engine that transcribes first', description: 'Owners and admins. `null`: the first of the workspace’s engines.' })
  @ApiOkResponse({ type: DictationEnginesDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Not one of the workspace’s engines.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: 'Not an owner or admin.' })
  pick(@CurrentActor() actor: Actor, @Param('id') id: string, @Body() body: PickDictationEngineDto): Promise<DictationEnginesDto> {
    return this.dictation.pickEngine(actor, id, body.engine);
  }

  @Post('workspaces/:id/dictation')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Transcribe a recording',
    description:
      'multipart/form-data: `audio` (WebM or Ogg with Opus, MP4 with AAC, or WAV; at most 25 MiB and 10 minutes), `language` (`auto` or a BCP-47 tag) and `seconds` (the recorder’s own count, a hint). ' +
      'Charged at cost to the caller and the workspace, as dictation in usage (contracts/spend.md, "Dictation"). The audio is never stored.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiOkResponse({ type: DictationResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: '`invalid`: no audio, audio of another kind, or a language that isn’t a tag; `model_unpriced`.' })
  @ApiForbiddenResponse({ type: ErrorResponse, description: '`budget_spent`, `plan_limit`, or not a member.' })
  @ApiPayloadTooLargeResponse({ type: ErrorResponse, description: '`too_large`: over 25 MiB or 10 minutes.' })
  @ApiUnprocessableEntityResponse({ type: ErrorResponse, description: '`nothing_heard`: the transcript was empty (still charged).' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  @ApiBadGatewayResponse({ type: ErrorResponse, description: '`transcription_failed`: the provider refused or failed; its words with any key taken out.' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: '`dictation_unavailable`: nothing can transcribe here now; ask `GET` again.' })
  async transcribe(@CurrentActor() actor: Actor, @Param('id') id: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<DictationResultDto> {
    const type = String(req.headers['content-type'] ?? '');
    if (!/^multipart\/form-data/i.test(type)) throw invalid('Send the recording as multipart/form-data.');
    const body = await readForm(req, DICTATION_LIMITS.maxBytes + DICTATION_LIMITS.formOverheadBytes);
    let parts: ReturnType<typeof parseMultipart>;
    try {
      parts = parseMultipart(body, type);
    } catch {
      throw invalid('Send the recording as multipart/form-data.');
    }
    const field = (name: string) => {
      const part = parts.find((one) => one.name === name && one.filename === null);
      return part ? part.data.toString('utf8') : null;
    };
    const audio = parts.find((one) => one.name === 'audio')?.data ?? null;
    // The person went away (Esc, a closed tab): the call stops, and counts what the provider may bill.
    const gone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) gone.abort();
    });
    return this.dictation.transcribe(actor, id, { audio, language: field('language'), seconds: secondsHint(field('seconds')) }, gone.signal);
  }
}
