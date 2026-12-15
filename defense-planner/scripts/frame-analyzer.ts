// Read-only evidence analysis. Geometry and template matches are proposals, not game truth.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import {performance} from 'node:perf_hooks';
import {VERSION as ICON_VERSION,describeIcon,validIconFeature,detectIcon,classifyIconState,createIconTracker,CACHE_POLICY} from './vision/icon-detector.ts';
import type {Rect, IconReference, IconFeature} from './vision/icon-detector.ts';
import type {FrameManifest, FrameRow} from './frame-extractor.ts';
import BattleData from '../src/data/data.js';
import TerrainData from '../src/data/terrain-data.js';

type Pixels = ArrayLike<number>;
type Viewport = Rect & { method: string; status: 'candidate' };
type Bundle = { dir: string; manifest: FrameManifest; present: FrameRow[]; missing: number[] };
type Decoder = (dir: string, row: FrameRow) => Pixels;
type Profile = { schemaVersion: number; signature: string; templates?: { state: string; roi: Rect; frameIndex: number }[];
  grid?: { mapId: string; rect: Rect; frameIndex: number }; mapAnchors?: unknown;
  startButton?: { roi: Rect; setupFrameIndices: number[]; startedFrameIndices: number[] } };
type Template = {state: string; frameIndex: number; roi: Rect; feature: number[]};
type Grid = {mapId: string; mapName: string; rows: number; columns: number; rect: Rect; referenceFrameIndex: number};
type Button = {roi: Rect; features: IconReference[]};
type LibrarySource = {key: string; sourceSha256: string; extractionSignature: string; indexSha256: string; profileSha256: string};
type Provenance = {frameIndex: number; frameSha256: string; pts: number; timestampSeconds: number};
type Library = {schemaVersion: number; algorithm: string; iconAlgorithm: string; source: LibrarySource;
  startButton: {roi: Rect; features: (IconReference & Provenance & {feature?: number[]})[]} | null;
  templates: (Template & Provenance)[]; checksum: string};
type Prepared = {templates: Template[]; grid: Grid | null; startButton: Button | null;
  flagDetector?: string; librarySource?: LibrarySource; libraryChecksum?: string};
type MapData = { maps: Readonly<Record<string, {name: string}>>; terrain: Readonly<Record<string, number[][] | undefined>> };
type Label = {value: string; status: string; reason?: string; method?: string; distance?: number; referenceFrameIndex?: number};
type TimelineFrame = Pick<FrameRow,'index'|'pts'|'timestampSeconds'|'sha256'> & {type:'frame'; mapPresence?: Label; battlePhase?: Label; battleState?: Label};
type TimelineRecord = TimelineFrame | {type:'error'|'missing'; index: number; file?: string; error?: string};
type Evidence = Pick<FrameRow,'index'|'pts'|'timestampSeconds'|'sha256'>;
type TimelineSegment = {type:'timeline-segment'; mapPresence:string; battlePhase:string; battleState:string;
  first:Evidence; last:Evidence; frameCount:number; status:'candidate-observations'};
type TimelineEvent = {type:'timeline-event'; event:string; status:'candidate'; previous:Evidence|null; observed:Evidence;
  interval?:{afterSeconds:number; atOrBeforeSeconds:number}; unknownFrames?:Evidence[]};
type Tracker = ReturnType<typeof createIconTracker>;
type IconDetection = ReturnType<typeof detectIcon> | ReturnType<Tracker['observe']>['detection'];
type FlagEvidence = {mapPresence: Label & {matchedRect?:Rect}; battlePhase: Label & {color?:unknown; scores?:unknown};
  iconDetection?: IconDetection & {method:string}};
type AnalysisFrame = TimelineFrame & FlagEvidence & {
  sourceKey:string; extractionSignature:string; file:string; width:number; height:number; viewport:Viewport|null;
  flagDetectionMs?:number; grid:(Grid & {cellWidth:number;cellHeight:number;status:string;method:string})|null;
  battleState:Label; bossHP:null; wave:null; reviewStatus:string;
  flagDetector?:string; templateLibraryChecksum?:string; templateLibrarySource?:LibrarySource;
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const hex = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const integer = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= lo && n <= hi;
function check(condition: unknown, message: string): asserts condition { if (!condition) throw Error(message); }
const extensions = new Map([['png','png'], ['jpg','jpg'], ['webp','webp'], ['webp-lossless','webp']]);
const states = new Set(['battle','victory','defeat','setup','paused']);
const MAX_PIXELS = 16777216;
function readRegular(file: string, limit: number) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Invalid regular file: ' + file);
  return fs.readFileSync(file);
}
function loadBundle(dir: string, allowPartial = false): Bundle {
  const m = JSON.parse(readRegular(path.join(dir, 'manifest.json'), 1024 * 1024).toString('utf8')) as FrameManifest;
  const ext = extensions.get(m.config?.format);
  check(m.schemaVersion === 1 && ext && hex(m.signature) && hex(m.source?.sha256)
    && /^BV[A-Za-z0-9]{10}-p[1-9]\d*$/.test(m.source.key)
    && typeof m.ffmpegVersion === 'string' && m.ffmpegVersion.length > 0
    && ['complete','limit-reached'].includes(m.coverage)
    && integer(m.frameCount, 1, 100000) && hex(m.indexSha256), 'Invalid extractor manifest');
  const expected = sha(JSON.stringify({ schemaVersion: 1, key: m.source.key,
    sourceSha256: m.source.sha256, config: m.config, ffmpegVersion: m.ffmpegVersion }));
  check(m.signature === expected, 'Extractor signature mismatch');
  const tb = m.timeBase;
  check(integer(tb?.numerator, 1, Number.MAX_SAFE_INTEGER) && integer(tb?.denominator, 1, Number.MAX_SAFE_INTEGER), 'Invalid time base');
  const raw = readRegular(path.join(dir, 'frames.jsonl'), 64 * 1024 * 1024);
  check(sha(raw) === m.indexSha256, 'Frame index checksum mismatch');
  const rows = raw.toString('utf8').trim().split('\n').map(line => JSON.parse(line) as FrameRow);
  check(rows.length === m.frameCount, 'Frame count mismatch');
  const present: FrameRow[] = [], missing: number[] = [];
  const names = new Set(fs.readdirSync(dir).filter(n => /^frame-\d+\.(png|jpg|jpeg|webp)$/i.test(n)));
  for (const [i, row] of rows.entries()) {
    const file = 'frame-' + String(i).padStart(6,'0') + '.' + ext;
    check(row.index === i && row.file === file && integer(row.pts,0,Number.MAX_SAFE_INTEGER)
      && (!i || row.pts >= rows[i-1].pts)
      && row.timestampSeconds === row.pts * tb.numerator / tb.denominator
      && integer(row.width,1,8192) && integer(row.height,1,8192) && row.width*row.height <= MAX_PIXELS
      && integer(row.bytes,1,128*1024*1024) && hex(row.sha256), 'Invalid frame index row ' + i);
    if (!names.delete(file)) missing.push(i);
    else {
      const bytes = readRegular(path.join(dir,file), 128*1024*1024);
      check(bytes.length === row.bytes && sha(bytes) === row.sha256, 'Frame checksum mismatch: ' + file);
      present.push(row);
    }
  }
  check(!names.size, 'Unexpected frame images');
  check(rows[0].timestampSeconds === m.firstTimestampSeconds && rows.at(-1)!.timestampSeconds === m.lastTimestampSeconds, 'Manifest time bounds mismatch');
  check(!missing.length || allowPartial, 'Missing frame images; use --allow-partial only for intentional sample bundles');
  check(present.length > 0, 'No verified images');
  return { dir, manifest:m, present, missing };
}
function decodeRgb(dir: string, row: FrameRow): Buffer {
  // Decode the exact verified bytes, not a path that might change after verification.
  const bytes=readRegular(path.join(dir,row.file),128*1024*1024);
  check(bytes.length===row.bytes && sha(bytes)===row.sha256,'Frame changed before decode: '+row.file);
  const demuxers: Record<string, string | undefined>={'.png':'png_pipe','.jpg':'jpeg_pipe','.webp':'webp_pipe'};
  const demuxer=demuxers[path.extname(row.file)];
  check(demuxer,'Unsupported image extension');
  const result = spawnSync('ffmpeg', ['-hide_banner','-nostdin','-loglevel','info','-xerror',
    '-protocol_whitelist','pipe','-f',demuxer,'-i','pipe:0','-map','0:v:0','-an','-sn','-dn',
    '-vf','showinfo','-frames:v','1','-pix_fmt','rgb24','-threads:v','1','-f','rawvideo','pipe:1'],
    { input:bytes, windowsHide:true, maxBuffer:row.width*row.height*3+1024*1024 });
  if (result.error) throw result.error;
  check(result.status === 0, 'FFmpeg image decode failed: ' + row.file + ' ' + String(result.stderr).slice(-500));
  const dims = /\[Parsed_showinfo_\d+ @ [^\]]+\].*?\bs:(\d+)x(\d+)/.exec(String(result.stderr));
  check(dims && Number(dims[1]) === row.width && Number(dims[2]) === row.height
    && result.stdout.length === row.width*row.height*3, 'Decoded image dimensions mismatch: ' + row.file);
  return result.stdout;
}
// Conservative white-margin heuristic. Coordinates are half-open pixel rectangles.
function viewport(rgb: Pixels, w: number, h: number): Viewport | null {
  const white = (x: number,y: number) => {
    const i=(y*w+x)*3, a=rgb[i], b=rgb[i+1], c=rgb[i+2];
    return Math.min(a,b,c)>=235 && Math.max(a,b,c)-Math.min(a,b,c)<=15;
  };
  const ys=Math.max(1,Math.floor(h*.85)), step=Math.max(1,Math.floor(ys/256));
  const margin = (x: number) => {
    let count=0,n=0;
    for(let y=0;y<ys;y+=step){count+=Number(white(x,y));n++;}
    return count/n>=.95;
  };
  let left=0,right=w;
  while(left<w && margin(left)) left++;
  while(right>left && margin(right-1)) right--;
  if(left<w*.02 || w-right<w*.02 || right-left<w*.4) return null;
  const dark = (y: number) => {
    let n=0,d=0;
    for(let x=left;x<right;x+=Math.max(1,Math.floor((right-left)/512))){
      const i=(y*w+x)*3; n++; d+=Number(Math.min(rgb[i],rgb[i+1],rgb[i+2])<180);
    }
    return d/n;
  };
  // Require a sustained light separator after a substantial dark content region.
  const gap=Math.max(3,Math.ceil(h*.009));
  let bottom=null, run=0;
  for(let y=Math.floor(h*.65);y<h;y++){
    run=dark(y)<.08?run+1:0;
    if(run>=gap){const candidate=y-run+1;
      if(candidate>h*.65 && dark(Math.max(0,candidate-gap))>.15){bottom=candidate;break;}
    }
  }
  if(bottom!==null && bottom>=h*.5)
    return { x:left,y:0,width:right-left,height:bottom,method:'white-side-margins-light-footer-v1',status:'candidate' };
  // Cropped recordings may end in only a few white rows, with no footer.
  // Keep the original separator rule; the fallback requires stronger evidence
  // at the terminal edge and both side margins across the full image height.
  const whiteFraction=(x0: number,x1: number,y0: number,y1: number)=>{
    let n=0,count=0;
    for(let y=y0;y<y1;y+=Math.max(1,Math.floor((y1-y0)/256)))
      for(let x=x0;x<x1;x+=Math.max(1,Math.floor((x1-x0)/512))){
        count+=Number(white(x,y));n++;
      }
    return n?count/n:0;
  };
  let edge=h;
  while(edge>h-gap && whiteFraction(left,right,edge-1,edge)>=.95)edge--;
  const band=h-edge;
  if(band<3 || band>=gap || edge<=h*.65) return null;
  if(whiteFraction(0,left,0,h)<.985 || whiteFraction(right,w,0,h)<.985) return null;
  let transition=false;
  for(let y=Math.max(0,edge-gap);y<edge;y++)if(dark(y)>=.2){transition=true;break;}
  if(!transition)return null;
  return { x:left,y:0,width:right-left,height:edge,method:'white-side-margins-terminal-edge-v1',status:'candidate' };
}
function validRect(value: unknown): value is Rect {
  if (!value || typeof value !== 'object') return false;
  const rect = value as Rect;
  return (['x','y','width','height'] as const).every(k=>typeof rect[k]==='number'&&Number.isFinite(rect[k]))
    && rect.x>=0&&rect.y>=0&&rect.width>0&&rect.height>0
    && rect.x+rect.width<=1&&rect.y+rect.height<=1;
}
function project(rect: Rect, box: Rect): Rect {
  return {x:box.x+rect.x*box.width,y:box.y+rect.y*box.height,width:rect.width*box.width,height:rect.height*box.height};
}
// Regional mean RGB descriptor; low-dimensional, not OCR or trained detection.
function descriptor(rgb: Pixels,w: number,h: number,rect: Rect): number[] {
  const out=[];
  for(let gy=0;gy<8;gy++)for(let gx=0;gx<16;gx++){
    const x0=Math.floor(rect.x+rect.width*gx/16), x1=Math.min(w,Math.max(x0+1,Math.ceil(rect.x+rect.width*(gx+1)/16)));
    const y0=Math.floor(rect.y+rect.height*gy/8), y1=Math.min(h,Math.max(y0+1,Math.ceil(rect.y+rect.height*(gy+1)/8)));
    let n=0,a=0,b=0,c=0;
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
      const i=(y*w+x)*3; a+=rgb[i];b+=rgb[i+1];c+=rgb[i+2];n++;
    }
    check(n>0,'Empty template region');out.push(a/n,b/n,c/n);
  }
  return out;
}
const distance=(a: readonly number[],b: readonly number[])=>a.reduce((s,v,i)=>s+Math.abs(v-b[i]),0)/(a.length*255);
function mapData(): MapData {
  return {maps: BattleData.maps, terrain: TerrainData};
}
function prepareProfile(profile: Profile | null,bundle: Bundle,decode: Decoder=decodeRgb,data: ()=>MapData=mapData): Prepared {
  if(!profile)return {templates:[],grid:null,startButton:null};
  check(profile.schemaVersion===1 && profile.signature===bundle.manifest.signature, 'Profile must bind to this extractor signature');
  const rows=new Map(bundle.present.map(r=>[r.index,r]));
  const cache=new Map<number,{row:FrameRow;rgb:Pixels;box:Viewport}>();
  function reference(index: number){
    check(integer(index,0,bundle.manifest.frameCount-1)&&rows.has(index),'Profile reference frame missing');
    if(!cache.has(index)){
      const row=rows.get(index)!,rgb=decode(bundle.dir,row),box=viewport(rgb,row.width,row.height);
      check(box,'Profile reference has no viewport candidate');
      cache.set(index,{row,rgb,box});
    }
    return cache.get(index)!;
  }
  check(Array.isArray(profile.templates??[]) && (profile.templates??[]).length<=12,'Invalid template list');
  const templates=(profile.templates??[]).map(t=>{
    check(states.has(t.state)&&validRect(t.roi),'Invalid template state or normalized ROI');
    const ref=reference(t.frameIndex);
    const rect=project(t.roi,ref.box);
    check(rect.width>=16&&rect.height>=8,'Template ROI too small');
    return {state:t.state,frameIndex:t.frameIndex,roi:t.roi,feature:descriptor(ref.rgb,ref.row.width,ref.row.height,rect)};
  });
  let grid: Grid|null=null;
  if(profile.grid){
    const g=profile.grid,{maps,terrain}=data();
    const cells=Object.hasOwn(terrain,g.mapId)?terrain[g.mapId]:null;
    check(Object.hasOwn(maps,g.mapId)&&Array.isArray(cells)&&cells.length&&cells.every(r=>Array.isArray(r)&&r.length===cells[0].length)
      && validRect(g.rect),'Unknown map or invalid normalized grid rectangle');
    reference(g.frameIndex);
    grid={mapId:g.mapId,mapName:maps[g.mapId].name,rows:cells.length,columns:cells[0].length,rect:g.rect,referenceFrameIndex:g.frameIndex};
  }

  // The start flag, not building availability, is the phase signal.
  // Nightmare mode allows construction after the battle has started.
  check(profile.mapAnchors===undefined,'mapAnchors was an unreleased prototype; use startButton');
  let startButton: Button|null=null;
  if(profile.startButton!==undefined){
    const a=profile.startButton;
    check(a && validRect(a.roi),'Invalid start button normalized ROI');
    const features: IconReference[]=[];
    const seen=new Set();
    for(const phase of ['setup','started'] as const){
      const indices=a[phase==='setup'?'setupFrameIndices':'startedFrameIndices'];
      check(Array.isArray(indices)&&indices.length>=1&&indices.length<=6,'Start button requires 1–6 reference frames for '+phase);
      for(const index of indices){
        check(!seen.has(index),'Start button reference frames must be distinct');
        seen.add(index);
        const ref=reference(index),rect=project(a.roi,ref.box);
        check(rect.width>=16&&rect.height>=8,'Start button ROI too small');
        const icon=describeIcon(ref.rgb,ref.row.width,ref.row.height,rect);
        check(icon,'Insufficient shape edges in start button reference frame '+index);
        features.push({phase,frameIndex:index,icon});
      }
    }
    startButton={roi:a.roi,features};
  }
  return {templates,grid,startButton};
}
// Portable descriptors are derived from reviewed source frames; no image bytes
// are embedded. The checksum identifies the artifact, not the truth of labels.
const LIB_ALGORITHM='rgb-mae-16x8-v1';
function createTemplateLibrary(profile: Profile | null,bundle: Bundle,decode: Decoder=decodeRgb): Library{
  const prepared=prepareProfile(profile,bundle,decode);
  check(prepared.startButton||prepared.templates.length,'Profile has no reusable visual templates');
  const rows=new Map(bundle.present.map(r=>[r.index,r]));
  const provenance=(index: number): Provenance=>{
    const row=rows.get(index)!;
    return {frameIndex:index,frameSha256:row.sha256,pts:row.pts,timestampSeconds:row.timestampSeconds};
  };
  const payload={
    schemaVersion:2,algorithm:LIB_ALGORITHM,iconAlgorithm:ICON_VERSION,
    source:{key:bundle.manifest.source.key,sourceSha256:bundle.manifest.source.sha256,
      extractionSignature:bundle.manifest.signature,indexSha256:bundle.manifest.indexSha256,
      profileSha256:sha(JSON.stringify(profile))},
    startButton:prepared.startButton?{roi:prepared.startButton.roi,
      features:prepared.startButton.features.map(t=>({phase:t.phase,icon:t.icon,...provenance(t.frameIndex)}))}:null,
    templates:prepared.templates.map(t=>({state:t.state,roi:t.roi,feature:t.feature,...provenance(t.frameIndex)}))
  };
  return {...payload,checksum:sha(JSON.stringify(payload))};
}
function prepareLibrary(library: Library): Prepared{
  check(library&&library.schemaVersion===2&&library.algorithm===LIB_ALGORITHM
    &&library.iconAlgorithm===ICON_VERSION,'Unsupported template library schema or algorithm; re-export schema 2 from original reference frames');
  const {checksum,...payload}=library;
  check(hex(checksum)&&sha(JSON.stringify(payload))===checksum,'Template library checksum mismatch');
  const source=library.source;
  check(source&&/^BV[A-Za-z0-9]{10}-p[1-9]\d*$/.test(source.key)
    &&(['sourceSha256','extractionSignature','indexSha256','profileSha256'] as const).every(k=>hex(source[k])),
    'Invalid template library source');
  const evidence=(t: Provenance)=>t&&integer(t.frameIndex,0,99999)&&hex(t.frameSha256)
    &&integer(t.pts,0,Number.MAX_SAFE_INTEGER)&&Number.isFinite(t.timestampSeconds)&&t.timestampSeconds>=0;
  const feature=(t: Template & Provenance)=>evidence(t)&&Array.isArray(t.feature)&&t.feature.length===384&&t.feature.every(v=>Number.isFinite(v)&&v>=0&&v<=255);
  check(Array.isArray(library.templates)&&library.templates.length<=12
    &&library.templates.every(t=>feature(t)&&states.has(t.state)&&validRect(t.roi)),'Invalid reusable state template');
  const button=library.startButton;
  if(button!==null){
    check(button&&validRect(button.roi)&&Array.isArray(button.features)&&button.features.length>=2&&button.features.length<=12
      &&button.features.every(t=>evidence(t)&&['setup','started'].includes(t.phase))
      &&['setup','started'].every(p=>{const n=button.features.filter(t=>t.phase===p).length;return n>=1&&n<=6;})
      &&new Set(button.features.map(t=>t.frameIndex)).size===button.features.length,'Invalid reusable start button');
  }
  check(button||library.templates.length,'Empty template library');
  if(button)check(button.features.every(t=>validIconFeature(t.icon)),'Invalid reusable shape feature');
  // Legacy schema 2 RGB flag descriptors are not needed by the detector.
  return {templates:library.templates,grid:null,startButton:button?{roi:button.roi,features:button.features.map(({feature,...t})=>t)}:null,
    flagDetector:'chamfer',librarySource:source,libraryChecksum:checksum};
}
// Compact observation runs. Unknown is an observation, not a negative label;
// missing/error records break runs and cannot establish an adjacent transition.
function buildTimeline(records: readonly TimelineRecord[]){
  const runs: TimelineSegment[]=[],events: TimelineEvent[]=[];
  const evidence=(r: TimelineFrame): Evidence=>({index:r.index,pts:r.pts,timestampSeconds:r.timestampSeconds,sha256:r.sha256});
  const label=(r: TimelineRecord): string[]=>r.type==='frame'?[
    r.mapPresence?.status==='candidate'?r.mapPresence.value:'unknown',
    r.battlePhase?.status==='candidate'?r.battlePhase.value:'unknown',
    r.battleState?.status==='candidate'?r.battleState.value:'unknown'
  ]:['unavailable','unavailable','unavailable'];
  let previous: TimelineFrame|null=null,beforePrevious: TimelineFrame|null=null,current: TimelineSegment|null=null;
  for(const row of records){
    if(row.type!=='frame'){previous=null;beforePrevious=null;current=null;continue;}
    const [map,phase,state]=label(row);
    const adjacent=previous!==null&&row.index===previous.index+1;
    const same=adjacent&&current&&current.mapPresence===map&&current.battlePhase===phase&&current.battleState===state;
    if(same && current){current.last=evidence(row);current.frameCount++;}
    else{
      current={type:'timeline-segment',mapPresence:map,battlePhase:phase,battleState:state,
        first:evidence(row),last:evidence(row),frameCount:1,status:'candidate-observations'};
      runs.push(current);
    }
    if(adjacent && previous){
      const [pm,pp,ps]=label(previous);
      if(pp==='setup'&&phase==='started'&&pm==='in-map'&&map==='in-map'){
        events.push({type:'timeline-event',event:'battle-start-candidate',status:'candidate',previous:evidence(previous),observed:evidence(row),
          interval:{afterSeconds:previous.timestampSeconds,atOrBeforeSeconds:row.timestampSeconds}});
      }
      // A single observed unknown frame may widen the candidate interval,
      // but never bridge missing/error frames, long gaps or known end states.
      if(pp==='unknown'&&ps==='unknown'&&phase==='started'&&map==='in-map'
        &&beforePrevious&&previous.index===beforePrevious.index+1
        &&label(beforePrevious)[0]==='in-map'&&label(beforePrevious)[1]==='setup'
        &&!['victory','defeat'].includes(label(beforePrevious)[2])&&!['victory','defeat'].includes(state)
        &&previous.timestampSeconds>beforePrevious.timestampSeconds&&row.timestampSeconds>previous.timestampSeconds
        &&row.timestampSeconds-beforePrevious.timestampSeconds<=2){
        events.push({type:'timeline-event',event:'battle-start-gap-candidate',status:'candidate',
          previous:evidence(beforePrevious),observed:evidence(row),unknownFrames:[evidence(previous)],
          interval:{afterSeconds:beforePrevious.timestampSeconds,atOrBeforeSeconds:row.timestampSeconds}});
      }
      if(['victory','defeat'].includes(state)&&state!==ps){
        events.push({type:'timeline-event',event:state+'-first-observed-candidate',status:'candidate',
          previous:evidence(previous),observed:evidence(row)});
      }
    }else if(['victory','defeat'].includes(state)){
      events.push({type:'timeline-event',event:state+'-first-observed-candidate',status:'candidate',previous:null,observed:evidence(row)});
    }
    beforePrevious=previous;previous=row;
  }
  return {runs,events};
}
function startButtonEvidence(rgb: Pixels,row: FrameRow,box: Rect|null,button: Button|null,tracker: Tracker|null=null,sourceSignature: string|null=null): FlagEvidence{
  const unknown=(reason: string,extra: Partial<Label>={})=>({
    mapPresence:{value:'unknown',status:'unknown',reason},
    battlePhase:{value:'unknown',status:'unknown',reason,...extra}
  });
  if(!box){tracker?.reset();return unknown('no-viewport');}
  if(!button){tracker?.reset();return unknown('no-start-button-template');}
  const rect=project(button.roi,box);
  if(rect.width<16||rect.height<8){tracker?.reset();return unknown('start-button-roi-too-small');}
  const result=tracker?tracker.observe(rgb,row,box,rect,sourceSignature):null;
  const detection=result?result.detection:detectIcon(rgb,row,box,rect,button.features);
  if(!detection.matched || !('rect' in detection))return {...unknown(detection.reason),iconDetection:{method:ICON_VERSION,...detection}};
  const color=result?.color ?? classifyIconState(rgb,row,detection.rect,button.features);
  return {
    iconDetection:{method:ICON_VERSION,...detection},
    mapPresence:{value:'in-map',status:'candidate',method:ICON_VERSION,distance:detection.score,referenceFrameIndex:detection.referenceFrameIndex,matchedRect:detection.rect},
    battlePhase:{value:color.value,status:color.value==='unknown'?'unknown':'candidate',
      method:'flag-color-state-v1',reason:color.reason,color:color.color,scores:color.scores}
  };

}
function analyzeFrame(bundle: Bundle,row: FrameRow,prepared: Prepared,decode: Decoder=decodeRgb,tracker: Tracker|null=null): AnalysisFrame{
  const rgb=decode(bundle.dir,row), box=viewport(rgb,row.width,row.height);
  let battleState: Label={value:'unknown',status:'unknown',reason:box?'no-template-match':'no-viewport'};
  let grid: AnalysisFrame['grid']=null;
  if(box){
    const scores=new Map<string,{state:string;distance:number;referenceFrameIndex:number}>();
    for(const t of prepared.templates){
      const rect=project(t.roi,box);
      if(rect.width<16||rect.height<8)continue;
      const d=distance(t.feature,descriptor(rgb,row.width,row.height,rect));
      if(!scores.has(t.state)||d<scores.get(t.state)!.distance)scores.set(t.state,{state:t.state,distance:d,referenceFrameIndex:t.frameIndex});
    }
    const ranked=[...scores.values()].sort((a,b)=>a.distance-b.distance);
    const best=ranked[0],second=ranked[1];
    if(best && best.distance<=.045 && (!second || second.distance-best.distance>=.015)){
      battleState={value:best.state,status:'candidate',method:'review-template-rgb-mae-v1',distance:best.distance,referenceFrameIndex:best.referenceFrameIndex};
    }else if(best){battleState.reason='weak-or-ambiguous-template';}
    if(prepared.grid){
      const {rect,...metadata}=prepared.grid;
      const pixels=project(rect,box);
      grid={...metadata,rect:pixels,cellWidth:pixels.width/metadata.columns,cellHeight:pixels.height/metadata.rows,status:'candidate',method:'user-profile-projection-v1'};
    }
  }
  const start=performance.now();
  const flag=startButtonEvidence(rgb,row,box,prepared.startButton,tracker,bundle.manifest.signature);
  const flagDetectionMs=performance.now()-start;
  return {type:'frame',sourceKey:bundle.manifest.source.key,extractionSignature:bundle.manifest.signature,
    index:row.index,file:row.file,sha256:row.sha256,pts:row.pts,timestampSeconds:row.timestampSeconds,
    width:row.width,height:row.height,viewport:box,...flag,...(tracker?{flagDetectionMs}:{}),grid,battleState,bossHP:null,wave:null,reviewStatus:'unreviewed'};
}
// npm runs scripts from the package directory, not the caller's directory.
// INIT_CWD alone may be inherited by unrelated Node processes; require npm's
// lifecycle marker as well. Absolute paths retain their normal interpretation.
function resolveInputPath(value: string, cwd=process.cwd(), env: NodeJS.ProcessEnv=process.env){
  const base=env.npm_lifecycle_event && env.INIT_CWD && path.isAbsolute(env.INIT_CWD)
    ? env.INIT_CWD : cwd;
  return path.resolve(base,value);
}
function requireInputPath(value: string, option: string, kind: 'directory'|'file'){
  const resolved=resolveInputPath(value);
  let stat;
  try{stat=fs.statSync(resolved);}
  catch(e){
    if(e instanceof Error && 'code' in e && (e.code==='ENOENT'||e.code==='ENOTDIR'))throw Error(option+' path not found: '+resolved+' (input: '+value+')');
    throw Error(option+' cannot access path: '+resolved+' ('+message(e)+')');
  }
  check(kind==='directory'?stat.isDirectory():stat.isFile(),option+' must be a '+kind+': '+resolved);
  return resolved;
}
function main(argv=process.argv.slice(2),emit: (value: unknown)=>void=x=>console.log(JSON.stringify(x))){
  const {values:o}=parseArgs({args:argv,options:{frames:{type:'string'},analyze:{type:'boolean'},'allow-partial':{type:'boolean'},profile:{type:'string'},'template-library':{type:'string'},'export-templates':{type:'boolean'},timeline:{type:'boolean'},'no-flag-cache':{type:'boolean'},help:{type:'boolean'}},strict:true});
  if(o.help){console.log('Frame Analyzer: --frames DIR [--analyze] [--allow-partial] [--profile JSON | --template-library JSON] [--timeline] [--no-flag-cache]\nExport: --frames DIR --profile JSON --export-templates\nDefault verifies evidence only. --analyze emits per-frame JSONL candidates; no files written.\nRelative --frames, --profile and --template-library paths use npm INIT_CWD when launched by npm; otherwise the current directory.');return 0;}
  check(o.frames,'--frames is required');
  check(o.profile===undefined||o.analyze||o['export-templates'],'--profile requires --analyze or --export-templates');
  check(!o['export-templates']||(o.profile&&!o.analyze&&!o['template-library']&&!o.timeline),'--export-templates requires --profile and cannot be combined with analysis');
  check(o['template-library']===undefined||(o['template-library']&&o.analyze&&!o.profile),'--template-library requires --analyze and is mutually exclusive with --profile');
  check(!o.timeline||o.analyze,'--timeline requires --analyze');
  check(!o['no-flag-cache']||(o.analyze&&(o['template-library']||o.profile)),'--no-flag-cache requires --analyze with a profile or template library');
  check(o.profile===undefined||o.profile.length>0,'--profile requires a non-empty file path');
  const framesDir=requireInputPath(o.frames,'--frames','directory');
  const profilePath=o.profile!==undefined?requireInputPath(o.profile,'--profile','file'):null;
  for(const name of ['manifest.json','frames.jsonl']){
    const file=path.join(framesDir,name);
    if(!fs.existsSync(file))throw Error('--frames is missing '+name+': '+file+' (select an extractor signature directory)');
  }
  const bundle=loadBundle(framesDir,o['allow-partial']);
  const profile=profilePath?JSON.parse(readRegular(profilePath,1024*1024).toString('utf8').replace(/^\uFEFF/,'')) as Profile:null;
  if(o['export-templates']){emit(createTemplateLibrary(profile,bundle));return 0;}
  const libraryPath=o['template-library']?requireInputPath(o['template-library'],'--template-library','file'):null;
  const library=libraryPath?JSON.parse(readRegular(libraryPath,1024*1024).toString('utf8').replace(/^\uFEFF/,'')) as Library:null;
  const prepared=libraryPath?prepareLibrary(library!):prepareProfile(profile,bundle);
  const tracker=prepared.startButton?createIconTracker(prepared.startButton.features,{enabled:!o['no-flag-cache']}):null;
  check(!o['no-flag-cache']||tracker,'--no-flag-cache requires a start button template');
  emit({type:'plan',schemaVersion:1,algorithm:'frame-analyzer-v1',mode:o.analyze?'analyze':'verify',
    sourceKey:bundle.manifest.source.key,sourceSha256:bundle.manifest.source.sha256,extractionSignature:bundle.manifest.signature,
    indexSha256:bundle.manifest.indexSha256,extractorCoverage:bundle.manifest.coverage,expected:bundle.manifest.frameCount,
    present:bundle.present.length,missing:bundle.missing,profileSha256:profile?sha(JSON.stringify(profile)):null,
    ...(library?{templateLibraryChecksum:prepared.libraryChecksum,templateLibrarySource:prepared.librarySource,flagDetector:prepared.flagDetector}:{}),
    ...(tracker?{flagDetector:'chamfer',flagCache:{enabled:!o['no-flag-cache'],policy:CACHE_POLICY}}:{}),
    ...(o.timeline?{timeline:true}:{})});
  let failures=0,viewports=0,candidates=0,mapCandidates=0,phaseCandidates=0;
  const observations: TimelineRecord[]=[];
  let flagFullSearches=0,flagCacheHits=0,flagDetectionMs=0;
  if(o.analyze)for(const row of bundle.present){
    try{const result=analyzeFrame(bundle,row,prepared,decodeRgb,tracker);viewports+=Number(Boolean(result.viewport));candidates+=Number(result.battleState.status==='candidate');mapCandidates+=Number(result.mapPresence.status==='candidate');phaseCandidates+=Number(result.battlePhase.status==='candidate');
      if(tracker){result.flagDetector='chamfer';const detection=result.iconDetection;
        flagFullSearches+=Number(detection && 'searchMode' in detection && detection.searchMode==='full' || false);
        flagCacheHits+=Number(detection && 'searchMode' in detection && detection.searchMode==='cached' || false);
        flagDetectionMs+=result.flagDetectionMs ?? 0;}
      if(library){result.templateLibraryChecksum=prepared.libraryChecksum;result.templateLibrarySource=prepared.librarySource;result.flagDetector=prepared.flagDetector;}
      if(o.timeline)observations.push(result);emit(result);}
    catch(e){tracker?.reset();failures++;const error={type:'error' as const,index:row.index,file:row.file,error:message(e)};if(o.timeline)observations.push(error);emit(error);}
  }
  let timelineCounts={};
  if(o.timeline){const {runs,events}=buildTimeline(observations);for(const record of [...runs,...events])emit(record);
    timelineCounts={timelineSegments:runs.length,timelineEvents:events.length};}
  emit({type:'summary',mode:o.analyze?'analyze':'verify',coverage:bundle.missing.length?'partial':'all-indexed-images',
    processed:o.analyze?bundle.present.length-failures:bundle.present.length,viewportCandidates:viewports,stateCandidates:candidates,mapCandidates,phaseCandidates,failures,...(tracker?{flagFullSearches,flagCacheHits,flagDetectionMs}:{}),...timelineCounts});
  return failures?1:0;
}
export {loadBundle,decodeRgb,viewport,prepareProfile,analyzeFrame,main,mapData,resolveInputPath,createTemplateLibrary,prepareLibrary,buildTimeline};
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{process.exitCode=main();}catch(e){console.error(message(e));process.exitCode=1;}}
