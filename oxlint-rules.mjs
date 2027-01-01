/** The repository's own lint rules, loaded by `.oxlintrc.json`. */

import { posix } from 'node:path';
import stylistic from '@stylistic/eslint-plugin';

const LOG_METHODS = new Set(['debug', 'info', 'warn', 'error']);

const nameOf = (node) =>
  node.type === 'MemberExpression' ? node.property.name : node.name;

/** Whether the statement or expression is one call of a logger: `logger.info(...)`, `ctx.logger.warn(...)`. */
function isLogCall(node) {
  const call = node.type === 'ExpressionStatement' ? node.expression : node;
  return (
    call.type === 'CallExpression' &&
    call.callee.type === 'MemberExpression' &&
    LOG_METHODS.has(call.callee.property.name) &&
    nameOf(call.callee.object) === 'logger'
  );
}

function onlyLogs(body) {
  if (body.type !== 'BlockStatement') return isLogCall(body);
  return body.body.length === 1 && isLogCall(body.body[0]);
}

const noLoggingLoop = {
  create(context) {
    const check = (loop, body) => {
      if (onlyLogs(body))
        context.report({
          node: loop,
          message:
            'A loop that only logs: write one record with an array field instead.',
        });
    };
    return {
      ForOfStatement: (node) => check(node, node.body),
      ForStatement: (node) => check(node, node.body),
      CallExpression(node) {
        const [callback] = node.arguments;
        if (
          node.callee.type === 'MemberExpression' &&
          node.callee.property.name === 'forEach' &&
          callback?.type === 'ArrowFunctionExpression'
        )
          check(node, callback.body);
      },
    };
  },
};

/**
 * The folders of a workspace's `src` in layers. The option lists them lowest first; a nested folder is a layer of its
 * own. A file imports only from the folders before its own, each through its index; the files of its own folder it
 * imports directly. Files outside the listed folders stand above them all. The second option names parent folders whose
 * subfolders have no index: their files are imported directly from anywhere above.
 */
const folderOrder = {
  meta: {
    schema: [
      { type: 'array', items: { type: 'string' }, uniqueItems: true },
      { type: 'array', items: { type: 'string' }, uniqueItems: true },
    ],
  },
  create(context) {
    const [order, direct = []] = context.options;
    const layerOf = (path) => {
      const inside = order.filter((folder) =>
        `${path}/`.startsWith(`${folder}/`),
      );
      const folder = inside.sort((a, b) => b.length - a.length)[0];
      return { folder, level: folder ? order.indexOf(folder) : order.length };
    };
    const file = context.filename.replaceAll('\\', '/').split('/src/').at(-1);
    const own = layerOf(file);
    const isDirect = (folder) =>
      folder === own.folder ||
      direct.some((parent) => folder.startsWith(`${parent}/`));
    const check = (node) => {
      const source = node.source?.value;
      if (!source?.startsWith('.')) return;
      const target = posix
        .join(posix.dirname(file), source)
        .replace(/\/(index)?$/, '');
      const { folder, level } = layerOf(target);
      if (level > own.level)
        context.report({
          node,
          message: `${own.folder} stands below ${folder ?? 'the files outside the folders'}: it does not import ${target}.`,
        });
      else if (folder && (folder === target) === isDirect(folder))
        context.report({
          node,
          message:
            'A folder with an index is imported through it, a file of the same folder or of a folder without one directly.',
        });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
};

const blocks = [
  'multiline-block-like',
  'multiline-const',
  'multiline-let',
  'multiline-expression',
];
const padding = stylistic.rules['padding-line-between-statements'];

/**
 * A blank line around every statement of several lines and after an `if`; a check may stand right under the constant it
 * checks, and checks in a row together. Of the pairs that match, the last one decides.
 */
const blankLines = {
  ...padding,
  meta: {
    ...padding.meta,
    defaultOptions: [
      { blankLine: 'always', prev: blocks, next: '*' },
      { blankLine: 'always', prev: '*', next: blocks },
      { blankLine: 'always', prev: 'if', next: '*' },
      {
        blankLine: 'any',
        prev: ['singleline-const', 'singleline-let'],
        next: 'if',
      },
      { blankLine: 'any', prev: 'if', next: 'if' },
      { blankLine: 'any', prev: ['case', 'default'], next: '*' },
      { blankLine: 'any', prev: '*', next: ['case', 'default'] },
    ],
  },
};

export default {
  meta: { name: 'overture' },
  rules: {
    'no-logging-loop': noLoggingLoop,
    'folder-order': folderOrder,
    'blank-lines': blankLines,
  },
};
