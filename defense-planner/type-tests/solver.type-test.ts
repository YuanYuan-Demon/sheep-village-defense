import L from '../src/optimizer/solver.ts';
import { defenseObjective } from '../src/evaluation/defense-objective.ts';
const state=L.trainingState({cost:10,signature:'a',training:{wins:2,waves:3}},.9,100,defenseObjective,false,false);
const key: number[]=state.key;
void key;void L.compareTrainingStates(state,state);
// @ts-expect-error statistics have numeric win count
L.trainingState({cost:10,training:{wins:'2',waves:3}},.9,100,defenseObjective,false,false);
// @ts-expect-error cost is required
L.trainingState({training:{wins:2,waves:3}},.9,100,defenseObjective,false,false);
