'use strict';
// Diagnostic-only source instrumentation. Never use as a formal evaluator.
// Explicitly scoped to the 144w furnace board, single exit, original sample seeds.
// The hypothesized barrier footprint is not verified map-instance data.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { parseArgs } = require('node:util');
const geometry = require('../src/simulation/flash-airborne-geometry.ts');
const root = path.resolve(__dirname, '..');
const footprints = 'F3 G3 H3 F4 G4 H4 F5 G5 H5 D7 E7 I7 J7 D8 E8 I8 J8'.split(' ');
const cases = [
  { name: 'baseline', ring: false, barrier: false },
  { name: 'barrier-only', ring: false, barrier: true },
  { name: 'euclidean-only', ring: true, barrier: false },
  { name: 'euclidean+barrier', ring: true, barrier: true },
];
function replaceOnce(source, from, to) {
  if (source.split(from).length !== 2) throw Error('Diagnostic source marker changed: ' + from);
  return source.replace(from, to);
}
// Instrument only the temporary path-graph module, never the formal map data.
function instrumentRouteGraph(source) {
  return replaceOnce(source.replace(/\r\n/g, '\n'),
    "const isOpen = (x: number, y: number) => flying ? canFly(board, x, y) : groundOpen(board, x, y, key => barriers.has(key));",
    "const isOpen = (x: number, y: number) => flying ? canFly(board, x, y) : groundOpen(board, x, y, key => barriers.has(key) || globalThis.diagnosticBlocked.has(key));");
}
async function run(samples = 16, emit = () => {}, {variant: selected, mode: selectedMode, instrument, observe} = {}) {
  if (!Number.isInteger(samples) || samples < 1 || samples > 10000) throw Error('samples must be 1..10000');
  if (selected && !cases.some(c=>c.name===selected)) throw Error('Unknown variant');
  if (selectedMode && !['ordinary','randomBoss'].includes(selectedMode)) throw Error('Unknown mode');
  const battleSource = fs.readFileSync(path.join(root, 'src/simulation/battle.ts'), 'utf8');
  const board = JSON.parse(fs.readFileSync(path.join(root, 'layouts/烈焰熔炉-玩家-严谨挂机-144w.json'), 'utf8'));
  if (board.scenario.map !== 'm0E' || board.scenario.score !== 1799 || board.width !== 13 || board.height !== 10 ||
      Object.keys(board.cells).length !== 42) throw Error('Unexpected diagnostic board');
  const rows = [];
  for (const variant of cases.filter(c=>!selected||c.name===selected)) {
    const g = globalThis;
    const globalKeys = ['diagnosticBlocked', 'diagnosticStats', 'diagnosticGeometry', 'diagnosticRing',
      'diagnosticVolcanoes', 'diagnosticEffects'];
    const previous = new Map(globalKeys.map(key => [key, { had: Object.hasOwn(g, key), value: g[key] }]));
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sheep-village-furnace-'));
    try {
      g.diagnosticBlocked = new Set(variant.barrier ? footprints : []);
      g.diagnosticStats = {};
      g.diagnosticGeometry = geometry;
      const tempSrc = path.join(tempRoot, 'src');
      fs.cpSync(path.join(root, 'src'), tempSrc, { recursive: true });
      fs.writeFileSync(path.join(tempRoot, 'package.json'), '{"type":"module"}\n');
      let code = battleSource;
      if (variant.barrier) {
        const routeFile = path.join(tempSrc, 'simulation/route-graph.ts');
        fs.writeFileSync(routeFile, instrumentRouteGraph(fs.readFileSync(routeFile, 'utf8')));
      }
    if (variant.ring) {
      code = replaceOnce(code,
        'if (!cache.has(key)) cache.set(key, landingCells(board, minimum, maximum));',
        'if (!cache.has(key)) cache.set(key, globalThis.diagnosticRing(board, minimum, maximum));');
      code = replaceOnce(code,
        'const point = choices[Math.floor(landingRandom / 4294967296 * choices.length)];',
        `const pick = choices[Math.floor(landingRandom / 4294967296 * choices.length)];
          const nextLanding = () => { landingRandom = (Math.imul(landingRandom,1664525)+1013904223)>>>0; return landingRandom/4294967296; };
          const raw=globalThis.diagnosticGeometry.perturb(pick,nextLanding);
          const ll=groundLayer??=routeLayer(board,false,terrainLandmarks(board));
          const landing=globalThis.diagnosticGeometry.nearestLanding(raw,ll.isOpen,
            (x,y)=>[41,42,43,44,45,46].includes(terrain[y]?.[x]));
          let point=landing?.grid;
          // Preserve grid-center battle motion for historical diagnostic reproducibility.
          globalThis.diagnosticStats.attempts++;
          if(point&&shortestRoute(point,ll)){
            if(point[0]!==pick[0]||point[1]!==pick[1])globalThis.diagnosticStats.shifted++;
          }else{
            globalThis.diagnosticStats.fallback++;
            // Approximate fallback only: existing static path and clipped index, not original MAP_CHECK A*.
            const path=routes.ground[entrance];
            const d=minimum+Math.floor(nextLanding()*(maximum-minimum+1));
            const idx=Math.max(0,Math.min(path.length-1,Math.round(path.length-d+path.length*(-.2)*(.75+nextLanding()/2))));
            point=path[idx];
          }`);
    }
      if(instrument) code=instrument(code,g,tempSrc);
      fs.writeFileSync(path.join(tempSrc, 'simulation/battle.ts'), code);
      const [battleModule, stabilityModule] = await Promise.all([
        import(pathToFileURL(path.join(tempSrc, 'simulation/battle.ts')).href),
        import(pathToFileURL(path.join(tempSrc, 'evaluation/stability.ts')).href),
      ]);
      const B=battleModule.default,S=stabilityModule.default;
    const graph=B.groundGraph(board);
    if (graph.exits.length!==1||graph.exits[0]!=='M6'||footprints.some(k=>{const [x,y]=B.position(k);return board.terrain[y][x]!==12||board.cells[k];}))
      throw Error('Diagnostic footprint or exit changed');
    g.diagnosticRing=(board,mi,ma)=>geometry.ringCandidates({
      width:board.width,height:board.height,center:B.position('M6'),minimum:mi,maximum:ma,
      isEffective:(x,y)=>board.terrain[y][x]!==20
    });
    for(const mode of ['ordinary','randomBoss'].filter(m=>!selectedMode||m===selectedMode)){
      const {plan,waves}=S.prepareTraceReview(board,mode,samples);
      const sums={wins:0,leaks:0,pending:0,bossLeaks:0,airLeaks:0,airCount:0,leftBottom:0,routeMin:Infinity,routeMax:0,routeSum:0};
      const first=[];
      g.diagnosticStats={attempts:0,shifted:0,fallback:0};
      for(let i=0;i<waves.length;i++){
        const {order,config}=waves[i],spawn=new Map();let airLeaks=0;
        const result=B.simulate(plan,order,{...config,onEvent(e){
          observe?.({mode,i,order,config,event:e});
          if(e.type==='spawn'){
            spawn.set(e.wolf,e);
            if(e.id==='sujiangl'&&Number.isInteger(e.queueIndex)){
              sums.airCount++;
              if(e.x<board.width/2&&e.y>=board.height/2)sums.leftBottom++;
              if(e.route){const n=e.route.length-1;sums.routeMin=Math.min(sums.routeMin,n);sums.routeMax=Math.max(sums.routeMax,n);sums.routeSum+=n;}
            }
          }
          if(e.type==='leak'&&spawn.get(e.wolf)?.id==='sujiangl')airLeaks++;
        }});
        observe?.({mode,i,order,config,result});
        sums.wins+=!result.leaks&&!result.pending?1:0;
        sums.leaks+=result.leaks;sums.pending+=result.pending;
        sums.bossLeaks+=result.bossLeaks??0;sums.airLeaks+=airLeaks;
        if(i<3)first.push({i,leaks:result.leaks,airLeaks,pending:result.pending,bossLeaks:result.bossLeaks??0});
      }
      const row={case:variant.name,mode,samples:waves.length,groundSteps:plan.routes.ground[0].length-1,...sums,
        meanAirSteps:sums.airCount?sums.routeSum/sums.airCount:null,stats:{...g.diagnosticStats},first};
      rows.push(row);emit(row);
    }
    } finally {
      for (const [key, state] of previous) {
        if (state.had) g[key] = state.value;
        else delete g[key];
      }
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }
  return rows;
}
module.exports={run,instrumentRouteGraph};
if(require.main===module){
  const {values}=parseArgs({options:{samples:{type:'string',default:'16'},variant:{type:'string'},mode:{type:'string'}}});
  run(Number(values.samples),row=>console.log(JSON.stringify(row)),{variant:values.variant,mode:values.mode})
    .catch(error => { console.error(error); process.exitCode = 1; });
}
