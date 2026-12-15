// @ts-check

/** @typedef {string} GridKey */
/** @typedef {[number, number]} GridPosition */
/** @typedef {'north' | 'east' | 'south' | 'west'} Direction */
/** @typedef {{width: number, height: number}} GridBounds */
/** @typedef {{cell: GridKey, dir: Direction, length: number}} Endpoint */

/** @type {Record<Direction, GridPosition>} */
export const directions = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
// BFS tie-breaking differs between original terrain and manual boards.
export const terrainDirections = Object.values(directions);
/** @type {Direction[]} */
const manualOrder = ['east', 'south', 'west', 'north'];
export const manualDirections = manualOrder.map((direction) => directions[direction]);

/** @param {number} x @param {number} y @returns {GridKey} */
export const cellKey = (x, y) => String.fromCharCode(65 + x) + (y + 1);
/** @param {GridKey} key @returns {GridPosition} */
export const position = (key) => [key.charCodeAt(0) - 65, Number(key.slice(1)) - 1];
/** @param {number} ax @param {number} ay @param {number} bx @param {number} by @returns {number} */
export const distance = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
/** @param {GridBounds} board @param {number} x @param {number} y @returns {boolean} */
export const inside = (board, x, y) => x >= 0 && y >= 0 && x < board.width && y < board.height;

/** @param {number} x @param {number} y @param {number} width @param {number} height @returns {Direction[]} */
export function faces(x, y, width, height) {
  return (/** @type {Direction[]} */ (Object.keys(directions))).filter((direction) => {
    const [dx, dy] = directions[direction];
    return x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height;
  });
}

/** @param {Endpoint} endpoint @param {number} [length] @returns {GridPosition} */
export function outside(endpoint, length = endpoint.length) {
  const [x, y] = position(endpoint.cell);
  const [dx, dy] = directions[endpoint.dir];
  return [x + dx * length, y + dy * length];
}
