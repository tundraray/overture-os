import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { TestChild } from '@overture-os/runtime/testing';

import { CHILD_TYPES_ENV, type ChildTypes } from './runtimeChildHandlers';

/**
 * Child-process harness of the kill tests. A child is plain Node
 * running `runtimeChildMain.ts` and the packages from source through the `tsx` loader. The harness
 * never talks to the runtime inside a child: it starts it, kills or stops it, and reads the rows it
 * left. A restart is a fresh child.
 */

const PACKAGE_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CHILD_ENTRY = join(PACKAGE_ROOT, 'test/support/runtimeChildMain.ts');

export interface ChildOptions {
  /** Task types the child registers; it claims only these. */
  types: ChildTypes;
}

/** One child process running a runtime with workers on. */
export class RuntimeChild extends TestChild {
  constructor(options: ChildOptions) {
    super({
      name: 'Runtime child',
      entry: CHILD_ENTRY,
      cwd: PACKAGE_ROOT,
      execArgv: ['--import', import.meta.resolve('tsx')],
      env: { [CHILD_TYPES_ENV]: JSON.stringify(options.types) },
    });
  }
}

/** Children of one test; {@link killAll} ends whatever is left of them. */
export class Children {
  private readonly started: RuntimeChild[] = [];

  /** Starts a child and waits until its workers run. */
  async start(options: ChildOptions): Promise<RuntimeChild> {
    const child = new RuntimeChild(options);
    this.started.push(child);
    await child.ready();
    return child;
  }

  /** Kills every child still alive: cleanup after a passed or failed test. */
  async killAll(): Promise<void> {
    await Promise.all(this.started.map((child) => child.kill()));
  }
}
