import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { FEEDBACK_KINDS, type FeedbackKind, SCREENSHOT_BASE64_CHARS, SCREENSHOT_TYPES, type ScreenshotType } from '../lib/feedback-input.js';

export class FeedbackScreenshotDto {
  @ApiProperty({ enum: SCREENSHOT_TYPES })
  @IsIn(SCREENSHOT_TYPES)
  mediaType: ScreenshotType;

  @ApiProperty({ description: 'The picture in base64: at most 5 MiB once decoded, and really of `mediaType`.' })
  @IsString()
  @MaxLength(SCREENSHOT_BASE64_CHARS + 4)
  data: string;
}

/** `POST /v1/feedback` (contracts/product-api.md, "Feedback (hosted)"). The service checks the rest of the rules. */
export class SendFeedbackDto {
  @ApiProperty({ enum: FEEDBACK_KINDS, description: 'The menu item the form came from; the person can change it.' })
  @IsIn(FEEDBACK_KINDS)
  kind: FeedbackKind;

  @ApiProperty({ example: 'The chat stopped answering after I attached a PDF.', description: 'Trimmed, 1 to 5,000 characters.' })
  @IsString()
  @MaxLength(20_000)
  message: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'The workspace the person had open: one of theirs.' })
  @IsOptional()
  @IsUUID()
  workspaceId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '/w/acme/chats/3f1c…',
    description: 'The app path they were on. What follows `?` or `#` is dropped; at most 500 characters are kept.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  page?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '0.20.0' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  appVersion?: string | null;

  @ApiPropertyOptional({ type: FeedbackScreenshotDto, nullable: true, description: 'Only when the person attached one.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => FeedbackScreenshotDto)
  screenshot?: FeedbackScreenshotDto | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: "The web app's recent errors, when the person chose to send them: at most 8,000 characters." })
  @IsOptional()
  @IsString()
  @MaxLength(40_000)
  consoleNote?: string | null;
}

export class FeedbackSentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;
}
