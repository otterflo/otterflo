import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, ValidateIf } from 'class-validator';
import { EFFORTS, type Effort } from '../../runs/lib/effort.js';

/** A person's account settings (contracts/product-api.md, "Settings · Account"). */
export class AccountSettingsDto {
  @ApiProperty({ description: '"Suggest me to colleagues on my domain": onboarding suggests them to colleagues on their verified domain. On by default.' })
  suggestToColleagues: boolean;

  @ApiProperty({
    enum: EFFORTS,
    nullable: true,
    description: 'The effort of their runs whose start and chat name none, in every workspace (contracts/model-routing.md, "Effort"). Null: the workspace\'s default.',
  })
  defaultEffort: Effort | null;
}

export class UpdateAccountSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  suggestToColleagues?: boolean;

  @ApiPropertyOptional({ enum: EFFORTS, nullable: true, description: "Null goes back to the workspace's default." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(EFFORTS)
  defaultEffort?: Effort | null;
}
