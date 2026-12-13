import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, ValidateIf } from 'class-validator';

export class DictationInfoDto {
  @ApiProperty({
    enum: ['server', null],
    nullable: true,
    description:
      '`server` when this workspace can transcribe the caller’s recordings now (its own OpenAI or OpenAI-compatible key, or Otterflo Cloud’s transcription model); null when it can’t. The web app then uses the browser’s own speech recognition where there is one, else hides the microphone.',
  })
  engine: 'server' | null;

  @ApiProperty({ example: 600, description: 'The longest recording, in seconds.' })
  maxSeconds: number;

  @ApiProperty({ example: 26_214_400, description: 'The largest recording, in bytes.' })
  maxBytes: number;
}

export class DictationResultDto {
  @ApiProperty({ example: 'Draft a reply to Sam Taylor about the launch date.', description: 'The transcript, trimmed.' })
  text: string;

  @ApiProperty({ example: 4.2, description: 'The recording’s length in seconds, as the provider counted it (else as Otterflo knew it), to a tenth.' })
  seconds: number;
}

class DictationModelDto {
  @ApiProperty({ example: 'elevenlabs' })
  provider: string;

  @ApiProperty({ example: 'scribe_v3' })
  id: string;
}

export class DictationEngineDto {
  @ApiProperty({ format: 'uuid', description: 'The model or speech provider it comes from (Settings › Models); the pick names it.' })
  id: string;

  @ApiProperty({ enum: ['elevenlabs', 'assemblyai', 'openai', 'deepgram', 'openai-compatible'] })
  provider: 'elevenlabs' | 'assemblyai' | 'openai' | 'deepgram' | 'openai-compatible';

  @ApiProperty({ example: 'ElevenLabs' })
  label: string;

  @ApiProperty({ type: DictationModelDto })
  model: DictationModelDto;

  @ApiProperty({ type: Number, nullable: true, example: 0.0033, description: 'US dollars a minute of audio (Otterflo’s price table); null when it has no price.' })
  dollarsPerMinute: number | null;
}

class DictationActiveDto {
  @ApiProperty({ description: 'The engine’s id, or `cloud` for Otterflo Cloud’s dictation.' })
  id: string;

  @ApiProperty({ example: 'ElevenLabs' })
  label: string;

  @ApiProperty()
  cloud: boolean;
}

export class DictationEnginesDto {
  @ApiProperty({
    type: DictationEngineDto,
    isArray: true,
    description: 'The engines the workspace has, in the order they transcribe when it picks none: best quality per dollar first.',
  })
  engines: DictationEngineDto[];

  @ApiProperty({ type: String, nullable: true, description: 'The engine that transcribes first; null: the first of `engines`.' })
  pick: string | null;

  @ApiProperty({ type: DictationActiveDto, nullable: true, description: 'What transcribes the caller’s next recording; null: none on the server (the browser’s own, where it has one).' })
  active: DictationActiveDto | null;

  @ApiProperty({ description: 'Whether the caller may pick (owners and admins).' })
  canPick: boolean;
}

export class PickDictationEngineDto {
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'One of `engines`’ ids, or null for the first.' })
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  engine: string | null;
}
