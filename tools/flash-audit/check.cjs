'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = fs.realpathSync(process.argv[2]);
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name + '.json'), 'utf8'));
const classes = read('classes');
const assets = read('assets');
const services = read('services');
const summary = read('summary');

assert.equal(summary.scripts, 2214);
assert.equal(summary.declarations, 2215);
assert.equal(new Set(classes.map(c => c.swf)).size, 188);
assert.equal(assets.length, 7768);
assert.equal(services.length, 116);
assert.equal(services.filter(s => s.calls.length).length, 113);
assert(services.flatMap(s => s.calls).every(c => c.callbackResolved));
const byId = id => services.find(s => s.id.endsWith('_' + id));
assert.equal(byId(1044).id, 'ACTTON_1044');
assert.equal(byId(1003).service, 'sys.get_config');
assert(byId(1003).calls[0].response.includes('data.building.tower'));
const call = (id, suffix) => byId(id).calls.find(c => c.caller.endsWith(suffix));
assert.deepEqual(call(1011, 'Tower.sendBuild').request, ['bid', 'btype', 'place', 'slave_ids']);
assert.deepEqual(call(1011, 'Trap.sendBuild').request, ['bid', 'btype', 'place']);
assert.deepEqual(call(1010, 'GameMap.passFight').request, ['hash_key', 'sign']);
assert(!call(1010, 'GameMap.endFight').request.includes('fid'));
assert(call(1012, 'Tower.sendUpgrade').response.includes('data.done_time'));
assert.deepEqual(call(1014, 'Tower.sendGem').request, ['gem_id', 'place']);

// Validate selected operand names inside the named method, not just in the constant pool.
// These checks establish references, not control flow, message validity or server behavior.
function evidence(type, method, operands) {
  const script = classes.find(c => c.swf === 'MainClass.swf' && c.name.endsWith('.' + type));
  const pc = fs.readFileSync(path.join(dir, 'raw/MainClass/pcode/scripts',
    script.name.replaceAll('.', '/') + '.pcode'), 'utf8');
  const body = pc.split(/^ +(?:(?:private|public|protected|internal|override|static|final) )*function /m)
    .find(part => part.startsWith(method + '('));
  assert(body, method);
  for (const word of operands.split(' ')) assert(body.includes('"' + word + '"'), type + '.' + method + ' ' + word);
}
evidence('InitLoad', 'onInitXML_complete', 'loadXMLData initServiceData');
evidence('InitLoad', 'startGame', 'gameStart_tag init');
evidence('SendAndSelect', 'sendAndSelectService', 'callService GUIDE_CALL gateway_key method params json');
evidence('SendAndSelect', 'reCheckFun', 'server_now RETURN_CODE BROADCAST_ALL ERROR_BROADCAST');
evidence('MapTimer', 'action', 'stepMove statusDecay eventSkill checkFire checkAttack');
evidence('GameMap', 'startFight', 'checkPath startWave');
evidence('GameMap', 'endFight', 'failed_num sign spend send_results');
evidence('GameMap', 'nextWave', 'UMAP DMAP score status wolfs loadWave');
evidence('Tower', 'startBuild', 'done_time getBuildCost');
evidence('Tower', 'startUpgrade', 'rise_lev done_time');
evidence('Tower', 'startGem', 'gem_id updataToolsData_num setGem');
evidence('ToolsPanelFun', 'group_resultFun', 'updataToolsData_num KEY_NEXTID');
evidence('ToolsUIListFun', 're_use_giftbag', 'DATA_KEY_BAG_ID updataToolsData_num');
evidence('BaseTask', 'taskComplete', 'needLevel name node send_do_task');
evidence('GameMapPanelFun', 'check_isUse', 'pass_by need_lev check_isPass');
evidence('GameMapPanelFun', 'check_isPass', 'pass_mids');
evidence('ShareSave', 'init', 'getLocal load');
evidence('ShareSave', 'load', 'SAVE_SOUND SAVE_MUSIC SAVE_SPEEDUP SAVE_BROADCAST');
console.log('Verified export coverage, service fields and AVM2 references in 18 methods.');
