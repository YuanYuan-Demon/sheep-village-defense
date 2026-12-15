import type { BattleBoard, BattleConfig, BattleEvent, BattleWolf, BattleResult, BattleSlot, DynamicBattleWolf, BattleTower } from '../src/simulation/battle-contracts.ts';
import type { LifecycleWolf } from '../src/simulation/wolf-lifecycle.ts';
import type { ProjectileTarget } from '../src/simulation/projectiles.ts';
import { hasProgress, progressSnapshot } from '../src/simulation/battle-progress.ts';
import { pathFromPoint, landingCells } from '../src/simulation/battle-path-helpers.ts';
import type { RouteLayer } from '../src/simulation/route-graph.ts';
declare const wolf: BattleWolf;
declare const dynamic: DynamicBattleWolf;
declare const tower: BattleTower;
declare const board: BattleBoard;
declare const layer: RouteLayer;
declare const result: BattleResult;
const life: LifecycleWolf<BattleWolf> = wolf;
const target: ProjectileTarget = wolf;
const config: BattleConfig = {score:1,difficulty:1,spacing:25,pathMode:'dynamic',onEvent(e:BattleEvent){if(e.type==='damage'){const hp:number=e.hp;void hp;}}};
const slots: BattleSlot[] = [wolf,{hp:0},dynamic];
const snap=progressSnapshot(slots,true,{spawned:3,defeated:0,leaks:1});
void hasProgress(snap,snap);void pathFromPoint(board,layer,0,0);void landingCells(board,1,5);
void life;void target;void tower;void config;void result;
// @ts-expect-error an absent route slot cannot be a combat actor
const absent: BattleWolf = {hp:0};
// @ts-expect-error a normal wolf may lack initialized dynamic path state
const pathWolf: DynamicBattleWolf = wolf;
// @ts-expect-error malformed event config
const invalid: BattleConfig = {...config,pathMode:'bad'};
// @ts-expect-error the result cannot be reduced to leakage alone
const incomplete: BattleResult = {leaks:0};
