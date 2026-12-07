import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';
import { RESULT_KINDS } from '../../search/lib/scope.js';

/** The longest question an answer takes. */
export const MAX_QUESTION_CHARS = 500;

const KIND_LIST = new RegExp(`^(${RESULT_KINDS.join('|')})(,(${RESULT_KINDS.join('|')}))*$`);

export class AskAnswerDto {
  @ApiProperty({ example: 'When does Fernway launch?', maxLength: MAX_QUESTION_CHARS, description: 'The question, with a letter or a digit.' })
  @IsString()
  @Length(1, MAX_QUESTION_CHARS)
  q: string;

  @ApiPropertyOptional({ example: 'file,task', description: 'Sources of these kinds only: `file`, `task` or `chat`, separated by commas. Default: all.' })
  @IsOptional()
  @Matches(KIND_LIST, { message: 'kind is file, task or chat, or several separated by commas' })
  kind?: string;

  @ApiPropertyOptional({ format: 'uuid', description: "Sources in this team's folder only, and no chats." })
  @IsOptional()
  @IsUUID()
  team?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'A follow-up: an earlier answer of the caller’s, kept for 24 hours.' })
  @IsOptional()
  @IsUUID()
  parentId?: string;
}

export class AnswerChatDto {
  @ApiProperty({ format: 'uuid', description: 'The chat the answer was opened as.' })
  chatId: string;
}
