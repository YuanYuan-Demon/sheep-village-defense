// Public evaluation API; business logic resides in strictly typed modules.
import TerrainData from '../data/terrain-data.js';
import SolverEvaluation from '../optimizer/solver-evaluation.ts';
import { sampleWaves, sampleBossWaves, sampleRandomBossWaves } from './wave-sampling.ts';
import { validateTerrain, parseTerrain, loadBoard, mapWarnings, canEvaluate, withinBudget, validateCandidate } from './board-constraints.ts';
import { confidence } from './evaluation-stats.ts';
import { sampleDefaults, maxSamples, prepareTraceReview, evaluate, evaluateBoss, prepareBossBattle, evaluateRandomBoss, evaluateLayout } from './formal-review.ts';
import { compareCandidates, compareEconomy } from './defense-objective.ts';
import { search, defaultSearchSeconds, maxSearchSeconds } from './search-orchestration.ts';
const terrainData: Readonly<Record<string, number[][] | undefined>> = TerrainData;
const api = {
  terrainData, validateTerrain, parseTerrain, loadBoard, mapWarnings, canEvaluate, prepareBossBattle, prepareTraceReview,
  sampleWaves, sampleBossWaves, sampleRandomBossWaves, evaluate, evaluateBoss, evaluateRandomBoss, evaluateLayout,
  confidence, search, withinBudget, validateCandidate, compareCandidates, compareEconomy, sampleDefaults, maxSamples, defaultSearchSeconds, maxSearchSeconds,
  routeMetrics: SolverEvaluation.routeMetrics,
};
export { api as default, api as Stability, api as 'module.exports' };

export type { EvaluationBoard, BudgetCaps, SampleLimits } from './board-constraints.ts';
export type { EvaluationStats } from './evaluation-stats.ts';
export type { ReviewReport, ReviewMode } from './formal-review.ts';
export type { SearchBoard, SearchCaps, SearchResult } from './search-orchestration.ts';
