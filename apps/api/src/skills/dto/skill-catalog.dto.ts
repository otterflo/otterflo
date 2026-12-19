import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { SKILL_CATEGORIES, type SkillCategory } from '../lib/skill-catalog.js';
import { SKILL_SCOPES, type SkillScope } from '../lib/skill-types.js';

/** Where a verified skill's copy goes (contracts/skills-catalog.md, "Adding one"): the workspace's own unless the body says. */
export class AddCatalogSkillDto {
  @ApiPropertyOptional({ enum: SKILL_SCOPES, default: 'workspace' })
  @IsOptional()
  @IsIn(SKILL_SCOPES)
  scope?: SkillScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;
}

/** One verified skill on its card: everything but its body. */
export class CatalogSkillDto {
  @ApiProperty({ example: 'research-a-company' }) id: string;
  @ApiProperty({ example: 'Research a company' }) title: string;
  @ApiProperty({ enum: SKILL_CATEGORIES }) category: SkillCategory;
  @ApiProperty() summary: string;
  @ApiProperty({ type: [String], description: 'Plugin provider ids it works with, or `lookups` for the built-in lookups.' }) worksWith: string[];
  @ApiProperty() updatedAt: string;
  @ApiProperty({ nullable: true, type: String, description: 'A copy of it the caller can open, or null.' }) added: string | null;
}

/** `GET /v1/workspaces/:id/skills/catalog`. */
export class SkillCatalogDto {
  @ApiProperty({ example: '2026-12-19' }) version: string;
  @ApiProperty({ enum: ['cloud', 'bundled'], description: "Otterflo Cloud's list, or the copy this release ships with." }) source: 'cloud' | 'bundled';
  @ApiProperty({ type: [CatalogSkillDto] }) skills: CatalogSkillDto[];
}
