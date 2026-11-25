import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';

/** Bindings one call resolves at most. */
export const MAX_BINDINGS_PER_CALL = 100;

export class DesignDataRequestDto {
  @ApiPropertyOptional({ type: [String], description: 'Binding ids. Default: every binding of the design.', example: ['rv7k2m'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_BINDINGS_PER_CALL)
  @Matches(/^[a-z0-9]{6}$/, { each: true, message: 'Binding ids are 6 characters, a to z and 0 to 9.' })
  bindings?: string[];

  @ApiPropertyOptional({ description: 'Run the queries again rather than use cached results: at most once a minute per binding and audience.' })
  @IsOptional()
  @IsBoolean()
  refresh?: boolean;

  @ApiPropertyOptional({ description: "Owners and admins: preview as this member. Each column is at the stricter of yours and theirs." })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  viewAs?: string;
}

export class BindingColumnDto {
  @ApiProperty() name: string;
  @ApiProperty({ enum: ['visible', 'masked'] }) access: 'visible' | 'masked';
}

export class BindingResultDto {
  @ApiProperty({ example: 'rv7k2m' }) id: string;
  @ApiProperty({ enum: ['ok', 'masked', 'hidden', 'error'] }) status: 'ok' | 'masked' | 'hidden' | 'error';
  @ApiProperty({ type: BindingColumnDto, isArray: true }) columns: BindingColumnDto[];
  @ApiProperty({ description: 'At most 200, each by column name. Masked values come masked.', type: 'array', items: { type: 'object' } })
  rows: Array<Record<string, unknown>>;
  @ApiProperty({ type: String, nullable: true, description: 'When the query ran: a cached result keeps its time.' }) refreshedAt: string | null;
  @ApiProperty({ description: 'How long the query took, in ms.' }) ms: number;
  @ApiPropertyOptional() error?: string;
}

export class AudienceColumnDto {
  @ApiProperty() table: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ['visible', 'masked', 'hidden'] }) access: 'visible' | 'masked' | 'hidden';
}

export class BindingAudienceDto {
  @ApiProperty({ type: String, nullable: true, description: 'Null for the default audience.' }) id: string | null;
  @ApiProperty() name: string;
  @ApiProperty({ description: 'Members in this audience who can query the source.' }) members: number;
  @ApiProperty({ enum: ['visible', 'masked', 'hidden'], description: "How this audience sees the binding: hidden when a column it names is hidden from them." })
  access: 'visible' | 'masked' | 'hidden';
  @ApiProperty({ type: AudienceColumnDto, isArray: true, description: "The source's columns the query names, at this audience's level." })
  columns: AudienceColumnDto[];
  @ApiProperty({ description: "The caller's own audience." }) yours: boolean;
  @ApiProperty({ description: "The audience of the person `viewAs` names." }) previewing: boolean;
}

export class BindingSourceRefDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
}

export class BindingAudiencesDto {
  @ApiProperty({ example: 'rv7k2m' }) binding: string;
  @ApiProperty({ type: BindingSourceRefDto }) source: BindingSourceRefDto;
  @ApiProperty({ type: BindingAudienceDto, isArray: true, description: 'Most permissive first, then the default audience.' })
  audiences: BindingAudienceDto[];
}

export class DesignDataDto {
  @ApiProperty({ type: BindingResultDto, isArray: true }) results: BindingResultDto[];
  @ApiProperty({ type: BindingAudiencesDto, isArray: true, description: 'For the bindings whose source the caller can query.' })
  audiences: BindingAudiencesDto[];
}
