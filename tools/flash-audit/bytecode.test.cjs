'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {defaultSwf,readSwf,readAbc,disassemble} = require('../../defense-planner/scripts/flash-combat-evidence.cjs');
const swf = readSwf(fs.readFileSync(defaultSwf));
function calls(type, method) {
  for (const entry of swf.abc) {
    const abc = readAbc(entry.bytes);
    const cls = abc.classes.find(c => c.name.endsWith('::'+type));
    if (!cls) continue;
    const trait = cls.instance.find(t=>t.name===method && t.method!==undefined);
    assert(trait, type+'.'+method);
    return disassemble(abc,trait.method).instructions
      .filter(i => ['callproperty','callpropvoid'].includes(i.op));
  }
  assert.fail('Missing class '+type);
}
function ordered(type,method,names) {
  const rows=calls(type,method);
  let offset=-1;
  for(const name of names){
    const row=rows.find(i=>i.offset>offset && i.args[0]===name);
    assert(row,type+'.'+method+' missing ordered call '+name);
    offset=row.offset;
  }
}
test('startup contains ordered resource and service initialization call sites',()=>{
  ordered('InitLoad','onInitXML_complete',['loadXMLData','initServiceData']);
});
test('battle startup and cleanup contain ordered call sites',()=>{
  ordered('GameMap','startFight',['checkPath','startTimer','startWave','allTowerReady']);
  ordered('GameMap','endFight',['stopTimer','removeAllBullet','resumeTrap','initWave']);
});
// Instruction order is not a proof of all feasible control-flow paths.
