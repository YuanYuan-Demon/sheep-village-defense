// @ts-check
// Flash geometric evidence model; coordinates are in grid units.
// No game state, pathfinder, probability quotas or obstacle inference.

/** @typedef {[number, number]} GridPoint */
/** @typedef {[number, number, number]} LandingCandidate */
/** @typedef {(x: number, y: number) => boolean} CellPredicate */
/** @typedef {() => number} RandomSource */

/**
 * @typedef {object} RingCandidatesOptions
 * @property {number} width
 * @property {number} height
 * @property {GridPoint} center
 * @property {number} minimum
 * @property {number} maximum
 * @property {CellPredicate} isEffective
 */

/**
 * @typedef {object} NearestLandingOptions
 * @property {number} [radius]
 * @property {number} [margin]
 */

/**
 * @typedef {object} NearestLanding
 * @property {GridPoint} grid
 * @property {GridPoint} sub
 */

/**
 * @typedef {object} ChooseRingOptions
 * @property {number} width
 * @property {number} height
 * @property {GridPoint[]} exits
 * @property {number} minimum
 * @property {number} maximum
 * @property {CellPredicate} isEffective
 * @property {RandomSource} random
 */

/**
 * @typedef {object} FlashAirborneGeometryApi
 * @property {(options: RingCandidatesOptions) => GridPoint[]} ringCandidates
 * @property {(raw: GridPoint, canWalk: CellPredicate, isTeleport: CellPredicate, options?: NearestLandingOptions) => NearestLanding | null} nearestLanding
 * @property {(point: GridPoint, random: RandomSource, margin?: number) => GridPoint} perturb
 * @property {(options: ChooseRingOptions) => GridPoint | null} chooseRing
 * @property {(minimum: number, maximum: number, random: RandomSource) => number} randomPathLength
 * @property {(length: number, pathLength: number, random: RandomSource) => number} fallbackIndex
 */

/** @param {RingCandidatesOptions} options @returns {GridPoint[]} */
function ringCandidates({width,height,center,minimum,maximum,isEffective}) {
  if (!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
      !Array.isArray(center)||center.length!==2||!center.every(Number.isInteger)||
      !Number.isInteger(minimum)||!Number.isInteger(maximum)||minimum<0||maximum<minimum)
    throw Error('Invalid ring geometry');
  /** @type {GridPoint[]} */
  const points=[];
  for(let x=0;x<width;x++)for(let y=0;y<height;y++){
    const d=Math.hypot(x-center[0],y-center[1]);
    if(d>=minimum&&d<=maximum&&isEffective(x,y))points.push([x,y]);
  }
  return points;
}

/**
 * @param {GridPoint} raw
 * @param {CellPredicate} canWalk
 * @param {CellPredicate} isTeleport
 * @param {NearestLandingOptions} [options]
 * @returns {NearestLanding | null}
 */
function nearestLanding(raw,canWalk,isTeleport,{radius=4,margin=.4}={}) {
  if(!Array.isArray(raw)||raw.length!==2||!raw.every(Number.isFinite)||
     !Number.isInteger(radius)||radius<0||!Number.isFinite(margin)||margin<0||margin>=.5)
    throw Error('Invalid nearest landing geometry');
  const [cx,cy]=raw.map(Math.round);
  /** @type {LandingCandidate[]} */
  const candidates=[];
  for(let x=cx-radius;x<=cx+radius;x++)for(let y=cy-radius;y<=cy+radius;y++){
    if(Math.hypot(x-cx,y-cy)>radius||!canWalk(x,y)||isTeleport(x,y))continue;
    candidates.push([x,y,Math.hypot(x-raw[0],y-raw[1])]);
  }
  candidates.sort((a,b)=>a[2]-b[2]); // stable x-major enumeration for ties in this JS model
  if(!candidates.length)return null;
  const grid=/** @type {GridPoint} */ (candidates[0].slice(0,2));
  const sub=/** @type {GridPoint} */ (grid.map((v,i)=>v===[cx,cy][i]?raw[i]:v+Math.sign([cx,cy][i]-v)*margin));
  return {grid,sub};
}

/**
 * @param {GridPoint} point
 * @param {RandomSource} random
 * @param {number} [margin]
 * @returns {GridPoint}
 */
function perturb(point,random,margin=.4){
  if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||
     !Number.isFinite(margin)||margin<0||margin>=.5)throw Error('Invalid perturbation geometry');
  return /** @type {GridPoint} */ (point.map(v=>{
    const u=random();
    if(!Number.isFinite(u)||u<0||u>=1)throw Error('Random sample must be in [0,1)');
    return v+(u*2-1)*margin;
  }));
}
// Monster.setFlyHeight first tries the only exit, then (if no point)
// selects one random exit and rejects a point too close to any exit.
/** @param {ChooseRingOptions} options @returns {GridPoint | null} */
function chooseRing({width,height,exits,minimum,maximum,isEffective,random}) {
  if (!exits.length) return null;
  /** @param {GridPoint} center */
  const choose=center=>{
    const points=ringCandidates({width,height,center,minimum,maximum,isEffective});
    return points[Math.floor(random()*points.length)] ?? null;
  };
  let point=exits.length===1?choose(exits[0]):null;
  if (!point) {
    point=choose(exits[Math.floor(random()*exits.length)]);
    const selected = point;
    if (selected && exits.some(([x,y])=>Math.trunc(Math.hypot(x-selected[0],y-selected[1]))<minimum))
      return null;
  }
  return point;
}
// AirborneSkill.pathLength uses Tools.getRandom (inclusive, no draw for equal bounds).
/** @param {number} minimum @param {number} maximum @param {RandomSource} random @returns {number} */
function randomPathLength(minimum,maximum,random) {
  return minimum===maximum?minimum:Math.floor(minimum+random()*(maximum-minimum+1));
}
/** @param {number} length @param {number} pathLength @param {RandomSource} random @returns {number} */
function fallbackIndex(length,pathLength,random) {
  const index=Math.round(length-pathLength+length*(-.2)*(.75+random()/2));
  return Math.max(0,Math.min(length,index));
}
/** @type {FlashAirborneGeometryApi} */
const api = { ringCandidates, nearestLanding, perturb, chooseRing, randomPathLength, fallbackIndex };
export { api as default, api as FlashAirborneGeometry, api as 'module.exports' };
