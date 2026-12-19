'use strict';
// Audit-only instrumentation. Never use a missing observation as evidence of independence.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { registerHooks, syncBuiltinESMExports, isBuiltin } = require('node:module');
const { threadId } = require('node:worker_threads');
const { randomUUID } = require('node:crypto');

const repo=process.env.CI_RUNTIME_TRACE_REPO, directory=process.env.CI_RUNTIME_TRACE_DIR,
  root=process.env.CI_RUNTIME_TRACE_ROOT;
if (!repo||!directory||!root||!path.isAbsolute(repo)||!path.isAbsolute(directory))
  throw Error('Runtime trace requires absolute repository/output paths and a test root');
const originalWrite=fs.writeFileSync.bind(fs);
const resolved=new Set(),loaded=new Set(),accessed=new Set(),directories=new Set(),unknown=new Set();
const relative=(value,directoryAccess=false)=>{
  if (typeof value==='number') {unknown.add('file-descriptor-access');return null;}
  if (Buffer.isBuffer(value)) value=value.toString();
  if (value instanceof URL || typeof value==='string'&&value.startsWith('file:')) value=fileURLToPath(value);
  if (typeof value!=='string') {unknown.add('non-path-resource');return null;}
  const name=path.relative(repo,path.resolve(value)).replace(/\\/g,'/');
  if(!name&&directoryAccess)unknown.add('repository-root-directory-access');
  return name && !name.startsWith('../') && name!=='..' && !path.isAbsolute(name)?name:null;
};
function note(set,value) {
  try {const file=relative(value,set===directories);if(file)set.add(file);}
  catch {unknown.add('path-normalization');}
}
function moduleNote(set,url) {
  if (typeof url!=='string') {unknown.add('non-string-module-url');return;}
  if (url.startsWith('file:')) note(set,url);
  else if (/^(?:node:)?(?:child_process|worker_threads|cluster|vm|module)$/.test(url))
    unknown.add('opaque-execution-boundary:'+url.replace(/^node:/,''));
  else if (!isBuiltin(url)) unknown.add('non-file-module');
}
if (typeof registerHooks!=='function') throw Error('Node synchronous module hooks unavailable');
registerHooks({
  resolve(specifier,context,nextResolve) {
    try {const result=nextResolve(specifier,context);moduleNote(resolved,result.url);return result;}
    catch(error){unknown.add('module-resolution-error');throw error;}
  }
});
const wrapped=new WeakSet();
function instrument(namespace,names,set,observe=args=>note(set,args[0])) {
  for (const name of names) {
    const fn=namespace[name];
    if(typeof fn!=='function'||wrapped.has(fn))continue;
    const wrapper=function(...args){observe(args);return Reflect.apply(fn,this,args);};
    wrapped.add(wrapper);namespace[name]=wrapper;
  }
}
instrument(fs,['readFile','readFileSync','stat','statSync','lstat','lstatSync','access','accessSync',
  'exists','existsSync','open','openSync','createReadStream','realpath','realpathSync','readlink','readlinkSync'],accessed);
instrument(fs,['readdir','readdirSync','opendir','opendirSync'],directories);
// Glob arguments are patterns (possibly arrays), not directory paths. Options,
// traversal and lazy iteration remain opaque; never fabricate a directory edge.
const noteGlob=()=>unknown.add('glob-pattern-access');
instrument(fs,['glob','globSync'],directories,noteGlob);
for(const namespace of new Set([fs.promises,require('node:fs/promises')])) {
  instrument(namespace,['readFile','stat','lstat','access','open','realpath','readlink'],accessed);
  instrument(namespace,['readdir','opendir'],directories);
  instrument(namespace,['glob'],directories,noteGlob);
}
syncBuiltinESMExports();
const sorted=set=>[...set].sort();
process.on('exit',code=>{
  // Use the original writer and a unique name; never trace the trace artifact itself.
  // CJS cache confirms actual loaded modules; ESM resolve is only positive resolution evidence.
  for(const file of Object.keys(require.cache)) if(file!==__filename)note(loaded,file);
  const report={schema:1,root,pid:process.pid,threadId,code,resolved:sorted(resolved),loaded:sorted(loaded),
    accessed:sorted(accessed),directories:sorted(directories),unknown:sorted(unknown)};
  originalWrite(path.join(directory,process.pid+'-'+threadId+'-'+randomUUID()+'.json'),JSON.stringify(report)+'\n');
});
