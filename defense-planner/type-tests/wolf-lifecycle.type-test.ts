import { createWolfLifecycle } from '../src/simulation/wolf-lifecycle.ts';
import type { LifecycleWolf, LifecycleEvent, CloudTower } from '../src/simulation/wolf-lifecycle.ts';
interface Wolf extends LifecycleWolf<Wolf> { species: string }
declare const w: Wolf;
declare const tower: CloudTower;
const events: LifecycleEvent[] = [];
const life = createWolfLifecycle<Wolf>({cloudTargets:[tower],paths:null,removeAlive:()=>{},recordDefeat:w=>{void w.species;},spawnReborn:w=>{void w.species;},onEvent:e=>{events.push(e);}});
life.die(w,5);
life.sealTower(tower,w,5,.5);
life.settleDeaths(10);
const deadline: number | undefined = life.dying[0]?.reviveAt;
void deadline;
// @ts-expect-error frame is numeric
life.die(w,'5');
// @ts-expect-error duration is numeric
life.sealTower(tower,w,5,'0.5');
// @ts-expect-error queue is owned by the lifecycle instance
life.dying.push({wolf:w,burstAt:0,rebornAt:0,reviveAt:0});
// @ts-expect-error missing wolf state
life.discardClone({index:0},5);
