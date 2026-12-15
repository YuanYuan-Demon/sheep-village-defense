import { stats, addResult, confidence } from '../src/evaluation/evaluation-stats.ts';
import { loadBoard, validateCandidate } from '../src/evaluation/board-constraints.ts';
import { prepareTraceReview, prepareReview } from '../src/evaluation/formal-review.ts';
import { defenseObjective, compareCandidates } from '../src/evaluation/defense-objective.ts';
const board=loadBoard('m1'), s=stats();
addResult(s,{leaks:0,pending:0,leakHP:0,minMargin:1});
const interval: [number,number]=confidence(s);
const report=prepareReview(board,{samples:2});
void report;void interval;void validateCandidate(board,{silver:10},()=>true);
void prepareTraceReview(board,'ordinary',2);
void compareCandidates({modes:[s,null,null],cost:1},{modes:[s,null,null],cost:2},1);
void defenseObjective([s,null,null],1);
// @ts-expect-error invalid family
prepareTraceReview(board,'unknown',2);
// @ts-expect-error required silver cap
validateCandidate(board,{},()=>true);
// @ts-expect-error invalid stat result
addResult(s,{wins:1});
// @ts-expect-error objective expects numeric win count
defenseObjective([{waves:3,wins:'3'}],1);
