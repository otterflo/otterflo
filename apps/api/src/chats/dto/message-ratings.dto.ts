import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { MESSAGE_RATINGS, type MessageRating } from '../lib/message-ratings.js';

/** `PUT /v1/chats/:chatId/messages/:messageId/rating` (contracts/product-api.md, "Rating an answer"). */
export class RateMessageDto {
  @ApiProperty({ enum: MESSAGE_RATINGS, description: '`up`: Good answer. `down`: Bad answer. It replaces the rating the caller gave before.' })
  @IsIn(MESSAGE_RATINGS)
  value: MessageRating;
}

export class MessageRatingDto {
  @ApiProperty({ format: 'uuid' })
  messageId: string;

  @ApiProperty({ type: String, enum: MESSAGE_RATINGS, nullable: true, description: "The caller's rating of the message now; null when they have none." })
  rating: MessageRating | null;
}
