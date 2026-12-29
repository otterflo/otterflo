/*
 * Where the pictures on the wall of designs stand: in columns of one width, each picture as high as
 * its own shape, the newest first and always in the shortest column. A tile that was on the screen
 * keeps its column and its height, whatever comes to be known about it or about those below it, so
 * nothing moves under the person's eyes. Plain, for the tests.
 */

export interface WallTile {
  id: string;
  /** How high its picture is for its width. Null until somebody knows: then as high as wide. */
  ratio: number | null;
  /** Asks for two columns, which only the first tile gets, and only beside a third one. */
  wide?: boolean;
}

/** How a tile was laid. */
export interface Laid {
  column: number;
  ratio: number;
  wide: boolean;
}

export interface WallPlace extends Laid {
  id: string;
  x: number;
  y: number;
  width: number;
  /** The picture's. Its name stands under it. */
  height: number;
}

export interface WallLayout {
  columns: number;
  height: number;
  /** In the order of the tiles, so each is at least as far down as the one before it. */
  places: WallPlace[];
}

/** The room between two columns. */
export const WALL_GAP = 20;
const LEAST_WIDTH = 204;
/** A picture's name and where it is, under it. */
const WORDS = 46;
const BELOW = 24;
/** A longer picture is cut at its end, a flatter one has room around it. */
const FLATTEST = 0.4;
const LONGEST = 1.6;

/** How many columns stand side by side in `width`. */
export const wallColumns = (width: number): number => Math.max(1, Math.floor((width + WALL_GAP) / (LEAST_WIDTH + WALL_GAP)));

const NOTHING: ReadonlyMap<string, Laid> = new Map();

/** `laid` are the tiles that keep their place, by id. */
export function wallLayout(tiles: readonly WallTile[], width: number, laid: ReadonlyMap<string, Laid> = NOTHING): WallLayout {
  const columns = wallColumns(width);
  const one = Math.max(0, Math.floor((width - (columns - 1) * WALL_GAP) / columns));
  const ends = Array.from({ length: columns }, () => 0);
  const places = tiles.map((tile, index): WallPlace => {
    const before = laid.get(tile.id);
    const wide = before ? before.wide : Boolean(tile.wide) && index === 0 && columns >= 3;
    const column = before && before.column < columns ? before.column : ends.indexOf(Math.min(...ends));
    const ratio = before?.ratio ?? Math.min(LONGEST, Math.max(FLATTEST, tile.ratio ?? 1));
    const y = ends[column]!;
    const height = wide ? one : Math.round(one * ratio);
    for (let at = column; at <= column + Number(wide); at++) ends[at] = y + height + WORDS + BELOW;
    return { id: tile.id, column, ratio, wide, x: column * (one + WALL_GAP), y, width: wide ? 2 * one + WALL_GAP : one, height };
  });
  return { columns, places, height: Math.max(0, ...ends) - (places.length ? BELOW : 0) };
}
