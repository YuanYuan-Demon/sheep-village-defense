import Battle from '../../defense-planner/src/simulation/battle.js'

// Shared by the Node and browser halves of the simulation-versus-playback audit.
export function runWave() {
  const order = ['dahuil', 'xiaohuil']
  const config = { score: 99, difficulty: 1.3, spacing: 60, timingIndex: 0 }
  const simulation = Battle.simulate(Battle.prepare(Battle.preset()), order, config)
  const replay = Battle.playBattle(Battle.prepare(Battle.preset()), order, config)
  let frames = 0
  for (;;) {
    const step = replay.next()
    if (step.done) return { simulation, playback: step.value, frames }
    frames++
  }
}
