import { Injectable } from '@nestjs/common';

import { QUESTION_TASK_TYPE, type TaskHandler } from './step-contract';

/**
 * Task types of this process, registered in `onModuleInit`, before `RuntimeWorkers.start()`.
 * Creation accepts and the dispatcher claims only the types registered here. A handler serves every
 * task of its type and keeps nothing between steps.
 */
@Injectable()
export class HandlerRegistry {
  private readonly handlers = new Map<string, TaskHandler>();

  /**
   * Throws on a second handler of the same type or on the runtime's question type, which stops the
   * start.
   */
  register(handler: TaskHandler): void {
    if (handler.type === QUESTION_TASK_TYPE) {
      throw new Error(`Task type "${handler.type}" is reserved by the runtime`);
    }
    if (this.handlers.has(handler.type)) {
      throw new Error(
        `Handler of task type "${handler.type}" is already registered`,
      );
    }

    this.handlers.set(handler.type, handler);
  }

  get(type: string): TaskHandler | undefined {
    return this.handlers.get(type);
  }

  /** Registered task types. */
  types(): string[] {
    return [...this.handlers.keys()];
  }
}
