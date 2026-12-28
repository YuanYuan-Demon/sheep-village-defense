import { cellKey, position, faces } from '../src/simulation/grid-geometry.ts';
import { canBuild } from '../src/simulation/terrain.ts';
import { helpers, isTowerType } from './plan-state.ts';
import type { Plan } from './plan-state.ts';
import type { GridKey, Endpoint } from '../src/simulation/grid-geometry.ts';
export type BoardTool = 'select' | 'wall' | 'build' | 'erase' | 'entry' | 'exit';

// Mutate only on a successful editor operation, never on a rejected placement.
export function applyCellTool(board: Plan, key: GridKey, tool: BoardTool, building = ''): string {
  if (tool === 'wall' || tool === 'build') {
    if (!canBuild(board, ...position(key))) return '此格无法建造。';
    if (board.cells[key]) return '此格已有设施，请先清除或使用选格修改。';
    if (tool === 'wall') board.cells[key] = { type: 'wall' };
    else if (isTowerType(building)) board.cells[key] = { type: building, level: 1, gem: '' };
    else return '此设施尚不支持。';
  } else if (tool === 'erase') {
    delete board.cells[key];
  } else if (tool === 'entry' || tool === 'exit') {
    if (board.terrain) return '固定地形的出入口不可修改。';
    const end = board[tool];
    const other = tool === 'entry' ? board.exit : board.entry;
    const available = faces(...position(key), board.width, board.height);
    if (!available.length || board.cells[key] || board.barrierCells?.includes(key) || other.cell === key)
      return '请选择棋盘边缘的空格，出入口须分开。';
    end.cell = key;
    if (!available.includes(end.dir)) end.dir = available[0];
  }
  return '';
}
export function resizeManualBoard(board: Plan, width: number, height: number): string {
  if (board.terrain) return '固定地形的尺寸不可修改。';
  if (board.barrierCells?.some(key => !helpers.contains(key, width, height))) return '缩小后固定障碍物会出界。';
  if ([...Object.keys(board.cells), ...Object.keys(board.baseline)].some(key => !helpers.contains(key, width, height)))
    return '缩小后部分当前设施或底阵设施会出界。请先移除出界设施并更新底阵。';
  function move(end: Endpoint): Endpoint {
    const [x, y] = position(end.cell);
    const nextX = end.dir === 'east' ? width - 1 : Math.min(width - 1, x);
    const nextY = end.dir === 'south' ? height - 1 : Math.min(height - 1, y);
    return { ...end, cell: cellKey(nextX, nextY) };
  }
  const entry = move(board.entry), exit = move(board.exit);
  if (entry.cell === exit.cell || board.cells[entry.cell] || board.cells[exit.cell]
      || board.barrierCells?.includes(entry.cell) || board.barrierCells?.includes(exit.cell))
    return '调整后出入口会相撞或被挡住。请先移动出入口。';
  Object.assign(board, { width, height, entry, exit });
  return '';
}
