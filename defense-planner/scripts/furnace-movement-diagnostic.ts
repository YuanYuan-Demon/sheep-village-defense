// Only 22-01 ordinary waves. Keep static routing and replace movement for shanzeil alone.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { run as replay } from './furnace-airborne-diagnostic.ts';
import { dynamicPaths } from '../src/simulation/dynamic-paths.ts';
import type { DynamicWolf } from '../src/simulation/dynamic-paths.ts';
import { createShiftMotion } from '../src/simulation/shift-motion.ts';
import type { BattleBoard, BattleResult, BattleWolf } from '../src/simulation/battle-contracts.ts';

const variants = ['baseline', 'exit-first', 'subgrid', 'direct'] as const;
type Variant = typeof variants[number];
type Control = Exclude<Variant, 'baseline'>;

// Reuse terrain movement without calling plan/restart.
// No bookings, A* costs, periodic refinds, portal decisions or extra RNG draws.
export function createBanditControl(board: BattleBoard, variant: Control) {
  if (board.scenario?.map !== 'm0E' || !board.terrain ||
      board.terrain.some(row => row.some(tile => ![10, 12, 20, 31, 32].includes(tile)))) {
    throw Error('Unexpected movement terrain');
  }
  const motion = dynamicPaths(board, undefined, 0);
  const { setPosition } = createShiftMotion(board, () => true);
  const units = new WeakMap<BattleWolf, DynamicWolf>();
  const integer = variant !== 'exit-first';
  function unitFor(wolf: BattleWolf) {
    // A completed knockback replaces the route. joinRoute may insert a
    // synthetic first point so the static path returns to the current cell.
    let unit = units.get(wolf);
    if (!unit || unit.route !== wolf.route) {
      unit = { ...wolf,
        nextIndex: variant === 'direct' && wolf.approach && wolf.route.length > 2 ? 2 : 1,
        bookedFrom: wolf.route.length, exitIndex: wolf.route.length - 1,
        blocked: false, returning: false, pathStep: 0 };
      setPosition(unit, wolf.x, wolf.y);
      units.set(wolf, unit);
    }
    return unit;
  }
  function atExit(wolf: BattleWolf) {
    const unit = unitFor(wolf);
    if (!integer) setPosition(unit, wolf.x, wolf.y);
    return motion.atExit(unit);
  }
  function forward(wolf: BattleWolf, frame: number, locate: (wolf: BattleWolf) => void) {
    if (!integer) {
      const last = wolf.route.length - 1;
      wolf.progress += wolf.speed;
      if (wolf.progress > last) return true;
      if (wolf.progress === last) [wolf.x, wolf.y] = wolf.route[last];
      else locate(wolf);
      return false;
    }
    const unit = unitFor(wolf);
    unit.speedSub = wolf.speedSub;
    const arrived = motion.forward(unit, frame, wolf.speed);
    wolf.x = unit.x;
    wolf.y = unit.y;
    wolf.progress = unit.progress;
    wolf.invincible = unit.invincible;
    return arrived;
  }
  return { integer, atExit, forward };
}

export function instrumentMovement(source: string, variant: Control) {
  let code = source.replace(/\r\n/g, '\n');
  function replace(marker: string, value: string) {
    if (code.split(marker).length !== 2) throw Error('Movement marker changed: ' + marker);
    code = code.replace(marker, () => value);
  }
  const start = 'const entrances = routes.ground.length;';
  replace(start, `${start}
    if (paths || roster.some(t => t.fearChance)) throw Error('Unexpected movement context');
    const banditMotion = createBanditControl(board, ${JSON.stringify(variant)});`);
  replace('let arrived = false;', `const bandit = wolf.id === 'shanzeil';
      let arrived = bandit && banditMotion.atExit(wolf);`);
  replace('if (paths && terrain) {\n          wolf.speedSub=',
    'if ((paths || (bandit && banditMotion.integer)) && terrain) {\n          wolf.speedSub=');
  const forward = 'if (paths) arrived = paths.forward(dynamicWolf(wolf), frame, wolf.speed);';
  replace(forward, `${forward}
        else if (bandit) arrived = banditMotion.forward(wolf, frame, locate);`);
  return `import { createBanditControl } from ${JSON.stringify(import.meta.url)};\n${code}`;
}

type Exit = { i: number; wolf: number; frame: number; hp: number };
type Finisher = Omit<Exit, 'hp'> & { tower?: string; source: string; damage: number };
type Failure = Pick<BattleResult, 'leaks' | 'leakHP' | 'pending' | 'termination'> & { i: number; noRoute: number };
type Row = {
  variant: Variant; samples: number; waveDigest: string; wins: number; leaks: number; leakHP: number;
  pending: number; noRoute: number; leaksByWolf: Record<string, number>; banditShifts: number;
  failed: Failure[]; banditExits: Exit[]; finishers: Finisher[];
};

// Compare adjacent experiments only. An unrouteable or unfinished wave
// cannot establish that changing the movement rule caused a win or loss.
export function compare(before: Row, after: Row) {
  if (before.samples !== after.samples || before.waveDigest !== after.waveDigest) throw Error('Wave mismatch');
  const failures = (row: Row) => new Map(row.failed.map(w => [w.i, w]));
  const a = failures(before), b = failures(after);
  const gained: number[] = [], lost: number[] = [], excluded: number[] = [];
  for (let i = 0; i < before.samples; i++) {
    const x = a.get(i), y = b.get(i);
    if ([x, y].some(w => w && (w.noRoute || w.pending || w.termination !== 'complete'))) excluded.push(i);
    else if (x && !y) gained.push(i);
    else if (y && !x) lost.push(i);
  }
  return { from: before.variant, gained, lost, excluded };
}

export async function run(samples = 16, selected?: string) {
  if (selected !== undefined && !variants.some(v => v === selected)) throw Error('Unknown movement variant');
  const rows: Row[] = [];
  for (const variant of variants.filter(v => !selected || v === selected)) {
    const bandits = new Set<number>();
    const failed: Failure[] = [];
    const banditExits: Exit[] = [], finishers: Finisher[] = [];
    let banditShifts = 0, leakHP = 0, missing = 0;
    const [row] = await replay(samples, undefined, {
      mode: 'ordinary', variant: 'euclidean+barrier',
      instrument: variant === 'baseline' ? undefined : code => instrumentMovement(code, variant),
      observe({ i, event, result }) {
        if (event?.type === 'spawn' && event.id === 'shanzeil') bandits.add(event.wolf);
        if (event?.type === 'shift-end' && bandits.has(event.wolf)) banditShifts++;
        if (event?.type === 'leak' && event.reason === 'no-route') missing++;
        if (event?.type === 'leak' && event.reason === 'exit' && bandits.has(event.wolf)) {
          banditExits.push({ i, wolf: event.wolf, frame: event.frame, hp: event.hp });
        }
        // The fixture check in replay pins the only exit to M6. Keep the
        // final blow even if another wolf still leaks in this wave.
        if (event?.type === 'damage' && event.hp === 0 && bandits.has(event.wolf)
            && Math.hypot(12 - event.x, 5 - event.y) < .2) {
          const { wolf, frame, tower, source, damage } = event;
          finishers.push({ i, wolf, frame, tower, source, damage });
        }
        if (!result) return;
        const { leaks, pending, termination } = result;
        leakHP += result.leakHP;
        if (leaks || pending || termination !== 'complete') {
          failed.push({ i, leaks, leakHP: result.leakHP, pending, termination, noRoute: missing });
        }
        bandits.clear();
        missing = 0;
      },
    });
    const { waveDigest, wins, leaks, pending, noRoute, leaksByWolf } = row;
    if (row.samples !== samples || (rows.length && waveDigest !== rows[0].waveDigest)) throw Error('Wave mismatch');
    rows.push({ variant, samples, waveDigest, wins, leaks, leakHP, pending, noRoute, leaksByWolf, banditShifts, failed, banditExits, finishers });
  }
  return rows;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { samples: { type: 'string', default: '16' }, variant: { type: 'string' } } });
  run(Number(values.samples), values.variant).then(rows => rows.forEach((row, i) => {
    console.log(JSON.stringify({ ...row, paired: i ? compare(rows[i - 1], row) : undefined }));
  }))
    .catch(error => { console.error(error); process.exitCode = 1; });
}
