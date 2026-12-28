import type { GridPosition } from './grid-geometry.js';
import type { StaticJostle } from './battle-path-helpers.js';
import type { TerrainGrid } from './terrain.js';
import type { Route, Routes } from './route-graph.js';
import type { DynamicPathEvent, DynamicWolf, PathWolfData, AirbornePlacement } from './dynamic-paths.js';
import type { DamageEvent, DamageResistance, PoisonEffect } from './damage-status.js';
import type { VolcanoEffects, VolcanoEvent } from './volcano-effects.js';
import type { LifecycleData, LifecycleEvent, CloudTower } from './wolf-lifecycle.js';
import type { SkillWolf, WolfSkill, SkillEvent } from './wolf-skills.js';
import type { CombatTower, TowerCombatEvent } from './tower-combat.js';
import type { ProjectileTower, ProjectileEvent } from './projectiles.js';
import type { Quadratic } from './simulation-math.js';
import type { TowerBoard, Buildings, prepareTowerRoster } from './tower-attributes.js';

export type BattlePoint = GridPosition;
export type BattlePathMode = 'static' | 'dynamic';
export type TerminationPolicy = 'adaptive' | 'legacy';
export type BattleTermination = 'complete' | 'no-progress' | 'frame-limit';
export type BattleLimitReason = 'no-progress' | 'hard-cap' | 'legacy-estimate';

export type BattleBoard = TowerBoard & {
  baseline?: Buildings;
  scenario?: { map?: string } | null;
};
type TowerRoster = ReturnType<typeof prepareTowerRoster>;
export type BattlePlan = TowerRoster & {
  routes: Routes; terrain: TerrainGrid | null | undefined; board: BattleBoard;
  landings?: Map<string, GridPosition[]>;
};

// Generated wolf data has a common base and sparse skill/resistance fields.
// Skill parameters are described by the discriminated contract in wolf-skills.
export type WolfData = DamageResistance & LifecycleData & PathWolfData & {
  name: string; movement: string; hp_factor: Quadratic; speed: number; height: number; pop: number;
  summon: boolean; otherSkills: readonly string[]; defense?: number; flightHeight?: number;
  slowf?: readonly number[]; events?: readonly WolfSkill[];
};
export type BattleCloudTower = CloudTower & { ability: number; focus?: BattleWolf | null; taunt?: BattleWolf | null };
export type BattleTower = CombatTower<BattleWolf> & ProjectileTower & { ability: number; extraShots: number };
export interface BattleWolf extends SkillWolf<BattleWolf, BattleCloudTower> {
  data: WolfData;
  flying: boolean; boss: boolean; bottom: number; height: number; radius: number; velocity: number;
  revives: number; awaitingRevive?: boolean; cloneUntil?: number; approach?: boolean;
  placementUnresolved?: boolean;
  jostle?: StaticJostle;
  subX?: number; subY?: number; pathStep?: number; bookedFrom?: number; exitIndex?: number;
  reached?: DynamicWolf['reached']; shift?: DynamicWolf['shift']; forwardPositions?: Set<string>;
}
// Static and dynamic wolves share the combat state after positioning, but
// only dynamic wolves have the path-reservation fields initialized by plan.
export type DynamicBattleWolf = BattleWolf & DynamicWolf;
export type InitialBattleWolf = Omit<BattleWolf, 'x' | 'y' | 'route'> & {
  x?: number; y?: number; route: Route | null;
};
// No-route spawn in static mode consumes an index but never creates an actor.
// Keep this case separate rather than asserting that { hp: 0 } is a wolf.
export type MissingRouteSlot = { hp: 0 };
export type BattleSlot = BattleWolf | MissingRouteSlot;

export type BattleTarget = {
  index: number; id: string; x: number; y: number; hp: number; maxHP: number;
  boss: boolean; airborne: boolean; visible: boolean; remaining: number; focused: boolean;
};
export type BattleFocus = { index: number; towers: number };
export type BattleFrame = {
  frame: number; targets: BattleTarget[]; focus: BattleFocus | undefined;
  spawned: number; defeated: number; leaks: number; bossLeaks: number;
};
export type BattleResult = {
  leaks: number; leakHP: number; pending: number; pendingUnits: number; pendingBosses: number;
  pendingHP: number; pendingProgress: number; termination: BattleTermination;
  limitReason: BattleLimitReason | null; initialFrameLimit: number; frameLimit: number;
  extendedFrames: number; minMargin: number; frames: number; summoned: number; defeated: number;
  bossLeaks?: number;
};

type SpawnEvent = {
  frame: number; type: 'spawn'; wolf: number; id: string; entrance: number; hp: number;
  maxHP: number; boss: boolean; multiplier: number; queueIndex?: number; parent?: number;
  summoned: boolean; airborne: boolean;
} & (
  { routeLength: number } |
  { x: number; y: number; bottom: number; cloneOf?: number; progress: number; finish: number; route: GridPosition[] }
);
type LeakEvent = {
  frame: number; type: 'leak'; wolf: number; hp: number; boss: boolean;
} & (
  { reason: 'no-route' } |
  { reason: 'exit'; progress: number; finish: number; lastX: number; lastY: number }
);
type PendingEvent = { frame: number; type: 'pending'; id: string; boss: boolean } & (
  { wolf: number; reason: 'no-route' | 'alive'; hp: number; progress: number; finish: number } |
  { wolf: number; reason: 'death-settlement'; burstAt: number; rebornAt: number; reviveAt: number } |
  { queueIndex: number; reason: 'not-spawned' }
);
type StateEvent = {
  frame: number; type: 'state'; wolf: number; hp: number; x: number; y: number;
  progress: number; finish: number; speed: number; bottom: number; airborne: boolean;
  invincible?: boolean; burn: number; poison: PoisonEffect[]; shield: number;
  casting?: WolfSkill['kind']; castLocked: boolean; stoppedUntil: number; stunnedUntil: number;
  silencedUntil: number; frightenedUntil: number; invisibleUntil: number; sprintUntil: number; tauntUntil: number;
};
export type BattleEvent = DynamicPathEvent | DamageEvent | LifecycleEvent | SkillEvent | TowerCombatEvent | ProjectileEvent
  | SpawnEvent | LeakEvent | PendingEvent | StateEvent | VolcanoEvent
  | ({ frame: number; type: 'airborne-placement'; wolf: number } & AirbornePlacement)
  | { frame: number; type: 'mirror'; wolf: number; body: number; count: number; origin: GridPosition; direction: GridPosition }
  | { frame: number; type: 'shift-end'; wolf: number; x: number; y: number; blocked: boolean }
  | { frame: number; type: 'land'; wolf: number; x: number; y: number }
  | { frame: number; type: 'slowf-start'; tower: string; wolf: number; factor: number }
  | { frame: number; type: 'slowf-end'; tower: string };
export type BattleConfig = {
  volcanoes?: VolcanoEffects;
  score: number; difficulty: number; spacing: number; intervalMs?: number; density?: number;
  soloEntrance?: number; baseLevel?: number; scoreScale?: number; childAhead?: number;
  phase?: number; castOffset?: number; castTime?: number; castStopExtra?: number; castInterval?: number;
  burnShift?: number; entranceRule?: number; entranceRolls?: readonly number[];
  combatSeed?: number; cannonLifetime?: number; bossWave?: boolean; randomBossIndex?: number;
  onEvent?: (event: BattleEvent) => void; selectFocus?: (frame: BattleFrame) => number | undefined;
  terminationPolicy?: TerminationPolicy; traceInterval?: number; traceProjectiles?: boolean; pathMode?: BattlePathMode;
};
