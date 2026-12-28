import type { GridPosition } from './grid-geometry.ts';
import type { GridBoard } from './terrain.ts';
import { terrainAt } from './terrain.ts';
import { toFrames } from './simulation-math.ts';

export type PathShift = { dx: number; dy: number; frames: number; reason: string };
type PositionState = { x?: number; y?: number; subX?: number; subY?: number; invincible?: boolean };
type Unit = PositionState & { x: number; y: number; bottom: number; shift?: PathShift | null };

// Preserve exact n/1000 values when moving between grid and AS3 int coordinates.
export function toSub(v: number): number {
  const n = Math.round(v * 1000);
  return v === n / 1000 ? n : Math.trunc(v * 1000);
}

// Monster.addShiftEvent combines the remaining vector, not the original one.
export function addShift(wolf: Pick<Unit, 'shift'>, dx: number, dy: number, frames: number, reason: string) {
  const shift = wolf.shift ??= { dx: 0, dy: 0, frames: 0, reason };
  shift.dx += dx;
  shift.dy += dy;
  shift.frames = Math.max(shift.frames, frames);
}

// Both planners use the same displacement. They resume their own routes only
// after checkShift finishes. Terrain uses sub-grid units, manual boards use cells.
export function createShiftMotion(board: GridBoard, legal: (x: number, y: number, flying: boolean) => boolean) {
  const scale = board.terrain ? 1000 : 1;
  const coordinate = (v: number) => board.terrain ? toSub(v) : v;

  function setSubPosition(wolf: PositionState, x: number, y: number) {
    wolf.subX = Math.trunc(x); wolf.subY = Math.trunc(y);
    wolf.x = wolf.subX / 1000; wolf.y = wolf.subY / 1000;
    wolf.invincible = terrainAt(board, Math.round(wolf.x), Math.round(wolf.y)) === 21;
  }

  function setPosition(wolf: PositionState, x: number, y: number) {
    if (board.terrain) return setSubPosition(wolf, toSub(x), toSub(y));
    wolf.x = x; wolf.y = y;
    wolf.invincible = terrainAt(board, Math.round(x), Math.round(y)) === 21;
  }

  // Monster.getShiftSubPos retries from the same origin at half distance.
  function target(wolf: Unit, dx: number, dy: number, ox: number, oy: number): GridPosition | null {
    for (let factor = 1; factor >= .25; factor /= 2) {
      const x = Math.max(0, Math.min((board.width - 1) * scale, ox + dx * factor));
      const y = Math.max(0, Math.min((board.height - 1) * scale, oy + dy * factor));
      const column = Math.round(board.terrain ? Math.trunc(x) / scale : x);
      const row = Math.round(board.terrain ? Math.trunc(y) / scale : y);
      if (legal(column, row, wolf.bottom > 0)) return [x, y];
    }
    return null;
  }

  function offset(wolf: Unit, dx: number, dy: number, origin: GridPosition = [wolf.x, wolf.y]): GridPosition | null {
    const next = target(wolf, dx * scale, dy * scale, coordinate(origin[0]), coordinate(origin[1]));
    return board.terrain && next ? [Math.trunc(next[0]) / scale, Math.trunc(next[1]) / scale] : next;
  }

  function knockback(wolf: Unit, angle: number, amount: number): boolean {
    const x = coordinate(wolf.x), y = coordinate(wolf.y);
    const next = target(wolf, Math.cos(angle) * amount * scale, Math.sin(angle) * amount * scale, x, y);
    if (!next) return false;
    addShift(wolf, next[0] - x, next[1] - y, toFrames(.2), 'knockback');
    return true;
  }

  function advanceShift(wolf: Unit, shift: PathShift): boolean {
    const dx = shift.dx / shift.frames, dy = shift.dy / shift.frames;
    const x = coordinate(wolf.x), y = coordinate(wolf.y);
    const check = legal(Math.round(wolf.x), Math.round(wolf.y), false);
    // Position.gridToVector accepts integers. On a blocked cell the original
    // instead applies the unrounded vector directly (e.g. jostling off a tower).
    let next: GridPosition | null;
    if (board.terrain) {
      const ix = Math.trunc(dx), iy = Math.trunc(dy);
      const angle = Math.atan2(iy, ix), len = Math.sqrt(ix * ix + iy * iy);
      next = check ? target(wolf, Math.cos(angle) * len, Math.sin(angle) * len, x, y) : [x + dx, y + dy];
      if (next) setSubPosition(wolf, ...next);
    } else {
      next = check ? offset(wolf, Math.trunc(dx * 1000) / 1000, Math.trunc(dy * 1000) / 1000) : [x + dx, y + dy];
      if (next) setPosition(wolf, ...next);
    }
    shift.dx -= dx;
    shift.dy -= dy;
    return !next || --shift.frames === 0;
  }

  return { knockback, advanceShift, offset, setPosition, setSubPosition };
}
