import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { LookupPrice } from '@otterflo/lookups';
import { Type } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional, IsUUID, Max, Min, ValidateNested } from 'class-validator';

// --- requests --------------------------------------------------------------------------------

export class SetOnDto {
  @ApiProperty({ description: 'On or off.' })
  @IsBoolean()
  on: boolean;
}

export class AnsweredByDto {
  @ApiProperty({ description: 'A workspace plugin account that answers this lookup instead.' })
  @IsUUID()
  accountId: string;
}

export class SetLookupDto {
  @ApiPropertyOptional({ description: 'On or off.' })
  @IsOptional()
  @IsBoolean()
  on?: boolean;

  @ApiPropertyOptional({ type: AnsweredByDto, nullable: true, description: 'Only with the lookup off: the plugin account that answers it instead; null: nothing.' })
  @IsOptional()
  @ValidateNested()
  @Type(() => AnsweredByDto)
  answeredBy?: AnsweredByDto | null;
}

export class PatchLookupSettingsDto {
  @ApiPropertyOptional({ nullable: true, minimum: 100, maximum: 10_000_000, description: 'The monthly cap in cents (owners), $20 until one changes it; null: no cap.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(100)
  @Max(10_000_000)
  monthlyCapCents?: number | null;

  @ApiPropertyOptional({ description: 'New team folders start with lookups on (owners and admins).' })
  @IsOptional()
  @IsBoolean()
  newTeamFoldersOn?: boolean;
}

// --- answers (contracts/lookups.md, "REST for the Lookups pages") -----------------------------

export interface PlatformDto {
  id: string;
  name: string;
  logo: string;
}

export interface PersonRefDto {
  userId: string;
  name: string;
}

export type BackendReason = 'not_linked' | 'service_off' | 'plan_limit' | 'cloud_unreachable' | 'off';

export interface LookupsBackendDto {
  kind: 'cloud' | 'own' | 'none';
  ready: boolean;
  reason: BackendReason | null;
  canLink: boolean;
}

export type CategoryStatus = 'active' | 'off' | 'coming_soon';

export interface LookupCategoryCardDto {
  id: string;
  title: string;
  icon: string;
  platformsNote: string;
  platforms: PlatformDto[];
  on: boolean;
  offBy: PersonRefDto | null;
  offAt: string | null;
  lookups: number;
  lookupsOn: number;
  available: number;
  fromMicros: number | null;
  monthCents: number;
  monthCalls: number;
  status: CategoryStatus;
}

export interface LookupListItemDto {
  id: string;
  category: string;
  title: string;
  /** For the page's search (an addition to the contract's sample, for WEB-LOOKUPS). */
  summary: string;
  on: boolean;
  available: boolean;
}

export interface LookupsPageDto {
  backend: LookupsBackendDto;
  month: string;
  resetsAt: string;
  cap: { monthlyCapCents: number | null; spentCents: number; calls: number };
  newTeamFoldersOn: boolean;
  canManage: boolean;
  categories: LookupCategoryCardDto[];
  lookups: LookupListItemDto[];
}

export interface AnsweredByViewDto {
  accountId: string;
  provider: string;
  providerName: string;
  /** The account's own name ("Acme HubSpot"). */
  name: string;
  /** The account at the provider ("acme.example"): its second line. */
  handle: string;
  owner: { kind: 'workspace' };
  setBy: PersonRefDto | null;
}

export interface LookupRowDto {
  id: string;
  title: string;
  summary: string;
  platforms: PlatformDto[];
  price: LookupPrice | null;
  on: boolean;
  available: boolean;
  reason: 'not_offered' | 'paused' | null;
  answeredBy: AnsweredByViewDto | null;
  monthCalls: number;
  monthCents: number;
}

export interface TeamRowDto {
  teamId: string;
  name: string;
  on: boolean;
  monthCalls: number;
  monthCents: number;
}

export interface LookupCategoryPageDto {
  category: Pick<LookupCategoryCardDto, 'id' | 'title' | 'icon' | 'on' | 'status' | 'lookups' | 'lookupsOn' | 'monthCents' | 'monthCalls' | 'platforms'> &
    Pick<LookupCategoryCardDto, 'platformsNote' | 'offBy' | 'offAt' | 'available' | 'fromMicros'>;
  teams: TeamRowDto[];
  newTeamFoldersOn: boolean;
  canManage: boolean;
  lookups: LookupRowDto[];
}

export interface AnswererDto {
  accountId: string;
  provider: string;
  providerName: string;
  /** The account's own name ("Acme HubSpot"). */
  name: string;
  /** The account at the provider ("acme.example"): its second line. */
  handle: string;
  owner: { kind: 'workspace' };
  createdBy: PersonRefDto | null;
}

export interface AnswerersDto {
  suggested: AnswererDto[];
  others: AnswererDto[];
  connectProviders: string[];
}

export interface LookupSettingsDto {
  monthlyCapCents: number | null;
  newTeamFoldersOn: boolean;
}

export interface TeamLookupDto {
  teamId: string;
  lookup: string;
  on: boolean;
}

export interface TeamTargetClearedDto {
  teamId: string;
  target: string;
}
