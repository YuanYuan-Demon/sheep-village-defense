'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseTree,createProof,validateProof}=require('./runtime-gitlink-evidence.cjs');
const base='a'.repeat(40),commit='b'.repeat(40),blob='c'.repeat(40),link='source',file='data/tests/a.test.cjs';
const parentTree=parseTree('160000 commit '+commit+'\tsource\0'+'100644 blob '+blob+'\tsource-copy\0');
const readSubmodule=(name,id)=>{assert.equal(name,link);assert.equal(id,commit);return parseTree('100644 blob '+blob+'\tconfig.json\0'+'120000 blob '+blob+'\tsymlink\0');};
const rows=[{file,untrackedObserved:['source/config.json','source/missing.json','source/symlink','source-copy/config.json']}];
const options={base,parentTree,readSubmodule};
test('only actual regular blobs in pinned gitlink tree produce positive parent edges',()=>{
  const proof=createProof({...options,rows});
  assert.deepEqual(proof.proofs,[{file,observed:'source/config.json',gitlink:link,gitlinkCommit:commit,blob}]);
  assert.throws(()=>parseTree('100644 blob '+blob+'\t../bad\0'),/Invalid Git tree/);
});
test('proof validation preserves original unknowns and rejects changed or missing proof',()=>{
  const proof=createProof({...options,rows});
  const evidence=new Map([[file,{group:'data',observed:[file],untrackedObserved:rows[0].untrackedObserved,unknown:['opaque','untracked-observed:source/config.json']}]]);
  const result=validateProof(proof,{...options,evidence}).get(file);
  assert.deepEqual(result.observed,[file,link].sort());
  assert.deepEqual(result.unknown,evidence.get(file).unknown);
  assert.deepEqual(result.untrackedObserved,rows[0].untrackedObserved);
  for(const mutate of [p=>p.proofs.pop(),p=>p.proofs[0].blob='d'.repeat(40),p=>p.commit='d'.repeat(40)]){
    const bad=structuredClone(proof);mutate(bad);assert.throws(()=>validateProof(bad,{...options,evidence}));
  }
  assert.deepEqual(evidence.get(file).observed,[file]);
});
