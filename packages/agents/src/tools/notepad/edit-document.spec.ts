import { describe, expect, it } from 'vitest';

import { type DocumentEdit, editDocument } from './edit-document';

const DOCUMENT = `Intro.

# Report

## Causes

Old causes.

### Network

Packet loss.

## Plan

Old plan.
`;

const FENCED = `## Causes

\`\`\`bash
# not a heading
\`\`\`

~~~
## Plan
\`\`\`
~~~

## Plan

Old plan.`;

const replaceSection = (section: string, text: string): DocumentEdit => ({
  kind: 'replace_section',
  section,
  new: text,
});

const insertAfter = (section: string, text: string): DocumentEdit => ({
  kind: 'insert_after_section',
  section,
  text,
});

// Catches: an edit of the wrong place, a neighbouring text damaged by it, an edit of an ambiguous or missing section.
describe('editDocument: sections and new parts', () => {
  it.each<{
    case: string;
    current: string;
    edit: DocumentEdit;
    expected: string;
  }>([
    {
      case: 'a section goes with its subsections, up to the next heading of its level',
      current: DOCUMENT,
      edit: replaceSection('Causes', '## Reasons\n\nNew.'),
      expected:
        'Intro.\n\n# Report\n\n## Reasons\n\nNew.\n\n## Plan\n\nOld plan.\n',
    },
    {
      case: 'a text without a heading goes under the old one',
      current: DOCUMENT,
      edit: replaceSection('## Causes', 'New.'),
      expected:
        'Intro.\n\n# Report\n\n## Causes\n\nNew.\n\n## Plan\n\nOld plan.\n',
    },
    {
      case: 'a text that starts with a lower heading goes under the old one',
      current: DOCUMENT,
      edit: replaceSection('Causes', '### Disk\n\nFull.'),
      expected:
        'Intro.\n\n# Report\n\n## Causes\n\n### Disk\n\nFull.\n\n## Plan\n\nOld plan.\n',
    },
    {
      case: 'the last section ends with the document',
      current: DOCUMENT,
      edit: replaceSection('Plan', 'New plan.'),
      expected:
        'Intro.\n\n# Report\n\n## Causes\n\nOld causes.\n\n### Network\n\nPacket loss.\n\n## Plan\n\nNew plan.',
    },
    {
      case: 'an empty text removes the section',
      current: DOCUMENT,
      edit: replaceSection('Causes', ''),
      expected: 'Intro.\n\n# Report\n\n## Plan\n\nOld plan.\n',
    },
    {
      case: 'an insert goes after the last subsection',
      current: DOCUMENT,
      edit: insertAfter('Causes', '## Impact\n\nTwo hours.'),
      expected:
        'Intro.\n\n# Report\n\n## Causes\n\nOld causes.\n\n### Network\n\nPacket loss.\n\n## Impact\n\nTwo hours.\n\n## Plan\n\nOld plan.\n',
    },
    {
      case: 'a # line inside a fenced block neither ends a section nor counts as one',
      current: FENCED,
      edit: insertAfter('Causes', '## Impact'),
      expected: FENCED.replace('~~~\n\n## Plan', '~~~\n\n## Impact\n\n## Plan'),
    },
    {
      case: 'the next part starts a new paragraph',
      current: 'First part.',
      edit: { kind: 'append', text: '## Plan' },
      expected: 'First part.\n\n## Plan',
    },
  ])('$case', ({ current, edit, expected }) => {
    expect(editDocument(current, edit)).toEqual({
      kind: 'text',
      text: expected,
    });
  });

  it.each([
    {
      case: 'a missing section — the headings of the document',
      current: FENCED,
      section: 'causes',
      text: 'The document has no section "causes". Its headings:\n## Causes\n## Plan',
    },
    {
      case: 'a repeated heading — old and the headings',
      current: '# A\n\n## Plan\n\n# B\n\n## Plan',
      section: 'Plan',
      text: 'The document has 2 sections "Plan"; change a fragment of the one you need with notepad_replace and old. The headings of the document:\n# A\n## Plan\n# B\n## Plan',
    },
    {
      case: 'a document without headings — old',
      current: 'Plain text.',
      section: 'Plan',
      text: 'The document has no headings, so it has no sections; change a fragment of it with notepad_replace and old.',
    },
  ])('refuses $case', ({ current, section, text }) => {
    expect(editDocument(current, replaceSection(section, 'New.'))).toEqual({
      kind: 'refused',
      text,
    });
  });
});
