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
  console.log('EVENT_SKILL_BLINK_CONTEXT', JSON.stringify(
    event.instructions.filter(row => row.offset >= 2220 && row.offset <= 2480)));
  const blinkSkill = inspect(raw, 'BlinkSkill');
  console.log('BLINK_SKILL_META', JSON.stringify({
    instance: blinkSkill.instance, static: blinkSkill.static
  }));
  const writes = [];
  for (const trait of meta.instance.filter(row => row.kind === 1 && row.method !== undefined)) {
    const method = inspect(raw, 'Monster', trait.name);
    const refs = method.instructions.filter(row =>
      ['setproperty', 'initproperty'].includes(row.op) && row.args[0] === 'isTeleporting');
    if (refs.length) writes.push({ method: trait.name, refs });
  }
  console.log('IS_TELEPORTING_WRITES', JSON.stringify(writes));
});
