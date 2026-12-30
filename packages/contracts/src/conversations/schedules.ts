import { z } from 'zod';

/** Where a run answered: a new conversation each time, or the conversation the schedule was created in. */
export const ScheduleTargetSchema = z.enum([
  'new_conversation',
  'this_conversation',
]);

/** The states a stored schedule may have. */
export const ScheduleStateSchema = z.enum(['active', 'paused', 'completed']);

/** Why a stored schedule is paused other than by the user. */
export const SchedulePauseReasonSchema = z.enum(['conversation_deleted']);
