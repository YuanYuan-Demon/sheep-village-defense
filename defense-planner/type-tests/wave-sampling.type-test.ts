import BattleData from '../src/data/data.js';
import { sampleWaves, sampleBossWaves, sampleRandomBossWaves, waveConfig, replayConfig } from '../src/evaluation/wave-sampling.ts';
import type { WaveProportion, RandomBossProportion, WaveSample } from '../src/evaluation/wave-sampling.ts';
import type { BattleConfig } from '../src/simulation/battle-contracts.ts';
const map=BattleData.maps.m1;
const [ordinary]=sampleWaves(map,2,123);
const [mixed]=sampleRandomBossWaves(map,1,123);
const [boss]=sampleBossWaves(map,1,123);
const waves: WaveSample[]=[ordinary,mixed,boss];
const config: BattleConfig = replayConfig(waveConfig({scenario:{score:1}},map),map,ordinary);
const index: number=mixed.randomBossIndex;
const isBoss: true=boss.bossWave;
void waves;void config;void index;void isBoss;
// @ts-expect-error tuple threshold must be numeric
const badProportion: WaveProportion=['1','dahuil'];
// @ts-expect-error random boss row requires difficulty
const badBoss: RandomBossProportion=[1,'daomu3'];
// @ts-expect-error sampling count is numeric
sampleWaves(map,'2',123);
// @ts-expect-error final wave requires configured boss list
sampleBossWaves({scoreMax:10,entranceRule:1},1,123);
