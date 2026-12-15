import { createTowerCombat, targetRange, piercingGridDistance } from '../src/simulation/tower-combat.ts';
import type { CombatTarget, CombatTower, TowerCombatEvent } from '../src/simulation/tower-combat.ts';
interface Wolf extends CombatTarget { species: string }
declare const w: Wolf;
declare const t: CombatTower<Wolf>;
const events: TowerCombatEvent[] = [];
const combat = createTowerCombat<Wolf,CombatTower<Wolf>>({activeWolves:[w],activeTowers:[t],attack:w=>{void w.species;},fire:()=>{},launchPiercing:()=>{},roll:()=>false,decaySlowf:()=>{},onEvent:e=>{events.push(e);}});
combat.fireTowers(0);
const range: number = targetRange(t,w,0);
void range;
// @ts-expect-error frame is numeric
combat.fireTowers('0');
// @ts-expect-error target needs coordinates and combat eligibility
targetRange(t,{index:0},0);
// @ts-expect-error selected index is numeric
combat.focusWolf(w,0);
// @ts-expect-error a tower must have targeting attributes
piercingGridDistance({},w,0);
