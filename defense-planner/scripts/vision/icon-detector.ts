export type Rect = { x: number; y: number; width: number; height: number };
type Pixels = ArrayLike<number>;
type Dimensions = { width: number; height: number };
type Frame = Dimensions & { index: number; timestampSeconds: number };
type Color = { saturation: number; warmFraction: number; luminance: number };
export type IconFeature = { edges: number[]; color: Color };
type Phase = 'setup' | 'started';
export type IconReference = { phase: Phase; frameIndex: number; icon: IconFeature };
type Shape = { frameIndex: number; points: number[]; dt: Float32Array };
type Candidate = { rect: Rect; forward: number; reverse: number; score: number; referenceFrameIndex: number };
type Detection = ({ matched: false; reason: string } | ({ matched: boolean; reason: string; alternative: Candidate | null; evaluated: number } & Candidate));
type ColorScore = { phase: Phase; referenceFrameIndex: number; distance: number; lightRatio: number };
type ColorResult = { value: Phase | 'unknown'; reason: string; color?: Color; scores?: ColorScore[] };
type Anchor = Dimensions & { index: number; sourceSignature: string | null; box: Rect; rect: Rect };
type Last = { index: number; timestampSeconds: number; phase: Phase };

// Experimental shape-first detector. All coordinates use half-open rectangles.
// The canonical grid is independent of the original recording resolution.
const W=64,H=32,N=W*H;
const VERSION='chamfer-icon-64x32-v1';
const LIMITS=Object.freeze({forward:.70,symmetric:.75,ambiguity:.12,color:.18,colorMargin:.10,minLightRatio:.68});
const phases: Phase[]=['setup','started'];
const inside=(x: number,y: number)=>x>=.17*W&&x<.84*W&&y>=.13*H&&y<.88*H;
const weight=(x: number,y: number)=>inside(x,y)?4:1;
function patch(rgb: Pixels,width: number,height: number,r: Rect | null,w=W,h=H){
  if(!r||r.x<0||r.y<0||r.x+r.width>width||r.y+r.height>height||r.width<16||r.height<8)return null;
  const out=new Float32Array(w*h*3);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const px=Math.min(width-1,Math.max(0,r.x+(x+.5)*r.width/w-.5));
    const py=Math.min(height-1,Math.max(0,r.y+(y+.5)*r.height/h-.5));
    const x0=Math.floor(px),y0=Math.floor(py),x1=Math.min(width-1,x0+1),y1=Math.min(height-1,y0+1),fx=px-x0,fy=py-y0;
    for(let c=0;c<3;c++)out[(y*w+x)*3+c]=(rgb[(y0*width+x0)*3+c]*(1-fx)+rgb[(y0*width+x1)*3+c]*fx)*(1-fy)+(rgb[(y1*width+x0)*3+c]*(1-fx)+rgb[(y1*width+x1)*3+c]*fx)*fy;
  }
  return out;
}
function edges(p: Float32Array,w: number,h: number){
  const g=new Float32Array(w*h),mag=new Float32Array(w*h),dir=new Uint8Array(w*h),out=new Uint8Array(w*h);
  for(let i=0;i<g.length;i++)g[i]=.299*p[3*i]+.587*p[3*i+1]+.114*p[3*i+2];
  let peak=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x;
    const gx=(g[i+1-w]+2*g[i+1]+g[i+1+w]-g[i-1-w]-2*g[i-1]-g[i-1+w])/4;
    const gy=(g[i+w-1]+2*g[i+w]+g[i+w+1]-g[i-w-1]-2*g[i-w]-g[i-w+1])/4;
    const m=Math.hypot(gx,gy);mag[i]=m;peak=Math.max(peak,m);
    dir[i]=((Math.round(Math.atan2(gy,gx)*4/Math.PI)%4)+4)%4;
  }
  const threshold=Math.max(9,peak*.14),offsets=[1,w+1,w,w-1];
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x,m=mag[i],d=offsets[dir[i]];
    if(m>=threshold&&m>=mag[i-d]&&m>mag[i+d])out[i]=1;
  }
  return out;
}
function transform(edge: Uint8Array,w: number,h: number){
  const d=new Float32Array(w*h);for(let i=0;i<d.length;i++)d[i]=edge[i]?0:1e4;
  const q=Math.SQRT2;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;let v=d[i];
    if(x)v=Math.min(v,d[i-1]+1);
    if(y){v=Math.min(v,d[i-w]+1);if(x)v=Math.min(v,d[i-w-1]+q);if(x<w-1)v=Math.min(v,d[i-w+1]+q);}d[i]=v;
  }
  for(let y=h-1;y>=0;y--)for(let x=w-1;x>=0;x--){
    const i=y*w+x;let v=d[i];
    if(x<w-1)v=Math.min(v,d[i+1]+1);
    if(y<h-1){v=Math.min(v,d[i+w]+1);if(x)v=Math.min(v,d[i+w-1]+q);if(x<w-1)v=Math.min(v,d[i+w+1]+q);}d[i]=v;
  }
  return d;
}
function colorStats(p: Float32Array): Color{
  let sat=0,warm=0,light=0,n=0;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(inside(x,y)){
    const i=(y*W+x)*3,r=p[i],g=p[i+1],b=p[i+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b);
    const s=mx?(mx-mn)/mx:0;
    sat+=s;warm+=Number(s>.28&&r>=g*.9&&g>b*1.20&&r>b*1.35);light+=(.299*r+.587*g+.114*b)/255;n++;
  }
  return {saturation:sat/n,warmFraction:warm/n,luminance:light/n};
}
function validIconFeature(value: unknown): value is IconFeature {
  if (!value || typeof value !== 'object') return false;
  const f = value as Partial<IconFeature>;
  const color = f.color;
  return !!(Array.isArray(f.edges)&&f.edges.length>=24&&f.edges.length<=N
    &&f.edges.every(i=>Number.isInteger(i)&&i>=0&&i<N)&&new Set(f.edges).size===f.edges.length
    &&f.edges.filter(i=>inside(i%W,Math.floor(i/W))).length>=12
    &&color&&(['saturation','warmFraction','luminance'] as const).every(k=>Number.isFinite(color[k])&&color[k]>=0&&color[k]<=1));
}
function describeIcon(rgb: Pixels,width: number,height: number,rect: Rect): IconFeature | null{
  const p=patch(rgb,width,height,rect);if(!p)return null;
  const e=edges(p,W,H),indices=[];for(let i=0;i<N;i++)if(e[i])indices.push(i);
  const feature={edges:indices,color:colorStats(p)};
  return validIconFeature(feature)?feature:null;
}
function iou(a: Rect,b: Rect){
  const w=Math.max(0,Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x));
  const h=Math.max(0,Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y));
  return w*h/(a.width*a.height+b.width*b.height-w*h);
}
function directed(points: readonly number[],dist: Float32Array){let total=0,n=0;for(const i of points){const a=weight(i%W,Math.floor(i/W));total+=a*Math.min(5,dist[i]);n+=a;}return n?total/n:5;}
function prepareShapes(features: readonly IconReference[]): Shape[]{
  return features.filter(t=>validIconFeature(t.icon)).map(t=>{
    const e=new Uint8Array(N);for(const i of t.icon.edges)e[i]=1;
    return {frameIndex:t.frameIndex,points:t.icon.edges,dt:transform(e,W,H)};
  });
}
function scoreRect(rgb: Pixels,row: Dimensions,rect: Rect,refs: readonly Shape[]): Candidate | null{
  const f=describeIcon(rgb,row.width,row.height,rect);if(!f)return null;
  const e=new Uint8Array(N);for(const i of f.edges)e[i]=1;const dist=transform(e,W,H);
  let best: Omit<Candidate, 'rect'> | null=null;
  for(const ref of refs){
    const forward=directed(ref.points,dist),reverse=directed(f.edges,ref.dt),score=(forward+reverse)/2;
    if(!best||score<best.score)best={forward,reverse,score,referenceFrameIndex:ref.frameIndex};
  }
  return best?{rect,...best}:null;
}
// Search a bounded neighbourhood at canonical resolution. Coarse one-way
// Chamfer proposes geometries, then weighted symmetric Chamfer verifies them.
function detectIcon(rgb: Pixels,row: Dimensions,box: Rect,expected: Rect | null,features: readonly IconReference[],preparedShapes: readonly Shape[] | null=null): Detection{
  if(!expected||expected.width<16||expected.height<8||expected.width>box.width*.25||expected.height>box.height*.25)return {matched:false,reason:'unsupported-icon-size'};
  const refs=preparedShapes??prepareShapes(features);
  if(!refs.length)return {matched:false,reason:'no-shape-reference'};
  const sx=expected.width/W,sy=expected.height/H;
  const region: Rect={width:0,height:0,x:Math.max(box.x,expected.x-box.width*.035-expected.width*.16),y:Math.max(box.y,expected.y-box.height*.055-expected.height*.16)};
  region.width=Math.min(box.x+box.width,expected.x+expected.width*1.16+box.width*.035)-region.x;
  region.height=Math.min(box.y+box.height,expected.y+expected.height*1.16+box.height*.035)-region.y;
  const rw=Math.ceil(region.width/sx),rh=Math.ceil(region.height/sy);
  if(rw<16||rh<8||rw*rh>100000)return {matched:false,reason:'search-region-limit'};
  const p=patch(rgb,row.width,row.height,region,rw,rh);if(!p)return {matched:false,reason:'invalid-search-region'};
  const dt=transform(edges(p,rw,rh),rw,rh),rx=region.width/rw,ry=region.height/rh;
  const coarse=[];
  // Each geometry is evaluated across all reference shapes, independent of phase.
  for(const ax of [.85,1,1.15])for(const ay of [.75,.85,1,1.15]){
    const tw= Math.round(expected.width*ax/rx),th=Math.round(expected.height*ay/ry);
    if(tw<16||th<8||tw>rw||th>rh)continue;
    const mapped=refs.map(t=>({frameIndex:t.frameIndex,points:t.points.map(i=>[Math.min(tw-1,Math.floor((i%W+.5)*tw/W)),Math.min(th-1,Math.floor((Math.floor(i/W)+.5)*th/H)),weight(i%W,Math.floor(i/W))])}));
    for(let y=0;y<=rh-th;y+=2)for(let x=0;x<=rw-tw;x+=2){
      let best=Infinity;
      for(const ref of mapped){let d=0,n=0;for(const [u,v,a] of ref.points){d+=a*Math.min(5,dt[(y+v)*rw+x+u]);n+=a;}best=Math.min(best,d/n);}
      coarse.push({score:best,x,y,tw,th});
    }
  }
  coarse.sort((a,b)=>a.score-b.score);
  const seeds: Rect[]=[];
  for(const c of coarse){const rect={x:region.x+c.x*rx,y:region.y+c.y*ry,width:c.tw*rx,height:c.th*ry};
    if(seeds.every(s=>iou(s,rect)<.86)){seeds.push(rect);if(seeds.length===12)break;}}
  // Also retain the original geometry; do not privilege its colour match.
  seeds.push(expected);
  const candidates: Candidate[]=[];const seen=new Set();
  for(const seed of seeds)for(const dx of [-1,0,1])for(const dy of [-1,0,1]){
    const rect={...seed,x:seed.x+dx*rx,y:seed.y+dy*ry};
    if(rect.x<box.x||rect.y<box.y||rect.x+rect.width>box.x+box.width||rect.y+rect.height>box.y+box.height)continue;
    const key=Object.values(rect).map(x=>x.toFixed(3)).join(',');if(seen.has(key))continue;seen.add(key);
    const candidate=scoreRect(rgb,row,rect,refs);if(candidate)candidates.push(candidate);
  }
  candidates.sort((a,b)=>a.score-b.score);const best=candidates[0];
  if(!best)return {matched:false,reason:'no-shape-candidate'};
  const distinct=candidates.find(c=>iou(c.rect,best.rect)<.5&&c.forward<=LIMITS.forward&&c.score<=LIMITS.symmetric);
  const matched=best.forward<=LIMITS.forward&&best.score<=LIMITS.symmetric&&(!distinct||distinct.score-best.score>=LIMITS.ambiguity);
  return {matched,reason:matched?'shape-match':distinct&&distinct.score-best.score<LIMITS.ambiguity?'ambiguous-icon-location':'shape-mismatch',...best,alternative:distinct??null,evaluated:candidates.length};
}
function classifyIconState(rgb: Pixels,row: Dimensions,rect: Rect,features: readonly IconReference[]): ColorResult{
  const p=patch(rgb,row.width,row.height,rect);if(!p)return {value:'unknown',reason:'invalid-icon-region'};
  const color=colorStats(p),scores=phases.map(phase=>features.filter(t=>t.phase===phase&&validIconFeature(t.icon)).map(t=>{
    const c=t.icon.color;return {phase,referenceFrameIndex:t.frameIndex,distance:.65*Math.abs(c.warmFraction-color.warmFraction)+.35*Math.abs(c.saturation-color.saturation),lightRatio:c.luminance?color.luminance/c.luminance:0};
  }).sort((a,b)=>a.distance-b.distance)[0]).filter((s): s is ColorScore => Boolean(s)).sort((a,b)=>a.distance-b.distance);
  if(scores.length!==2)return {value:'unknown',reason:'missing-color-reference',color,scores};
  const [a,b]=scores;
  if(a.distance>LIMITS.color||b.distance-a.distance<LIMITS.colorMargin||a.lightRatio<LIMITS.minLightRatio)return {value:'unknown',reason:'ambiguous-or-dark-icon-color',color,scores};
  return {value:a.phase,reason:'color-match',color,scores};
}
// Per-analysis session, no global state and no propagation of a previous label.
// The fixed rectangle is anchored by the last full search, not accumulated drift.
// Cache acceptance is stricter than full search; ambiguous colour and any phase
// change trigger full search, including a possible new battle.
const CACHE_POLICY=Object.freeze({maxAgeFrames:15,maxGapSeconds:2,maxViewportDelta:5,forward:.55,symmetric:.60});
function createIconTracker(features: readonly IconReference[],{enabled=true}: {enabled?: boolean}={}){
  const refs=prepareShapes(features);
  let anchor: Anchor | null=null,last: Last | null=null;
  function reset(){anchor=null;last=null;}
  function observe(rgb: Pixels,row: Frame,box: Rect,expected: Rect | null,sourceSignature: string | null){
    let reason=enabled?'no-anchor':'disabled';
    if(enabled&&anchor&&last){
      const contiguous=sourceSignature===anchor.sourceSignature&&row.index===last.index+1
        &&row.timestampSeconds>last.timestampSeconds&&row.timestampSeconds-last.timestampSeconds<=CACHE_POLICY.maxGapSeconds;
      const sameGeometry=row.width===anchor.width&&row.height===anchor.height
        &&(['x','y','width','height'] as const).every(k=>Math.abs(box[k]-anchor!.box[k])<=CACHE_POLICY.maxViewportDelta);
      if(!contiguous)reason='sequence-discontinuity';
      else if(!sameGeometry)reason='viewport-change';
      else if(row.index-anchor.index>=CACHE_POLICY.maxAgeFrames)reason='periodic-refresh';
      else {
        const rect=anchor.rect;
        const fits=rect.x>=box.x&&rect.y>=box.y&&rect.x+rect.width<=box.x+box.width&&rect.y+rect.height<=box.y+box.height;
        const candidate=fits?scoreRect(rgb,row,rect,refs):null;
        if(candidate&&candidate.forward<=CACHE_POLICY.forward&&candidate.score<=CACHE_POLICY.symmetric){
          const color=classifyIconState(rgb,row,rect,features);
          if(color.value!=='unknown'&&color.value===last.phase){
            last={index:row.index,timestampSeconds:row.timestampSeconds,phase:color.value};
            return {detection:{matched:true,reason:'cached-shape-match',...candidate,alternative:null,
              evaluated:1,searchMode:'cached',anchorFrameIndex:anchor.index,locationAmbiguityChecked:false},color};
          }
          reason=color.value==='unknown'?'uncertain-color':'phase-change';
        }else reason='cached-shape-mismatch';
      }
    }
    const hit=detectIcon(rgb,row,box,expected,features,refs);
    const detection={...hit,searchMode:'full',searchReason:reason,locationAmbiguityChecked:true};
    const color=hit.matched && 'rect' in hit?classifyIconState(rgb,row,hit.rect,features):null;
    // Unknown/dark states and misses never seed an anchor.
    if(enabled&&hit.matched&&'rect' in hit&&color&&color.value!=='unknown'){
      anchor={sourceSignature,index:row.index,width:row.width,height:row.height,box:{...box},rect:{...hit.rect}};
      last={index:row.index,timestampSeconds:row.timestampSeconds,phase:color.value};
    }else reset();
    return {detection,color};
  }
  return {observe,reset};
}
export {VERSION,LIMITS,CACHE_POLICY,describeIcon,validIconFeature,detectIcon,classifyIconState,createIconTracker};
