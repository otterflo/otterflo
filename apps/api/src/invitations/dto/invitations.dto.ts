import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsEmail, IsIn, IsOptional, IsUUID, MaxLength } from 'class-validator';

export const INVITATION_ROLES = ['admin', 'member'] as const;
export type InvitationRole = (typeof INVITATION_ROLES)[number];

export class CreateInvitationDto {
  @ApiProperty({ example: 'sam@example.com' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ enum: INVITATION_ROLES })
  @IsIn(INVITATION_ROLES)
  role: InvitationRole;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    isArray: true,
    description: 'Teams the invitee joins on accepting, besides General.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  teamIds?: string[];
}

class InvitedByDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ example: 'Alex Morgan' })
  name: string;
}

export class InvitationDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'sam@example.com' })
  email: string;

  @ApiProperty({ enum: INVITATION_ROLES })
  role: string;

  @ApiProperty({ type: String, format: 'uuid', isArray: true, description: 'Teams besides General.' })
  teamIds: string[];

  @ApiProperty({ enum: ['pending', 'accepted', 'rejected', 'canceled'] })
  status: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: Date;

  @ApiProperty({ type: String, format: 'date-time', description: 'When it was sent.' })
  createdAt: Date;

  @ApiProperty({ type: InvitedByDto })
  invitedBy: InvitedByDto;
}
