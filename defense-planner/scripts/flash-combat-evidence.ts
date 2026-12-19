import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { defaultSwf, inspect } from './flash-combat-reader.ts';

// Keep the public CLI and library exports; only the CLI accepts arbitrary paths.
export { defaultSwf, readSwf, readAbc, disassemble, inspect } from './flash-combat-reader.ts';

function main() {
  const { values } = parseArgs({ options: {
    swf: { type: 'string', default: defaultSwf },
    class: { type: 'string', default: 'MapTimer' },
    method: { type: 'string' },
    scope: { type: 'string', default: 'instance' },
  } });
  console.log(JSON.stringify(inspect(fs.readFileSync(values.swf), values.class, values.method, values.scope), null, 2));
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
