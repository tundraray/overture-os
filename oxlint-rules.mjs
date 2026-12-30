/** The repository's own lint rules, loaded by `.oxlintrc.json`. */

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

export default {
  meta: { name: 'overture' },
  rules: { 'no-logging-loop': noLoggingLoop },
};
