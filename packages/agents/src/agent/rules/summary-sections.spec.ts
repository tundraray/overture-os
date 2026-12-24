import { type SummaryCheck, summaryCheck } from './summary-sections';

const EXACT = [
  'Goal',
  'Find the March invoices.',
  'Constraints and agreements',
  'Read only; change nothing.',
  'Done',
  'Read the billing page.',
  'Not done',
  'The April invoices.',
  'Sources',
  'billing page https://billing.example/march',
  'Next step',
  'Report the totals.',
].join('\n');

/** The rebuilt summary of `EXACT` and of every spelling of its headings. */
const REBUILT = [
  'Goal',
  'Find the March invoices.',
  '',
  'Constraints and agreements',
  'Read only; change nothing.',
  '',
  'Done',
  'Read the billing page.',
  '',
  'Not done',
  'The April invoices.',
  '',
  'Sources',
  'billing page https://billing.example/march',
  '',
  'Next step',
  'Report the totals.',
].join('\n');

// context-compaction KD-4, AC-02.1: the summary is taken only under the six headings in their order; their spelling
// is forgiven and the stored text is rebuilt with the exact headings and `None.` under an empty section.
describe('summaryCheck', () => {
  it.each<[string, string, SummaryCheck]>([
    ['exact headings', EXACT, { kind: 'taken', summary: REBUILT }],
    [
      'lower-case headings',
      EXACT.replace('Goal', 'goal')
        .replace('Constraints and agreements', 'CONSTRAINTS AND AGREEMENTS')
        .replace('Next step', 'next step'),
      { kind: 'taken', summary: REBUILT },
    ],
    [
      'markdown and colons around the headings, a preamble before them',
      `Here is the summary.\n${EXACT.replace('Goal', '## Goal:')
        .replace('Done\n', '**Done**\n')
        .replace('Sources', '### Sources:')}`,
      { kind: 'taken', summary: REBUILT },
    ],
    [
      'an empty section',
      EXACT.replace('The April invoices.\n', ''),
      {
        kind: 'taken',
        summary: REBUILT.replace(
          'Not done\nThe April invoices.',
          'Not done\nNone.',
        ),
      },
    ],
    [
      'a section missing',
      EXACT.replace('Sources\n', ''),
      {
        kind: 'failed',
        reason: 'missing_sections',
        missingSections: ['Sources', 'Next step'],
      },
    ],
    [
      'two sections swapped',
      EXACT.replace('Done\nRead the billing page.\n', '').replace(
        'Sources\n',
        'Done\nRead the billing page.\nSources\n',
      ),
      {
        kind: 'failed',
        reason: 'missing_sections',
        missingSections: ['Not done', 'Sources', 'Next step'],
      },
    ],
    [
      'a heading word inside a line of text',
      EXACT.replace('Next step\n', 'The next step is to report.\n'),
      {
        kind: 'failed',
        reason: 'missing_sections',
        missingSections: ['Next step'],
      },
    ],
    [
      'a whitespace text',
      ' \n\t\n',
      { kind: 'failed', reason: 'empty_summary', missingSections: [] },
    ],
  ])('%s', (_case, text, expected) => {
    expect(summaryCheck({ text, cutOff: false })).toEqual(expected);
  });

  // Catches: a summary cut inside its last section replaces the history and loses the rest of it.
  it('refuses a cut-off text even with every heading in place', () => {
    expect(summaryCheck({ text: EXACT, cutOff: true })).toEqual({
      kind: 'failed',
      reason: 'call_failed',
      missingSections: [],
    });
  });
});
