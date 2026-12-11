'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {loadBundle,decodeRgb,viewport,prepareProfile,analyzeFrame,main,mapData,resolveInputPath}=require('../scripts/frame-analyzer.cjs');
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
test('CLI resolves both paths under a real npm --prefix invocation and direct Node invocation',t=>{
  const {dir,m}=fixture(t), root=path.dirname(dir);
  // Isolated package reproduces npm's cwd switch without modifying the repo.
  const caller=fs.mkdtempSync(path.join(root,'analyzer caller 测试-'));
  t.after(()=>fs.rmSync(caller,{recursive:true,force:true}));
  const pkg=path.join(caller,'package dir');fs.mkdirSync(pkg);
  const frames=path.join(caller,'frames dir');fs.renameSync(dir,frames);
  const profile=path.join(caller,'profile 测试.json');
  fs.writeFileSync(profile,JSON.stringify({schemaVersion:1,signature:m.signature,templates:[]}));
  const script=path.resolve(__dirname,'../scripts/frame-analyzer.cjs');
  // A profile with no reference frames is prepared before decoding; the fake
  // image bytes will fail decoding, but plan emission proves both paths resolved.
  const args=['--frames','frames dir','--analyze','--profile','profile 测试.json'];
  const env={...process.env};delete env.npm_lifecycle_event;delete env.INIT_CWD;
  const direct=spawnSync(process.execPath,[script,...args],{cwd:caller,env,encoding:'utf8',windowsHide:true});
  const checkPlan=run=>{
    assert.equal(run.status,1,run.stderr);
    const out=run.stdout.trim().split(/\r?\n/).map(JSON.parse);
    assert.equal(out[0].type,'plan');assert.equal(out[0].present,2);assert.ok(out[0].profileSha256);
    assert.equal(out.at(-1).failures,2);
  };
  checkPlan(direct);
  fs.writeFileSync(path.join(pkg,'run.cjs'),'const {main}=require('+JSON.stringify(script)+'); try{process.exitCode=main();}catch(e){console.error(e.message);process.exitCode=1;}');
  fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({private:true,scripts:{analyze:'node run.cjs'}}));
  // npm_execpath points to npm-cli.js under npm test; for direct node --test
  // resolve the platform npm executable, using cmd.exe for the Windows shim.
  const npmArgs=['--prefix','package dir','run','--silent','analyze','--',...args];
  const npmCli=process.env.npm_execpath;
  let run;
  if(npmCli&&fs.existsSync(npmCli))run=spawnSync(process.execPath,[npmCli,...npmArgs],{cwd:caller,env,encoding:'utf8',windowsHide:true});
  else if(process.platform==='win32'){
    // All command arguments here are controlled fixture names, not user input.
    run=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c','npm.cmd --prefix "package dir" run --silent analyze -- --frames "frames dir" --analyze --profile "profile 测试.json"'],{cwd:caller,env,encoding:'utf8',windowsHide:true});
  }else run=spawnSync('npm',npmArgs,{cwd:caller,env,encoding:'utf8',windowsHide:true});
  checkPlan(run);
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
