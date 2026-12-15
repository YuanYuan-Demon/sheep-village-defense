import { createProjectiles } from '../src/simulation/projectiles.ts';
import type { ProjectileTarget, ProjectileTower, ProjectileEvent } from '../src/simulation/projectiles.ts';
import type { GridBoard } from '../src/simulation/terrain.ts';
interface Wolf extends ProjectileTarget { species: string }
declare const w: Wolf;
declare const t: ProjectileTower;
declare const board: GridBoard;
const events: ProjectileEvent[] = [];
const system=createProjectiles<Wolf,ProjectileTower>({board,activeWolves:[w],attack:w=>{void w.species;},dynamic:false,traceProjectiles:true,onEvent:e=>{events.push(e);}});
system.fire(t,w);system.launchPiercing(t,w,{dx:1,dy:0,length:3});system.moveBullets(0);
// @ts-expect-error spread is numeric
system.fire(t,w,'0');
// @ts-expect-error piercing direction requires lane length
system.launchPiercing(t,w,{dx:1,dy:0});
// @ts-expect-error frame is numeric
system.movePiercingBullets('1');
// @ts-expect-error target requires combat geometry
system.fire(t,{index:0});
