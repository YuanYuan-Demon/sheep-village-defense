'use strict';
const path = require('node:path');
const { isBuiltin } = require('node:module');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
const load = createRequire(path.join(__dirname,'../ci-deps/package.json'));
const js = file => /\.[cm]?[jt]sx?$/.test(file);

function normalize(root, file) {
  const absolute=path.isAbsolute(file)?file:path.resolve(root,file);
  const relative=path.relative(root,absolute).replace(/\\/g,'/');
  return relative.startsWith('../') || relative==='..' || path.isAbsolute(relative) ? null : relative;
}
function mapCruiseOutput(output, tracked, root, entries) {
  if (!output || !Array.isArray(output.modules)) throw Error('Invalid dependency-cruiser output');
  const known=new Set(tracked), modules=new Map();
  for (const module of output.modules) {
    const file=normalize(root,module.source);
    if (!known.has(file) || !js(file)) continue;
    if (!Array.isArray(module.dependencies)) throw Error('Invalid module dependencies: '+file);
    if (modules.has(file)) throw Error('Duplicate module: '+file);
    const deps=new Set(), references=new Map(), unknown=new Set();
    for (const dep of module.dependencies) {
      if (dep.coreModule || isBuiltin(dep.module)) continue;
      const target=typeof dep.resolved==='string' ? normalize(root,dep.resolved) : null;
      if (!dep.couldNotResolve && known.has(target)) {
        deps.add(target);
        if (!references.has(dep.module)) references.set(dep.module,new Set());
        references.get(dep.module).add(target);
      } else unknown.add('cruise-unresolved:'+dep.module);
    }
    modules.set(file,{deps,references,unknown});
  }
  for (const file of entries) if (!modules.has(file))
    modules.set(file,{deps:new Set(),references:new Map(),unknown:new Set(['cruise-missing-entry'])});
  return modules;
}
async function cruiseTracked(tracked, root, entries) {
  const { cruise }=await import(pathToFileURL(load.resolve('dependency-cruiser')).href);
  if (path.resolve(process.cwd())!==path.resolve(root)) throw Error('Cruise must run from repository root');
  const result=await cruise(entries,{outputType:'json',validate:false,
    doNotFollow:{path:'(?:^|/)node_modules/|^(?:archive/|docs/)'},
    exclude:'(?:^|/)node_modules/'});
  return mapCruiseOutput(typeof result.output==='string'?JSON.parse(result.output):result.output,tracked,root,entries);
}
module.exports={mapCruiseOutput,cruiseTracked};
