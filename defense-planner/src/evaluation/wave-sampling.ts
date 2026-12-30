import BattleData from '../data/data.js';
import type { BattleConfig } from '../simulation/battle-contracts.ts';

export type WaveProportion = readonly [threshold: number, id: string];
export type RandomBossProportion = readonly [threshold: number, id: string, difficulty: number];
// The generated JS catalog widens positional rows to arrays. Narrow the
// actual rows at the sampling boundary, without changing their values/order.
export type OrdinaryMap = { population: number; proportions: readonly (readonly unknown[])[] };
export type BossMap = { boss: readonly string[]; scoreMax: number; entranceRule: number };
export type RandomBossMap = OrdinaryMap & { randomBoss: readonly (readonly unknown[])[] };
export type WaveConfigMap = Pick<BattleConfig, 'spacing' | 'baseLevel' | 'scoreScale' | 'entranceRule' | 'intervalMs'> & { scoreMax: number };
export type WaveSample = {
  order: readonly string[]; entranceRolls: readonly number[]; combatSeed: number;
  bossWave?: boolean; randomBossIndex?: number; difficulty?: number; density?: number; soloEntrance?: number;
};
export type OrdinaryWave = WaveSample & { order: string[]; entranceRolls: number[] };
export type BossWave = WaveSample & { bossWave: true };
export type RandomBossWave = OrdinaryWave & { randomBossIndex: number; difficulty: number };
export type BossDescription = { order: readonly string[]; missing: string[]; score: number; bosses: string[] };

const wolves: Readonly<Record<string, { pop: number }>> = BattleData.wolves;
const goal = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

function isProportion(row: readonly unknown[]): row is WaveProportion {
  return Array.isArray(row) && row.length === 2 && typeof row[0] === 'number' && typeof row[1] === 'string';
}
export function isRandomBossProportion(row: readonly unknown[]): row is RandomBossProportion {
  return Array.isArray(row) && row.length === 3 && typeof row[0] === 'number'
    && typeof row[1] === 'string' && typeof row[2] === 'number';
}

export function random(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6D2B79F5) >>> 0;
    let number = Math.imul(value ^ (value >>> 15), 1 | value);
    number ^= number + Math.imul(number ^ (number >>> 7), 61 | number);
    return ((number ^ (number >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleWaves(map: OrdinaryMap, count: number, seed: number): OrdinaryWave[] {
  const next = random(seed);
  const nextEffect = random(seed ^ 0x1572b941);
  const proportions = map.proportions;
  if (!proportions.every(isProportion)) throw new Error('狼池抽样配置无效。');
  const pool = proportions.map(([threshold, id], index) => ({
    id, weight: threshold - (proportions[index - 1]?.[0] ?? 0), population: wolves[id]?.pop,
  })).filter((wolf) => wolf.weight > 0);
  if (pool.some((wolf) => !Number.isInteger(wolf.population) || wolf.population < 1)) {
    throw new Error('狼池缺少人口或战斗配置。');
  }
  if (!pool.some((wolf) => wolf.population < 99 && wolf.population <= map.population)) {
    throw new Error('这个关卡无可计算的普通狼队。');
  }
  return Array.from({ length: count }, () => {
    let remaining = map.population;
    const order: string[] = [];
    while (remaining > 0) {
      const available = pool.filter((wolf) => wolf.population < 99 && wolf.population <= remaining);
      if (!available.length) break;
      let roll = next() * goal(available.map((wolf) => wolf.weight));
      const selected = available.find((wolf) => (roll -= wolf.weight) < 0) ?? available.at(-1)!;
      order.push(selected.id);
      remaining -= selected.population;
    }
    for (let index = order.length - 1; index > 0; index--) {
      const other = Math.floor(next() * (index + 1));
      [order[index], order[other]] = [order[other], order[index]];
    }
    return { order, entranceRolls: order.map(() => next()), combatSeed: Math.floor(nextEffect() * 4294967296) };
  });
}

export function describeBossWave(map: BossMap): BossDescription {
  const order = map.boss;
  const missing = [...new Set(order.filter((id) => !Object.hasOwn(wolves, id)))];
  return { order, missing, score: map.scoreMax, bosses: order.filter((id) => wolves[id]?.pop >= 100) };
}

export function sampleBossWaves(map: BossMap, count: number, seed: number): BossWave[] {
  const { order, missing } = describeBossWave(map);
  if (!order.length || missing.length) return [];
  const next = random(seed);
  return Array.from({ length: count }, () => ({
    order, bossWave: true,
    entranceRolls: map.entranceRule < 0 ? order.map(() => next()) : [],
    combatSeed: Math.floor(next() * 4294967296),
  }));
}

export function sampleRandomBossWaves(map: RandomBossMap, count: number, seed: number): RandomBossWave[] {
  const list = map.randomBoss;
  if (!list.length || !count) return [];
  if (!list.every(isRandomBossProportion)) throw new Error('随机 BOSS 抽样配置无效。');
  const next = random(seed ^ 0x79cc20a1);
  return sampleWaves(map, count, seed).map(({ order, entranceRolls, combatSeed }) => {
    const roll = next();
    const [, id, difficulty] = list.find(([threshold]) => roll < threshold) ?? list.at(-1)!;
    const randomBossIndex = Math.floor(next() * (order.length + 1));
    order.splice(randomBossIndex, 0, id);
    entranceRolls.splice(randomBossIndex, 0, next());
    return { order, entranceRolls, combatSeed, randomBossIndex, difficulty };
  });
}

export function waveConfig(board: { scenario: { score: number } }, map: WaveConfigMap): BattleConfig {
  return {
    score: board.scenario.score, difficulty: 1.3, spacing: map.spacing,
    baseLevel: map.baseLevel, scoreScale: map.scoreScale, entranceRule: map.entranceRule, intervalMs: map.intervalMs,
  };
}

export function replayConfig(config: BattleConfig, map: Pick<WaveConfigMap, 'scoreMax'>, wave: WaveSample): BattleConfig {
  const { entranceRolls, combatSeed, bossWave, randomBossIndex,
    difficulty = config.difficulty, density, soloEntrance } = wave;
  const score = bossWave ? map.scoreMax : randomBossIndex !== undefined
    ? Math.min(config.score, map.scoreMax - 1) : config.score;
  return { ...config, score, entranceRolls, combatSeed, bossWave, randomBossIndex, difficulty, density, soloEntrance };
}
