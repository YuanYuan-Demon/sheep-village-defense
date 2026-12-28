// Replays the current static evaluator. Historical controls only patch a temporary copy.
// Explicitly scoped to the 144w furnace board, single exit, original sample seeds.
// The fixed footprint represents the guide screenshot, not a global rule for terrain 12.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import type { EvaluationBoard } from '../src/evaluation/board-constraints.ts';
import type { TerrainBoard } from '../src/simulation/terrain.ts';
import type { BattleEvent, BattleConfig, BattleResult } from '../src/simulation/battle-contracts.ts';
import { bossFocusForSample, manualBossOption } from './player-calibration.ts';
import { cellKey } from '../src/simulation/grid-geometry.ts';

const filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(filename), '..');
type Mode = 'ordinary' | 'randomBoss' | 'boss';
type DiagnosticBoard = EvaluationBoard & TerrainBoard;
type Observation = { mode: Mode; i: number; order: readonly string[]; config: BattleConfig;
  event?: BattleEvent; result?: BattleResult };
type BossStats = { spawned: number; leaks: number; leakHP: number; hideCasts: number; hiddenLeaks: number; routeSteps: Record<number, number> };
type BossTiming = {
  hideWindows: Record<number, number>; hiddenDamage: Record<string, number>;
  rebirthDelays: Record<number, number>; jostles: number;
  rebirthCells: Record<string, { count: number; leaks: number }>;
};
type LandingStats = { attempts: number; shifted: number; fallback: number };
type FirstSample = { i: number; leaks: number; airLeaks: number; pending: number; bossLeaks: number };
export type DiagnosticRow = { case: string; mode: Mode; samples: number; groundSteps: number; wins: number;
  leaks: number; pending: number; bossLeaks: number; airLeaks: number; airCount: number; leftBottom: number;
  waveDigest: string; withoutHide: boolean; noRoute: number; leaksByWolf: Record<string, number>; bosses: Record<string, BossStats>;
  focusOriginalBoss: boolean; manualBoss: boolean; timing: BossTiming;
  routeMin: number | null; routeMax: number | null; routeSum: number; meanAirSteps: number | null; stats: LandingStats; first: FirstSample[] };
export type DiagnosticOptions = {
  variant?: string; mode?: string; withoutHide?: boolean; focusOriginalBoss?: boolean; manualBoss?: boolean;
};
type RunOptions = DiagnosticOptions & { volcanoes?: BattleConfig['volcanoes'];
  instrument?: (code: string) => string; observe?: (observation: Observation) => void };
export const footprints: readonly string[] = 'F3 G3 H3 F4 G4 H4 F5 G5 H5 D7 E7 I7 J7 D8 E8 I8 J8'.split(' ');
const cases = [
  { name: 'baseline', ring: false, barrier: false },
  { name: 'barrier-only', ring: false, barrier: true },
  { name: 'euclidean-only', ring: true, barrier: false },
  { name: 'euclidean+barrier', ring: true, barrier: true },
];
function replaceOnce(source: string, from: string, to: string) {
  if (source.split(from).length !== 2) throw Error('Diagnostic source marker changed: ' + from);
  return source.replace(from, to);
}
// Only the historical controls use reverse BFS on a terrain map.
export function instrumentLegacyLanding(source: string) {
  const marker = 'if (board.terrain) {\n          const drop = terrainAirborneRoute(';
  return replaceOnce(source.replace(/\r\n/g, '\n'), marker, marker.replace('board.terrain', 'false'));
}
function suppressHide(source: string) {
  // Keep skill checks, casts, cooldowns and random draws. Remove only the visibility interval.
  return replaceOnce(source, 'wolf.invisibleUntil = statusFrame(frame, skill.duration);', 'wolf.invisibleUntil = frame;');
}
const grid = (x: number, y: number) => cellKey(Math.round(x), Math.round(y));

export async function run(samples = 16, emit: (row: DiagnosticRow) => void = () => {},
    {variant: selected, mode: selectedMode, withoutHide = false, focusOriginalBoss = false,
      manualBoss = false, volcanoes, instrument, observe}: RunOptions = {}): Promise<DiagnosticRow[]> {
  if (!Number.isInteger(samples) || samples < 1 || samples > 10000) throw Error('samples must be 1..10000');
  if (selected && !cases.some(c=>c.name===selected)) throw Error('Unknown variant');
  if (selectedMode && !['ordinary','randomBoss','boss'].includes(selectedMode)) throw Error('Unknown mode');
  if (withoutHide && selectedMode !== 'randomBoss') throw Error('Use --without-hide only with --mode randomBoss');
  if (focusOriginalBoss && selectedMode !== 'randomBoss') throw Error('Use --focus-original-boss only with --mode randomBoss');
  if (manualBoss && (focusOriginalBoss || !selectedMode || selectedMode === 'ordinary'))
    throw Error('Manual boss focus requires an explicit BOSS mode without --focus-original-boss');
  const battleSource = fs.readFileSync(path.join(root, 'src/simulation/battle.ts'), 'utf8');
  const fixture = JSON.parse(fs.readFileSync(path.join(root, 'layouts/烈焰熔炉-玩家-严谨挂机-144w.json'), 'utf8')) as DiagnosticBoard;
  if (fixture.scenario.map !== 'm0E' || fixture.scenario.score !== 1799 || fixture.width !== 13 || fixture.height !== 10 ||
      Object.keys(fixture.cells).length !== 42 || fixture.barrierCells?.length !== footprints.length ||
      !footprints.every(key => fixture.barrierCells?.includes(key))) throw Error('Unexpected diagnostic board');
  const rows = [];
  for (const variant of cases.filter(c=>!selected||c.name===selected)) {
    const board = { ...fixture, barrierCells: variant.barrier ? fixture.barrierCells : [] };
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sheep-village-furnace-'));
    try {
      const tempSrc = path.join(tempRoot, 'src');
      fs.cpSync(path.join(root, 'src'), tempSrc, { recursive: true });
      fs.writeFileSync(path.join(tempRoot, 'package.json'), '{"type":"module"}\n');
      let code = variant.ring ? battleSource : instrumentLegacyLanding(battleSource);
      if (withoutHide) {
        const file = path.join(tempSrc, 'simulation/wolf-skills.ts');
        fs.writeFileSync(file, suppressHide(fs.readFileSync(file, 'utf8')));
      }
      if(instrument) code=instrument(code);
      fs.writeFileSync(path.join(tempSrc, 'simulation/battle.ts'), code);
      const [battleModule, stabilityModule] = await Promise.all([
        import(pathToFileURL(path.join(tempSrc, 'simulation/battle.ts')).href),
        import(pathToFileURL(path.join(tempSrc, 'evaluation/stability.ts')).href),
      ]);
      const B = battleModule.default as typeof import('../src/simulation/battle.ts').default;
      const S = stabilityModule.default as typeof import('../src/evaluation/stability.ts').default;
      const graph = B.groundGraph(board);
      if (graph.exits.length !== 1 || graph.exits[0] !== 'M6' || footprints.some(key => {
        const [x,y] = B.position(key);
        return board.terrain[y][x] !== 12 || board.cells[key];
      })) throw Error('Diagnostic footprint or exit changed');
      const modes: Mode[] = selectedMode === 'boss' ? ['boss'] : ['ordinary', 'randomBoss'];
      for (const mode of modes.filter(m => !selectedMode || m === selectedMode)) {
        const { plan, waves } = S.prepareTraceReview(board,mode,samples,{ terminationPolicy: 'adaptive' });
        if (!waves.length) throw Error('No waves for ' + mode);
        const waveDigest = createHash('sha256').update(JSON.stringify(waves)).digest('hex');
        const sums = { wins:0, leaks:0, noRoute:0, pending:0, bossLeaks:0, airLeaks:0, airCount:0, leftBottom:0,
          routeMin:Infinity, routeMax:0, routeSum:0 };
        const first: FirstSample[] = [];
        const stats: LandingStats = { attempts:0, shifted:0, fallback:0 };
        const leaksByWolf: Record<string, number> = {};
        const bosses: Record<string, BossStats> = {};
        const timing: BossTiming = { hideWindows:{}, hiddenDamage:{}, rebirthDelays:{}, jostles:0, rebirthCells:{} };
        const lights = new Set(plan.roster.filter(t => t.flash).map(t => t.key));
        for (const [i, {order, config}] of waves.entries()) {
          const spawn = new Map<number, Extract<BattleEvent, {type:'spawn'}>>();
          const deaths = new Map<number, Extract<BattleEvent, {type:'death'}>>();
          const rebirths = new Map<number, { from: string; to: string; leaked: boolean }>();
          const hidden = new Map<number, number>();
          // The original-only control excludes reborn children. The standard
          // manual comparison uses the player calibration's staggered clicks.
          const selectFocus: BattleConfig['selectFocus'] = focusOriginalBoss
            ? view => view.targets.find(t => t.boss && t.visible && spawn.get(t.index)?.parent === undefined)?.index
            : manualBoss ? bossFocusForSample(i) : undefined;
          let airLeaks = 0;
          const result = B.simulate(plan, order, { ...config, volcanoes, selectFocus, onEvent(e: BattleEvent) {
            observe?.({mode,i,order,config,event:e});
            if (e.type === 'airborne-placement') {
              stats.attempts++;
              if (e.method !== 'ring') stats.fallback++;
              else if (e.grid[0] !== e.ring[0] || e.grid[1] !== e.ring[1]) stats.shifted++;
            }
            if (e.type === 'spawn') {
              spawn.set(e.wolf, e);
              if (e.boss) (bosses[e.id] ??= { spawned:0, leaks:0, leakHP:0, hideCasts:0, hiddenLeaks:0, routeSteps:{} }).spawned++;
              if (e.boss && e.parent !== undefined && 'x' in e) {
                const death = deaths.get(e.parent);
                if (death) {
                  const delay = e.frame - death.frame;
                  timing.rebirthDelays[delay] = (timing.rebirthDelays[delay] ?? 0) + 1;
                  rebirths.set(e.wolf, { from:grid(death.x,death.y), to:grid(e.x,e.y), leaked:false });
                }
              }
              if (e.id === 'sujiangl' && Number.isInteger(e.queueIndex)) {
                sums.airCount++;
                if ('x' in e && e.x < board.width / 2 && e.y >= board.height / 2) sums.leftBottom++;
                if ('route' in e) {
                  const n = e.route.length - 1;
                  sums.routeMin = Math.min(sums.routeMin,n);
                  sums.routeMax = Math.max(sums.routeMax,n);
                  sums.routeSum += n;
                }
              }
            }
            if (e.type === 'death' && spawn.get(e.wolf)?.boss) deaths.set(e.wolf, e);
            if (e.type === 'jostle') {
              const birth = rebirths.get(e.wolf);
              if (birth) { timing.jostles++; birth.to = grid(...e.target); }
            }
            if (e.type === 'cast' && e.skill === 'invisible') {
              const caster = spawn.get(e.wolf);
              if (!caster?.boss) return;
              if (e.invisibleUntil === undefined) throw Error('Missing invisibility deadline');
              bosses[caster.id].hideCasts++;
              hidden.set(e.wolf, e.invisibleUntil);
              const span = e.invisibleUntil - e.frame;
              timing.hideWindows[span] = (timing.hideWindows[span] ?? 0) + 1;
            }
            if (e.type === 'damage' && e.frame < (hidden.get(e.wolf) ?? 0)) {
              const key = e.tower && lights.has(e.tower) ? 'light' : e.source;
              timing.hiddenDamage[key] = (timing.hiddenDamage[key] ?? 0) + e.damage;
            }
            if (e.type === 'leak') {
              const unit = spawn.get(e.wolf);
              if (!unit) throw Error('Missing spawn for leak ' + e.wolf);
              leaksByWolf[unit.id] = (leaksByWolf[unit.id] ?? 0) + 1;
              if (e.reason === 'no-route') sums.noRoute++;
              if (unit.id === 'sujiangl') airLeaks++;
              if (unit.boss) {
                const birth = rebirths.get(e.wolf);
                if (birth) birth.leaked = true;
                const group = bosses[unit.id];
                group.leaks++;
                if (e.reason === 'exit' && e.frame < (hidden.get(e.wolf) ?? 0)) group.hiddenLeaks++;
                group.leakHP += e.hp;
                if ('route' in unit) {
                  const steps = unit.route.length - 1;
                  group.routeSteps[steps] = (group.routeSteps[steps] ?? 0) + 1;
                }
              }
            }
          }});
          for (const {from,to,leaked} of rebirths.values()) {
            const cell = timing.rebirthCells[from + '→' + to] ??= { count:0, leaks:0 };
            cell.count++;
            cell.leaks += Number(leaked);
          }
          observe?.({mode,i,order,config,result});
          sums.wins += !result.leaks && !result.pending ? 1 : 0;
          sums.leaks += result.leaks;
          sums.pending += result.pending;
          sums.bossLeaks += result.bossLeaks ?? 0;
          sums.airLeaks += airLeaks;
          if (i < 3) first.push({i, leaks:result.leaks, airLeaks, pending:result.pending, bossLeaks:result.bossLeaks ?? 0});
        }
        const row = { case:variant.name, mode, samples:waves.length, waveDigest, withoutHide, focusOriginalBoss, manualBoss, timing,
          groundSteps:plan.routes.ground[0]!.length - 1, ...sums, leaksByWolf, bosses,
          routeMin:sums.airCount ? sums.routeMin : null, routeMax:sums.airCount ? sums.routeMax : null,
          meanAirSteps:sums.airCount ? sums.routeSum / sums.airCount : null, stats, first };
        rows.push(row);
        emit(row);
      }
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }
  return rows;
}
export function parseDiagnosticArgs(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: {
    samples: { type: 'string', default: '16' }, variant: { type: 'string' }, mode: { type: 'string' },
    'without-hide': { type: 'boolean' }, 'focus-original-boss': { type: 'boolean' }, ...manualBossOption,
  } });
  return { samples: Number(values.samples), variant: values.variant, mode: values.mode,
    manualBoss: values['manual-boss'], withoutHide: values['without-hide'], focusOriginalBoss: values['focus-original-boss'] };
}
if (process.argv[1] && path.resolve(process.argv[1]) === filename) {
  const { samples, ...options } = parseDiagnosticArgs();
  run(samples,row=>console.log(JSON.stringify(row)),options)
    .catch(error => { console.error(error); process.exitCode = 1; });
}
