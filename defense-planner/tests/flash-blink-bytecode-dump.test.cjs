'use strict';
const test = require('node:test');
const fs = require('node:fs');
const { defaultSwf, readSwf, inspect } = require('../scripts/flash-combat-evidence.cjs');

const raw = fs.readFileSync(defaultSwf);

test('dump original SWF bytecode for Blink and invincibility analysis', () => {
  const swf = readSwf(raw);
  console.log('SWF_META', JSON.stringify({ sha256: swf.sha256, version: swf.version,
    displayFps: swf.displayFps, tagCount: swf.tagCount, abcCount: swf.abc.length }));
  const meta = inspect(raw, 'Monster');
  console.log('MONSTER_FIELDS', JSON.stringify(meta.instance.filter(x =>
    /teleport|invis|invinc|shift|blink|status/i.test(x.name))));
  for (const name of ['blink', 'checkMove', 'isInvincible', 'teleport', 'checkTeleport', 'checkShift', 'getShiftSubPos']) {
    const result = inspect(raw, 'Monster', name);
    console.log('METHOD_' + name, JSON.stringify({
      byteLength: result.byteLength,
      signature: result.signature,
      instructions: result.instructions
    }));
  }
  const event = inspect(raw, 'Monster', 'eventSkill');
  const relevant = event.instructions.filter((row, i, all) =>
    row.args.some(x => typeof x === 'string' && /blink|teleport|isTeleporting|STATUS_HIDE|invisible/i.test(x)) ||
    (row.op.startsWith('call') && row.args.some(x => /blink|teleport/i.test(String(x)))));
  console.log('EVENT_SKILL_RELEVANT', JSON.stringify(relevant));
});
