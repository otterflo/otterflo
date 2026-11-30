import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

/** A person's account settings (contracts/product-api.md, "Settings · Account"). */
export class AccountSettingsDto {
  @ApiProperty({ description: '"Suggest me to colleagues on my domain": onboarding suggests them to colleagues on their verified domain. On by default.' })
  suggestToColleagues: boolean;
}

export class UpdateAccountSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  suggestToColleagues?: boolean;
}
