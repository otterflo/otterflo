import { ApiProperty } from '@nestjs/swagger';

export class DeviceDto {
  @ApiProperty({
    example: 'Chrome on macOS',
    description: 'From its user agent; "the Otterflo app on Priya\'s Mac" for a session made by desktop sign-in.',
  })
  name: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When one of its sessions was last refreshed or signed in, to within a day (sessions refresh once a day).',
  })
  lastActiveAt: Date;

  @ApiProperty({ description: 'The device this request came from.' })
  current: boolean;
}

/** GET /v1/me/devices: where the person is signed in. */
export class DevicesDto {
  @ApiProperty({ example: 2, description: 'How many devices, this one included.' })
  count: number;

  @ApiProperty({ type: DeviceDto, isArray: true, description: 'This device first, then the most recently active.' })
  devices: DeviceDto[];
}
