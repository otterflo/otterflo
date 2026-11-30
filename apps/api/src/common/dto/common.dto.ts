import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

/** Trims string input before validation. */
export const Trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

class ErrorDetail {
  @ApiProperty({
    enum: ['unauthorized', 'forbidden', 'not_found', 'invalid', 'conflict', 'last_owner', 'storage_unavailable', 'rate_limited', 'invalid_grant', 'internal'],
    example: 'not_found',
  })
  code: string;

  @ApiProperty({ example: 'Workspace not found.' })
  message: string;
}

/** `{ "error": { "code", "message" } }`. */
export class ErrorResponse {
  @ApiProperty({ type: ErrorDetail })
  error: ErrorDetail;
}
