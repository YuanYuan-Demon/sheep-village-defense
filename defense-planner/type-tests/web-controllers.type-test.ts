import { createSearchController } from '../web/search-controller.ts';
import type { BoardBounds } from '../web/boss-playback.ts';
declare const controller:ReturnType<typeof createSearchController>;
void controller.run('economy');
const bounds:BoardBounds={left:0,top:0,cols:7,rows:8};
void bounds;
// @ts-expect-error unknown search mode
controller.run('unknown');
// @ts-expect-error bounds require row count
const invalid:BoardBounds={left:0,top:0,cols:7};

import { boardBounds, renderRoutes } from '../web/board-view.ts';
import type { Plan } from '../web/plan-state.ts';
declare const plan: Plan;
declare const svg: SVGElement;
renderRoutes(svg, [[[0, 0], [1, 0]]], boardBounds(plan));
// @ts-expect-error route coordinates are numeric pairs
renderRoutes(svg, [[['A1', 0]]], bounds);
// @ts-expect-error incomplete plan is not a board
boardBounds({ width: 7, height: 8 });

import { createGemUi } from '../web/gem-ui.ts';
declare const gems: ReturnType<typeof createGemUi>;
gems.changeGemBudget('hong1', 1);
gems.renderCellGemPicker(true, 'lv2');
// @ts-expect-error inventory changes are single-step
gems.changeGemBudget('hong1', 2);
// @ts-expect-error gem identifiers are strings
gems.chooseCellGem(2);

import { createBuildingUi } from '../web/building-ui.ts';
declare const buildings: ReturnType<typeof createBuildingUi>;
buildings.changeTool('build', 'paota');
buildings.renderCellBuildingPicker(true, 'wall');
// @ts-expect-error tools must be supported editor operations
buildings.changeTool('unknown');
// @ts-expect-error building identifiers are strings
buildings.chooseCellBuilding(2);

import { createCellEditor, supportEffect, supportInfo } from '../web/cell-editor.ts';
declare const cellEditor: ReturnType<typeof createCellEditor>;
cellEditor.renderEditor();
cellEditor.changeLevel();
supportEffect({ kind: 'damage', multiplier: 1.2 });
// @ts-expect-error invalid aura kind
supportEffect({ kind: 'speed', multiplier: 1.2 });
// @ts-expect-error support info needs complete support stats
supportInfo({ kind: 'damage', multiplier: 1.2 });

import { createScenarioForm } from '../web/scenario-form.ts';
import { serializePlan } from '../web/plan-io.ts';
declare const scenarioForm: ReturnType<typeof createScenarioForm>;
scenarioForm.changeNumber('silver');
serializePlan(plan, null);
// @ts-expect-error unknown numeric field
scenarioForm.changeNumber('width');
// @ts-expect-error incomplete plan cannot be exported
serializePlan({width: 6}, null);
