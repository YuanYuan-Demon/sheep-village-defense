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
function importedNamespace(checker, expr, modules) {
  if (!expr || !ts.isIdentifier(expr)) return false;
  const symbol = localSymbol(checker, expr);
  if (symbol?.declarations?.length !== 1) return false;
  const decl = symbol.declarations[0];
  return constDecl(decl) && decl.initializer && ts.isCallExpression(decl.initializer) &&
    identifier(decl.initializer.expression, 'require') && !localSymbol(checker, decl.initializer.expression) &&
    modules.includes(literal(decl.initializer.arguments[0]));
}

function fileReads(file, ast, checker, tracked, resolvePaths) {
  const known = new Set(), handled = new Set(), fsBindings = new Map();
  // Only immutable namespace bindings and whitelisted direct read calls can
  // discharge opacity. Destructuring, mutation, aliasing, unknown reads,
  // directory enumeration and writes stay opaque.
  function discover(n) {
    if (constDecl(n) && n.initializer && ts.isCallExpression(n.initializer) &&
        identifier(n.initializer.expression,'require') && !localSymbol(checker,n.initializer.expression) &&
        ['fs','node:fs'].includes(literal(n.initializer.arguments[0]))) {
      const symbol = localSymbol(checker, n.name);
      if (symbol) fsBindings.set(symbol,{ decl:n, opaque:false });
    }
    ts.forEachChild(n, discover);
  }
  discover(ast);
  const anchor = '/__ci_repo__/';
  const exact = value => typeof value === 'string' && value.startsWith(anchor) &&
    tracked.has(value.slice(anchor.length)) ? value.slice(anchor.length) : undefined;
  function evaluate(expr, seen = new Set()) {
    if (!expr || seen.has(expr)) return undefined;
    const next = new Set(seen).add(expr);
    const str = literal(expr);
    if (str !== undefined) return str;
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
      for (const span of expr.templateSpans) {
        const part=evaluate(span.expression,next);
        if (typeof part!=='string') return undefined;
        value+=part+span.literal.text;
      }
      return value;
    }
    if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)) {
      const {expression:receiver,name}=expr.expression;
      if (['join','resolve'].includes(name.text) && importedNamespace(checker,receiver,['path','node:path'])) {
        const args=expr.arguments.map(arg=>evaluate(arg,next));
        if (!args.length || args.some(arg=>typeof arg!=='string') || !args[0].startsWith(anchor) ||
            args.slice(1).some(arg=>path.isAbsolute(arg)||arg.includes('\\'))) return undefined;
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
      const record=fsBindings.get(localSymbol(checker,n));
      if (record && n!==record.decl.name) {
        const access=n.parent, call=access?.parent;
        if (access && ts.isPropertyAccessExpression(access) && access.expression===n &&
            ['readFileSync','statSync','lstatSync','existsSync','accessSync'].includes(access.name.text) &&
            call && ts.isCallExpression(call) && call.expression===access) {
          const dep=exact(evaluate(call.arguments[0]));
          if (dep) known.add(dep);
          else record.opaque=true;
        } else record.opaque=true;
      }
    }
    ts.forEachChild(n,visit);
  }
  if (fsBindings.size) visit(ast);
  for (const record of fsBindings.values()) if (!record.opaque) handled.add(record.decl.initializer);
  return { known, handled };
}
module.exports = { createSemanticProject, localSymbol, fileReads, ts };
