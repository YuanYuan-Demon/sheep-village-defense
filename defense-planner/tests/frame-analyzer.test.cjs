'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {loadBundle,decodeRgb,viewport,prepareProfile,analyzeFrame,main,mapData,resolveInputPath,createTemplateLibrary,prepareLibrary,buildTimeline,searchStartButton}=require('../scripts/frame-analyzer.cjs');
const {describeIcon,detectIcon,classifyIconState,validIconFeature,createIconTracker,CACHE_POLICY}=require('../scripts/vision/icon-detector.cjs');
const sha=x=>createHash('sha256').update(x).digest('hex');
function fixture(t,format='png',images=[Buffer.from('fake1'),Buffer.from('fake2')]){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'analyzer 测试-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const ext=format==='webp-lossless'?'webp':format;
  const config={format},source={key:'BV1TEad6nErK-p1',sha256:sha('source')},ffmpegVersion='test';
  const rows=images.map((image,index)=>{const file='frame-'+String(index).padStart(6,'0')+'.'+ext;fs.writeFileSync(path.join(dir,file),image);
    return {index,file,pts:index*1000,timestampSeconds:index,width:200,height:120,bytes:image.length,sha256:sha(image)};});
  const index=rows.map(x=>JSON.stringify(x)).join('\n')+'\n';fs.writeFileSync(path.join(dir,'frames.jsonl'),index);
  const m={schemaVersion:1,source,config,ffmpegVersion,signature:sha(JSON.stringify({schemaVersion:1,key:source.key,sourceSha256:source.sha256,config,ffmpegVersion})),
    frameCount:rows.length,indexSha256:sha(index),coverage:'complete',timeBase:{numerator:1,denominator:1000},firstTimestampSeconds:0,lastTimestampSeconds:rows.length-1};
  fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(m));return {dir,m,rows};
}
function rgb(value=50){
  const a=Buffer.alloc(200*120*3,255);
  for(let y=0;y<100;y++)for(let x=20;x<180;x++){const i=(y*200+x)*3;a.fill(value,i,i+3);}
  return a;
}
test('verify complete bundles, partial opt-in, corrupted images/index and unexpected files',t=>{
  const {dir,rows}=fixture(t);
  assert.equal(loadBundle(dir).present.length,2);
  fs.unlinkSync(path.join(dir,rows[0].file));
  assert.throws(()=>loadBundle(dir),/Missing frame/);
  assert.deepEqual(loadBundle(dir,true).missing,[0]);
  fs.writeFileSync(path.join(dir,rows[1].file),'bad');
  assert.throws(()=>loadBundle(dir,true),/checksum/);
  fs.writeFileSync(path.join(dir,rows[1].file),'fake2');
  fs.writeFileSync(path.join(dir,'frame-999999.webp'),'extra');
  assert.throws(()=>loadBundle(dir,true),/Unexpected/);
  fs.unlinkSync(path.join(dir,'frame-999999.webp'));
  fs.appendFileSync(path.join(dir,'frames.jsonl'),'\n');
  assert.throws(()=>loadBundle(dir,true),/index checksum/);
});
test('signature, ordered index and path traversal cannot be forged by changing index checksum alone',t=>{
  const {dir,m,rows}=fixture(t);
  const write=()=>fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(m));
  m.config.format='jpg';write();assert.throws(()=>loadBundle(dir),/signature mismatch/);
  m.config.format='png';rows[0].file='../outside.png';
  const raw=rows.map(JSON.stringify).join('\n')+'\n';m.indexSha256=sha(raw);
  fs.writeFileSync(path.join(dir,'frames.jsonl'),raw);write();
  assert.throws(()=>loadBundle(dir),/Invalid frame index row/);
});
test('viewport detects white side margins and sustained footer, otherwise abstains',()=>{
  assert.deepEqual(viewport(rgb(),200,120),{x:20,y:0,width:160,height:100,method:'white-side-margins-light-footer-v1',status:'candidate'});
  assert.equal(viewport(Buffer.alloc(200*120*3,50),200,120),null);
  assert.equal(viewport(Buffer.alloc(200*120*3,255),200,120),null);
});
test('bound templates and map grid yield candidates, weak and ambiguous matches stay unknown',t=>{
  const {dir,m}=fixture(t),b=loadBundle(dir),decode=(_d,row)=>rgb(row.index?120:50);
  const roi={x:.2,y:.2,width:.6,height:.4};
  const profile={schemaVersion:1,signature:m.signature,templates:[{frameIndex:0,state:'victory',roi}],
    grid:{mapId:'m0E',frameIndex:0,rect:roi}};
  const prepared=prepareProfile(profile,b,decode);
  const result=analyzeFrame(b,b.present[0],prepared,decode);
  assert.equal(result.battleState.value,'victory');assert.equal(result.battleState.status,'candidate');
  assert.equal(result.grid.mapId,'m0E');assert.equal(result.grid.columns,13);assert.equal(result.grid.rows,10);
  assert.equal(result.bossHP,null);assert.equal(result.reviewStatus,'unreviewed');
  assert.equal(analyzeFrame(b,b.present[1],prepared,decode).battleState.value,'unknown');
  profile.templates.push({frameIndex:0,state:'defeat',roi});
  assert.equal(analyzeFrame(b,b.present[0],prepareProfile(profile,b,decode),decode).battleState.value,'unknown');
  assert.throws(()=>prepareProfile({...profile,signature:'bad'},b,decode),/bind/);
  assert.throws(()=>prepareProfile({...profile,grid:{...profile.grid,mapId:'not-map'}},b,decode),/Unknown map/);
  assert.equal(mapData().maps.m0E.name,'烈焰熔炉');
});
test('default CLI verifies only, explicit partial coverage and read-only output',t=>{
  const {dir,rows}=fixture(t);fs.unlinkSync(path.join(dir,rows[1].file));const out=[];
  assert.equal(main(['--frames',dir,'--allow-partial'],x=>out.push(x)),0);
  assert.equal(out[0].mode,'verify');assert.deepEqual(out[0].missing,[1]);assert.equal(out[1].coverage,'partial');
  assert.equal(fs.readdirSync(dir).length,3);
});
const available=spawnSync('ffmpeg',['-version'],{stdio:'ignore',windowsHide:true}).status===0;
test('native FFmpeg decodes PNG/JPEG/WebP and detects synthetic viewport', {skip:!available&&!process.env.FRAME_EXTRACTOR_REQUIRE_FFMPEG?'FFmpeg not installed':false},t=>{
  assert.ok(available);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'analyzer image-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  for(const [format,codec] of [['png','png'],['jpg','mjpeg'],['webp','libwebp'],['webp-lossless','libwebp']]){
    const file=path.join(tmp,'image.'+(format==='webp-lossless'?'webp':format));
    const run=spawnSync('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','200x120','-i','pipe:0','-frames:v','1','-c:v',codec,'-threads:v','1',...(format==='webp-lossless'?['-lossless','1']:[]),file],{input:rgb(),windowsHide:true});
    assert.equal(run.status,0,String(run.stderr));
    const {dir}=fixture(t,format,[fs.readFileSync(file)]),b=loadBundle(dir),row=b.present[0];
    const result=analyzeFrame(b,row,prepareProfile(null,b));
    assert.ok(result.viewport,format);assert.equal(result.battleState.value,'unknown');
    assert.equal(decodeRgb(dir,row).length,200*120*3);
  }
});

test('native decoder rejects changes after bundle verification without decoding different evidence',t=>{
  const {dir,rows}=fixture(t);const b=loadBundle(dir);
  fs.writeFileSync(path.join(dir,rows[0].file),'changed');
  assert.throws(()=>decodeRgb(dir,b.present[0]),/Frame changed before decode/);
});

test('relative inputs resolve against npm invocation directory or direct Node cwd; absolute paths stay absolute',()=>{
  const cwd=path.resolve(os.tmpdir(),'package'), origin=path.resolve(os.tmpdir(),'caller 测试');
  const env={npm_lifecycle_event:'video:analyze',INIT_CWD:origin};
  for(const value of ['frames dir','profile.json']){
    assert.equal(resolveInputPath(value,cwd,env),path.join(origin,value));
    assert.equal(resolveInputPath(value,cwd,{INIT_CWD:origin}),path.join(cwd,value));
    assert.equal(resolveInputPath(value,cwd,{npm_lifecycle_event:'video:analyze'}),path.join(cwd,value));
    assert.equal(resolveInputPath(value,cwd,{...env,INIT_CWD:'relative'}),path.join(cwd,value));
    assert.equal(resolveInputPath(path.join(origin,value),cwd,env),path.join(origin,value));
  }
});
// On Windows do not pass npm.cmd through cmd.exe: a second command-line
// parser can change quoted arguments before npm receives them.
function invokeNpm(args,options){
  const candidates=[];
  if(process.env.npm_execpath && path.basename(process.env.npm_execpath).toLowerCase()==='npm-cli.js'){
    candidates.push(process.env.npm_execpath);
  }
  if(process.platform==='win32'){
    const dirs=[path.dirname(process.execPath)];
    // Typical Node installers and version managers put npm-cli.js beside node.exe
    // or beside npm.cmd. Look through PATH without executing a shell.
    for(const entry of (process.env.PATH||process.env.Path||'').split(path.delimiter)){
      if(entry)dirs.push(entry.replace(/^"|"$/g,''));
    }
    for(const dir of dirs)candidates.push(path.join(dir,'node_modules','npm','bin','npm-cli.js'));
  }
  const cli=candidates.find(file=>path.isAbsolute(file)&&fs.existsSync(file));
  if(cli)return spawnSync(process.execPath,[cli,...args],options);
  if(process.platform==='win32')throw Error('Cannot locate npm-cli.js; install Node.js with npm or run the tests via npm');
  return spawnSync('npm',args,options);
}
test('CLI resolves both paths under a real npm --prefix invocation and direct Node invocation',t=>{
  const {dir,m}=fixture(t), root=path.dirname(dir);
  const caller=fs.mkdtempSync(path.join(root,'analyzer caller 测试-'));
  t.after(()=>fs.rmSync(caller,{recursive:true,force:true}));
  const pkg=path.join(caller,'package dir');fs.mkdirSync(pkg);
  const frames=path.join(caller,'frames dir');fs.renameSync(dir,frames);
  const profile=path.join(caller,'profile 测试.json');
  const profileData={schemaVersion:1,signature:m.signature,templates:[]};
  fs.writeFileSync(profile,JSON.stringify(profileData));
  const script=path.resolve(__dirname,'../scripts/frame-analyzer.cjs');
  fs.writeFileSync(path.join(pkg,'run.cjs'),'const {main}=require('+JSON.stringify(script)+'); try{process.exitCode=main();}catch(e){console.error(e.message);process.exitCode=1;}');
  fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({private:true,scripts:{analyze:'node run.cjs'}}));
  const env={...process.env};delete env.npm_lifecycle_event;delete env.INIT_CWD;
  const options={cwd:caller,env,encoding:'utf8',windowsHide:true};
  const launches=[
    ['direct Node',args=>spawnSync(process.execPath,[script,...args],options)],
    ['npm --prefix',args=>invokeNpm(['--prefix','package dir','run','--silent','analyze','--',...args],options)],
  ];
  function records(run,label,expectedStatus){
    assert.ifError(run.error);
    const context=label+'; exit='+run.status+'; stdout='+run.stdout+'; stderr='+run.stderr;
    assert.equal(run.status,expectedStatus,context);
    const lines=run.stdout.trim().split(/\r?\n/);
    assert.ok(lines.every(line=>line.startsWith('{')),context);
    return lines.map(line=>JSON.parse(line));
  }
  for(const [label,launch] of launches){
    for(const [framesArg,profileArg] of [['frames dir','profile 测试.json'],[frames,profile]]){
      const verified=records(launch(['--frames',framesArg]),label,0);
      assert.equal(verified[0].type,'plan');
      assert.equal(verified[0].present,2);
      assert.equal(verified.at(-1).failures,0);
      // Fake image bytes deliberately fail decoding; the exact profile hash
      // proves the profile file and both indexed images were resolved.
      const analyzed=records(launch(['--frames',framesArg,'--analyze','--profile',profileArg]),label,1);
      assert.equal(analyzed[0].type,'plan');
      assert.equal(analyzed[0].present,2);
      assert.equal(analyzed[0].profileSha256,sha(JSON.stringify(profileData)));
      assert.deepEqual(analyzed.filter(x=>x.type==='error').map(x=>x.index),[0,1]);
      assert.equal(analyzed.at(-1).failures,2);
    }
  }
});
test('missing and wrong-type paths identify the option and resolved location before decode',t=>{
  const {dir}=fixture(t);
  const absent=path.join(dir,'absent 测试');
  for(const [args,option,target,reason] of [
    [['--frames',absent],'--frames',absent,'path not found'],
    [['--frames',path.join(dir,'manifest.json')],'--frames',path.join(dir,'manifest.json'),'must be a directory'],
    [['--frames',dir,'--analyze','--profile',absent],'--profile',absent,'path not found'],
    [['--frames',dir,'--analyze','--profile',dir],'--profile',dir,'must be a file'],
  ]){
    assert.throws(()=>main(args,()=>{}),e=>e.message.includes(option)&&e.message.includes(target)&&e.message.includes(reason));
  }
  fs.unlinkSync(path.join(dir,'manifest.json'));
  assert.throws(()=>main(['--frames',dir],()=>{}),/--frames is missing manifest\.json/);
});

test('thin terminal white edge supports cropped recordings without weakening existing footer detection',()=>{
  function sample(w,h,left,right,bottom){
    const a=Buffer.alloc(w*h*3,255);
    for(let y=0;y<bottom;y++)a.fill(60,(y*w+left)*3,(y*w+right)*3);
    return a;
  }
  for(const [w,h,left,right,bottom] of [[1456,1080,104,1356,1074],[1240,920,90,1154,914]]){
    assert.deepEqual(viewport(sample(w,h,left,right,bottom),w,h),
      {x:left,y:0,width:right-left,height:bottom,method:'white-side-margins-terminal-edge-v1',status:'candidate'});
    const original=sample(w,h,left,right,h-30);
    assert.deepEqual(viewport(original,w,h),
      {x:left,y:0,width:right-left,height:h-30,method:'white-side-margins-light-footer-v1',status:'candidate'});
  }
});
test('thin terminal edge requires three white rows, intact full-height side margins and a dark transition',()=>{
  const w=320,h=920,left=25,right=295,bottom=h-5;
  function sample(value=60,edge=bottom){
    const a=Buffer.alloc(w*h*3,255);
    for(let y=0;y<edge;y++)a.fill(value,(y*w+left)*3,(y*w+right)*3);
    return a;
  }
  assert.ok(viewport(sample(),w,h));
  assert.equal(viewport(sample(60,h),w,h),null,'no terminal white edge');
  assert.equal(viewport(sample(60,h-2),w,h),null,'two rows are insufficient');
  const gray=sample();
  for(let y=bottom;y<h;y++)gray.fill(210,(y*w+left)*3,(y*w+right)*3);
  assert.equal(viewport(gray,w,h),null,'light gray is not white evidence');
  const interrupted=sample();
  for(let y=830;y<880;y++)interrupted.fill(60,y*w*3,(y*w+left)*3);
  assert.equal(viewport(interrupted,w,h),null,'side margin interrupted below original sampling region');
  assert.equal(viewport(sample(200),w,h),null,'no dark transition');
});

test('start flag identifies setup or started independently of construction availability and victory',t=>{
  const {dir,m}=fixture(t,'png',Array.from({length:6},(_,i)=>Buffer.from('frame '+i)));
  const bundle=loadBundle(dir);
  const flag={x:.55,y:.65,width:.15,height:.2},build={x:.75,y:.65,width:.15,height:.2};
  function paint(a,roi,color){
    for(let y=Math.floor(roi.y*100);y<Math.ceil((roi.y+roi.height)*100);y++)
      for(let x=Math.floor(20+roi.x*160);x<Math.ceil(20+(roi.x+roi.width)*160);x++){
        const offset=(y*200+x)*3;
        a[offset]=color[0];a[offset+1]=color[1];a[offset+2]=color[2];
      }
  }
  const images=Array.from({length:6},()=>rgb());
  const yellow=[220,160,35],gray=[125,125,125];
  paint(images[0],flag,yellow);paint(images[0],build,yellow);
  paint(images[1],flag,gray);paint(images[1],build,gray);
  paint(images[2],flag,gray);paint(images[2],build,yellow); // Nightmare: build still enabled
  paint(images[3],flag,yellow);paint(images[3],build,gray);
  // Frame 4: absent/occluded flag; frame 5: no viewport.
  images[5]=Buffer.alloc(200*120*3,50);
  const decode=(_dir,row)=>images[row.index];
  const profile={schemaVersion:1,signature:m.signature,startButton:{roi:flag,setupFrameIndices:[0],startedFrameIndices:[1]}};
  const prepared=prepareProfile(profile,bundle,decode);
  const results=bundle.present.map(row=>analyzeFrame(bundle,row,prepared,decode));
  assert.deepEqual(results.map(x=>x.mapPresence.value),['in-map','in-map','in-map','in-map','unknown','unknown']);
  assert.deepEqual(results.map(x=>x.battlePhase.value),['setup','started','started','setup','unknown','unknown']);
  assert.ok(results.every(x=>x.battleState.value==='unknown'&&x.reviewStatus==='unreviewed'));
  assert.equal(results[4].battlePhase.reason,'start-button-mismatch');
  assert.equal(results[5].battlePhase.reason,'no-viewport');
  const noProfile=analyzeFrame(bundle,bundle.present[0],prepareProfile(null,bundle),decode);
  assert.equal(noProfile.battlePhase.reason,'no-start-button-template');
  // A victory template can coexist with a started flag; it is not overwritten.
  const victory=prepareProfile({...profile,templates:[{state:'victory',frameIndex:2,roi:flag}]},bundle,decode);
  const finished=analyzeFrame(bundle,bundle.present[2],victory,decode);
  assert.equal(finished.battleState.value,'victory');
  assert.equal(finished.battlePhase.value,'started');
  assert.throws(()=>prepareProfile({...profile,startButton:{...profile.startButton,startedFrameIndices:[]}},bundle,decode),/requires 1/);
  assert.throws(()=>prepareProfile({...profile,startButton:{...profile.startButton,startedFrameIndices:[0]}},bundle,decode),/must be distinct/);
  assert.throws(()=>prepareProfile({...profile,startButton:{...profile.startButton,startedFrameIndices:[99]}},bundle,decode),/reference frame missing/);
  assert.throws(()=>prepareProfile({...profile,mapAnchors:[]},bundle,decode),/unreleased prototype/);
});
test('similar start flag variants preserve map candidate but abstain on ambiguous phase',t=>{
  const {dir,m}=fixture(t),bundle=loadBundle(dir);
  const images=[rgb(60),rgb(62)];
  const decode=(_dir,row)=>images[row.index];
  const profile={schemaVersion:1,signature:m.signature,startButton:{roi:{x:.2,y:.2,width:.5,height:.4},setupFrameIndices:[0],startedFrameIndices:[1]}};
  const prepared=prepareProfile(profile,bundle,decode);
  const result=analyzeFrame(bundle,bundle.present[0],prepared,decode);
  assert.equal(result.mapPresence.value,'in-map');
  assert.equal(result.battlePhase.value,'unknown');
  assert.equal(result.battlePhase.reason,'ambiguous-start-button-state');
});

test('portable library transfers reviewed descriptors across signatures, checks checksum and preserves source provenance',t=>{
  const origin=fixture(t),target=fixture(t,'webp');
  const a=loadBundle(origin.dir),b=loadBundle(target.dir);
  const roi={x:.2,y:.2,width:.5,height:.4};
  const decode=(_dir,row)=>rgb(row.index?120:50);
  const profile={schemaVersion:1,signature:origin.m.signature,startButton:{roi,setupFrameIndices:[0],startedFrameIndices:[1]},
    templates:[{state:'victory',frameIndex:1,roi}]};
  const library=createTemplateLibrary(profile,a,decode,'rgb');
  assert.notEqual(a.manifest.signature,b.manifest.signature);
  assert.equal(library.source.extractionSignature,a.manifest.signature);
  assert.equal(library.startButton.features[0].frameSha256,a.present[0].sha256);
  const prepared=prepareLibrary(JSON.parse(JSON.stringify(library)),'rgb');
  assert.equal(analyzeFrame(b,b.present[0],prepared,decode).battlePhase.value,'setup');
  assert.equal(analyzeFrame(b,b.present[1],prepared,decode).battlePhase.value,'started');
  assert.equal(analyzeFrame(b,b.present[1],prepared,decode).battleState.value,'victory');
  assert.equal(prepared.grid,null);
  const tampered=JSON.parse(JSON.stringify(library));tampered.startButton.features[0].feature[0]=42;
  assert.throws(()=>prepareLibrary(tampered,'rgb'),/checksum mismatch/);
  const {checksum,...payload}=tampered;payload.startButton.features[0].feature=[1];
  assert.throws(()=>prepareLibrary({...payload,checksum:sha(JSON.stringify(payload))},'rgb'),/Invalid reusable start button/);
  assert.throws(()=>createTemplateLibrary({schemaVersion:1,signature:a.manifest.signature},a,decode),/no reusable/);
});
test('timeline retains unknown runs and source evidence, never infers a start across missing or failed frames',()=>{
  const row=(index,phase='unknown',state='unknown')=>({type:'frame',index,pts:index*1000,timestampSeconds:index,
    sha256:sha(String(index)),mapPresence:{status:phase==='unknown'?'unknown':'candidate',value:phase==='unknown'?'unknown':'in-map'},
    battlePhase:{status:phase==='unknown'?'unknown':'candidate',value:phase},
    battleState:{status:state==='unknown'?'unknown':'candidate',value:state}});
  const {runs,events}=buildTimeline([row(0),row(1,'setup'),row(2,'setup'),row(3,'started'),row(4,'started'),row(5,'unknown','victory'),row(6,'unknown','victory'),row(7,'setup'),{type:'error',index:8},row(9,'started'),row(10,'setup'),row(12,'started')]);
  assert.deepEqual(events.map(e=>e.event),['battle-start-candidate','victory-first-observed-candidate']);
  assert.deepEqual(events[0].interval,{afterSeconds:2,atOrBeforeSeconds:3});
  assert.equal(events[0].previous.sha256,sha('2'));assert.equal(events[0].observed.sha256,sha('3'));
  assert.equal(runs[1].frameCount,2);assert.equal(runs[1].first.index,1);assert.equal(runs[1].last.index,2);
  assert.ok(runs.some(r=>r.battlePhase==='unknown'&&r.battleState==='victory'));
  const gap=buildTimeline([row(0,'setup'),row(1),row(2,'started')]).events;
  assert.equal(gap.length,1);assert.equal(gap[0].event,'battle-start-gap-candidate');
  assert.deepEqual(gap[0].interval,{afterSeconds:0,atOrBeforeSeconds:2});
  assert.deepEqual(gap[0].unknownFrames,[{index:1,pts:1000,timestampSeconds:1,sha256:sha('1')}]);
  assert.equal(buildTimeline([row(0,'setup'),row(1),row(2),row(3,'started')]).events.length,0);
  assert.equal(buildTimeline([row(0,'setup'),row(1,'unknown','victory'),row(2,'started')]).events.filter(e=>e.event.includes('battle-start')).length,0);
  assert.equal(buildTimeline([row(0,'setup'),row(1),{...row(2,'started'),timestampSeconds:4}]).events.length,0);
  assert.equal(buildTimeline([row(0,'setup'),row(2),row(3,'started')]).events.length,0);
  assert.equal(buildTimeline([row(0,'unknown','victory')]).events[0].previous,null);
});
test('portable library and timeline CLI validate options, paths and preserve verification default',t=>{
  const {dir,m}=fixture(t),b=loadBundle(dir),roi={x:.2,y:.2,width:.5,height:.4};
  const profile={schemaVersion:1,signature:m.signature,startButton:{roi,setupFrameIndices:[0],startedFrameIndices:[1]}};
  const library=createTemplateLibrary(profile,b,(_d,row)=>rgb(row.index?120:50),'rgb');
  const file=path.join(dir,'library.json');fs.writeFileSync(file,JSON.stringify(library));
  const out=[];
  assert.equal(main(['--frames',dir,'--analyze','--template-library',file,'--timeline','--flag-detector','rgb'],x=>out.push(x)),1); // intentionally invalid image bytes
  assert.equal(out[0].templateLibraryChecksum,library.checksum);
  assert.equal(out[0].templateLibrarySource.extractionSignature,m.signature);
  assert.equal(out.at(-1).timelineSegments,0);assert.equal(out.at(-1).failures,2);
  assert.throws(()=>main(['--frames',dir,'--template-library',file],()=>{}),/requires --analyze/);
  assert.throws(()=>main(['--frames',dir,'--analyze','--profile',file,'--template-library',file],()=>{}),/mutually exclusive/);
  assert.throws(()=>main(['--frames',dir,'--export-templates'],()=>{}),/requires --profile/);
  assert.throws(()=>main(['--frames',dir,'--timeline'],()=>{}),/requires --analyze/);
  fs.writeFileSync(file,'null');
  assert.throws(()=>main(['--frames',dir,'--analyze','--template-library',file],()=>{}),/Unsupported template library/);
});
test('native FFmpeg export and cross-format reusable template analysis with timeline', {skip:!available&&!process.env.FRAME_EXTRACTOR_REQUIRE_FFMPEG?'FFmpeg not installed':false},t=>{
  assert.ok(available);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'portable-template-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  function encode(format,codec,value,index){
    const file=path.join(tmp,index+'.'+format);
    const run=spawnSync('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','200x120','-i','pipe:0','-frames:v','1','-c:v',codec,'-threads:v','1',file],{input:rgb(value),windowsHide:true});
    assert.equal(run.status,0,String(run.stderr));return fs.readFileSync(file);
  }
  const a=fixture(t,'png',[encode('png','png',50,0),encode('png','png',120,1)]);
  const b=fixture(t,'webp',[encode('webp','libwebp',50,0),encode('webp','libwebp',120,1)]);
  const profilePath=path.join(tmp,'profile.json'),libraryPath=path.join(tmp,'library.json');
  fs.writeFileSync(profilePath,JSON.stringify({schemaVersion:1,signature:a.m.signature,startButton:{roi:{x:.2,y:.2,width:.5,height:.4},setupFrameIndices:[0],startedFrameIndices:[1]}}));
  const exported=[];
  assert.equal(main(['--frames',a.dir,'--profile',profilePath,'--export-templates','--flag-detector','rgb'],x=>exported.push(x)),0);
  assert.equal(exported.length,1);fs.writeFileSync(libraryPath,JSON.stringify(exported[0]));
  const out=[];
  assert.equal(main(['--frames',b.dir,'--analyze','--template-library',libraryPath,'--timeline','--flag-detector','rgb'],x=>out.push(x)),0);
  assert.deepEqual(out.filter(x=>x.type==='frame').map(x=>x.battlePhase.value),['setup','started']);
  assert.ok(out.filter(x=>x.type==='frame').every(x=>x.templateLibrarySource.extractionSignature===a.m.signature));
  assert.equal(out.filter(x=>x.type==='timeline-event')[0].event,'battle-start-candidate');
  assert.equal(out.at(-1).timelineEvents,1);assert.equal(out.at(-1).failures,0);
});

test('portable local search recovers shifted and resized flag without loosening distances',()=>{
  const w=400,h=300,box={x:20,y:0,width:360,height:280};
  const row={width:w,height:h},rect={x:290,y:230,width:64,height:32};
  const feature=(phase,colors)=>({phase,frameIndex:phase==='setup'?4:6,
    feature:Array.from({length:128},(_,i)=>colors[Math.floor(i/16)<4?0:1]).flat()});
  const features=[feature('setup',[[240,180,20],[180,110,20]]),feature('started',[[190,190,190],[110,110,110]])];
  const pixels=Buffer.alloc(w*h*3,35);
  const x=290,y=224,width=64,height=26; // center displacement -9 px is within the bounded search
  for(let yy=y;yy<y+height;yy++)for(let xx=x;xx<x+width;xx++){
    const c=yy<y+height/2?190:110,i=(yy*w+xx)*3;
    pixels.fill(c,i,i+3);
  }
  const result=searchStartButton(pixels,row,box,rect,features);
  assert.equal(result[0].phase,'started');assert.ok(result[0].distance<=.045,JSON.stringify(result));
  assert.ok(result[1].distance-result[0].distance>=.015);
  assert.ok(result[0].rect.y<rect.y);
  const blank=searchStartButton(Buffer.alloc(w*h*3,35),row,box,rect,features);
  assert.ok(blank[0].distance>.045);
  assert.equal(searchStartButton(pixels,row,box,{...rect,width:100},features),null);
});

const iconRect={x:140,y:74,width:30,height:18},iconRoi={x:.75,y:.74,width:.1875,height:.18};
function flagImage(phase,rect=iconRect,light=1){
  const a=rgb(45);
  for(let y=rect.y;y<rect.y+rect.height;y++)for(let x=rect.x;x<rect.x+rect.width;x++){
    const u=(x+.5-rect.x)/rect.width,v=(y+.5-rect.y)/rect.height;
    const ellipse=((u-.5)/.48)**2+((v-.5)/.46)**2;
    let c=ellipse>1?[45,45,45]:ellipse>.78?[40,40,40]:phase==='setup'?[250,155,15]:[172,172,172];
    if(u>.30&&u<.40&&v>.18&&v<.78||u>.40&&u<.76&&v>.18&&v<.50)c=[20,20,20];
    if(u>.43&&u<.69&&v>.24&&v<.40)c=phase==='setup'?[255,244,30]:[230,230,230];
    if(u>.17&&u<.28&&v>.52&&v<.76)c=[222,222,222];
    const i=(y*200+x)*3;for(let j=0;j<3;j++)a[i+j]=Math.round(c[j]*light);
  }
  return a;
}
test('shape-first icon search separates identity from color, recovers shift and stretch, rejects flat background',()=>{
  const row={width:200,height:120},box={x:20,y:0,width:160,height:100};
  const refs=['setup','started'].map((phase,i)=>({phase,frameIndex:i,icon:describeIcon(flagImage(phase),200,120,iconRect)}));
  assert.ok(refs.every(t=>validIconFeature(t.icon)));
  for(const phase of ['setup','started']){
    const image=flagImage(phase),hit=detectIcon(image,row,box,iconRect,refs);
    assert.ok(hit.matched);assert.equal(classifyIconState(image,row,hit.rect,refs).value,phase);
  }
  const moved=flagImage('started',{x:141,y:71,width:30,height:16});
  const hit=detectIcon(moved,row,box,iconRect,refs);
  assert.ok(hit.matched);assert.ok(Math.abs(hit.rect.y-71)<2);assert.equal(classifyIconState(moved,row,hit.rect,refs).value,'started');
  const dark=flagImage('setup',iconRect,.45),dimHit=detectIcon(dark,row,box,iconRect,refs);
  assert.ok(dimHit.matched);assert.equal(classifyIconState(dark,row,dimHit.rect,refs).value,'unknown');
  assert.equal(detectIcon(rgb(45),row,box,iconRect,refs).matched,false);
  assert.equal(describeIcon(rgb(45),200,120,iconRect),null);
});
test('schema 2 library retains shape and source evidence; RGB remains explicit comparison only',t=>{
  const a=fixture(t),b=fixture(t,'webp'),origin=loadBundle(a.dir),target=loadBundle(b.dir);
  const profile={schemaVersion:1,signature:a.m.signature,startButton:{roi:iconRoi,setupFrameIndices:[0],startedFrameIndices:[1]}};
  const decode=(_d,row)=>flagImage(row.index?'started':'setup');
  const lib=createTemplateLibrary(profile,origin,decode);
  assert.equal(lib.schemaVersion,2);assert.equal(lib.iconAlgorithm,'chamfer-icon-64x32-v1');
  assert.ok(lib.startButton.features.every(t=>validIconFeature(t.icon)));
  assert.equal(lib.startButton.features[0].frameSha256,origin.present[0].sha256);
  const prepared=prepareLibrary(lib);
  const result=analyzeFrame(target,target.present[1],prepared,decode);
  assert.equal(result.mapPresence.method,lib.iconAlgorithm);assert.equal(result.battlePhase.value,'started');
  assert.ok(result.iconDetection.matched);assert.equal(result.battleState.value,'unknown');
  const dim=analyzeFrame(target,target.present[0],prepared,()=>flagImage('setup',iconRect,.45));
  assert.equal(dim.mapPresence.value,'in-map');assert.equal(dim.battlePhase.value,'unknown');
  const old=createTemplateLibrary(profile,origin,decode,'rgb');
  assert.throws(()=>prepareLibrary(old),/re-export/);
  assert.equal(prepareLibrary(old,'rgb').flagDetector,'rgb');
  assert.equal(prepareLibrary(lib,'rgb').flagDetector,'rgb');
  assert.throws(()=>createTemplateLibrary(profile,origin,()=>rgb()),/Insufficient shape edges/);
  const {checksum,...bad}=JSON.parse(JSON.stringify(lib));bad.startButton.features[0].icon.edges=[1];
  assert.throws(()=>prepareLibrary({...bad,checksum:sha(JSON.stringify(bad))}),/Invalid reusable shape feature/);
});
test('native FFmpeg schema 2 export and default Chamfer across PNG and WebP preserves timeline evidence', {skip:!available&&!process.env.FRAME_EXTRACTOR_REQUIRE_FFMPEG?'FFmpeg not installed':false},t=>{
  assert.ok(available);
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'chamfer-native-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  function encode(format,codec,phase,index){
    const file=path.join(tmp,index+'.'+format);
    const result=spawnSync('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','200x120','-i','pipe:0','-frames:v','1','-c:v',codec,'-threads:v','1',file],{input:flagImage(phase),windowsHide:true});
    assert.equal(result.status,0,String(result.stderr));return fs.readFileSync(file);
  }
  const origin=fixture(t,'png',[encode('png','png','setup',0),encode('png','png','started',1)]);
  const target=fixture(t,'webp',[encode('webp','libwebp','setup',0),encode('webp','libwebp','started',1)]);
  const profile=path.join(tmp,'profile.json'),lib=path.join(tmp,'library.json');
  fs.writeFileSync(profile,JSON.stringify({schemaVersion:1,signature:origin.m.signature,startButton:{roi:iconRoi,setupFrameIndices:[0],startedFrameIndices:[1]}}));
  const exported=[];assert.equal(main(['--frames',origin.dir,'--profile',profile,'--export-templates'],r=>exported.push(r)),0);
  assert.equal(exported[0].schemaVersion,2);fs.writeFileSync(lib,JSON.stringify(exported[0]));
  const records=[];assert.equal(main(['--frames',target.dir,'--analyze','--template-library',lib,'--timeline'],r=>records.push(r)),0);
  assert.equal(records[0].flagDetector,'chamfer');
  assert.deepEqual(records.filter(r=>r.type==='frame').map(r=>r.battlePhase.value),['setup','started']);
  assert.ok(records.filter(r=>r.type==='frame').every(r=>r.iconDetection.matched&&r.flagDetector==='chamfer'));
  assert.equal(records.find(r=>r.type==='timeline-event').event,'battle-start-candidate');
  assert.equal(records.at(-1).failures,0);
  assert.equal(records[0].flagCache.enabled,true);
  assert.equal(records.at(-1).flagFullSearches,2);
  assert.equal(records.at(-1).flagCacheHits,0);
  assert.ok(records.at(-1).flagDetectionMs>=0);
  const fullRecords=[];assert.equal(main(['--frames',target.dir,'--analyze','--template-library',lib,'--timeline','--no-flag-cache'],r=>fullRecords.push(r)),0);
  assert.equal(fullRecords[0].flagCache.enabled,false);
  assert.deepEqual(fullRecords.filter(r=>r.type==='frame').map(r=>r.battlePhase.value),['setup','started']);
  assert.ok(fullRecords.filter(r=>r.type==='frame').every(r=>r.iconDetection.searchMode==='full'));
  assert.throws(()=>main(['--frames',target.dir,'--analyze','--template-library',lib,'--flag-detector','rgb','--no-flag-cache'],()=>{}),/requires Chamfer/);
  const rgbRecords=[];assert.equal(main(['--frames',target.dir,'--analyze','--template-library',lib,'--flag-detector','rgb','--timeline'],r=>rgbRecords.push(r)),0);
  assert.equal(rgbRecords[0].flagDetector,'rgb');assert.ok(rgbRecords.filter(r=>r.type==='frame').every(r=>!r.iconDetection));
  assert.throws(()=>main(['--frames',target.dir,'--analyze','--flag-detector','chamfer'],()=>{}),/requires --template-library/);
  assert.throws(()=>main(['--frames',target.dir,'--analyze','--template-library',lib,'--flag-detector','bad'],()=>{}),/must be chamfer or rgb/);
});

test('flag cache verifies each frame, refreshes periodically and never copies previous phase',()=>{
  const box={x:20,y:0,width:160,height:100},row=(index)=>({width:200,height:120,index,timestampSeconds:index});
  const refs=['setup','started'].map((phase,i)=>({phase,frameIndex:i,icon:describeIcon(flagImage(phase),200,120,iconRect)}));
  const tracker=createIconTracker(refs);
  const first=tracker.observe(flagImage('setup'),row(0),box,iconRect,'a');
  assert.equal(first.detection.searchMode,'full');assert.equal(first.color.value,'setup');
  const second=tracker.observe(flagImage('setup'),row(1),box,iconRect,'a');
  assert.equal(second.detection.searchMode,'cached');assert.equal(second.detection.anchorFrameIndex,0);
  assert.equal(second.detection.locationAmbiguityChecked,false);
  const changed=tracker.observe(flagImage('started'),row(2),box,iconRect,'a');
  assert.equal(changed.detection.searchMode,'full');assert.equal(changed.color.value,'started');
  for(let i=3;i<2+CACHE_POLICY.maxAgeFrames;i++){
    const hit=tracker.observe(flagImage('started'),row(i),box,iconRect,'a');
    assert.equal(hit.detection.searchMode,'cached');assert.equal(hit.detection.anchorFrameIndex,2);
  }
  const refresh=tracker.observe(flagImage('started'),row(2+CACHE_POLICY.maxAgeFrames),box,iconRect,'a');
  assert.equal(refresh.detection.searchMode,'full');assert.equal(refresh.detection.searchReason,'periodic-refresh');
  const dim=tracker.observe(flagImage('started',iconRect,.45),row(3+CACHE_POLICY.maxAgeFrames),box,iconRect,'a');
  assert.equal(dim.detection.searchMode,'full');assert.equal(dim.color.value,'unknown');
  const recovered=tracker.observe(flagImage('started'),row(4+CACHE_POLICY.maxAgeFrames),box,iconRect,'a');
  assert.equal(recovered.detection.searchReason,'no-anchor');
});
test('flag cache resets on missing sequence, errors, geometry change and source change',()=>{
  const box={x:20,y:0,width:160,height:100},row=(index,time=index)=>({width:200,height:120,index,timestampSeconds:time});
  const refs=['setup','started'].map((phase,i)=>({phase,frameIndex:i,icon:describeIcon(flagImage(phase),200,120,iconRect)}));
  const tracker=createIconTracker(refs),img=flagImage('started');
  const observe=(i,b=box,src='a',time=i)=>tracker.observe(img,row(i,time),b,iconRect,src);
  assert.equal(observe(0).detection.searchMode,'full');
  assert.equal(observe(2).detection.searchReason,'sequence-discontinuity');
  assert.equal(observe(3,box,'b').detection.searchReason,'sequence-discontinuity');
  assert.equal(observe(4,box,'b',9).detection.searchReason,'sequence-discontinuity');
  assert.equal(observe(5,{...box,x:26},'b',10).detection.searchReason,'viewport-change');
  tracker.reset();assert.equal(observe(6).detection.searchReason,'no-anchor');
  const gone=tracker.observe(rgb(45),row(7),box,iconRect,'a');
  assert.equal(gone.detection.searchMode,'full');assert.equal(gone.detection.matched,false);
  assert.equal(observe(8).detection.searchReason,'no-anchor');
  const moved=tracker.observe(flagImage('started',{x:141,y:71,width:30,height:16}),row(9),box,iconRect,'a');
  assert.equal(moved.detection.searchMode,'full');assert.ok(moved.detection.matched);
  const uncached=createIconTracker(refs,{enabled:false});
  for(let i=0;i<2;i++)assert.equal(uncached.observe(img,row(i),box,iconRect,'a').detection.searchReason,'disabled');
});
