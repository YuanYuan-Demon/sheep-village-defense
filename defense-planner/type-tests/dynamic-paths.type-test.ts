import { dynamicPaths } from '../src/simulation/dynamic-paths.ts';
import type { DynamicBoard, DynamicPathEvent, DynamicWolf, PathPlanUnit } from '../src/simulation/dynamic-paths.ts';
const board: DynamicBoard = {width:3,height:1,terrain:[[31,10,32]],cells:{}};
const events: DynamicPathEvent[] = [];
const paths = dynamicPaths(board, e=>{events.push(e)}, 1);
const spawn: PathPlanUnit = { index:0,data:{charm:-20},flying:false,entrance:0,route:null };
paths.plan(spawn,0,'spawn');
declare const active: DynamicWolf;
const moved: boolean = paths.forward(active,1,.02);
const near: boolean = paths.atExit(active);
void [moved,near];
// @ts-expect-error a coordinate is a numeric tuple
paths.plan(spawn,0,'spawn',[0,0,0]);
// @ts-expect-error initial plan has not initialized movement state
paths.forward(spawn,1,.02);
// @ts-expect-error a numeric random seed is required
dynamicPaths(board,undefined,'1');
// @ts-expect-error charm is required by path reservations
paths.plan({index:1,data:{},flying:true,entrance:0},0,'spawn');
