'use strict';
const path = require('node:path').posix;
const { isBuiltin } = require('node:module');
const { ts, createSemanticProject, localSymbol, fileReads } = require('./semantic-dependencies.cjs');

const active = file => /^(?:defense-planner\/|data\/|tools\/flash-audit\/|game-client\/)/.test(file);
const code = file => /\.[cm]?[jt]sx?$/.test(file);
const analyzable = file => active(file) && (code(file) || /\.html?$/i.test(file));
const suffixes = ['.js', '.cjs', '.mjs', '.ts', '.cts', '.mts', '.json', '.node'];
const opaqueBuiltins = new Map([
  ['fs','file-io'], ['fs/promises','file-io'], ['child_process','subprocess'],
  ['vm','vm'], ['module','dynamic-module'], ['worker_threads','worker'],
  ['cluster','subprocess'], ['process','process-access']
]);

function resolvePaths(file, spec, tracked, bare = false) {
  if (typeof spec !== 'string' || !spec || /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(spec)) return [];
  const relative = spec.startsWith('./') || spec.startsWith('../');
  if (!relative && !bare) return [];
  const bases = [path.normalize(path.join(path.dirname(file), spec))];
  if (!relative && bare) bases.push(path.normalize(spec));
  const out = new Set();
  for (const base of bases) {
    if (base === '..' || base.startsWith('../') || path.isAbsolute(base)) continue;
    const variants = [base];
    if (/\.(?:mjs|cjs|js)$/.test(base)) {
      variants.push(base.replace(/\.mjs$/, '.mts').replace(/\.cjs$/, '.cts').replace(/\.js$/, '.ts'));
    }
    if (!path.extname(base)) {
      for (const ext of suffixes) variants.push(base + ext, path.join(base, 'index' + ext));
      variants.push(path.join(base, 'package.json'));
    }
    for (const name of variants) if (tracked.has(name)) out.add(name);
  }
  return [...out].sort();
}

function scan(file, source, tracked, { semantic, module, legacy=false }={}) {
  const node = { deps: new Set(), provides: new Set(), globals: new Set(), unknown: new Set(),
    media: /\bff(?:mpeg|probe)\b|FRAME_EXTRACTOR_REQUIRE_FFMPEG/i.test(source) };
  const add = names => { for (const name of names) if (name !== file) node.deps.add(name); };
  const literal = expr => expr && ts.isStringLiteralLike(expr) ? expr.text : undefined;
  function reference(spec, bare = false, call) {
    if (spec === undefined) { node.unknown.add('dynamic-module'); return; }
    if (isBuiltin(spec)) {
      const reason = opaqueBuiltins.get(spec.replace(/^node:/, ''));
      if (reason && !(reason==='file-io' && reads?.handled.has(call))) node.unknown.add(reason);
      return;
    }
    const names = module && !bare && module.references.has(spec)
      ? [...module.references.get(spec)] : resolvePaths(file, spec, tracked, bare);
    add(names);
    if (!names.length) node.unknown.add('unresolved-module:' + spec);
    if (names.some(n => n.endsWith('/package.json') || n.endsWith('.node')))
      node.unknown.add('package-or-native-resolution:' + spec);
  }
  if (!code(file)) {
    // HTML resource hints are useful but do not prove the absence of runtime loads.
    node.unknown.add('html-runtime');
    for (const match of source.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi))
      add(resolvePaths(file, match[1], tracked, true));
    return node;
  }
  const ast = semantic ? semantic.ast(file) : ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const reads = semantic ? fileReads(file, ast, semantic.checker, tracked, resolvePaths) : null;
  if (reads) add(reads.known);
  if (module) { add(module.deps); for (const reason of module.unknown) node.unknown.add(reason); }
  if (ast.parseDiagnostics.length) node.unknown.add('parse-error');
  const globalObject = expr => ts.isIdentifier(expr) &&
    ['globalThis','window','self','global'].includes(expr.text) &&
    (!semantic || !localSymbol(semantic.checker,expr));
  function property(expr) {
    if (ts.isPropertyAccessExpression(expr) && globalObject(expr.expression)) return expr.name.text;
    if (ts.isElementAccessExpression(expr) && globalObject(expr.expression)) return literal(expr.argumentExpression);
  }
  function callName(expr) {
    if (ts.isIdentifier(expr)) return expr.text;
    if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression))
      return expr.expression.text + '.' + expr.name.text;
    return '';
  }
  function visit(n) {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier)
      reference(literal(n.moduleSpecifier), false, n);
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference))
      reference(literal(n.moduleReference.expression));
    if (ts.isCallExpression(n)) {
      const name = callName(n.expression);
      if (name === 'require' || name === 'require.resolve' || name === 'module.require' ||
          n.expression.kind === ts.SyntaxKind.ImportKeyword)
        reference(literal(n.arguments[0]), false, n);
      if (name === 'importScripts' || name === 'self.importScripts') {
        if (!n.arguments.length) node.unknown.add('dynamic-module');
        for (const arg of n.arguments) reference(literal(arg), true);
      }
      if (name === 'eval' || name === 'Function' || name === 'createRequire' || name.endsWith('.createRequire'))
        node.unknown.add('dynamic-execution');
      if (name === 'fetch' || name === 'window.fetch' || name === 'self.fetch')
        node.unknown.add('runtime-resource');
      // Resolve common __dirname-relative file operations; other I/O remains opaque.
      if (name === 'path.join' || name === 'path.resolve' || name === 'join' || name === 'resolve') {
        const [first, ...rest] = n.arguments;
        if (first && ts.isIdentifier(first) && first.text === '__dirname' && rest.every(a => literal(a) !== undefined))
          add(resolvePaths(file, './' + rest.map(literal).join('/'), tracked, true));
      }
    }
    if (ts.isNewExpression(n)) {
      const name = callName(n.expression);
      if (['Function','Worker','SharedWorker','XMLHttpRequest','window.Worker','globalThis.Worker'].includes(name))
        node.unknown.add('dynamic-execution');
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      if (globalObject(n.expression)) {
        const key = property(n);
        if (key === undefined) node.unknown.add('computed-global');
        else {
          const p = n.parent;
          if (p && ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken)
            node.provides.add(key);
          else node.globals.add(key);
        }
      }
    }
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      // Aliasing loaders or taking the entire global object cannot be resolved safely.
      if (['require','importScripts','eval'].includes(n.text) &&
          !(p && ((ts.isCallExpression(p) && p.expression === n) ||
            (ts.isPropertyAccessExpression(p) && p.expression === n && ['resolve','main'].includes(p.name.text)))))
        node.unknown.add('indirect-loader');
      if (globalObject(n) && !(p && (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n))
        node.unknown.add('global-object');
    }
    if (ts.isStringLiteralLike(n)) {
      const value = n.text;
      // Include resolvable asset/fixture/CLI paths even outside import statements.
      if (value.includes('/') || /\.(?:js|cjs|mjs|ts|jsonl?|html|css|swf|md|png|svg|xml)$/i.test(value))
        add(resolvePaths(file, value, tracked, true));
    }
    ts.forEachChild(n, visit);
  }
  visit(ast);
  return node;
}

function analyzeGraph(tracked, read, { cruiseModules, legacy=false }={}) {
  const files = new Set(tracked);
  const sources = new Map([...files].sort().filter(analyzable).map(file=>[file,read(file)]));
  const semantic = legacy ? null : createSemanticProject(sources);
  const nodes = new Map();
  for (const [file, source] of sources)
    nodes.set(file, scan(file, source, files, { semantic, module:cruiseModules?.get(file), legacy }));
  const providers = new Map();
  for (const [file, node] of nodes) for (const key of node.provides) {
    if (!providers.has(key)) providers.set(key, new Set());
    providers.get(key).add(file);
  }
  for (const [file, node] of nodes) {
    for (const key of node.globals) {
      const matches = providers.get(key);
      if (!matches) node.unknown.add('unresolved-global:' + key);
      else for (const dep of matches) if (dep !== file) node.deps.add(dep);
    }
    for (const dep of node.deps) if (code(dep) && !nodes.has(dep)) node.unknown.add('unscanned-code:' + dep);
  }
  function closure(entry) {
    const dependencies = new Set(), unknown = new Set(), pending = [entry];
    let media = false;
    while (pending.length) {
      const file = pending.pop();
      if (dependencies.has(file)) continue;
      dependencies.add(file);
      const node = nodes.get(file);
      if (!node) {
        if (code(file)) unknown.add(file + ': missing analysis');
        continue;
      }
      media ||= node.media;
      for (const reason of node.unknown) unknown.add(file + ': ' + reason);
      for (const dep of node.deps) pending.push(dep);
    }
    return { dependencies, unknown, media };
  }
  return { nodes, closure };
}

module.exports = { analyzeGraph, analyzable, resolvePaths };
