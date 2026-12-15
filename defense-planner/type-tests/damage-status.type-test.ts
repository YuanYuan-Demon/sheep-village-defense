import { createDamageSystem, addShield, frostSlow } from '../src/simulation/damage-status.ts';
import type { DamageWolf, DamageTower, DamageEvent, CastingState } from '../src/simulation/damage-status.ts';
interface Wolf extends DamageWolf<Wolf>, CastingState { species: string }
declare const wolves: Wolf[];
declare const tower: DamageTower;
const events: DamageEvent[] = [];
const damage = createDamageSystem<Wolf>({activeWolves:wolves, roll: p=>p>=1, die: w=>{void w.species;}, interrupt:()=>{},locate:()=>{},paths:null,onEvent:e=>{events.push(e);}});
damage.attack(wolves[0],3,0,tower);
addShield(wolves[0],.5,25,0);
const slow: number = frostSlow(wolves[0]);
void slow;
// @ts-expect-error damage is numeric
damage.attack(wolves[0],'3',0,tower);
// @ts-expect-error resistance data is required
frostSlow({burn:-5});
// @ts-expect-error frame is numeric
damage.settleWolfStatuses(wolves[0],'5',true,false);
// @ts-expect-error shield reduction is numeric
addShield(wolves[0],'0.5',25,0);
