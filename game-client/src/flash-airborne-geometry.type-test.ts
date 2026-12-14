import Geometry from '../../defense-planner/src/simulation/flash-airborne-geometry.js'

const candidates: [number, number][] = Geometry.ringCandidates({
  width: 5,
  height: 5,
  center: [2, 2],
  minimum: 2,
  maximum: 3,
  isEffective: (x, y) => x >= 0 && y >= 0,
})

const landing: { grid: [number, number]; sub: [number, number] } | null =
  Geometry.nearestLanding([2.35, 2.1], () => true, () => false)

const perturbed: [number, number] = Geometry.perturb([1, 2], () => 0.5)
const chosen: [number, number] | null = Geometry.chooseRing({
  width: 5,
  height: 5,
  exits: [[2, 2]],
  minimum: 1,
  maximum: 3,
  isEffective: () => true,
  random: () => 0,
})
const pathLength: number = Geometry.randomPathLength(1, 3, () => 0.5)
const index: number = Geometry.fallbackIndex(20, 8, () => 0.5)

void candidates
void landing
void perturbed
void chosen
void pathLength
void index

// @ts-expect-error grid points must contain exactly two coordinates
Geometry.ringCandidates({
  width: 5,
  height: 5,
  center: [2],
  minimum: 1,
  maximum: 3,
  isEffective: () => true,
})

// @ts-expect-error cell predicates must return booleans
Geometry.nearestLanding([1, 2], () => 1, () => false)

// @ts-expect-error random sources must return numbers
Geometry.perturb([1, 2], () => 'random')
