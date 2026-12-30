// One catalog for browser-safe resources; the two transports remain separate.
const sharedWebAssets = [
  "style.css",
  "app.js",
  "plan-state.js",
  "plan-storage.js",
  "board-editor.js",
  "map-picker.js",
  "report-view.js",
  "boss-playback.js",
  "search-controller.js",
  "board-view.js",
  "gem-ui.js",
  "building-ui.js",
  "cell-editor.js",
  "scenario-form.js",
  "plan-io.js"
] as const;
const coreAssets = [
  "src/data/data.js",
  "src/data/terrain-data.js",
  "src/simulation/flash-astar.js",
  "src/simulation/path-reservations.js",
  "src/simulation/flash-airborne-geometry.js",
  "src/simulation/grid-geometry.js",
  "src/simulation/terrain.js",
  "src/simulation/route-graph.js",
  "src/simulation/tower-attributes.js",
  "src/simulation/simulation-math.js",
  "src/simulation/shift-motion.js",
  "src/simulation/dynamic-paths.js",
  "src/simulation/damage-status.js",
  "src/simulation/wolf-lifecycle.js",
  "src/simulation/volcano-effects.js",
  "src/simulation/wolf-skills.js",
  "src/simulation/tower-combat.js",
  "src/simulation/projectiles.js",
  "src/simulation/battle-path-helpers.js",
  "src/simulation/battle-progress.js",
  "src/simulation/battle.js",
  "src/optimizer/solver-topology.js",
  "src/optimizer/solver-threats.js",
  "src/optimizer/solver-evaluation.js",
  "src/optimizer/solver-seeds.js",
  "src/optimizer/resource-neighborhoods.js",
  "src/optimizer/solver-reinforcement.js",
  "src/optimizer/solver-neighborhoods.js",
  "src/optimizer/solver-alns.js",
  "src/optimizer/solver-alns-policy.js",
  "src/optimizer/solver.js",
  "src/evaluation/limits.js",
  "src/evaluation/wave-sampling.js",
  "src/evaluation/board-constraints.js",
  "src/evaluation/evaluation-stats.js",
  "src/evaluation/formal-review.js",
  "src/evaluation/refinement-screening.js",
  "src/evaluation/defense-tiebreak.js",
  "src/evaluation/search-orchestration.js",
  "src/evaluation/defense-objective.js",
  "src/evaluation/stability.js"
] as const;

export const siteAssets: readonly string[] = [
  ...sharedWebAssets.map(name => 'web/' + name),
  'web/site-search.js', 'web/site-search-worker.js', ...coreAssets,
];

export function localAssets(): Map<string, string> {
  const files = new Map<string, string>();
  for (const name of ['index.html', ...sharedWebAssets, 'browser-search.js']) {
    files.set(name, 'web/' + name);
    files.set('web/' + name, 'web/' + name);
  }
  for (const name of coreAssets) files.set(name, name);
  return files;
}
