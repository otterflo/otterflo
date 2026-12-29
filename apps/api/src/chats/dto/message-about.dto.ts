import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { oneLine } from '../../common/lib/quoted-text.js';
import { MAX_ABOUT_ID, MAX_ABOUT_LABEL, MAX_ABOUT_PARTS, MAX_ABOUT_TEXT, MESSAGE_ABOUT_KINDS, type MessageAboutInput, type MessageAboutKind } from '../lib/message-about.js';

/** A chip's words on one line: a passage's line breaks and tabs are spaces, spaces in a row are one. */
const OneLine = () => Transform(({ value }) => (typeof value === 'string' ? oneLine(value).replace(/\s+/g, ' ').trim() : value));

const PART_ID = /^[^\s\p{Cc}]+$/u;
const MAX_VERSION = 2_147_483_647;

/** What a part is in: its artboard, its heading, its file. */
export class AboutWithinDto {
  @ApiPropertyOptional({ example: 'artboard-1', maxLength: 100 })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @Matches(PART_ID, { message: 'id must not have spaces' })
  id?: string;

  @ApiPropertyOptional({ example: 'February', maxLength: MAX_ABOUT_LABEL })
  @IsOptional()
  @OneLine()
  @IsString()
  @MaxLength(MAX_ABOUT_LABEL)
  label?: string;
}

/** A part of the thing its sender pointed at: a line, a layer, a row (contracts/product-api.md, "What a message is about"). */
export class AboutPartDto {
  @ApiProperty({ example: 'line', description: "What it is, in the page's word: `line`, `passage`, `layer`, `artboard`, `row`, `step`, `check`…" })
  @IsString()
  @Matches(/^[a-z][a-z0-9-]{0,31}$/, { message: 'kind must be a word such as line or layer' })
  kind: string;

  @ApiProperty({ example: 'Exports people can schedule', maxLength: MAX_ABOUT_LABEL, description: 'The words on the chip, one line.' })
  @OneLine()
  @IsString()
  @Length(1, MAX_ABOUT_LABEL)
  label: string;

  @ApiPropertyOptional({ example: 'layer-7', maxLength: 100, description: "What the agent's tools take for it. No spaces." })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  @Matches(PART_ID, { message: 'id must not have spaces' })
  id?: string;

  @ApiPropertyOptional({ type: AboutWithinDto, description: 'What it is in: its artboard, its heading, its file.' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AboutWithinDto)
  in?: AboutWithinDto;

  @ApiPropertyOptional({ example: 'line 14 to 20', maxLength: MAX_ABOUT_LABEL, description: 'Where it is, one line.' })
  @IsOptional()
  @OneLine()
  @IsString()
  @MaxLength(MAX_ABOUT_LABEL)
  place?: string;

  @ApiPropertyOptional({ example: 'Exports people can schedule, by Drew', maxLength: MAX_ABOUT_TEXT, description: 'What stands there now, quoted.' })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_ABOUT_TEXT)
  text?: string;

  @ApiPropertyOptional({ example: 12, description: "The file's version they were looking at." })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  version?: number;

  @ApiPropertyOptional({ example: 11, description: 'For a change: the version before it.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  fromVersion?: number;
}

/** What a message is about: the thing its sender had in view, or the part of it they pointed at. */
export class MessageAboutInputDto implements MessageAboutInput {
  @ApiProperty({
    enum: MESSAGE_ABOUT_KINDS,
    description:
      '`node`: a file or folder. `task`: by its ID. `project`, `routine`, `chat`: by id. `account`: a connected account. `database`: a data source, and `table`: a table of one. ' +
      "`repo`: a repository's folder (its mount), and `pull` and `branch`: a pull request and an agent's branch of one. `approval`: a card that waits for you.",
  })
  @IsIn(MESSAGE_ABOUT_KINDS, { message: `kind must be one of: ${MESSAGE_ABOUT_KINDS.join(', ')}` })
  kind: MessageAboutKind;

  @ApiProperty({
    example: 'MKT-12',
    maxLength: MAX_ABOUT_ID,
    description: "Its id. A task's readable ID (`MKT-12`), a table's `<source id>/<schema>.<table>`, a pull request's `<mount id>/<number>`; the thing's own id for every other kind. You must be able to open it (400 otherwise).",
  })
  @IsString()
  @Length(1, MAX_ABOUT_ID)
  @Matches(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u, { message: 'id must not have control characters' })
  id: string;

  @ApiPropertyOptional({ type: AboutPartDto, isArray: true, maxItems: MAX_ABOUT_PARTS, description: 'What was pointed at in it.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ABOUT_PARTS)
  // A list in the list would pass as a part with nothing in it.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => AboutPartDto)
  parts?: AboutPartDto[];
}

/** What a message is about, as its reader sees it: `{ kind, id, name, nodeId, parts }`, or `{ hidden: true }` and nothing else. */
export class MessageAboutDto {
  @ApiPropertyOptional({ enum: MESSAGE_ABOUT_KINDS })
  kind?: MessageAboutKind;

  @ApiPropertyOptional({ example: 'MKT-12' })
  id?: string;

  @ApiPropertyOptional({ example: 'Fix the signup form', description: "The thing's name when the message was sent." })
  name?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: "The file or folder it is, or that is behind it (a task's file, a project's folder), which is among the message's `attachments`. Null when there is none.",
  })
  nodeId?: string | null;

  @ApiPropertyOptional({ type: AboutPartDto, isArray: true, description: 'What was pointed at in it; empty when it is about the whole thing.' })
  parts?: AboutPartDto[];

  @ApiPropertyOptional({ enum: [true], description: "Set, alone, when the caller can't open the thing now: not what it is, nor its name." })
  hidden?: true;
}
