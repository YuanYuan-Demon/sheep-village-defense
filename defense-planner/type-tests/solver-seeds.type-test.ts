import B from '../src/simulation/battle.ts';
import Stability from '../src/evaluation/stability.ts';
import Evaluation from '../src/optimizer/solver-evaluation.ts';
import Seeds, { type SeedCaps, type SeedContext } from '../src/optimizer/solver-seeds.ts';
const board=Stability.loadBoard('m1'), caps:SeedCaps={silver:1000,gems:{}};
const context:SeedContext={evaluation:Evaluation.create(board,B.maps.m1),positions:[['B2',1,1]],next:()=>.5,canUseRoutes:r=>r.ground.every(Boolean),topologySeeds:[]};
const candidates:AsyncGenerator<Parameters<typeof Seeds.generate>[0]>=Seeds.generate(board,caps,context);
void candidates;
// @ts-expect-error seed generator requires a numeric silver cap
Seeds.generate(board,{silver:'100',gems:{}},context);
// @ts-expect-error each position is a key and numeric coordinate pair
Seeds.generate(board,caps,{...context,positions:[['B2',1]]});
