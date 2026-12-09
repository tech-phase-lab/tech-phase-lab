/** How a holdings screenshot is cut before it is sent (pure, so it can be tested; the browser does the drawing).
 *
 * A normal phone screenshot is sent as one picture, longest side at most 1600 px. A tall, narrow one (a scrolling capture: 397 × 2000 in the
 * Dec 9 production read) shrank to 318 × 1600 that way, and the reading services shrink it again (Claude to a longest side of about 1568 px),
 * so its small numbers got harder to read. Such a picture is instead cut into 2–4 overlapping slices from top to bottom, each kept at its own
 * width (at most 1000 px) and at most 1500 px tall, and all slices go in the same request (one read of the day's allowance). The overlap is at
 * least 12% of a slice, so a row cut by one edge is whole in the next slice; the reader is told to return such a row once, and a row that still
 * comes back twice is kept once (lib/portfolio/parse.ts). The request stays bounded: at most 4 slices of at most 1000 × 1500 px. */
export const SINGLE_LONGEST = 1600;
export const MAX_TILES = 4;
export const TILE_MAX_WIDTH = 1000;
export const TILE_MAX_HEIGHT = 1500;
const TILE_MIN_HEIGHT = 800;
const OVERLAP = 0.12;

export type Plan = { /** Size of the scaled picture the slices are cut from. */ width: number; height: number; /** Each slice, in scaled pixels. */ tiles: { top: number; height: number }[] };

/** Tall means taller than one picture may be, and more than three times as tall as it is wide (an ordinary phone screenshot is about 2.2). */
export const isTall = (width: number, height: number) => height > SINGLE_LONGEST && height / width > 3;

export function planTiles(width: number, height: number): Plan {
  if (!(width > 0 && height > 0)) return { width: 0, height: 0, tiles: [] };
  if (!isTall(width, height)) {
    const scale = Math.min(1, SINGLE_LONGEST / Math.max(width, height));
    const h = Math.round(height * scale);
    return { width: Math.round(width * scale), height: h, tiles: [{ top: 0, height: h }] };
  }
  let scale = Math.min(1, TILE_MAX_WIDTH / width);
  let tile = Math.min(TILE_MAX_HEIGHT, Math.max(TILE_MIN_HEIGHT, Math.round(width * scale * 2)));
  const count = (h: number) => Math.ceil((h - tile * OVERLAP) / (tile * (1 - OVERLAP)));
  if (count(height * scale) > MAX_TILES) {
    tile = TILE_MAX_HEIGHT;
    const fits = MAX_TILES * tile - (MAX_TILES - 1) * tile * OVERLAP;
    if (height * scale > fits) scale = fits / height;
  }
  const w = Math.max(1, Math.round(width * scale)), h = Math.round(height * scale);
  tile = Math.min(tile, h);
  const n = Math.max(1, Math.min(MAX_TILES, count(h)));
  const step = n > 1 ? (h - tile) / (n - 1) : 0;
  return { width: w, height: h, tiles: Array.from({ length: n }, (_, i) => ({ top: Math.round(i * step), height: tile })) };
}
