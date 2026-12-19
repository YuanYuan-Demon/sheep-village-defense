'use strict';
const path = require('node:path').posix;
const { Project, ts } = require('../ci-deps/node_modules/ts-morph');

const code = file => /\.[cm]?[jt]sx?$/.test(file);
function createSemanticProject(sources) {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: {
    allowJs: true, checkJs: true, noEmit: true, noResolve: true, types: [],
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext, moduleDetection: ts.ModuleDetectionKind.Force
  }});
  for (const [file, source] of sources) if (code(file)) project.createSourceFile('/repo/' + file, source);
  const checker = project.getTypeChecker().compilerObject;
  return { checker, ast: file => project.getSourceFileOrThrow('/repo/' + file).compilerNode };
}
const identifier = (expr, text) => !!expr && ts.isIdentifier(expr) && expr.text === text;
const literal = expr => expr && ts.isStringLiteralLike(expr) ? expr.text : undefined;
const constDecl = decl => ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) &&
  ts.isVariableDeclarationList(decl.parent) && !!(decl.parent.flags & ts.NodeFlags.Const);
function localSymbol(checker, expr) {
  const symbol = checker.getSymbolAtLocation(expr);
  // The checker may attach synthetic global/expando declarations to a
  // source file. Only actual lexical bindings shadow runtime globals.
  return symbol?.declarations?.some(d => d.getSourceFile() === expr.getSourceFile() &&
    (ts.isVariableDeclaration(d) || ts.isBindingElement(d) || ts.isParameter(d) ||
     ts.isFunctionDeclaration(d) || ts.isFunctionExpression(d) ||
     ts.isClassDeclaration(d) || ts.isClassExpression(d) ||
     ts.isImportClause(d) || ts.isImportSpecifier(d) || ts.isNamespaceImport(d) ||
     ts.isImportEqualsDeclaration(d)) &&
    d.name && ts.isIdentifier(d.name) && d.name.text === expr.text) ? symbol : undefined;
}
function namespaceFrom(decl, spec) {
  return !!decl && ts.isNamespaceImport(decl) && !decl.parent.isTypeOnly && !decl.parent.name &&
    literal(decl.parent.parent.moduleSpecifier) === spec;
}

// Only prove read paths rooted at this module, never process.cwd(), CLI values
// or an inferred import alias. Each component must be a portable literal.
function esmPath(file, expr, checker, tracked) {
  const seen = new Set();
  while (expr && ts.isIdentifier(expr)) {
    const decls = localSymbol(checker, expr)?.declarations;
    if (decls?.length !== 1 || !constDecl(decls[0]) || seen.has(decls[0])) return;
    seen.add(decls[0]);
    expr = decls[0].initializer;
  }
  if (!expr || !ts.isCallExpression(expr) || !ts.isPropertyAccessExpression(expr.expression)) return;
  const { expression: receiver, name } = expr.expression;
  if (!ts.isIdentifier(receiver) || name.text !== 'resolve') return;
  const decls = localSymbol(checker, receiver)?.declarations;
  if (decls?.length !== 1 || !namespaceFrom(decls[0], 'node:path')) return;
  const [base, ...segments] = expr.arguments;
  if (!base || !ts.isPropertyAccessExpression(base) || base.name.text !== 'dirname' ||
      !ts.isMetaProperty(base.expression) || base.expression.keywordToken !== ts.SyntaxKind.ImportKeyword ||
      base.expression.name.text !== 'meta' || !segments.length) return;
  const parts = segments.map(literal);
  if (parts.some(s => !s || path.isAbsolute(s) || /[\\:\x00-\x1f]/.test(s))) return;
  const relative = path.join(path.dirname(file), ...parts);
  if (!relative.startsWith('../') && tracked.has(relative)) return relative;
}

function fileReads(file, ast, checker, tracked, resolvePaths) {
  const known = new Set(), handled = new Set(), fsBindings = new Map();
  const pathBindings = new Map();
  let opaqueMeta = false, opaquePath = false;
  // Only immutable namespace bindings and whitelisted direct read calls can
  // discharge opacity. Destructuring, mutation, aliasing, unknown reads,
  // directory enumeration and writes stay opaque.
  function discover(n) {
    // import.meta is mutable. Reject escapes and writes, including assignment
    // to dirname; a direct call argument is the only supported use here.
    if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) {
      const access = n.parent;
      if (!ts.isPropertyAccessExpression(access) || access.name.text !== 'dirname' ||
          !ts.isCallExpression(access.parent) || access.parent.arguments[0] !== access) opaqueMeta = true;
    }
    // All CommonJS path bindings can refer to the same mutable object.
    // Also treat unbound requires, platform aliases and exports as escapes.
    if (ts.isCallExpression(n) && (identifier(n.expression, 'require') ||
        n.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'require')) &&
        /^(?:node:)?path(?:\/(?:win32|posix))?$/.test(literal(n.arguments[0]))) {
      const decl = n.parent;
      const symbol = constDecl(decl) && decl.initializer === n && localSymbol(checker, decl.name);
      if (symbol && symbol.declarations?.length === 1 && symbol.declarations[0] === decl &&
          identifier(n.expression, 'require') && !localSymbol(checker, n.expression) &&
          ['path','node:path'].includes(literal(n.arguments[0])) &&
          !(ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Export)) pathBindings.set(symbol, decl);
      else opaquePath = true;
    }
    if (namespaceFrom(n, 'node:fs')) {
      const symbol = localSymbol(checker, n.name);
      if (symbol?.declarations?.length === 1)
        fsBindings.set(symbol, { decl:n, esm:true, opaque:false, reads:0 });
    }
    if (constDecl(n) && n.initializer && ts.isCallExpression(n.initializer) &&
        identifier(n.initializer.expression,'require') && !localSymbol(checker,n.initializer.expression) &&
        ['fs','node:fs'].includes(literal(n.initializer.arguments[0]))) {
      const symbol = localSymbol(checker, n.name);
      if (symbol?.declarations?.length === 1 && symbol.declarations[0] === n)
        fsBindings.set(symbol, { decl:n, esm:false, opaque:false, reads:0 });
    }
    ts.forEachChild(n, discover);
  }
  discover(ast);
  // A synthetic root must never collide with a literal absolute path.
  const repo = '/\0', anchor = repo + '/';
  const exact = value => typeof value === 'string' && value.startsWith(anchor) &&
    tracked.has(value.slice(anchor.length)) ? value.slice(anchor.length) : undefined;
  function evaluate(expr, seen = new Set()) {
    if (!expr || seen.has(expr)) return undefined;
    const next = new Set(seen).add(expr);
    const str = literal(expr);
    if (str !== undefined) return str.includes('\0') ? undefined : str;
    if (ts.isParenthesizedExpression(expr)) return evaluate(expr.expression,next);
    if (ts.isIdentifier(expr)) {
      if (expr.text === '__dirname' && !localSymbol(checker,expr)) return path.dirname(anchor+file);
      const sym = localSymbol(checker,expr);
      if (sym?.declarations?.length === 1 && constDecl(sym.declarations[0]))
        return evaluate(sym.declarations[0].initializer,next);
    }
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l=evaluate(expr.left,next), r=evaluate(expr.right,next);
      if (typeof l==='string' && typeof r==='string') return l+r;
    }
    if (ts.isTemplateExpression(expr)) {
      let value=expr.head.text;
      if (value.includes('\0')) return undefined;
      for (const span of expr.templateSpans) {
        if (span.literal.text.includes('\0')) return undefined;
        const part=evaluate(span.expression,next);
        if (typeof part!=='string') return undefined;
        value+=part+span.literal.text;
      }
      return value;
    }
    if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)) {
      const {expression:receiver,name}=expr.expression;
      if (['join','resolve'].includes(name.text) && ts.isIdentifier(receiver) && pathBindings.has(localSymbol(checker,receiver))) {
        const args=expr.arguments.map(arg=>evaluate(arg,next));
        if (!args.length || args.some(arg=>typeof arg!=='string') ||
            !(args[0]===repo || args[0].startsWith(anchor)) ||
            args.slice(1).some(arg=>path.isAbsolute(arg)||/[\\:]/.test(arg))) return undefined;
        return path.normalize(path.join(...args));
      }
      if (name.text==='resolve' && identifier(receiver,'require') && !localSymbol(checker,receiver)) {
        const spec=evaluate(expr.arguments[0],next);
        const matches=resolvePaths(file,spec,tracked);
        if (matches.length===1 && path.extname(spec) && matches[0]===path.normalize(path.join(path.dirname(file),spec)))
          return anchor+matches[0];
      }
    }
    return undefined;
  }
  function visit(n) {
    if (ts.isIdentifier(n)) {
      // Shorthand and export specifiers have their own property/alias symbols.
      const symbol = ts.isShorthandPropertyAssignment(n.parent) ? checker.getShorthandAssignmentValueSymbol(n.parent) :
        ts.isExportSpecifier(n.parent) ? checker.getExportSpecifierLocalTargetSymbol(n.parent) : localSymbol(checker,n);
      const pathDecl = pathBindings.get(symbol);
      if (pathDecl && n !== pathDecl.name) {
        const access = n.parent, call = access.parent;
        if (!(ts.isPropertyAccessExpression(access) && access.expression === n &&
              ['join','resolve'].includes(access.name.text) &&
              ts.isCallExpression(call) && call.expression === access)) opaquePath = true;
      }
      const record=fsBindings.get(symbol);
      if (record && n!==record.decl.name) {
        const access=n.parent, call=access?.parent;
        if (access && ts.isPropertyAccessExpression(access) && access.expression===n &&
            ['readFileSync','statSync','lstatSync','existsSync','accessSync'].includes(access.name.text) &&
            call && ts.isCallExpression(call) && call.expression===access) {
          const dep=record.esm ? esmPath(file,call.arguments[0],checker,tracked) : exact(evaluate(call.arguments[0]));
          if (dep) {
            known.add(dep);
            record.reads++;
          } else record.opaque=true;
        } else record.opaque=true;
      }
    }
    ts.forEachChild(n,visit);
  }
  if (fsBindings.size) visit(ast);
  for (const record of fsBindings.values()) {
    if (record.opaque || !record.reads || (record.esm ? opaqueMeta : opaquePath)) continue;
    handled.add(record.esm ? record.decl.parent.parent : record.decl.initializer);
  }
  return { known, handled };
}
module.exports = { createSemanticProject, localSymbol, fileReads, ts };
