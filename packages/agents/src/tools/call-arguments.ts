import { isSecretLabel } from '@overture-os/common';
import {
  isCodeRunCall,
  scriptNameOf,
  type ActionCall,
} from '@overture-os/contracts';

import type { LoggedCall } from './tool-execution';

/** The longest text that still names an object; a longer one is content. */
const IDENTIFYING_MAX_CHARS = 200;

/** One leaf of a call's arguments: its path without list positions; a `secret` one holds a whole secret field, never walked into. */
interface CallArgument {
  readonly name: string;
  readonly value: unknown;
  readonly secret: boolean;
}

/** The leaves of a call's arguments at any depth, in their order. */
function argumentsOf(args: unknown, name = ''): CallArgument[] {
  if (Array.isArray(args)) {
    return args.flatMap((item) => argumentsOf(item, name));
  }
  if (args === null || typeof args !== 'object') {
    return [{ name, value: args, secret: false }];
  }

  return Object.entries(args).flatMap(([key, value]) => {
    const path = name === '' ? key : `${name}.${key}`;
    return isSecretLabel(key)
      ? [{ name: path, value, secret: true }]
      : argumentsOf(value, path);
  });
}

/** Whether the value of an argument that is no secret tells what a call acts on: a number, or a text without spaces of at most 200 characters. */
function isIdentifying(value: unknown): value is string | number {
  if (typeof value === 'number') return true;

  return (
    typeof value === 'string' &&
    value !== '' &&
    value.length <= IDENTIFYING_MAX_CHARS &&
    !/\s/.test(value)
  );
}

/** The value as text; a link without its parameters, which may hold a signature. */
function shownText(value: string | number): string {
  const text = String(value);
  return /^https?:\/\//i.test(text) ? text.replace(/[?#].*$/, '') : text;
}

/** How many characters the value takes as text. */
function sizeOf(value: unknown): number {
  return (typeof value === 'string' ? value : JSON.stringify(value)).length;
}

/**
 * The arguments of a sent call for a person who may not read the conversation: `target` — the short values that tell
 * what the call was about, links without parameters, known secrets masked; `otherArgs` — the name and the size of everything else, a secret field
 * by its name alone. The arguments of a run whose code the model wrote are all content; a saved script's input is told
 * like a tool's.
 */
export function actionArguments(
  { tool, server, args }: Omit<LoggedCall, 'callId'>,
  mask: (text: string) => string,
): Pick<ActionCall, 'target' | 'otherArgs'> {
  const isContent =
    isCodeRunCall(tool, server) && scriptNameOf(tool, server) === null;

  const target: ActionCall['target'] = [];
  const sizes = new Map<string, number | null>();

  for (const { name, value, secret } of argumentsOf(args)) {
    if (secret) {
      sizes.set(name, null);
    } else if (!isContent && isIdentifying(value)) {
      target.push({ name, value: mask(shownText(value)) });
    } else {
      sizes.set(name, (sizes.get(name) ?? 0) + sizeOf(value));
    }
  }

  return {
    target,
    otherArgs: [...sizes].map(([name, chars]) => ({ name, chars })),
  };
}
