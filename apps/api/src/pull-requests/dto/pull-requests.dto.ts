import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { DiffAnchor } from '@otterflo/diff';

// The pull request page's request bodies (contracts/pull-request-review.md, "REST"). Answers are
// the shapes of lib/pull-types.ts.

const PREFER = { required: false, enum: ['app'], description: "Go through Otterflo's app after GitHub refused you as yourself (`details.appAllowed`)." } as const;
const SHA_PATTERN = /^[0-9a-f]{40}$/;

class Prefer {
  @ApiProperty(PREFER)
  @IsOptional()
  @IsIn(['app'])
  prefer?: 'app';
}

export class PullFilesQueryDto {
  @ApiProperty({ required: false, description: 'One file, whole.' })
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  path?: string;
}

export class PullTimelineQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  cursor?: string;
}

export class PullCandidatesQueryDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class PullCommentDto extends Prefer {
  @ApiProperty({ minLength: 1, maxLength: 60000 })
  @IsString()
  @Length(1, 60_000)
  body: string;

  @ApiProperty({ required: false, description: 'A line of a changed file: a new thread. Without it, a comment in the conversation.' })
  @IsOptional()
  @IsObject()
  anchor?: DiffAnchor;

  @ApiProperty({ required: false, description: 'The head commit the person saw.' })
  @IsOptional()
  @Matches(SHA_PATTERN)
  commitId?: string;
}

export class PullReplyDto extends Prefer {
  @ApiProperty({ minLength: 1, maxLength: 60000 })
  @IsString()
  @Length(1, 60_000)
  body: string;
}

export class PullResolveDto extends Prefer {
  @ApiProperty()
  @IsBoolean()
  resolved: boolean;
}

export class PullDraftDto {
  @ApiProperty()
  @IsObject()
  anchor: DiffAnchor;

  @ApiProperty()
  @Matches(SHA_PATTERN)
  commitId: string;

  @ApiProperty({ maxLength: 60000 })
  @IsString()
  @MaxLength(60_000)
  body: string;
}

export class PullReviewDto extends Prefer {
  @ApiProperty({ enum: ['COMMENT', 'APPROVE', 'REQUEST_CHANGES'] })
  @IsIn(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'])
  event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';

  @ApiProperty({ required: false, maxLength: 60000 })
  @IsOptional()
  @IsString()
  @MaxLength(60_000)
  body?: string;

  @ApiProperty()
  @Matches(SHA_PATTERN)
  commitId: string;
}

export class PullViewedDto {
  @ApiProperty()
  @IsString()
  @Length(1, 4096)
  path: string;

  @ApiProperty()
  @IsBoolean()
  viewed: boolean;

  @ApiProperty({ nullable: true, description: "The file's newSha (its oldSha when deleted)." })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  blobSha: string | null;
}

export class PullReviewersDto extends Prefer {
  @ApiProperty({ type: [String], minItems: 1, maxItems: 15 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(15)
  @IsString({ each: true })
  @MaxLength(39, { each: true })
  logins: string[];
}

export class PullUpdateDto extends Prefer {
  @ApiProperty({ required: false, minLength: 1, maxLength: 256 })
  @IsOptional()
  @IsString()
  @Length(1, 256)
  title?: string;

  @ApiProperty({ required: false, maxLength: 60000 })
  @IsOptional()
  @IsString()
  @MaxLength(60_000)
  body?: string;

  @ApiProperty({ required: false, enum: ['open', 'closed'] })
  @IsOptional()
  @IsIn(['open', 'closed'])
  state?: 'open' | 'closed';
}

export class PullRewriteDto {
  @ApiProperty({ required: false, maxLength: 500, description: '"Shorter", "Mention the migration".' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  instruction?: string;
}

export class PullMergeDto extends Prefer {
  @ApiProperty({ enum: ['squash', 'merge', 'rebase'] })
  @IsIn(['squash', 'merge', 'rebase'])
  method: 'squash' | 'merge' | 'rebase';

  @ApiProperty({ description: 'The head the person saw.' })
  @Matches(SHA_PATTERN)
  sha: string;

  @ApiProperty({ required: false, maxLength: 256 })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  commitTitle?: string;

  @ApiProperty({ required: false, maxLength: 60000 })
  @IsOptional()
  @IsString()
  @MaxLength(60_000)
  commitMessage?: string;
}

export class PullAutoMergeDto extends Prefer {
  @ApiProperty({ enum: ['squash', 'merge', 'rebase'] })
  @IsIn(['squash', 'merge', 'rebase'])
  method: 'squash' | 'merge' | 'rebase';

  @ApiProperty()
  @Matches(SHA_PATTERN)
  sha: string;
}

export class PullPreferDto extends Prefer {}

export class PullUpdateBranchDto extends Prefer {
  @ApiProperty()
  @Matches(SHA_PATTERN)
  sha: string;

  @ApiProperty({ required: false, enum: ['merge', 'rebase'], default: 'merge' })
  @IsOptional()
  @IsIn(['merge', 'rebase'])
  method?: 'merge' | 'rebase';
}

export class PullFixDto {
  @ApiProperty({ enum: ['conflicts', 'check'] })
  @IsIn(['conflicts', 'check'])
  kind: 'conflicts' | 'check';

  @ApiProperty({ required: false, description: 'The failed check, by its name.' })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  check?: string;
}
