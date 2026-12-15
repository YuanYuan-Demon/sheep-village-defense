import { validatePlan, type Plan, type PlanLimits } from '../web/plan-state.ts';
import { createPlanStore } from '../web/plan-storage.ts';
import { applyCellTool } from '../web/board-editor.ts';
const board:Plan=validatePlan({});
const limits:PlanLimits=board.limits;
void limits;void createPlanStore().savedReference(board);
 // @ts-expect-error illegal editor tool
applyCellTool(board,'B2','unknown');
 // @ts-expect-error plans require numeric budget
board.limits.silver='100';
