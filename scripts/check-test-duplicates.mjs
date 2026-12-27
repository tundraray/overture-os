import { execFileSync } from 'node:child_process';
import { relative, resolve } from 'node:path';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '..');
const testFile = /\/(src|test)\/.*\.(spec|test|verify|e2e-spec)\.tsx?$/;
const paths = execFileSync(
  'git',
  ['ls-files', '-co', '--exclude-standard', '-z', '--', 'apps', 'packages'],
  { cwd: root, encoding: 'utf8' },
)
  .split('\0')
  .filter((file) => testFile.test(file))
  .map((file) => resolve(root, file));
// Bind local table constants without loading test dependencies or Vitest config.
const program = ts.createProgram(paths, {
  noResolve: true,
  noLib: true,
  types: [],
});
const checker = program.getTypeChecker();
const printer = ts.createPrinter({ removeComments: true });
const print = (node) =>
  printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile());
const isCallback = (node) =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node);

function location(node) {
  const source = node.getSourceFile();
  const { line, character } = source.getLineAndCharacterOfPosition(
    node.getStart(),
  );
  return `${relative(root, source.fileName)}:${line + 1}:${character + 1}`;
}

function unwrap(node) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node)
  )
    node = node.expression;
  return node;
}

function tableArray(expression) {
  let node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (
      !decl ||
      !ts.isVariableDeclaration(decl) ||
      !(decl.parent.flags & ts.NodeFlags.Const) ||
      !decl.initializer
    )
      return;
    node = unwrap(decl.initializer);
  }
  return ts.isArrayLiteralExpression(node) ? node : undefined;
}

// In a tuple table, a leading label often supplies the title and no test input.
function unusedLabel(callback) {
  const first = callback.parameters[0];
  if (!first || !ts.isIdentifier(first.name) || first.dotDotDotToken)
    return false;
  const used = (node) =>
    (ts.isIdentifier(node) && node.text === first.name.text) ||
    ts.forEachChild(node, used);
  return !used(callback.body);
}

function tableRows(array, callback, entry) {
  const skipLabel = unusedLabel(callback);
  return array.elements.map((row) => {
    const value = unwrap(row);
    const cells = ts.isArrayLiteralExpression(value) ? value.elements : [];
    const data =
      skipLabel && cells.length > 1 && ts.isStringLiteralLike(cells[0])
        ? cells.slice(1).map(print)
        : print(value);
    return {
      table: entry.at,
      at: location(row),
      label: entry.label,
      spread: ts.isSpreadElement(row),
      data,
    };
  });
}

function testsIn(block) {
  const tests = [];
  const suite = location(block);
  for (const statement of block.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isCallExpression(statement.expression)
    )
      continue;
    const call = statement.expression;
    const head = call.expression;
    const each =
      ts.isCallExpression(head) &&
      ts.isPropertyAccessExpression(head.expression) &&
      head.expression.name.text === 'each';
    const callee = each ? head.expression.expression : head;
    if (!ts.isIdentifier(callee)) continue;
    const [title, ...args] = call.arguments;
    const callback = args.find(isCallback);
    if (!title || !callback) continue;
    if (callee.text === 'describe' || callee.text === 'suite') {
      if (ts.isBlock(callback.body)) tests.push(...testsIn(callback.body));
      continue;
    }
    if (callee.text !== 'it' && callee.text !== 'test') continue;
    const entry = {
      suite,
      label: ts.isStringLiteralLike(title) ? title.text : print(title),
      at: location(call),
    };
    const array = each && tableArray(head.arguments[0]);
    const rows = array ? tableRows(array, callback, entry) : [];
    tests.push({
      ...entry,
      each,
      rows,
      unresolved: each && !array,
      literal: ts.isStringLiteralLike(title),
      data: each ? rows.map((row) => row.data) : null,
      body: args.map(print),
    });
  }
  return tests;
}

function report(heading, entries, key) {
  const groups = Map.groupBy(entries, (entry) => JSON.stringify(key(entry)));
  const matches = [...groups.values()].filter((entries) => entries.length > 1);
  process.stdout.write(`${heading}: ${matches.length} groups\n`);
  for (const match of matches)
    for (const { at, label } of match)
      process.stdout.write(`  ${at}  ${label}\n`);
}

const files = program.getSourceFiles();
const declarations = files.flatMap((source) => {
  const tests = testsIn(source);
  if (!tests.length)
    process.stdout.write(
      `No test declarations recognized in ${location(source)}\n`,
    );
  return tests;
});
const tests = declarations.filter((test) => !test.unresolved);
const tables = tests.filter((test) => test.each);
const rows = tables.flatMap((test) => test.rows).filter((row) => !row.spread);
process.stdout.write(
  `${files.length} files, ${declarations.length} test declarations before expansion, ${tables.length} tables, ${rows.length} row expressions compared (${declarations.length - tests.length} unresolved tables).\n`,
);
report(
  'Repeated title in one suite',
  tests.filter((test) => test.literal),
  (test) => [test.suite, test.label, test.data],
);
report('Repeated table row', rows, (row) => [row.table, row.data]);
report('Same body (review fixtures and hooks across suites)', tests, (test) => [
  test.data,
  test.body,
]);
