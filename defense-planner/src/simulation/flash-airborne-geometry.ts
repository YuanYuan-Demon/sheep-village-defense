// Flash geometric evidence model; coordinates are in grid units.
// No game state, pathfinder, probability quotas or obstacle inference.

export type GridPoint = [number, number];
export type LandingCandidate = [number, number, number];
export type CellPredicate = (x: number, y: number) => boolean;
export type RandomSource = () => number;

export type RingCandidatesOptions = {
  width: number;
  height: number;
  center: GridPoint;
  minimum: number;
  maximum: number;
  isEffective: CellPredicate;
};

export type NearestLandingOptions = {
  radius?: number;
  margin?: number;
};

export type NearestLanding = {
  grid: GridPoint;
  sub: GridPoint;
};

export type ChooseRingOptions = {
  width: number;
  height: number;
  exits: GridPoint[];
  minimum: number;
  maximum: number;
  isEffective: CellPredicate;
  random: RandomSource;
};

export type FlashAirborneGeometryApi = {
  ringCandidates: (options: RingCandidatesOptions) => GridPoint[];
  nearestLanding: (raw: GridPoint, canWalk: CellPredicate, isTeleport: CellPredicate, options?: NearestLandingOptions) => NearestLanding | null;
  perturb: (point: GridPoint, random: RandomSource, margin?: number) => GridPoint;
  chooseRing: (options: ChooseRingOptions) => GridPoint | null;
  randomPathLength: (minimum: number, maximum: number, random: RandomSource) => number;
  fallbackIndex: (length: number, pathLength: number, random: RandomSource) => number;
};

function ringCandidates({width,height,center,minimum,maximum,isEffective}: RingCandidatesOptions): GridPoint[] {
  if (!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
      !Array.isArray(center)||center.length!==2||!center.every(Number.isInteger)||
      !Number.isInteger(minimum)||!Number.isInteger(maximum)||minimum<0||maximum<minimum)
    throw Error('Invalid ring geometry');
  const points: GridPoint[]=[];
  for(let x=0;x<width;x++)for(let y=0;y<height;y++){
    const d=Math.hypot(x-center[0],y-center[1]);
    if(d>=minimum&&d<=maximum&&isEffective(x,y))points.push([x,y]);
  }
  return points;
}

function nearestLanding(raw: GridPoint,canWalk: CellPredicate,isTeleport: CellPredicate,{radius=4,margin=.4}: NearestLandingOptions={}): NearestLanding | null {
  if(!Array.isArray(raw)||raw.length!==2||!raw.every(Number.isFinite)||
     !Number.isInteger(radius)||radius<0||!Number.isFinite(margin)||margin<0||margin>=.5)
    throw Error('Invalid nearest landing geometry');
  const [cx,cy]=raw.map(Math.round);
  const candidates: LandingCandidate[]=[];
  for(let x=cx-radius;x<=cx+radius;x++)for(let y=cy-radius;y<=cy+radius;y++){
    if(Math.hypot(x-cx,y-cy)>radius||!canWalk(x,y)||isTeleport(x,y))continue;
    candidates.push([x,y,Math.hypot(x-raw[0],y-raw[1])]);
  }
  candidates.sort((a,b)=>a[2]-b[2]); // stable x-major enumeration for ties in this JS model
  if(!candidates.length)return null;
  const grid=(candidates[0].slice(0,2) as GridPoint);
  const sub=(grid.map((v,i)=>v===[cx,cy][i]?raw[i]:v+Math.sign([cx,cy][i]-v)*margin) as GridPoint);
  return {grid,sub};
}

function perturb(point: GridPoint,random: RandomSource,margin=.4): GridPoint{
  if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||
     !Number.isFinite(margin)||margin<0||margin>=.5)throw Error('Invalid perturbation geometry');
  return (point.map(v=>{
    const u=random();
    if(!Number.isFinite(u)||u<0||u>=1)throw Error('Random sample must be in [0,1)');
    return v+(u*2-1)*margin;
  }) as GridPoint);
}
// Monster.setFlyHeight first tries the only exit, then (if no point)
// selects one random exit and rejects a point too close to any exit.
function chooseRing({width,height,exits,minimum,maximum,isEffective,random}: ChooseRingOptions): GridPoint | null {
  if (!exits.length) return null;
  const choose=(center: GridPoint)=>{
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
function randomPathLength(minimum: number,maximum: number,random: RandomSource): number {
  return minimum===maximum?minimum:Math.floor(minimum+random()*(maximum-minimum+1));
}
function fallbackIndex(length: number,pathLength: number,random: RandomSource): number {
  const index=Math.round(length-pathLength+length*(-.2)*(.75+random()/2));
  return Math.max(0,Math.min(length,index));
}
const api: FlashAirborneGeometryApi = { ringCandidates, nearestLanding, perturb, chooseRing, randomPathLength, fallbackIndex };
export { api as default, api as FlashAirborneGeometry, api as 'module.exports' };
