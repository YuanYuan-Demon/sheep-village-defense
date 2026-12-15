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
