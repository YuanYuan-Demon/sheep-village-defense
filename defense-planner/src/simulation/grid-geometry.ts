export type GridKey = string;
export type GridPosition = [number, number];
export type Direction = 'north' | 'east' | 'south' | 'west';
export type GridBounds = {width: number, height: number};
export type Endpoint = {cell: GridKey, dir: Direction, length: number};

export const directions: Record<Direction, GridPosition> = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
// BFS tie-breaking differs between original terrain and manual boards.
export const terrainDirections = Object.values(directions);
const manualOrder: Direction[] = ['east', 'south', 'west', 'north'];
export const manualDirections = manualOrder.map((direction) => directions[direction]);

export const cellKey = (x: number, y: number): GridKey => String.fromCharCode(65 + x) + (y + 1);
export const position = (key: GridKey): GridPosition => [key.charCodeAt(0) - 65, Number(key.slice(1)) - 1];
export const distance = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(ax - bx, ay - by);
export const inside = (board: GridBounds, x: number, y: number): boolean => x >= 0 && y >= 0 && x < board.width && y < board.height;

// Preserve exact n/1000 values when moving between grid and AS3 int coordinates.
export function toSub(v: number): number {
  const n = Math.round(v * 1000);
  return v === n / 1000 ? n : Math.trunc(v * 1000);
}

// Monster.distance converts the center distance to int before subtracting
// one third of the target width. Negative distances are legal. A caller
// interested only in hits may bound the calculation. Beyond that bound
// the result is either the exact distance or Infinity.
export function bodyDistance(x: number, y: number, target: { x: number; y: number; data: { width: number } }, maximum?: number): number {
  if (maximum !== undefined) {
    const dx = x - target.x, dy = y - target.y;
    const reach = bodyReach(maximum, target.data.width);
    if (dx * dx + dy * dy > reach * reach) return Infinity;
  }
  return Math.trunc(Math.trunc(distance(x, y, target.x, target.y) * 1000) - target.data.width / 3);
}

// Each truncation in bodyDistance can shorten the edge distance by less
// than one subunit. Only discard targets beyond both allowances. Keep the
// original hypot and both integer conversions for every possible hit.
export function bodyReach(maximum: number, width: number): number {
  return (maximum + width / 3 + 2) / 1000;
}

// Tower.distance uses a fixed 700-subunit width, including for inactive towers.
export function towerDistance(x: number, y: number, tower: { x: number; y: number }): number {
  return Math.trunc(distance(x, y, tower.x, tower.y) * 1000) - 350;
}

export function faces(x: number, y: number, width: number, height: number): Direction[] {
  return (Object.keys(directions) as Direction[]).filter((direction) => {
    const [dx, dy] = directions[direction];
    return x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height;
  });
}

export function outside(endpoint: Endpoint, length = endpoint.length): GridPosition {
  const [x, y] = position(endpoint.cell);
  const [dx, dy] = directions[endpoint.dir];
  return [x + dx * length, y + dy * length];
}
