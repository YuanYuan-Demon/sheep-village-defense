import { createSearchController } from '../web/search-controller.ts';
import type { BoardBounds } from '../web/boss-playback.ts';
declare const controller:ReturnType<typeof createSearchController>;
void controller.run('economy');
const bounds:BoardBounds={left:0,top:0,cols:7,rows:8};
void bounds;
// @ts-expect-error unknown search mode
controller.run('unknown');
// @ts-expect-error bounds require row count
const invalid:BoardBounds={left:0,top:0,cols:7};

import { boardBounds, renderRoutes } from '../web/board-view.ts';
import type { Plan } from '../web/plan-state.ts';
declare const plan: Plan;
declare const svg: SVGElement;
renderRoutes(svg, [[[0, 0], [1, 0]]], boardBounds(plan));
// @ts-expect-error route coordinates are numeric pairs
renderRoutes(svg, [[['A1', 0]]], bounds);
// @ts-expect-error incomplete plan is not a board
boardBounds({ width: 7, height: 8 });
