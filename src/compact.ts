import ts from "typescript";
import { tokens } from "./estimator.js";

// Compare the parsed structure AND exact leaf spelling before accepting a rewrite.
function walk(tree: ts.SourceFile, leaf: (start: number, end: number) => void) {
  const shape: (number | string)[] = [];
  function visit(node: ts.Node) {
    shape.push(node.kind);
    const children = node.getChildren(tree);
    if (!children.length || ts.isJSDoc(node) || ts.isJsxElement(node) || ts.isJsxFragment(node) || ts.isTemplateExpression(node)) {
      const start = node.getStart(tree);
      shape.push(tree.text.slice(start, node.end));
      if (node.end > start) leaf(start, node.end);
    } else children.forEach(visit);
    shape.push(-1);
  }
  visit(tree);
  return JSON.stringify(shape);
}

export function compact(tree: ts.SourceFile): string {
  const source = tree.text;
  const pieces: string[] = [];
  const gaps: string[] = [];
  let end = 0;
  const shape = walk(tree, (start, stop) => {
    gaps.push(source.slice(end, start));
    pieces.push(source.slice(start, stop));
    end = stop;
  });
  const tail = source.slice(end);
  let best = source;
  let size = tokens(source);
  for (const dense of [false, true]) {
    const chunks: string[] = [];
    pieces.forEach((piece, i) => {
      const gap = gaps[i];
      const previous = pieces[i - 1] ?? "";
      let space = gap;
      // Copy comment-bearing gaps verbatim, including their line boundaries.
      if (/^\s*$/.test(gap)) {
        space = gap ? " " : "";
        if (/[\r\n\u2028\u2029]/.test(gap)) space = "\n";
        if (dense && gap && (/[({[,;:]$/.test(previous) || /^[),;:\]]/.test(piece)
            || (space === " " && /^[=({]/.test(piece)))) space = "";
      }
      chunks.push(space, piece);
    });
    const candidate = chunks.join("") + tail;
    const count = tokens(candidate);
    if (count >= size) continue;
    const parsed = ts.createSourceFile(tree.fileName, candidate, ts.ScriptTarget.Latest, true);
    if ((parsed as ts.SourceFile & {parseDiagnostics: ts.Diagnostic[]}).parseDiagnostics.length) continue;
    if (walk(parsed, () => {}) === shape) {
      best = candidate;
      size = count;
    }
  }
  return best;
}
