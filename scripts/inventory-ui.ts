/** Source inventory only: counts and review signals are not runtime/test coverage. */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
function files(dir: string): string[] { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? (entry.name === "generated" ? [] : files(path.join(dir, entry.name))) : /\.(tsx|ts)$/.test(entry.name) && !entry.name.includes('.test.') ? [path.join(dir, entry.name)] : []).sort(); }
const sources = [...files('src'), ...files('server')];
const records = sources.map(file => {
  const source = fs.readFileSync(file, 'utf8'); const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const functions: Array<{ name: string; line: number }> = []; let textNodes = 0;
  function walk(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)) {
      const name = node.name?.getText(ast) || (ts.isVariableDeclaration(node.parent) ? node.parent.name.getText(ast) : '(callback)');
      functions.push({ name, line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1 });
    }
    if (ts.isJsxText(node) && /[A-Za-z]{3}/.test(node.getText(ast).trim())) textNodes++;
    ts.forEachChild(node, walk);
  }
  walk(ast);
  return { file: file.replaceAll(path.sep, '/'), lines: source.split('\n').length, functions, sharedComponents: [...new Set([...source.matchAll(/\b(ModulePage|ModuleHeader|SummaryCard|DataTable|StatusBadge|WorkflowStepper|FormError|FormSuccess|ErrorPanel)\b/g)].map(match => match[1]))], reviewSignals: { smallTextClasses: [...source.matchAll(/text-\[(?:9|10)px\]/g)].length, latinJsxTextNodes: textNodes, nativeDialogs: [...source.matchAll(/\b(?:alert|confirm|prompt)\s*\(/g)].length, directNetworkCalls: [...source.matchAll(/\b(?:axios\.(?:get|post|put|patch|delete)|fetch)\s*\(/g)].length } };
});
const app = fs.readFileSync('src/App.tsx', 'utf8');
const report = { description: 'Static source index and review hotspots; not exhaustive semantic verification or proof of runtime accessibility/translation completeness.', componentFiles: records.filter(record => record.file.endsWith('.tsx')).length, indexedSourceFiles: records.length, functionBodies: records.reduce((sum, record) => sum + record.functions.length, 0), routeDeclarations: [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map(match => match[1]), records };
const index = process.argv.indexOf('--out');
if (index >= 0 && process.argv[index + 1]) fs.writeFileSync(process.argv[index + 1], JSON.stringify(report, null, 2) + '\n');
else console.log(JSON.stringify(report, null, 2));
console.error(`Indexed ${report.indexedSourceFiles} source files including ${report.componentFiles} TSX files, ${report.functionBodies} function bodies and ${report.routeDeclarations.length} route declarations.`);
