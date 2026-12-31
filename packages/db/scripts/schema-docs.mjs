/**
 * Fills the generated blocks of `docs/database.md` from the last migration snapshot and the comments of
 * `src/schema`. The text around the blocks is written by hand. `<!-- table: name -->` … `<!-- /table -->` holds the
 * columns and rules of one table, `<!-- diagram -->` … `<!-- /diagram -->` the links of the tables of its `##` section.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const DOCUMENT = new URL('../../../docs/database.md', import.meta.url);
const SCHEMA = new URL('../src/schema/', import.meta.url);
const META = new URL('../src/migrations/meta/', import.meta.url);

const readJson = (url) => JSON.parse(readFileSync(url, 'utf8'));

/** The tables of the last snapshot by name. */
function readTables() {
  const { idx } = readJson(new URL('_journal.json', META)).entries.at(-1);
  const file = `${String(idx).padStart(4, '0')}_snapshot.json`;
  const { tables } = readJson(new URL(file, META));
  return new Map(Object.values(tables).map((table) => [table.name, table]));
}

/** The first string argument in a chain such as `text('kind').notNull()`; a helper without one names no column. */
function namedIn(node) {
  let call = node;
  let name;

  while (ts.isCallExpression(call) || ts.isPropertyAccessExpression(call)) {
    if (ts.isCallExpression(call)) {
      const [first] = call.arguments;
      name = first && ts.isStringLiteral(first) ? first.text : undefined;
    }

    call = call.expression;
  }

  return name;
}

const snakeCase = (name) =>
  name.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** The first sentence of a column's comment, without references to documents. */
function noteOf(node, source) {
  const comment = ts
    .getLeadingCommentRanges(source, node.getFullStart())
    ?.map(({ pos, end }) => source.slice(pos, end))
    .findLast((text) => text.startsWith('/**'));

  if (comment === undefined) return '';

  return comment
    .replaceAll(/^\/\*\*|\*\/$/g, '')
    .replaceAll(/^\s*\* ?/gm, '')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(
      /\s*\((?=[^()]*(?:\b[A-Z]{2}-\d|ADR-|\.md|\b(?:Invariant|rule) \d))[^()]*\)/g,
      '',
    )
    .replaceAll(/\{@link (\w+)\}/g, '`$1`')
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z`])/)[0];
}

/** Notes of the columns by `table.column`. */
function readNotes() {
  const notes = new Map();

  for (const file of readdirSync(SCHEMA)) {
    const source = readFileSync(new URL(file, SCHEMA), 'utf8');

    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText() === 'app.table'
      ) {
        const [name, columns] = node.arguments;

        for (const column of columns.properties) {
          const key =
            namedIn(column.initializer) ?? snakeCase(column.name.getText());

          notes.set(`${name.text}.${key}`, noteOf(column, source));
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  }

  return notes;
}

/** SQL without the names of the schema and the table. */
const shortSql = (sql) =>
  sql.replaceAll(/(?:"\w+"\.)+"(\w+)"/g, '$1').replaceAll(/\s+/g, ' ');

const cell = (text) => String(text).replaceAll('|', '\\|');

const foreignKeysOf = (table) => Object.values(table.foreignKeys);

const primaryKeyOf = (table) => [
  ...Object.values(table.columns)
    .filter(({ primaryKey }) => primaryKey)
    .map(({ name }) => name),
  ...Object.values(table.compositePrimaryKeys).flatMap(
    ({ columns }) => columns,
  ),
];

function tableBlock(table, notes) {
  const keys = new Set(primaryKeyOf(table));

  const rows = Object.values(table.columns).map((column) => {
    const links = foreignKeysOf(table)
      .filter(({ columnsFrom }) => columnsFrom.includes(column.name))
      .map(
        ({ tableTo, columnsFrom, columnsTo, onDelete }) =>
          `\`${tableTo}.${columnsTo[columnsFrom.indexOf(column.name)]}\`, ${onDelete}`,
      );

    const type = [
      column.type,
      column.notNull ? '' : ' null',
      column.default === undefined ? '' : ` = ${column.default}`,
      column.generated ? ' generated' : '',
    ].join('');

    const name = `\`${column.name}\`${keys.has(column.name) ? ' PK' : ''}`;
    const note = notes.get(`${table.name}.${column.name}`) ?? '';
    return [name, `\`${type}\``, links.join('; '), note];
  });

  const unique = [
    ...Object.values(table.uniqueConstraints).map(
      ({ columns }) => `(${columns.join(', ')})`,
    ),
    ...Object.values(table.indexes)
      .filter(({ isUnique }) => isUnique)
      .map(({ columns, where }) => {
        const over = columns.map(({ expression }) => shortSql(expression));
        return `(${over.join(', ')})${where ? ` where ${shortSql(where)}` : ''}`;
      }),
  ];

  const checks = Object.values(table.checkConstraints).map(({ value }) =>
    shortSql(value),
  );

  return [
    '| Column | Type | Reference, on delete | Note |',
    '|---|---|---|---|',
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
    ...listOf('Unique', unique),
    ...listOf('Check', checks),
  ].join('\n');
}

const listOf = (title, items) =>
  items.length === 0
    ? []
    : ['', `${title}:`, '', ...items.map((item) => `- \`${item}\``)];

function diagramBlock(tables) {
  const links = tables.flatMap((table) =>
    foreignKeysOf(table).map(({ tableTo, columnsFrom }) => {
      const required = columnsFrom.every((name) => table.columns[name].notNull);
      const single = String(columnsFrom) === String(primaryKeyOf(table));
      return `    ${tableTo} ${required ? '||' : '|o'}--${single ? 'o|' : 'o{'} ${table.name} : "${columnsFrom.join(', ')}"`;
    }),
  );

  const alone = tables
    .filter(({ name }) => !links.some((link) => link.includes(` ${name} `)))
    .map(({ name }) => `    ${name}`);

  return ['```mermaid', 'erDiagram', ...links, ...alone, '```'].join('\n');
}

const TABLE_BLOCK = /(<!-- table: (\w+) -->)[\s\S]*?(<!-- \/table -->)/g;
const DIAGRAM_BLOCK = /(<!-- diagram -->)[\s\S]*?(<!-- \/diagram -->)/g;

const tables = readTables();
const notes = readNotes();
const text = readFileSync(DOCUMENT, 'utf8').replaceAll('\r\n', '\n');

const described = [...text.matchAll(TABLE_BLOCK)].map(([, , name]) => name);

const wrong = [
  ...[...tables.keys()]
    .filter((name) => !described.includes(name))
    .map((name) => `no block for table ${name}`),
  ...described
    .filter((name, at) => !tables.has(name) || described.indexOf(name) !== at)
    .map((name) => `block of a missing or repeated table ${name}`),
];

if (wrong.length > 0) throw new Error(`docs/database.md: ${wrong.join('; ')}`);

const filled = text
  .split(/^(?=## )/m)
  .map((section) => {
    const inSection = [...section.matchAll(TABLE_BLOCK)].map(([, , name]) =>
      tables.get(name),
    );

    return section
      .replaceAll(
        TABLE_BLOCK,
        (_, open, name, close) =>
          `${open}\n\n${tableBlock(tables.get(name), notes)}\n\n${close}`,
      )
      .replaceAll(
        DIAGRAM_BLOCK,
        (_, open, close) => `${open}\n\n${diagramBlock(inSection)}\n\n${close}`,
      );
  })
  .join('');

writeFileSync(DOCUMENT, filled);
