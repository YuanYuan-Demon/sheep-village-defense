import B from '../src/simulation/battle.ts';
import S from '../src/evaluation/stability.ts';
import N, { type NeighborhoodEntry, type NeighborhoodContext } from '../src/optimizer/solver-neighborhoods.ts';
import E from '../src/optimizer/solver-evaluation.ts';
const board=S.loadBoard('m1'),routes=B.findRoutes(board),evaluation=E.create(board,B.maps.m1);
const entry:NeighborhoodEntry={board,routes,cost:0,quick:evaluation.inspect(board,routes)};
const ctx:NeighborhoodContext={caps:{silver:1000,gems:{}},positions:[['B2',1,1]],next:()=>.5,evaluation,canUseRoutes:r=>r.ground.every(Boolean)};
const composite=N.create({...ctx,refining:false,adaptive:false});
void composite[0].propose(entry,1);
const joint=N.create({...ctx,refining:false,adaptive:true});
for(const operator of joint)if(operator.joint)void operator.propose(entry,1,{wall:.1,tower:.1,trials:6,candidates:16});
 // @ts-expect-error invalid coordinate tuple
N.create({...ctx,refining:false,positions:[['B2',1]]});
 // @ts-expect-error candidate must carry routes and coverage
composite[0].propose({board,cost:0},1);
