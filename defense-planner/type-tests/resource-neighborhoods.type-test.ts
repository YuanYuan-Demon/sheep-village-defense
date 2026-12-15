import Stability from '../src/evaluation/stability.ts';
import { budgetVariants, remainingGems, towerEntries, levelOne } from '../src/optimizer/resource-neighborhoods.ts';
const board=Stability.loadBoard('m1');
const towers=towerEntries(board);
const candidates=budgetVariants({board,cost:10},{silver:100});
void candidates;void towers;void remainingGems(board,{gems:{hong1:1}});
// @ts-expect-error wall is not a tower type
levelOne('wall');
// @ts-expect-error a budget candidate requires known cost
budgetVariants({board},{silver:100});
