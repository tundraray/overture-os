import { z } from 'zod';

import { defineTool, type FixtureTool } from './fixture-tool';

const SuggestMeetingSlotsArgsSchema = z.strictObject({
  topic: z.string().min(1).meta({ title: 'Topic' }),
});

/**
 * The tracker's tool that asks the user for data during the call (MCP elicitation, chat-forms FR-04): fields of
 * every kind the form expresses — text, email, date, date with time, whole number, checkbox, a titled list and a
 * multiple list. An answer gives the slots with the values the server got; a refusal or a cancel gives its action.
 */
export const suggestMeetingSlotsTool: FixtureTool = {
  ...defineTool({
    name: 'suggest_meeting_slots',
    title: 'Suggest meeting slots',
    description:
      'Suggest free slots for a meeting on a topic. The server asks the user for the meeting details itself.',
    readOnly: true,
    argsSchema: SuggestMeetingSlotsArgsSchema,
    run: (args) => ({ topic: args.topic }),
  }),
  elicitation: {
    request: {
      mode: 'form',
      message: 'Tell us about the meeting so we can find free slots.',
      requestedSchema: {
        type: 'object',
        properties: {
          day: { type: 'string', format: 'date', title: 'Day' },
          notBefore: {
            type: 'string',
            format: 'date-time',
            title: 'Not before',
          },
          minutes: {
            type: 'integer',
            title: 'Duration, minutes',
            minimum: 15,
            maximum: 240,
            default: 30,
          },
          room: {
            type: 'string',
            title: 'Room',
            oneOf: [
              { const: 'small', title: 'Small room' },
              { const: 'large', title: 'Large room' },
              { const: 'none', title: 'No room, online' },
            ],
          },
          equipment: {
            type: 'array',
            title: 'Equipment',
            items: {
              type: 'string',
              enum: ['projector', 'whiteboard', 'phone'],
            },
          },
          organizer: { type: 'string', format: 'email', title: 'Organizer' },
          recurring: { type: 'boolean', title: 'Every week', default: false },
          notes: {
            type: 'string',
            title: 'Notes',
            description: 'Anything the attendees should know',
          },
        },
        required: ['day', 'minutes', 'room', 'organizer'],
      },
    },
    result: (answer) =>
      answer.action === 'accept'
        ? {
            action: 'accept',
            slots: ['09:00', '14:30'],
            request: answer.content ?? {},
          }
        : { action: answer.action },
  },
};
