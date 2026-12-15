import Battle, { type BattleFrame, type BattleResult, type BattleConfig } from '../src/simulation/battle.ts';
const board = { width: 3, height: 1, terrain: [[31,10,32]], cells: {} };
const config: BattleConfig = {score:1,difficulty:1,spacing:25,onEvent(e){if(e.type==='fire'){const key:string=e.tower;void key;}}};
const result: BattleResult = Battle.simulate(Battle.prepare(board), ['dahuil'], config);
const iterator = Battle.playBattle(Battle.prepare(board), ['dahuil'], config);
const next = iterator.next();
if(!next.done){const frame:BattleFrame=next.value;void frame;}
void result;
// @ts-expect-error missing required difficulty
Battle.simulate(Battle.prepare(board), [], {score:1,spacing:25});
// @ts-expect-error invalid board
Battle.prepare({});
// @ts-expect-error unknown tower
Battle.towerCost('unknown-tower',0,1);
