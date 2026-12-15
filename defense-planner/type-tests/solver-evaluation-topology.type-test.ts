import Battle from '../src/simulation/battle.ts';
import Stability from '../src/evaluation/stability.ts';
import Topology from '../src/optimizer/solver-topology.ts';
import Evaluation, { type QuickInspection, type FiringPath } from '../src/optimizer/solver-evaluation.ts';
const board=Stability.loadBoard('m1');
const routes=Battle.findRoutes(board);
const cuts:Promise<string[][]>=Topology.cuts(board,4,()=>.5,r=>r.ground.every(Boolean));
const evaluation=Evaluation.create(board,Battle.maps.m1);
const quick:QuickInspection=evaluation.inspect(board,routes);
const paths:FiringPath[]=evaluation.paths(board,routes);
const tower=Evaluation.towerGeometry(board,'shaota',1,1);
const distance:number=evaluation.exposure(tower,paths[0]);
void cuts;void quick;void distance;
// @ts-expect-error budget must be numeric
Topology.cuts(board,'4',()=>.5,()=>true);
// @ts-expect-error geometry requires an actual tower species
Evaluation.towerGeometry(board,'wall',1,1);
// @ts-expect-error the firing path cannot be replaced with raw route coordinates
evaluation.exposure(tower,[[0,0],[1,0]]);
// @ts-expect-error route and field caches accept a route set
evaluation.fields(board,[]);
