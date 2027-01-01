import type { ASTNode } from '@openuidev/lang-core';

import { mcpToolNameParts } from '@overture-os/agents';
import {
  APP_ROOT_COMPONENT,
  AppStoreOperationSchema,
  type AppProgramProblem,
} from '@overture-os/contracts';

import { appProgramParser } from './app-library';

/**
 * What keeps a program from being saved: parse and prop errors, a text cut inside a string or a bracket, a
 * reference to a statement that is not defined, a root that is not `App`, and a Query or Mutation whose name is
 * neither a store operation, a function of this version nor an MCP tool. Empty when the program may be saved.
 */
export function appProgramProblems({
  program,
  functionNames,
}: {
  readonly program: string;
  readonly functionNames: readonly string[];
}): AppProgramProblem[] {
  const result = appProgramParser.parse(program);

  const problems: AppProgramProblem[] = result.meta.errors.map((error) => ({
    statement: error.statementId ?? null,
    code: error.code,
    message: error.message,
  }));

  if (result.meta.incomplete) {
    problems.push({
      statement: null,
      code: 'incomplete',
      message: 'The program ends inside a string or a bracket',
    });
  }

  for (const name of new Set(result.meta.unresolved)) {
    problems.push({
      statement: name,
      code: 'unresolved',
      message: `"${name}" is used but never defined`,
    });
  }

  if (result.root !== null && result.root.typeName !== APP_ROOT_COMPONENT) {
    problems.push({
      statement: result.root.statementId ?? null,
      code: 'not-app-root',
      message: `The root must call ${APP_ROOT_COMPONENT}, not ${result.root.typeName}`,
    });
  }

  const known = new Set(functionNames);

  for (const call of [
    ...result.queryStatements,
    ...result.mutationStatements,
  ]) {
    const name = literalName(call.toolAST);
    if (name !== null && callable(name, known)) continue;

    problems.push({
      statement: call.statementId,
      code: 'unknown-call',
      message:
        name === null
          ? 'The call name must be written as a string'
          : `"${name}" is not a store operation (${AppStoreOperationSchema.options.join(', ')}), a function of this app or an MCP tool mcp__<server>__<tool>`,
    });
  }

  return problems;
}

/** The name a Query or Mutation calls, when it is written as a string. */
export function literalName(ast: ASTNode | null): string | null {
  return ast?.k === 'Str' ? ast.v : null;
}

function callable(name: string, functionNames: ReadonlySet<string>): boolean {
  return (
    AppStoreOperationSchema.safeParse(name).success ||
    functionNames.has(name) ||
    mcpToolNameParts(name) !== null
  );
}
