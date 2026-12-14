import ts from "typescript";
import { tokens } from "./estimator.js";

import { compact } from "./compact.js";

export type Level = "safe" | "aggressive";

// Preserve comments interpreted by compilers, bundlers and linters.
const directive = /\/\/\/|@|[#]__|sourceURL|eslint|istanbul|webpack|prettier|vite|^\/\*!/;

export function compress(file: string, source: string, level: Level): string {
  if (!/\.[cm]?[jt]sx?$/i.test(file)) return source;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  if ((tree as ts.SourceFile & { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics.length) {
    return source;
  }
  if (level === "safe") return compact(tree);
  let result = "";
  let end = 0;
  const imports = new Set<string>();

  // A locally defined console may implement application behavior.
  let customConsole = false;
  function checkConsole(node: ts.Node) {
    if (ts.isIdentifier(node) && node.text === "console") {
      const parent = node.parent;
      if (!ts.isPropertyAccessExpression(parent) || parent.expression !== node) customConsole = true;
      else if (ts.isBinaryExpression(parent.parent) && parent.parent.left === parent) customConsole = true;
    }
    ts.forEachChild(node, checkConsole);
  }
  checkConsole(tree);

  function append(start: number, stop: number, value: string) {
    const gap = source.slice(end, start);
    if (gap.startsWith("#!") || directive.test(gap)) result += gap;
    else if (/[\r\n\u2028\u2029]/.test(gap)) result += "\n";
    else if (gap.length) result += " ";
    result += value;
    end = stop;
  }

  function visit(node: ts.Node) {
    const start = node.getStart(tree);
    const replace = (value: string) => append(start, node.end, value);
    if (!customConsole && ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
      const call = node.expression;
      const target = call.expression;
      if (ts.isPropertyAccessExpression(target) && target.expression.getText(tree) === "console"
          && target.name.text === "log" && !target.questionDotToken && !call.questionDotToken) {
        const inert = call.arguments.every(arg => ts.isLiteralExpression(arg)
            || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(arg.kind));
        // Evaluate effectful arguments in order, including spread iteration.
        return replace(inert ? ";" : "void [" + call.arguments.map(arg => arg.getText(tree)).join(", ") + "];");
      }
    }
    if (level === "aggressive") {
      if (ts.isImportDeclaration(node)) {
        const module = node.moduleSpecifier.getText(tree).slice(1,-1);
        if (imports.has(module)) return replace("...imports");
        imports.add(module);
      }
      if (ts.isBlock(node) && ts.isFunctionLike(node.parent)
          && (node.statements.length >= 10 || tokens(node.getText(tree)) >= 240)) {
        const calls = new Set<string>();
        let returns = 0;
        function inspect(child: ts.Node) {
          if (ts.isFunctionLike(child)) return;
          if (ts.isCallExpression(child)) calls.add(child.expression.getText(tree).slice(0, 45).replace(/\s+/g," "));
          if (ts.isReturnStatement(child)) returns++;
          ts.forEachChild(child, inspect);
        }
        inspect(node);
        return replace(`{ // ${node.statements.length} statements; ${returns} explicit return(s).\n// Calls: ${[...calls].slice(0,4).join(", ") || "none"}. }`);
      }
      if (ts.isArrayLiteralExpression(node) && node.elements.length > 5) {
        return replace("[" + node.elements.slice(0,5).map(item => item.getText(tree)).join(", ") + ", …]");
      }
      if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text.length > 80) {
        return replace(JSON.stringify([...node.text].slice(0,5).join("") + "…"));
      }
    }
    // JSX text, tagged templates and literals carry meaningful whitespace.
    if (ts.isJsxText(node)) return append(node.pos, node.end, source.slice(node.pos, node.end));
    if (ts.isJsxElement(node) || ts.isJsxFragment(node) || ts.isTemplateExpression(node)) {
      return replace(node.getText(tree));
    }
    const children = node.getChildren(tree);
    if (children.length) children.forEach(visit);
    else if (node.end > start) replace(source.slice(start, node.end));
  }

  visit(tree);
  const tail = source.slice(end);
  if (directive.test(tail)) result += tail;
  return tokens(result) <= tokens(source) ? result : source;
}
