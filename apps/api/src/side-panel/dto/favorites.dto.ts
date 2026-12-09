import { ApiProperty } from '@nestjs/swagger';

/** Where a starred node is now. */
export class FavoriteNodeDto {
  @ApiProperty()
  rootId: string;

  @ApiProperty({ example: '/Hearth & Co./projects/Holiday drop' })
  path: string;

  @ApiProperty({ enum: ['file', 'folder'] })
  nodeKind: 'file' | 'folder';

  @ApiProperty({ type: String, nullable: true })
  mediaType: string | null;
}

/** The team whose folder holds a favorite. */
export class FavoriteTeamspaceDto {
  @ApiProperty()
  teamId: string;

  @ApiProperty({ example: 'Hearth & Co.' })
  name: string;

  @ApiProperty({ example: 'red' })
  color: string;

  @ApiProperty({ example: 'people' })
  icon: string;
}

/** Something the person starred (contracts/side-panel.md, "Favorite"). */
export class FavoriteDto {
  @ApiProperty({ enum: ['node', 'chat', 'routine'], description: '`node`: a file, a folder, a project, a task or a design.' })
  kind: 'node' | 'chat' | 'routine';

  @ApiProperty({ description: 'The node’s, chat’s or routine’s id.' })
  id: string;

  @ApiProperty({ example: 'Holiday drop', description: 'What it is called now: a node’s name, a chat’s title ("New chat" without one), a routine’s name.' })
  name: string;

  @ApiProperty({ type: FavoriteNodeDto, nullable: true, description: 'Nodes only: where it is now.' })
  node: FavoriteNodeDto | null;

  @ApiProperty({ type: FavoriteTeamspaceDto, nullable: true, description: 'The team whose folder holds it; null for a chat and for the person’s My files.' })
  teamspace: FavoriteTeamspaceDto | null;

  @ApiProperty({ description: 'In the person’s own My files.' })
  private: boolean;

  @ApiProperty()
  starredAt: string;
}

export class FavoritesDto {
  @ApiProperty({ type: [FavoriteDto], description: 'In the person’s order; only items they can open now.' })
  items: FavoriteDto[];
}

/** `{ kind, id }`: what to star. */
export class StarFavoriteDto {
  @ApiProperty({ enum: ['node', 'chat', 'routine'] })
  kind: 'node' | 'chat' | 'routine';

  @ApiProperty({ description: 'A UUID: the node’s, chat’s or routine’s id.' })
  id: string;
}

/** `{ before }`: the favorite to move in front of, or null for the end. */
export class MoveFavoriteDto {
  @ApiProperty({ type: StarFavoriteDto, nullable: true })
  before: StarFavoriteDto | null;
}
