import {
  PRESENT_TOOL,
  PresentArgsSchema,
  type PresentArgs,
} from '@overture-os/contracts';

import type { InCommitAgentTool } from '../tool';

/** Display a report through the ordinary committed tool call, without browser execution. */
export const presentTool: InCommitAgentTool<PresentArgs> = {
  name: PRESENT_TOOL,
  description: [
    'Show a compact visual report in the current chat using collected facts.',
    'Use when visuals clarify metrics, comparisons, progress, trends or relationships. Answer simple questions directly in text.',
    'Use metrics for key values, status_list for task states, table for exact comparisons, a bar chart for categories, line or area for trends, pie for shares of one whole, scatter for two numeric measures, timeline for phases or a roadmap, heatmap for a grid of values, and diagram for architecture, processes, states, entities or schedules.',
    'Keep blocks a flat list; a section block starts a titled group of the blocks after it.',
    "Gather or calculate facts first. Use the user's language, readable labels and units. Mark estimates and examples; never invent data, sources or completed work.",
    'Use progress only with a known total. Include a text alternative to diagrams and a concise interpretation in your normal answer. Avoid repeating the report in prose.',
    'Compose subagent reports here. Display information only; no actions. If refused, correct the indicated field or answer in text.',
  ].join('\n'),
  argsSchema: PresentArgsSchema,
  mode: 'in_commit',
  readOnly: true,
  attendedOnly: true,
  loggedArgs: () => ({}),
  execute: async () => ({
    kind: 'done',
    outcome: 'success',
    text: 'Visual report added to the conversation.',
  }),
};
