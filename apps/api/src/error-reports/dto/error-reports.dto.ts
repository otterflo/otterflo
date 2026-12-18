import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const BROWSER_SOURCES = ['error', 'rejection', 'boundary'] as const;

/** `GET /v1/error-reports/settings`. */
export class ErrorReportSettingsDto {
  @ApiProperty({ description: 'Error tracking is on: the web app sends its errors to `POST /v1/error-reports`. Off, it loads nothing and sends nothing.' })
  enabled: boolean;
}

/** `POST /v1/error-reports`: one of the web app's errors, already scrubbed in the browser and scrubbed again here. */
export class BrowserErrorReportDto {
  @ApiProperty({ enum: BROWSER_SOURCES, description: '`error`: uncaught; `rejection`: a promise nobody caught; `boundary`: a screen caught it.' })
  @IsIn(BROWSER_SOURCES)
  source: (typeof BROWSER_SOURCES)[number];

  @ApiProperty({ example: 'TypeError' })
  @IsString()
  @MaxLength(200)
  name: string;

  @ApiProperty({ example: "Cannot read properties of undefined (reading 'id')" })
  @IsString()
  @MaxLength(4_000)
  message: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: "The browser's stack, as it wrote it." })
  @IsOptional()
  @IsString()
  @MaxLength(16_000)
  stack?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '/w/$workspace/files/$', description: "The app's route pattern, never its path." })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  route?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'The workspace open in the app; kept only for a signed-in person.' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  workspaceId?: string | null;
}
