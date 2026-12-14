'use strict';
(() => {
// Flash geometric evidence model; coordinates are in grid units.
// No game state, pathfinder, probability quotas or obstacle inference.
function ringCandidates({width,height,center,minimum,maximum,isEffective}) {
  if (!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
      !Array.isArray(center)||center.length!==2||!center.every(Number.isInteger)||
      !Number.isInteger(minimum)||!Number.isInteger(maximum)||minimum<0||maximum<minimum)
    throw Error('Invalid ring geometry');
  const points=[];
  for(let x=0;x<width;x++)for(let y=0;y<height;y++){
    const d=Math.hypot(x-center[0],y-center[1]);
    if(d>=minimum&&d<=maximum&&isEffective(x,y))points.push([x,y]);
  }
  return points;
}
function nearestLanding(raw,canWalk,isTeleport,{radius=4,margin=.4}={}) {
  if(!Array.isArray(raw)||raw.length!==2||!raw.every(Number.isFinite)||
     !Number.isInteger(radius)||radius<0||!Number.isFinite(margin)||margin<0||margin>=.5)
    throw Error('Invalid nearest landing geometry');
  const [cx,cy]=raw.map(Math.round), candidates=[];
  for(let x=cx-radius;x<=cx+radius;x++)for(let y=cy-radius;y<=cy+radius;y++){
    if(Math.hypot(x-cx,y-cy)>radius||!canWalk(x,y)||isTeleport(x,y))continue;
    candidates.push([x,y,Math.hypot(x-raw[0],y-raw[1])]);
  }
  candidates.sort((a,b)=>a[2]-b[2]); // stable x-major enumeration for ties in this JS model
  if(!candidates.length)return null;
  const grid=candidates[0].slice(0,2);
  const sub=grid.map((v,i)=>v===[cx,cy][i]?raw[i]:v+Math.sign([cx,cy][i]-v)*margin);
  return {grid,sub};
}
function perturb(point,random,margin=.4){
  if(!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||
     !Number.isFinite(margin)||margin<0||margin>=.5)throw Error('Invalid perturbation geometry');
  return point.map(v=>{
    const u=random();
    if(!Number.isFinite(u)||u<0||u>=1)throw Error('Random sample must be in [0,1)');
    return v+(u*2-1)*margin;
  });
}
// Monster.setFlyHeight first tries the only exit, then (if no point)
// selects one random exit and rejects a point too close to any exit.
function chooseRing({width,height,exits,minimum,maximum,isEffective,random}) {
  if (!exits.length) return null;
  const choose=center=>{
    const points=ringCandidates({width,height,center,minimum,maximum,isEffective});
    return points[Math.floor(random()*points.length)] ?? null;
  };
  let point=exits.length===1?choose(exits[0]):null;
  if (!point) {
    point=choose(exits[Math.floor(random()*exits.length)]);
    if (point && exits.some(([x,y])=>Math.trunc(Math.hypot(x-point[0],y-point[1]))<minimum))
      return null;
  }
  return point;
}
// AirborneSkill.pathLength uses Tools.getRandom (inclusive, no draw for equal bounds).
function randomPathLength(minimum,maximum,random) {
  return minimum===maximum?minimum:Math.floor(minimum+random()*(maximum-minimum+1));
}
function fallbackIndex(length,pathLength,random) {
  const index=Math.round(length-pathLength+length*(-.2)*(.75+random()/2));
  return Math.max(0,Math.min(length,index));
}
const api={ringCandidates,nearestLanding,perturb,chooseRing,randomPathLength,fallbackIndex};
if(typeof module!=='undefined'&&module.exports&&typeof require==='function')module.exports=api;
else globalThis.FlashAirborneGeometry=api;
})();
