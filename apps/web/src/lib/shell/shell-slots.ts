import type {
  FeedWidgets,
  feedPartComponents,
} from '@/features/chat/feed/feed-widgets';
import type { SelfLearningField } from '@/features/training/self-learning-field';
import type {
  TestRunNote,
  TestRunSubmit,
  useTestRunStart,
} from '@/features/training/test-run-start';
import type { TrainerFooter } from '@/features/training/trainer-footer';
import type { TrainingBlock } from '@/features/training/training-block';
import type { TrainingLine } from '@/features/training/training-line';

export type { TestRunStart } from '@/features/training/test-run-start';

/**
 * What one area renders of another that may not import it: the shell, which composes every area, fills each slot
 * (`features/shell/shell-slots.tsx`), and the area renders the slot where it stands. A slot is named after what it
 * renders; its type is the owner's component.
 */
export type ShellSlots = {
  /** Chat: the feed widget registry, part and decision kind to its views — chat's, training's, schedules', tracker's. */
  feedWidgets: FeedWidgets;
  /** Chat: the feed's `data-*` parts for assistant-ui, derived once from `feedWidgets`. */
  feedParts: ReturnType<typeof feedPartComponents>;
  /** Chat: the footer of a trainer's conversation around its composer. */
  TrainerFooter: typeof TrainerFooter;
  /** Chat: the line in place of the composer under a training's past-task replay or a test run. */
  TrainingLine: typeof TrainingLine;
  /** Chat: the composer's chip «Create and test an agent» starts a test run instead of sending. */
  testRun: {
    useStart: typeof useTestRunStart;
    Note: typeof TestRunNote;
    Submit: typeof TestRunSubmit;
  };
  /** Library: an agent's trainings on its page and in its editor. */
  TrainingBlock: typeof TrainingBlock;
  /** Library: the self-learning switch of a deep agent's editor. */
  SelfLearningField: typeof SelfLearningField;
};
