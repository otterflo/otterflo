import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The side panel's sections (contracts/side-panel.md, "UI settings"). */
export class SidePanelSettingsDto {
  @ApiProperty({
    type: [String],
    example: ['favorites', 'teamspaces', 'shared', 'private', 'chats'],
    description: 'Section ids in the person’s order. Empty: the web app’s default order. A section the list doesn’t name shows at its default place.',
  })
  order: string[];

  @ApiProperty({ type: [String], example: ['shared'], description: 'Collapsed sections. Empty: every section open.' })
  collapsed: string[];
}

/** Where the chat sits beside an open file, and how wide the file's column is. */
export class LayoutSettingsDto {
  @ApiProperty({ enum: ['center', 'right'], description: '`center`: the chat in the middle, the file on the right. `right`: the file in the middle, the chat on the right.' })
  chatSide: 'center' | 'right';

  @ApiProperty({ type: Number, nullable: true, description: 'Pixels, 240 to 1600: the width of the column holding the file. Null: the web app’s default.' })
  filePanelWidth: number | null;
}

/** A person's UI settings in a workspace: every field, defaults filled in. */
export class UiSettingsDto {
  @ApiProperty({ type: SidePanelSettingsDto })
  sidePanel: SidePanelSettingsDto;

  @ApiProperty({ type: LayoutSettingsDto })
  layout: LayoutSettingsDto;

  @ApiProperty({ type: String, nullable: true, description: 'When they last changed it; null: never.' })
  updatedAt: string | null;
}

class SidePanelPatchDto {
  @ApiPropertyOptional({ type: [String], nullable: true, description: 'Replaces the order whole; null: the default order. At most 64 ids, no repeats, each `^[a-z][a-z0-9-]*$`, 1 to 40 characters.' })
  order?: string[] | null;

  @ApiPropertyOptional({ type: [String], nullable: true, description: 'Replaces the collapsed list whole; null: every section open.' })
  collapsed?: string[] | null;
}

class LayoutPatchDto {
  @ApiPropertyOptional({ enum: ['center', 'right'], nullable: true, description: 'Null: the default, `center`.' })
  chatSide?: 'center' | 'right' | null;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'A whole number from 240 to 1600; null: the default.' })
  filePanelWidth?: number | null;
}

/**
 * A PATCH body: only what changes. A field given replaces its value; `null` puts a field, or a
 * whole group, back to its default. Unknown fields are refused. (Checked by lib/ui-settings.ts.)
 */
export class UpdateUiSettingsDto {
  @ApiPropertyOptional({ type: SidePanelPatchDto, nullable: true })
  sidePanel?: SidePanelPatchDto | null;

  @ApiPropertyOptional({ type: LayoutPatchDto, nullable: true })
  layout?: LayoutPatchDto | null;
}
