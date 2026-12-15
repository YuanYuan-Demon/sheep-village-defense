import { budget, towerCost, gemEffects, prepareTowerRoster, inAura } from '../src/simulation/tower-attributes.ts';
import type { Buildings, Budget, TowerBoard } from '../src/simulation/tower-attributes.ts';
const cells: Buildings = { A1: { type: 'shaota', level: 2, gem: 'lv2' }, B1: { type: 'wall' }, C1: { type: 'panlong' } };
const cost: Budget = budget(cells);
const b: TowerBoard = { width: 3, height: 1, terrain: [[10,10,10]], cells };
const damage: number = prepareTowerRoster(b).roster[0].damage;
const chance: number = gemEffects('shaota', 1, 'hong1').fearChance;
void [cost,damage,chance];
// @ts-expect-error unknown tower
towerCost('wall',0,1);
// @ts-expect-error tower level required
budget({A1:{type:'shaota'}});
// @ts-expect-error tile code must be numeric
gemEffects('shaota',1,'lv2','60');
// @ts-expect-error unknown aura
inAura({kind:'speed',range:2},0,0,1,0);
