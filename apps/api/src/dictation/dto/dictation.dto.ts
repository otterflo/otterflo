import { ApiProperty } from '@nestjs/swagger';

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
