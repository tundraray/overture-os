import { z } from 'zod';

import { LOG_SERVICES } from '../dataset';

import { parseArgs, type FixtureTool } from './fixture-tool';

const FindRunbooksArgsSchema = z.strictObject({
  service: z.enum(LOG_SERVICES).meta({ title: 'Service' }),
});

/** A 1×1 PNG: an image well under any file limit, the same bytes on every call. */
const DIAGRAM_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const definition = {
  name: 'find_runbooks',
  argsSchema: FindRunbooksArgsSchema,
};

/**
 * The runbooks of one service, answered with the content blocks a documentation server returns (chat-elements OQ-1):
 * a text, two links — the first with a title, the second with only a name — and one small diagram image.
 */
export const findRunbooksTool: FixtureTool = {
  name: definition.name,
  title: 'Find runbooks',
  description:
    'Find the runbook and the dashboard of one service, with its architecture diagram.',
  readOnly: true,
  inputSchema: {
    ...z.toJSONSchema(FindRunbooksArgsSchema, { io: 'input' }),
    type: 'object',
  },
  call(args) {
    const parsed = parseArgs(definition, args);
    if (!parsed.ok) return parsed;
    const { service } = parsed.args;
    return {
      ok: true,
      content: [
        {
          type: 'text',
          text: `The ${service} service has an incident runbook and a dashboard. Escalate to the on-call engineer after 15 minutes.`,
        },
        {
          type: 'resource_link',
          uri: `https://runbooks.example.com/${service}/incidents`,
          name: `${service}-runbook`,
          title: `${service} incident runbook`,
        },
        {
          type: 'resource_link',
          uri: `https://dashboards.example.com/d/${service}`,
          name: `${service}-dashboard`,
        },
        {
          type: 'image',
          data: DIAGRAM_PNG_BASE64,
          mimeType: 'image/png',
        },
      ],
    };
  },
};
