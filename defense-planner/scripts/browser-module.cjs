'use strict';

const fs = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');

// Browser URLs remain .js. Native Node loads .ts source directly.
// The same conversion is used by the local server, static build and browser audit.
function readBrowserModule(file) {
  const isModule = /\.(?:js|mjs)$/.test(file);
  if (!isModule) return fs.readFileSync(file);
  const typed = file.endsWith('.js') ? file.slice(0, -3) + '.ts' : null;
  const hasTyped = typed !== null && fs.existsSync(typed);
  if (hasTyped && fs.existsSync(file)) throw Error('Duplicate browser module sources: ' + file);
  const source = hasTyped
    ? stripTypeScriptTypes(fs.readFileSync(typed, 'utf8'), { mode: 'strip' })
    : fs.readFileSync(file, 'utf8');
  // Preserve relative import resolution in emitted .js files.
  return Buffer.from(source.replace(/(\bfrom\s+|\bimport\s*(?:\(\s*)?)(['"])(\.[^'"\r\n]+)\.ts\2/g, '$1$2$3.js$2'));
}

module.exports = { readBrowserModule };
