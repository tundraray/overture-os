'use client';

import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import type { FC } from 'react';

import { REPORT_FENCE_LANGUAGE } from '@overture-os/contracts';

import { jsonOf } from '../../../documents/report-fence-title';
import { PlainCodeBlock } from '../content/markdown-text';

import { reportSpec } from './presentation-spec';
import { ReportView } from './presentation-view';

/**
 * The `report` fragment of a reply, an agent report or a notepad document: its JSON checked against the same schema
 * as a `present` call and drawn as that call's visual report. Text that is not JSON yet (still written) or does not
 * fit the schema stays the ordinary code block.
 */
export const ReportFence: FC<SyntaxHighlighterProps> = ({
  node,
  components,
  code,
}) => {
  const spec = reportSpec(jsonOf(code));
  return spec === null ? (
    <PlainCodeBlock
      node={node}
      components={components}
      code={code}
      language={REPORT_FENCE_LANGUAGE}
    />
  ) : (
    <div className="min-w-0">
      <ReportView spec={spec} />
    </div>
  );
};
